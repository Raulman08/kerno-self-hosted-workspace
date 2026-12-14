'use strict';
/*
 * Google Calendar ↔ Kerno · etapa 1: elegir QUÉ base de datos y QUÉ propiedad de fecha se sincronizan.
 * (Sin OAuth ni llamadas a Google todavía.) Autenticación: la de toda la API (cookie de sesión o token Bearer).
 *   GET    /api/gcal/candidates[?workspace=<id>]  bases con propiedades de fecha («candidatas a calendario»)
 *   GET    /api/gcal/config[?workspace=<id>]      elección guardada
 *   PUT    /api/gcal/config                       {workspace_id, database_id, date_prop_id, enabled?}
 *   DELETE /api/gcal/config?workspace=<id>        quita la elección
 */
const express = require('express');
const db = require('../db');
const { requireMember, visiblePages } = require('../lib/perms');
const { requireDb } = require('./databases');
const { HttpError, ah, isUuid } = require('../lib/util');

const r = express.Router();

async function userWorkspaces(req) {
  if (req.query.workspace) {
    if (!isUuid(req.query.workspace)) throw new HttpError(400, 'workspace no válido');
    await requireMember(req, req.query.workspace);
    return [req.query.workspace];
  }
  return (await db.many('SELECT workspace_id FROM workspace_members WHERE user_id=$1', [req.user.id])).map((x) => x.workspace_id);
}

r.get('/gcal/candidates', ah(async (req, res) => {
  const out = [];
  for (const ws of await userWorkspaces(req)) {
    const dbs = await db.many('SELECT id, parent_id, database_id, teamspace_id, is_private, created_by, title, icon, db_schema FROM pages WHERE workspace_id=$1 AND is_database AND deleted_at IS NULL', [ws]);
    const all = await db.many('SELECT id, parent_id, database_id, teamspace_id, is_private, created_by FROM pages WHERE workspace_id=$1 AND database_id IS NULL', [ws]);
    const vis = new Set((await visiblePages(req.user.id, ws, all)).map((x) => x.id));
    const sel = await db.one('SELECT database_id, date_prop_id FROM gcal_config WHERE user_id=$1 AND workspace_id=$2', [req.user.id, ws]);
    for (const d of dbs.filter((x) => vis.has(x.id))) {
      for (const p of Object.values((d.db_schema && d.db_schema.props) || {}).filter((x) => x.type === 'date')) {
        const n = await db.one("SELECT count(*)::int AS n FROM pages WHERE database_id=$1 AND deleted_at IS NULL AND coalesce(props->$2->>'start','') <> ''", [d.id, p.id]);
        out.push({ workspace_id: ws, database_id: d.id, title: d.title || 'Sin título', icon: d.icon, date_prop_id: p.id, date_prop_name: p.name, rows_with_date: n.n, selected: !!sel && sel.database_id === d.id && sel.date_prop_id === p.id });
      }
    }
  }
  out.sort((a, b) => b.rows_with_date - a.rows_with_date);
  res.json({ candidates: out });
}));

r.get('/gcal/config', ah(async (req, res) => {
  const wss = await userWorkspaces(req);
  const rows = await db.many('SELECT workspace_id, database_id, date_prop_id, enabled, updated_at FROM gcal_config WHERE user_id=$1 AND workspace_id = ANY($2)', [req.user.id, wss]);
  res.json({ configs: rows });
}));

r.put('/gcal/config', ah(async (req, res) => {
  const { workspace_id, database_id, date_prop_id, enabled } = req.body || {};
  if (!isUuid(workspace_id) || !isUuid(database_id) || typeof date_prop_id !== 'string' || !date_prop_id) throw new HttpError(400, 'Faltan workspace_id, database_id o date_prop_id');
  await requireMember(req, workspace_id);
  const { db: d } = await requireDb(req, database_id, 'edit');
  if (d.workspace_id !== workspace_id) throw new HttpError(400, 'La base de datos no pertenece a ese espacio de trabajo');
  const prop = d.db_schema && d.db_schema.props && d.db_schema.props[date_prop_id];
  if (!prop || prop.type !== 'date') throw new HttpError(400, 'La propiedad elegida no es de tipo fecha');
  const row = await db.tx(async (c) => {
    const prev = await c.one('SELECT database_id FROM gcal_config WHERE user_id=$1 AND workspace_id=$2', [req.user.id, workspace_id]);
    // Si cambia la base de datos, los enlaces antiguos dejan de tener sentido (solo se borra el mapeo; ni Kerno ni Google)
    if (prev && prev.database_id !== database_id) await c.q('DELETE FROM gcal_links WHERE user_id=$1 AND page_id IN (SELECT id FROM pages WHERE database_id=$2)', [req.user.id, prev.database_id]);
    return c.one(`INSERT INTO gcal_config (user_id, workspace_id, database_id, date_prop_id, enabled) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (user_id, workspace_id) DO UPDATE SET database_id=EXCLUDED.database_id, date_prop_id=EXCLUDED.date_prop_id, enabled=EXCLUDED.enabled, updated_at=now()
      RETURNING workspace_id, database_id, date_prop_id, enabled, updated_at`, [req.user.id, workspace_id, database_id, date_prop_id, enabled !== false]);
  });
  res.json(row);
}));

r.delete('/gcal/config', ah(async (req, res) => {
  const wss = await userWorkspaces(req);
  if (!req.query.workspace) throw new HttpError(400, 'Indica ?workspace=');
  await db.q('DELETE FROM gcal_config WHERE user_id=$1 AND workspace_id=$2', [req.user.id, wss[0]]);
  res.json({ ok: true });
}));

module.exports = r;
