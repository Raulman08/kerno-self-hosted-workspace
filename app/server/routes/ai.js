'use strict';
const express = require('express');
const db = require('../db');
const AI = require('../lib/ai');
const P = require('../lib/pages');
const rt = require('../lib/realtime');
const { requirePage, requireMember, visiblePages } = require('../lib/perms');
const { HttpError, ah, shortId } = require('../lib/util');

const r = express.Router();

r.get('/ai/status', (req, res) => res.json({ provider: AI.provider(), model: AI.provider() === 'claude' ? AI.MODEL : AI.provider() === 'ollama' ? process.env.OLLAMA_MODEL || 'qwen3:8b' : null }));

r.post('/ai/write', ah(async (req, res) => {
  const b = req.body || {};
  if (String(b.text || '').length > 60000) throw new HttpError(413, 'Texto demasiado largo');
  res.json(await AI.write(b));
}));

/** Q&A sobre el workspace: búsqueda de texto completo + respuesta con citas */
r.post('/ai/ask', ah(async (req, res) => {
  const { workspace_id, question } = req.body || {};
  await requireMember(req, workspace_id);
  const q = String(question || '').trim();
  if (!q) throw new HttpError(400, 'Pregunta vacía');
  const words = q.toLowerCase().split(/[^a-záéíóúñü0-9]+/).filter((w) => w.length > 2).slice(0, 12);
  const tsq = words.join(' | ') || q;
  const rows = await db.many(`SELECT id, parent_id, database_id, teamspace_id, is_private, created_by, title, icon, search_text, props,
      ts_rank(to_tsvector('simple', title || ' ' || search_text), to_tsquery('simple', $2)) AS rank
    FROM pages WHERE workspace_id=$1 AND deleted_at IS NULL AND to_tsvector('simple', title || ' ' || search_text) @@ to_tsquery('simple', $2)
    ORDER BY rank DESC LIMIT 40`, [workspace_id, tsq.replace(/[^\p{L}\p{N}| ]/gu, '')]).catch(() => []);
  const all = await db.many('SELECT id, parent_id, database_id, teamspace_id, is_private, created_by FROM pages WHERE workspace_id=$1', [workspace_id]);
  const vis = new Set((await visiblePages(req.user.id, workspace_id, all)).map((x) => x.id));
  const sources = rows.filter((x) => vis.has(x.id)).slice(0, 8).map((x) => ({ id: x.id, title: x.title || 'Sin título', icon: x.icon, text: (x.title + '\n' + x.search_text).slice(0, 4000) }));
  const out = await AI.answer(q, sources);
  res.json({ answer: out.answer, provider: out.provider, sources: sources.map(({ text, ...s }) => s) });
}));

/** Generación de bases de datos desde lenguaje natural */
r.post('/ai/generate-db', ah(async (req, res) => {
  const { workspace_id, parent_id, prompt } = req.body || {};
  let wsId = workspace_id;
  if (parent_id) wsId = (await requirePage(req, parent_id, 'edit')).page.workspace_id;
  else await requireMember(req, workspace_id);
  const spec = await AI.generateDatabase(String(prompt || ''));
  const TYPES = ['text', 'number', 'select', 'multi_select', 'status', 'date', 'person', 'checkbox', 'url', 'email', 'phone', 'files'];
  const schema = { props: { title: { id: 'title', name: 'Nombre', type: 'title' } }, order: ['title'], counter: 0 };
  const byName = {};
  for (const p of (spec.properties || []).slice(0, 30)) {
    if (!p || !p.name || /^(nombre|name|título|title)$/i.test(p.name)) continue;
    const type = TYPES.includes(p.type) ? p.type : 'text';
    const prop = P.normalizeProp({ id: shortId(), name: p.name, type, options: Array.isArray(p.options) ? p.options.map((o) => (typeof o === 'string' ? { name: o, group: type === 'status' ? (/complet|hecho|done|termin/i.test(o) ? 'done' : /curso|progres|doing/i.test(o) ? 'in_progress' : 'todo') : undefined } : o)) : undefined, format: type === 'number' && /precio|coste|importe|presupuesto|€/i.test(p.name) ? 'euro' : undefined });
    schema.props[prop.id] = prop; schema.order.push(prop.id); byName[p.name.toLowerCase()] = prop;
  }
  const page = await db.tx(async (c) => {
    const d = await P.createPage(c, { workspace_id: wsId, parent_id: parent_id || null, title: spec.title || 'Nueva base de datos', icon: (() => { const Icons = require('../../shared/icons'); const n = String(spec.icon || '').replace(/^i:/, '').split(':')[0]; return Icons.has(n) ? `i:${n}:${Icons.COLORS[spec.color] ? spec.color : 'purple'}` : 'i:database:purple'; })(), is_database: true, schema, userId: req.user.id });
    await c.q('UPDATE views SET config=$2 WHERE database_id=$1', [d.id, { visible: schema.order, widths: {} }]);
    const statusProp = Object.values(schema.props).find((x) => x.type === 'status' || x.type === 'select');
    if (statusProp) await c.q("INSERT INTO views (database_id, name, type, config, position) VALUES ($1,'Tablero','board',$2,2)", [d.id, { group_by: statusProp.id, visible: [] }]);
    for (const row of (spec.rows || []).slice(0, 50)) {
      const props = {};
      for (const [k, v] of Object.entries(row.values || {})) {
        const p = byName[k.toLowerCase()]; if (!p || v == null) continue;
        if (['select', 'status'].includes(p.type)) props[p.id] = (p.options.find((o) => o.name.toLowerCase() === String(v).toLowerCase()) || {}).id;
        else if (p.type === 'multi_select') props[p.id] = [].concat(v).map((x) => (p.options.find((o) => o.name.toLowerCase() === String(x).toLowerCase()) || {}).id).filter(Boolean);
        else if (p.type === 'date') props[p.id] = { start: String(v).slice(0, 10), end: null };
        else if (p.type === 'person') continue;
        else props[p.id] = v;
      }
      const np = await P.createPage(c, { workspace_id: wsId, database_id: d.id, title: String(row.title || ''), userId: req.user.id });
      await P.setRowProps(c, np.id, props, req.user.id);
    }
    if (parent_id) await c.q("INSERT INTO blocks (page_id, type, content, position, created_by, updated_by) VALUES ($1,'database',$2,(SELECT COALESCE(MAX(position),0)+1 FROM blocks WHERE page_id=$1),$3,$3)", [parent_id, { page_id: d.id }, req.user.id]);
    return d;
  });
  rt.emit('ws:' + wsId, { type: 'tree-changed' });
  if (parent_id) rt.emit('page:' + parent_id, { type: 'reload' });
  res.json({ database: page, provider: spec.provider });
}));

module.exports = r;
