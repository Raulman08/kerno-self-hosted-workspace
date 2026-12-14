'use strict';
const express = require('express');
const db = require('../db');
const P = require('../lib/pages');
const rt = require('../lib/realtime');
const autos = require('../lib/automations');
const AI = require('../lib/ai');
const Core = require('../../shared/core');
const { requirePage, requireMember, visiblePages } = require('../lib/perms');
const { HttpError, ah, isUuid, shortId, stripTags, rid, safeFetch } = require('../lib/util');

const r = express.Router();
const cid = (req) => req.headers['x-client-id'] || null;
const PROP_TYPES = ['text', 'number', 'select', 'multi_select', 'status', 'date', 'person', 'files', 'checkbox', 'url', 'email', 'phone', 'unique_id', 'created_by', 'created_time', 'last_edited_by', 'last_edited_time', 'relation', 'rollup', 'formula', 'ai', 'sprint'];
const VIEW_TYPES = ['table', 'board', 'timeline', 'calendar', 'gallery', 'list', 'chart', 'form'];

async function requireDb(req, id, min) {
  const res = await requirePage(req, id, min);
  const page = await db.one('SELECT id, workspace_id, title, icon, db_schema, is_database FROM pages WHERE id=$1', [id]);
  if (!page.is_database) throw new HttpError(400, 'No es una base de datos');
  return Object.assign(res, { db: page });
}
const changed = (req, dbId, extra) => rt.emit('db:' + dbId, Object.assign({ type: 'rows-changed', dbId }, extra || {}), cid(req));
const schemaChanged = (req, dbId) => rt.emit('db:' + dbId, { type: 'schema-changed', dbId }, cid(req));

async function updateSchema(c, dbId, fn) {
  const row = await c.one('SELECT db_schema FROM pages WHERE id=$1 FOR UPDATE', [dbId]);
  const s = row.db_schema || P.defaultSchema();
  const out = fn(s) || s;
  await c.q('UPDATE pages SET db_schema=$2, updated_at=now() WHERE id=$1', [dbId, out]);
  return out;
}

r.get('/databases/:id', ah(async (req, res) => {
  const { db: d, level } = await requireDb(req, req.params.id, 'view');
  const [views, templates, automations, sprints] = await Promise.all([
    db.many('SELECT * FROM views WHERE database_id=$1 ORDER BY position', [d.id]),
    db.many('SELECT * FROM db_templates WHERE database_id=$1 ORDER BY created_at', [d.id]),
    db.many('SELECT * FROM automations WHERE database_id=$1 ORDER BY created_at', [d.id]),
    db.many('SELECT * FROM sprints WHERE database_id=$1 ORDER BY start_date', [d.id]),
  ]);
  // Títulos de BDs destino de relaciones
  const relDbIds = Object.values(d.db_schema.props).filter((p) => p.type === 'relation' && p.relation).map((p) => p.relation.database_id).filter(isUuid);
  const relDbs = relDbIds.length ? await db.many('SELECT id, title, icon, db_schema FROM pages WHERE id = ANY($1)', [relDbIds]) : [];
  res.json({ database: { id: d.id, title: d.title, icon: d.icon, workspace_id: d.workspace_id }, schema: d.db_schema, views, templates, automations, sprints, level, relDbs });
}));

r.get('/databases/:id/rows', ah(async (req, res) => {
  const { db: d } = await requireDb(req, req.params.id, 'view');
  const comp = await P.computedDb(d.id, d.workspace_id);
  // Vista previa del contenido (tarjetas «Contenido de la página»): primera imagen y primeras líneas de texto
  const ids = comp.rows.map((r) => r.id);
  const previews = {};
  if (ids.length) {
    const imgs = await db.many("SELECT DISTINCT ON (page_id) page_id, content->>'url' AS url FROM blocks WHERE page_id = ANY($1) AND type='image' AND content->>'url' <> '' ORDER BY page_id, (parent_id IS NOT NULL), position", [ids]);
    const txt = await db.many("SELECT page_id, string_agg(left(content->>'text', 300), '\n' ORDER BY position) AS t FROM (SELECT page_id, content, position, row_number() OVER (PARTITION BY page_id ORDER BY position) n FROM blocks WHERE page_id = ANY($1) AND parent_id IS NULL AND type IN ('paragraph','h1','h2','h3','bulleted','numbered','todo','quote','callout','toggle') AND coalesce(content->>'text','') <> '') x WHERE n <= 4 GROUP BY page_id", [ids]);
    for (const i of imgs) previews[i.page_id] = { image: i.url };
    for (const t of txt) (previews[t.page_id] = previews[t.page_id] || {}).text = stripTags(t.t || '').slice(0, 400);
  }
  res.json({ rows: comp.rows, computed: comp.computed, relTitles: comp.relTitles, users: comp.users, schema: comp.schema, previews });
}));

// ───────── Propiedades ─────────
r.post('/databases/:id/props', ah(async (req, res) => {
  const { db: d } = await requireDb(req, req.params.id, 'edit');
  const b = req.body || {};
  if (!PROP_TYPES.includes(b.type)) throw new HttpError(400, 'Tipo de propiedad inválido');
  const prop = P.normalizeProp(b);
  if (prop.type === 'relation') {
    if (!prop.relation || !isUuid(prop.relation.database_id)) throw new HttpError(400, 'Indica la base de datos relacionada');
    const target = await requireDb(req, prop.relation.database_id, 'edit');
    if (target.db.workspace_id !== d.workspace_id) throw new HttpError(400, 'Solo se puede relacionar con BDs del mismo workspace');
    if (b.two_way && prop.relation.database_id !== d.id) {
      const mirrorId = shortId();
      prop.relation = { database_id: prop.relation.database_id, synced_prop: mirrorId };
      await db.tx(async (c) => {
        await updateSchema(c, d.id, (s) => { s.props[prop.id] = prop; s.order.push(prop.id); });
        await updateSchema(c, target.db.id, (s) => {
          s.props[mirrorId] = { id: mirrorId, name: b.mirror_name || d.title || 'Relacionado', type: 'relation', relation: { database_id: d.id, synced_prop: prop.id } };
          s.order.push(mirrorId);
        });
      });
      schemaChanged(req, target.db.id);
      schemaChanged(req, d.id);
      return res.json(prop);
    }
    prop.relation = { database_id: prop.relation.database_id };
  }
  if (prop.type === 'rollup' && (!prop.rollup || !prop.rollup.relation_prop)) prop.rollup = { relation_prop: null, target_prop: 'title', fn: 'count_all' };
  if (prop.type === 'formula' && !prop.formula) prop.formula = { expression: '' };
  await db.tx((c) => updateSchema(c, d.id, (s) => { s.props[prop.id] = prop; s.order.push(prop.id); }));
  schemaChanged(req, d.id);
  res.json(prop);
}));

/** Conversión básica de valores al cambiar el tipo de una propiedad */
function convertValue(v, from, to, prop) {
  if (v == null) return null;
  const asText = Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? v.start || '' : String(v);
  switch (to) {
    case 'text': case 'url': case 'email': case 'phone': case 'ai': return from === 'select' || from === 'status' || from === 'multi_select' ? null : asText;
    case 'number': { const n = parseFloat(asText.replace(',', '.')); return isNaN(n) ? null : n; }
    case 'checkbox': return v === true || /^(true|sí|si|yes|x|1)$/i.test(asText);
    case 'date': return from === 'date' ? v : (Core.parseDateValue(asText) ? { start: asText, end: null } : null);
    case 'select': case 'status': { const o = (prop.options || []).find((x) => x.name.toLowerCase() === asText.toLowerCase()); return o ? o.id : null; }
    case 'multi_select': return asText.split(',').map((t) => (prop.options || []).find((x) => x.name.toLowerCase() === t.trim().toLowerCase())).filter(Boolean).map((o) => o.id);
  }
  return null;
}
r.patch('/databases/:id/props/:pid', ah(async (req, res) => {
  const { db: d } = await requireDb(req, req.params.id, 'edit');
  const b = req.body || {};
  const old = d.db_schema.props[req.params.pid];
  if (!old) throw new HttpError(404, 'Propiedad no encontrada');
  if (b.type && !PROP_TYPES.includes(b.type)) throw new HttpError(400, 'Tipo inválido');
  if (old.type === 'title' && b.type && b.type !== 'title') throw new HttpError(400, 'La propiedad título no puede cambiar de tipo');
  const merged = P.normalizeProp(Object.assign({}, old, b, { id: old.id }));
  if (old.type === 'relation' && merged.type === 'relation') merged.relation = old.relation; // la BD destino no cambia por aquí
  await db.tx(async (c) => {
    // Al convertir de texto a selección, crear opciones a partir de los valores existentes
    if (b.type && b.type !== old.type) {
      const rows = await c.many('SELECT id, props FROM pages WHERE database_id=$1', [d.id]);
      if (['select', 'multi_select', 'status'].includes(merged.type) && !['select', 'multi_select', 'status'].includes(old.type)) {
        const names = new Set();
        rows.forEach((row) => { const v = row.props[old.id]; if (v != null && v !== '') String(Array.isArray(v) ? v.join(',') : v).split(merged.type === 'multi_select' ? ',' : '\u0000').forEach((t) => t.trim() && names.add(t.trim())); });
        const existing = merged.options || [];
        names.forEach((n) => { if (!existing.some((o) => o.name === n)) existing.push({ id: shortId(), name: n, color: P.COLORS[existing.length % P.COLORS.length], ...(merged.type === 'status' ? { group: 'todo' } : {}) }); });
        merged.options = existing;
      }
      for (const row of rows) {
        if (!(old.id in row.props)) continue;
        const v = old.type === 'select' || old.type === 'status' ? ((old.options || []).find((o) => o.id === row.props[old.id]) || {}).name
          : old.type === 'multi_select' ? (row.props[old.id] || []).map((id) => ((old.options || []).find((o) => o.id === id) || {}).name).filter(Boolean) : row.props[old.id];
        const nv = Core.COMPUTED_TYPES.includes(merged.type) ? null : convertValue(v, old.type, merged.type, merged);
        await c.q('UPDATE pages SET props = CASE WHEN $3::jsonb IS NULL THEN props - $2 ELSE jsonb_set(props, ARRAY[$2], $3::jsonb) END WHERE id=$1', [row.id, old.id, nv == null ? null : JSON.stringify(nv)]);
      }
    }
    await updateSchema(c, d.id, (s) => { s.props[old.id] = merged; });
    if (old.type === 'relation' && old.relation && old.relation.synced_prop && b.name && b.mirror_name) {
      await updateSchema(c, old.relation.database_id, (s) => { if (s.props[old.relation.synced_prop]) s.props[old.relation.synced_prop].name = b.mirror_name; });
    }
  });
  schemaChanged(req, d.id);
  res.json(merged);
}));
r.delete('/databases/:id/props/:pid', ah(async (req, res) => {
  const { db: d } = await requireDb(req, req.params.id, 'edit');
  const pid = req.params.pid;
  const prop = d.db_schema.props[pid];
  if (!prop) throw new HttpError(404, 'Propiedad no encontrada');
  if (prop.type === 'title') throw new HttpError(400, 'No se puede borrar el título');
  await db.tx(async (c) => {
    await updateSchema(c, d.id, (s) => {
      delete s.props[pid]; s.order = s.order.filter((x) => x !== pid);
      Object.values(s.props).forEach((p) => { if (p.type === 'rollup' && p.rollup && p.rollup.relation_prop === pid) p.rollup.relation_prop = null; });
    });
    await c.q('UPDATE pages SET props = props - $2 WHERE database_id=$1', [d.id, pid]);
    if (prop.type === 'relation' && prop.relation && prop.relation.synced_prop) {
      await updateSchema(c, prop.relation.database_id, (s) => { const m = s.props[prop.relation.synced_prop]; if (m && m.relation) delete m.relation.synced_prop; });
    }
  });
  schemaChanged(req, d.id);
  res.json({ ok: true });
}));
r.patch('/databases/:id/schema', ah(async (req, res) => {
  const { db: d } = await requireDb(req, req.params.id, 'edit');
  const order = (req.body || {}).order;
  if (!Array.isArray(order)) throw new HttpError(400, 'order requerido');
  const s = await db.tx((c) => updateSchema(c, d.id, (sc) => { const valid = order.filter((x) => sc.props[x]); Object.keys(sc.props).forEach((k) => { if (!valid.includes(k)) valid.push(k); }); sc.order = valid; }));
  schemaChanged(req, d.id);
  res.json(s);
}));
r.post('/databases/:id/formula-preview', ah(async (req, res) => {
  const { db: d } = await requireDb(req, req.params.id, 'view');
  const comp = await P.computedDb(d.id, d.workspace_id);
  const row = comp.rows.find((x) => x.id === (req.body || {}).row_id) || comp.rows[0] || { id: '__none', title: '', props: {} };
  res.json({ result: comp.engine.preview(d.id, row, String((req.body || {}).expression || '')), row: { id: row.id, title: row.title } });
}));

// ───────── Filas en lote ─────────
r.post('/databases/:id/rows/bulk', ah(async (req, res) => {
  const { db: d } = await requireDb(req, req.params.id, 'edit');
  const { ids, props, action } = req.body || {};
  if (!Array.isArray(ids) || !ids.length) throw new HttpError(400, 'ids requerido');
  const valid = (await db.many('SELECT id FROM pages WHERE database_id=$1 AND id = ANY($2)', [d.id, ids.filter(isUuid)])).map((x) => x.id);
  if (action === 'delete') await db.q('UPDATE pages SET deleted_at=now(), updated_by=$2 WHERE id = ANY($1)', [valid, req.user.id]);
  else if (action === 'duplicate') await db.tx(async (c) => { for (const id of valid) await P.duplicatePage(c, id, req.user.id); });
  else {
    const results = await db.tx(async (c) => { const out = []; for (const id of valid) out.push(await P.setRowProps(c, id, props || {}, req.user.id)); return out; });
    results.forEach((x) => { if (x.changed.length) autos.run(d.id, { type: 'prop_changed', rowId: x.row.id, changed: x.changed, after: x.after }, req.user).catch(() => {}); });
  }
  changed(req, d.id);
  res.json({ ok: true, count: valid.length });
}));
r.post('/databases/:id/rows/:rowId/move', ah(async (req, res) => {
  const { db: d } = await requireDb(req, req.params.id, 'edit');
  const { before_id, after_id } = req.body || {};
  const rows = await db.many('SELECT id, position FROM pages WHERE database_id=$1 AND deleted_at IS NULL ORDER BY position', [d.id]);
  const others = rows.filter((x) => x.id !== req.params.rowId);
  let pos;
  if (after_id) { const i = others.findIndex((x) => x.id === after_id); pos = i < 0 ? null : others[i + 1] ? (others[i].position + others[i + 1].position) / 2 : others[i].position + 1; }
  else if (before_id) { const i = others.findIndex((x) => x.id === before_id); pos = i < 0 ? null : i === 0 ? others[0].position - 1 : (others[i - 1].position + others[i].position) / 2; }
  if (pos == null) throw new HttpError(400, 'Referencia inválida');
  await db.q('UPDATE pages SET position=$2 WHERE id=$1 AND database_id=$3', [req.params.rowId, pos, d.id]);
  changed(req, d.id);
  res.json({ position: pos });
}));

// ───────── Vistas ─────────
r.post('/databases/:id/views', ah(async (req, res) => {
  const { db: d } = await requireDb(req, req.params.id, 'edit');
  const { name, type, config } = req.body || {};
  if (!VIEW_TYPES.includes(type)) throw new HttpError(400, 'Tipo de vista inválido');
  const pos = (await db.one('SELECT COALESCE(MAX(position),0)+1 AS p FROM views WHERE database_id=$1', [d.id])).p;
  const v = await db.one('INSERT INTO views (database_id, name, type, config, position) VALUES ($1,$2,$3,$4,$5) RETURNING *', [d.id, String(name || type).slice(0, 80), type, config || {}, pos]);
  schemaChanged(req, d.id);
  res.json(v);
}));
async function viewOr404(id) { const v = await db.one('SELECT * FROM views WHERE id=$1', [id]); if (!v) throw new HttpError(404, 'Vista no encontrada'); return v; }
r.patch('/views/:id', ah(async (req, res) => {
  const v = await viewOr404(req.params.id);
  await requireDb(req, v.database_id, 'edit');
  const b = req.body || {};
  const out = await db.one('UPDATE views SET name=COALESCE($2,name), type=COALESCE($3,type), config=COALESCE($4,config), position=COALESCE($5,position) WHERE id=$1 RETURNING *',
    [v.id, b.name ? String(b.name).slice(0, 80) : null, VIEW_TYPES.includes(b.type) ? b.type : null, b.config || null, b.position != null ? +b.position : null]);
  rt.emit('db:' + v.database_id, { type: 'view-changed', view: out }, cid(req));
  res.json(out);
}));
r.delete('/views/:id', ah(async (req, res) => {
  const v = await viewOr404(req.params.id);
  await requireDb(req, v.database_id, 'edit');
  if ((await db.one('SELECT count(*)::int n FROM views WHERE database_id=$1', [v.database_id])).n <= 1) throw new HttpError(400, 'Una base de datos necesita al menos una vista');
  await db.q('DELETE FROM views WHERE id=$1', [v.id]);
  schemaChanged(req, v.database_id);
  res.json({ ok: true });
}));
/** Compartir una vista filtrada (solo lectura) o publicar un formulario */
r.post('/views/:id/share', ah(async (req, res) => {
  const v = await viewOr404(req.params.id);
  await requireDb(req, v.database_id, 'full');
  const on = (req.body || {}).on !== false;
  const out = await db.one('UPDATE views SET share_token=$2 WHERE id=$1 RETURNING *', [v.id, on ? v.share_token || rid(16) : null]);
  res.json(out);
}));

// ───────── Plantillas ─────────
r.post('/databases/:id/templates', ah(async (req, res) => {
  const { db: d } = await requireDb(req, req.params.id, 'edit');
  const b = req.body || {};
  let blocks = b.blocks || [];
  if (b.from_page) { await requirePage(req, b.from_page, 'view'); blocks = P.toTree(await P.getBlocks(b.from_page)).map(function strip(n) { return { type: n.type, content: n.content, children: n.children.map(strip) }; }); }
  const t = await db.tx(async (c) => {
    if (b.is_default) await c.q('UPDATE db_templates SET is_default=false WHERE database_id=$1', [d.id]);
    return c.one('INSERT INTO db_templates (database_id, name, title, icon, props, blocks, is_default, recurrence, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *',
      [d.id, String(b.name || 'Plantilla').slice(0, 80), b.title || '', b.icon || null, b.props || {}, JSON.stringify(blocks), !!b.is_default, normRecurrence(b.recurrence), req.user.id]);
  });
  schemaChanged(req, d.id);
  res.json(t);
}));
function normRecurrence(rc) {
  if (!rc || !['daily', 'weekly', 'monthly'].includes(rc.freq)) return null;
  const next = rc.next_run ? new Date(rc.next_run) : new Date(Date.now() + 60000);
  return { freq: rc.freq, interval: Math.max(1, +rc.interval || 1), next_run: isNaN(next) ? new Date().toISOString() : next.toISOString(), weekday: rc.weekday, time: rc.time || '08:00' };
}
async function tplOr404(id) { const t = await db.one('SELECT * FROM db_templates WHERE id=$1', [id]); if (!t) throw new HttpError(404, 'Plantilla no encontrada'); return t; }
r.patch('/templates/:id', ah(async (req, res) => {
  const t = await tplOr404(req.params.id);
  await requireDb(req, t.database_id, 'edit');
  const b = req.body || {};
  const out = await db.tx(async (c) => {
    if (b.is_default) await c.q('UPDATE db_templates SET is_default=false WHERE database_id=$1', [t.database_id]);
    return c.one(`UPDATE db_templates SET name=COALESCE($2,name), title=COALESCE($3,title), icon=COALESCE($4,icon), props=COALESCE($5,props), blocks=COALESCE($6,blocks),
      is_default=COALESCE($7,is_default), recurrence=CASE WHEN $8::boolean THEN $9::jsonb ELSE recurrence END WHERE id=$1 RETURNING *`,
    [t.id, b.name || null, b.title != null ? b.title : null, b.icon || null, b.props || null, b.blocks ? JSON.stringify(b.blocks) : null, typeof b.is_default === 'boolean' ? b.is_default : null, 'recurrence' in b, JSON.stringify(normRecurrence(b.recurrence))]);
  });
  res.json(out);
}));
r.delete('/templates/:id', ah(async (req, res) => {
  const t = await tplOr404(req.params.id);
  await requireDb(req, t.database_id, 'edit');
  await db.q('DELETE FROM db_templates WHERE id=$1', [t.id]);
  res.json({ ok: true });
}));

// ───────── Automatizaciones ─────────
r.post('/databases/:id/automations', ah(async (req, res) => {
  const { db: d } = await requireDb(req, req.params.id, 'full');
  const b = req.body || {};
  if (!b.trigger || !['page_added', 'prop_changed'].includes(b.trigger.type)) throw new HttpError(400, 'Disparador inválido');
  if (!Array.isArray(b.actions) || !b.actions.length) throw new HttpError(400, 'Añade al menos una acción');
  res.json(await db.one('INSERT INTO automations (database_id, name, enabled, trigger, actions) VALUES ($1,$2,$3,$4,$5) RETURNING *', [d.id, String(b.name || 'Automatización').slice(0, 120), b.enabled !== false, b.trigger, JSON.stringify(b.actions)]));
}));
r.patch('/automations/:id', ah(async (req, res) => {
  const a = await db.one('SELECT * FROM automations WHERE id=$1', [req.params.id]);
  if (!a) throw new HttpError(404, 'Automatización no encontrada');
  await requireDb(req, a.database_id, 'full');
  const b = req.body || {};
  res.json(await db.one('UPDATE automations SET name=COALESCE($2,name), enabled=COALESCE($3,enabled), trigger=COALESCE($4,trigger), actions=COALESCE($5,actions) WHERE id=$1 RETURNING *',
    [a.id, b.name || null, typeof b.enabled === 'boolean' ? b.enabled : null, b.trigger || null, b.actions ? JSON.stringify(b.actions) : null]));
}));
r.delete('/automations/:id', ah(async (req, res) => {
  const a = await db.one('SELECT * FROM automations WHERE id=$1', [req.params.id]);
  if (!a) throw new HttpError(404, 'Automatización no encontrada');
  await requireDb(req, a.database_id, 'full');
  await db.q('DELETE FROM automations WHERE id=$1', [a.id]);
  res.json({ ok: true });
}));

// ───────── Sprints ─────────
r.post('/databases/:id/sprints', ah(async (req, res) => {
  const { db: d } = await requireDb(req, req.params.id, 'edit');
  const b = req.body || {};
  const last = await db.one('SELECT * FROM sprints WHERE database_id=$1 ORDER BY end_date DESC LIMIT 1', [d.id]);
  const lenDays = Math.max(1, +b.length_days || 14);
  const start = b.start_date || (last ? new Date(new Date(last.end_date).getTime() + 864e5).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10));
  const end = b.end_date || new Date(new Date(start).getTime() + (lenDays - 1) * 864e5).toISOString().slice(0, 10);
  const n = (await db.one('SELECT count(*)::int n FROM sprints WHERE database_id=$1', [d.id])).n;
  const hasCurrent = await db.one("SELECT 1 FROM sprints WHERE database_id=$1 AND status='current'", [d.id]);
  const s = await db.one('INSERT INTO sprints (database_id, name, start_date, end_date, status) VALUES ($1,$2,$3,$4,$5) RETURNING *', [d.id, b.name || 'Sprint ' + (n + 1), start, end, hasCurrent ? 'future' : 'current']);
  // Asegurar que existe una propiedad de tipo sprint
  if (!Object.values(d.db_schema.props).some((p) => p.type === 'sprint')) {
    await db.tx((c) => updateSchema(c, d.id, (sc) => { sc.props.sprint = { id: 'sprint', name: 'Sprint', type: 'sprint' }; sc.order.push('sprint'); }));
  }
  schemaChanged(req, d.id);
  res.json(s);
}));
r.patch('/sprints/:id', ah(async (req, res) => {
  const s = await db.one('SELECT * FROM sprints WHERE id=$1', [req.params.id]);
  if (!s) throw new HttpError(404, 'Sprint no encontrado');
  await requireDb(req, s.database_id, 'edit');
  const b = req.body || {};
  res.json(await db.one('UPDATE sprints SET name=COALESCE($2,name), start_date=COALESCE($3,start_date), end_date=COALESCE($4,end_date) WHERE id=$1 RETURNING *', [s.id, b.name || null, b.start_date || null, b.end_date || null]));
}));
/** Cerrar sprint: pasa a "past", el siguiente futuro a "current" y las tareas no completadas se transfieren */
r.post('/sprints/:id/complete', ah(async (req, res) => {
  const s = await db.one('SELECT * FROM sprints WHERE id=$1', [req.params.id]);
  if (!s) throw new HttpError(404, 'Sprint no encontrado');
  const { db: d } = await requireDb(req, s.database_id, 'edit');
  const out = await db.tx(async (c) => {
    let next = await c.one("SELECT * FROM sprints WHERE database_id=$1 AND status='future' ORDER BY start_date LIMIT 1", [d.id]);
    if (!next) {
      const len = Math.round((new Date(s.end_date) - new Date(s.start_date)) / 864e5);
      const start = new Date(new Date(s.end_date).getTime() + 864e5);
      const n = (await c.one('SELECT count(*)::int n FROM sprints WHERE database_id=$1', [d.id])).n;
      next = await c.one("INSERT INTO sprints (database_id, name, start_date, end_date, status) VALUES ($1,$2,$3,$4,'future') RETURNING *", [d.id, 'Sprint ' + (n + 1), start.toISOString().slice(0, 10), new Date(start.getTime() + len * 864e5).toISOString().slice(0, 10)]);
    }
    await c.q("UPDATE sprints SET status='past' WHERE id=$1", [s.id]);
    await c.q("UPDATE sprints SET status='current' WHERE id=$1", [next.id]);
    const sprintProp = Object.values(d.db_schema.props).find((p) => p.type === 'sprint');
    const statusProp = Object.values(d.db_schema.props).find((p) => p.type === 'status');
    const checkProp = Object.values(d.db_schema.props).find((p) => p.type === 'checkbox');
    let moved = 0;
    if (sprintProp) {
      const rows = await c.many('SELECT id, props FROM pages WHERE database_id=$1 AND deleted_at IS NULL AND props->>$2 = $3', [d.id, sprintProp.id, s.id]);
      for (const row of rows) {
        let done = false;
        if (statusProp) { const o = (statusProp.options || []).find((x) => x.id === row.props[statusProp.id]); done = !!o && o.group === 'done'; }
        else if (checkProp) done = !!row.props[checkProp.id];
        if (!done) { await P.setRowProps(c, row.id, { [sprintProp.id]: next.id }, req.user.id); moved++; }
      }
    }
    return { next, moved };
  });
  changed(req, d.id);
  schemaChanged(req, d.id);
  res.json(out);
}));

// ───────── IA: autorrelleno de propiedades ─────────
r.post('/databases/:id/props/:pid/autofill', ah(async (req, res) => {
  const { db: d } = await requireDb(req, req.params.id, 'edit');
  const prop = d.db_schema.props[req.params.pid];
  if (!prop) throw new HttpError(404, 'Propiedad no encontrada');
  const cfg = prop.ai || { mode: prop.type === 'select' || prop.type === 'multi_select' ? 'classify' : 'summary' };
  const comp = await P.computedDb(d.id, d.workspace_id);
  const wanted = Array.isArray((req.body || {}).row_ids) ? new Set(req.body.row_ids) : null;
  const rows = comp.rows.filter((x) => !wanted || wanted.has(x.id)).slice(0, +(process.env.AI_AUTOFILL_MAX || 200));
  const bodies = new Map((await db.many('SELECT id, search_text FROM pages WHERE id = ANY($1)', [rows.map((x) => x.id)])).map((x) => [x.id, x.search_text]));
  let done = 0; const errors = [];
  for (const row of rows) {
    const lines = ['Título: ' + row.title];
    for (const pid of d.db_schema.order) {
      const p = d.db_schema.props[pid];
      if (!p || pid === prop.id || pid === 'title') continue;
      const raw = (() => { try { return Core.toStr(comp.engine.raw(d.id, row, p)); } catch { return ''; } })();
      if (raw) lines.push(p.name + ': ' + raw);
    }
    lines.push('', bodies.get(row.id) || '');
    try {
      const optionNames = (prop.options || []).map((o) => o.name);
      let out = await AI.autofill(cfg.mode || 'summary', cfg.instruction || '', lines.join('\n'), cfg.mode === 'classify' ? optionNames : null);
      let value = out;
      if (prop.type === 'select') value = ((prop.options || []).find((o) => o.name.toLowerCase() === String(out).trim().toLowerCase()) || {}).id || null;
      if (prop.type === 'multi_select') value = String(out).split(/[,;\n]/).map((t) => ((prop.options || []).find((o) => o.name.toLowerCase() === t.trim().toLowerCase()) || {}).id).filter(Boolean);
      if (prop.type === 'number') value = parseFloat(String(out).replace(',', '.'));
      await db.tx((c) => P.setRowProps(c, row.id, { [prop.id]: value }, req.user.id));
      done++;
    } catch (e) { errors.push(row.title + ': ' + e.message); if (errors.length > 5) break; }
  }
  changed(req, d.id);
  res.json({ done, total: rows.length, errors, provider: AI.provider() });
}));

// ───────── Calendario integrado (todas las BDs con fechas) ─────────
r.get('/workspaces/:ws/calendar', ah(async (req, res) => {
  await requireMember(req, req.params.ws);
  const from = String(req.query.from || '0000'), to = String(req.query.to || '9999');
  const dbs = await db.many('SELECT id, parent_id, database_id, teamspace_id, is_private, created_by, title, icon, db_schema FROM pages WHERE workspace_id=$1 AND is_database AND deleted_at IS NULL', [req.params.ws]);
  const all = await db.many('SELECT id, parent_id, database_id, teamspace_id, is_private, created_by FROM pages WHERE workspace_id=$1 AND database_id IS NULL', [req.params.ws]);
  const vis = new Set((await visiblePages(req.user.id, req.params.ws, all)).map((x) => x.id));
  const events = [];
  for (const d of dbs.filter((x) => vis.has(x.id))) {
    const dateProps = Object.values(d.db_schema.props).filter((p) => p.type === 'date');
    if (!dateProps.length) continue;
    const rows = await db.many('SELECT id, title, icon, props FROM pages WHERE database_id=$1 AND deleted_at IS NULL', [d.id]);
    for (const row of rows) for (const p of dateProps) {
      const v = row.props[p.id];
      if (!v || !v.start) continue;
      const end = v.end || v.start;
      if (end.slice(0, 10) < from.slice(0, 10) || v.start.slice(0, 10) > to.slice(0, 10)) continue;
      events.push({ row_id: row.id, title: row.title || 'Sin título', icon: row.icon, db_id: d.id, db_title: d.title, db_icon: d.icon, prop_id: p.id, prop_name: p.name, start: v.start, end: v.end || null });
    }
  }
  res.json({ events, databases: dbs.filter((x) => vis.has(x.id) && Object.values(x.db_schema.props).some((p) => p.type === 'date')).map((x) => ({ id: x.id, title: x.title, icon: x.icon, date_props: Object.values(x.db_schema.props).filter((p) => p.type === 'date').map((p) => ({ id: p.id, name: p.name })) })) });
}));

/** Importar un calendario ICS (p. ej. la URL secreta iCal de Google Calendar) a una BD */
function parseIcs(text) {
  const lines = String(text).replace(/\r\n[ \t]/g, '').split(/\r?\n/);
  const events = []; let cur = null;
  const toIso = (v) => { const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/.exec(v || ''); if (!m) return null; return m[4] ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${m[7] ? 'Z' : ''}` : `${m[1]}-${m[2]}-${m[3]}`; };
  for (const l of lines) {
    if (l === 'BEGIN:VEVENT') cur = {};
    else if (l === 'END:VEVENT') { if (cur) events.push(cur); cur = null; }
    else if (cur) {
      const i = l.indexOf(':'); if (i < 0) continue;
      const key = l.slice(0, i).split(';')[0], val = l.slice(i + 1).replace(/\\n/g, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';');
      if (key === 'SUMMARY') cur.title = val; else if (key === 'DTSTART') cur.start = toIso(val); else if (key === 'DTEND') cur.end = toIso(val);
      else if (key === 'UID') cur.uid = val; else if (key === 'DESCRIPTION') cur.description = val; else if (key === 'LOCATION') cur.location = val;
    }
  }
  return events;
}
r.post('/calendar/import-ics', ah(async (req, res) => {
  const { database_id, url, text, date_prop } = req.body || {};
  const { db: d } = await requireDb(req, database_id, 'edit');
  const prop = d.db_schema.props[date_prop] || Object.values(d.db_schema.props).find((p) => p.type === 'date');
  if (!prop) throw new HttpError(400, 'La BD necesita una propiedad de fecha');
  let ics = text;
  if (url) { const r2 = await safeFetch(String(url).replace(/^webcal:/, 'https:'), { maxBytes: 10 * 1024 * 1024, timeout: 20000 }); if (!r2.ok) throw new HttpError(400, 'No se pudo descargar el calendario (' + r2.status + ')'); ics = r2.text; }
  const events = parseIcs(ics);
  // Evita duplicados usando el UID del evento guardado en props.__ics
  const existing = new Set((await db.many("SELECT props->>'__ics' AS u FROM pages WHERE database_id=$1 AND props ? '__ics'", [d.id])).map((x) => x.u));
  let created = 0;
  await db.tx(async (c) => {
    for (const ev of events.slice(0, 2000)) {
      if (!ev.start || (ev.uid && existing.has(ev.uid))) continue;
      const p = await P.createPage(c, { workspace_id: d.workspace_id, database_id: d.id, title: ev.title || 'Evento', userId: req.user.id });
      await c.q('UPDATE pages SET props = props || $2 WHERE id=$1', [p.id, { [prop.id]: { start: ev.start, end: ev.end && ev.end !== ev.start ? ev.end : null }, __ics: ev.uid || null }]);
      if (ev.description || ev.location) await P.insertBlockTree(c, p.id, null, [ev.location && { type: 'callout', content: { text: '📍 ' + ev.location, icon: '📍' } }, ev.description && { type: 'paragraph', content: { text: ev.description.replace(/</g, '&lt;').replace(/\n/g, '<br>') } }].filter(Boolean), req.user.id);
      created++;
    }
  });
  changed(req, d.id);
  res.json({ created, found: events.length });
}));

module.exports = r;
module.exports.requireDb = requireDb;
module.exports.parseIcs = parseIcs;
