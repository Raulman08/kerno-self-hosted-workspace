'use strict';
/* Servicio de páginas, bloques, bases de datos, filas y versiones */
const db = require('../db');
const Core = require('../../shared/core');
const { HttpError, cleanRich, stripTags, shortId, rid } = require('./util');
const Fonts = require('../../shared/fonts');

const TEXT_TYPES = ['paragraph', 'h1', 'h2', 'h3', 'bulleted', 'numbered', 'todo', 'toggle', 'quote', 'callout', 'h1_toggle', 'h2_toggle', 'h3_toggle'];
const BLOCK_TYPES = TEXT_TYPES.concat(['divider', 'code', 'equation', 'image', 'video', 'audio', 'file', 'pdf', 'bookmark', 'embed', 'toc',
  'column_list', 'column', 'synced', 'button', 'page', 'database', 'linked_view', 'breadcrumb', 'table_simple']);

/** Sanea el contenido de un bloque según su tipo */
function cleanContent(type, content) {
  const c = Object.assign({}, content || {});
  if ('text' in c) c.text = cleanRich(c.text);
  if ('font' in c && (!c.font || !Fonts.valid(c.font))) delete c.font;
  if (c.caption) c.caption = cleanRich(c.caption);
  if (type === 'code') { c.code = String(c.code || ''); c.language = String(c.language || 'plain').slice(0, 30); delete c.text; }
  if (type === 'equation') c.tex = String(c.tex || '');
  if (c.url && !/^(https?:|\/uploads\/|mailto:)/.test(String(c.url))) c.url = '';
  if (type === 'table_simple' && Array.isArray(c.rows)) c.rows = c.rows.slice(0, 200).map((r) => (Array.isArray(r) ? r.slice(0, 30).map(cleanRich) : []));
  return c;
}

const PAGE_COLS = 'id, workspace_id, teamspace_id, parent_id, database_id, is_private, title, icon, cover, cover_pos, page_width, props, is_database, is_inline, db_schema, position, is_wiki, wiki_owner, verified_until, published, publish_slug, publish_config, public_access, font, title_font, created_by, created_at, updated_by, updated_at, deleted_at';

async function getPage(id, c = db) {
  const p = await c.one(`SELECT ${PAGE_COLS} FROM pages WHERE id=$1`, [id]);
  if (!p) throw new HttpError(404, 'Página no encontrada');
  return p;
}
async function getBlocks(pageId, c = db) {
  return c.many('SELECT id, page_id, parent_id, type, content, position, updated_at, updated_by FROM blocks WHERE page_id=$1 ORDER BY position', [pageId]);
}
/** Descendientes de un bloque (para bloques sincronizados) */
async function blockSubtree(rootId, c = db) {
  return c.many(`WITH RECURSIVE t AS (SELECT * FROM blocks WHERE parent_id=$1 UNION ALL SELECT b.* FROM blocks b JOIN t ON b.parent_id=t.id)
    SELECT id, page_id, parent_id, type, content, position FROM t ORDER BY position`, [rootId]);
}

async function refreshSearch(pageId, c = db) {
  const blocks = await c.many('SELECT type, content FROM blocks WHERE page_id=$1', [pageId]);
  const txt = blocks.map((b) => [b.content.text, b.content.code, b.content.caption, b.content.title, b.content.tex].filter(Boolean).map(stripTags).join(' ')).join('\n');
  await c.q('UPDATE pages SET search_text=$2 WHERE id=$1', [pageId, txt.slice(0, 200000)]);
}

// ───────────────── Historial de versiones ─────────────────
async function snapshot(pageId, userId, reason = 'auto', c = db) {
  const page = await c.one('SELECT title, icon, cover, props FROM pages WHERE id=$1', [pageId]);
  if (!page) return null;
  const blocks = await c.many('SELECT id, parent_id, type, content, position FROM blocks WHERE page_id=$1 ORDER BY position', [pageId]);
  return c.one('INSERT INTO page_versions (page_id, snapshot, reason, created_by) VALUES ($1,$2,$3,$4) RETURNING id, created_at', [pageId, { page, blocks }, reason, userId]);
}
const SNAP_EVERY_MIN = +(process.env.VERSION_INTERVAL_MIN || 10);
/** Guarda el estado previo si la última versión es más antigua que el intervalo */
async function maybeSnapshot(pageId, userId, c = db) {
  const last = await c.one('SELECT created_at FROM page_versions WHERE page_id=$1 ORDER BY created_at DESC LIMIT 1', [pageId]);
  if (!last || Date.now() - new Date(last.created_at).getTime() > SNAP_EVERY_MIN * 60000) await snapshot(pageId, userId, 'auto', c);
}
async function restoreVersion(versionId, userId) {
  return db.tx(async (c) => {
    const v = await c.one('SELECT * FROM page_versions WHERE id=$1', [versionId]);
    if (!v) throw new HttpError(404, 'Versión no encontrada');
    await snapshot(v.page_id, userId, 'antes de restaurar', c);
    const { page, blocks } = v.snapshot;
    await c.q('UPDATE pages SET title=$2, icon=$3, cover=$4, props=$5, updated_by=$6, updated_at=now() WHERE id=$1', [v.page_id, page.title, page.icon, page.cover, page.props || {}, userId]);
    await c.q('DELETE FROM blocks WHERE page_id=$1', [v.page_id]);
    // Inserción por niveles para respetar la FK parent_id
    const ids = new Set(blocks.map((b) => b.id));
    const inserted = new Set();
    let pending = blocks.slice(), guard = 0;
    while (pending.length && guard++ < 100) {
      const next = [];
      for (const b of pending) {
        if (b.parent_id && ids.has(b.parent_id) && !inserted.has(b.parent_id)) { next.push(b); continue; }
        await c.q(`INSERT INTO blocks (id, page_id, parent_id, type, content, position, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$7)
                   ON CONFLICT (id) DO UPDATE SET page_id=EXCLUDED.page_id, parent_id=EXCLUDED.parent_id, type=EXCLUDED.type, content=EXCLUDED.content, position=EXCLUDED.position`,
          [b.id, v.page_id, b.parent_id && ids.has(b.parent_id) ? b.parent_id : null, b.type, b.content, b.position, userId]);
        inserted.add(b.id);
      }
      pending = next;
    }
    await refreshSearch(v.page_id, c);
    return v.page_id;
  });
}
async function pruneVersions() {
  const days = +(process.env.VERSION_RETENTION_DAYS || 0);
  if (days > 0) await db.q("DELETE FROM page_versions WHERE created_at < now() - ($1 || ' days')::interval", [String(days)]);
}

// ───────────────── Inserción de árboles de bloques (plantillas, importación, botones) ─────────────────
/** tree: [{type, content, children:[...]}] */
async function insertBlockTree(c, pageId, parentId, tree, userId, startPos) {
  let pos = startPos != null ? startPos : ((await c.one('SELECT COALESCE(MAX(position),0) AS m FROM blocks WHERE page_id=$1 AND parent_id IS NOT DISTINCT FROM $2', [pageId, parentId])).m + 1);
  const out = [];
  for (const node of tree || []) {
    const type = BLOCK_TYPES.includes(node.type) ? node.type : 'paragraph';
    const b = await c.one('INSERT INTO blocks (page_id, parent_id, type, content, position, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$6) RETURNING id, page_id, parent_id, type, content, position',
      [pageId, parentId, type, cleanContent(type, node.content), pos, userId]);
    out.push(b);
    pos += 1;
    if (node.children && node.children.length) out.push(...(await insertBlockTree(c, pageId, b.id, node.children, userId, 1)));
  }
  return out;
}
/** Convierte bloques planos en árbol (para plantillas / duplicados / exportación) */
function toTree(blocks, parentId = null) {
  return blocks.filter((b) => (b.parent_id || null) === parentId).sort((a, b) => a.position - b.position)
    .map((b) => ({ id: b.id, type: b.type, content: b.content, children: toTree(blocks, b.id) }));
}

// ───────────────── Bases de datos ─────────────────
const COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];
function defaultSchema() {
  return { props: { title: { id: 'title', name: 'Nombre', type: 'title' } }, order: ['title'], counter: 0 };
}
function normalizeProp(p) {
  const out = { id: p.id || shortId(), name: String(p.name || 'Propiedad').slice(0, 100), type: p.type };
  const keep = ['options', 'format', 'relation', 'rollup', 'formula', 'prefix', 'ai', 'date_format', 'is_parent', 'is_blocking', 'hidden'];
  keep.forEach((k) => { if (p[k] !== undefined) out[k] = p[k]; });
  if (['select', 'multi_select', 'status'].includes(out.type)) {
    let opts = out.options;
    if (!Array.isArray(opts) || !opts.length) {
      opts = out.type === 'status'
        ? [{ name: 'Sin empezar', group: 'todo', color: 'gray' }, { name: 'En curso', group: 'in_progress', color: 'blue' }, { name: 'Completado', group: 'done', color: 'green' }]
        : [];
    }
    out.options = opts.map((o, i) => ({ id: o.id || shortId(), name: String(o.name).slice(0, 100), color: o.color || COLORS[i % COLORS.length], ...(out.type === 'status' ? { group: ['todo', 'in_progress', 'done'].includes(o.group) ? o.group : 'todo' } : {}) }));
  }
  return out;
}

async function createPage(c, { workspace_id, parent_id = null, teamspace_id = null, database_id = null, title = '', icon = null, cover = null, props = {}, is_database = false, is_inline = false, is_private = false, schema = null, userId, position = null, template = null }) {
  if (position == null) {
    const m = await c.one('SELECT COALESCE(MAX(position),0)+1 AS p FROM pages WHERE workspace_id=$1 AND parent_id IS NOT DISTINCT FROM $2 AND database_id IS NOT DISTINCT FROM $3', [workspace_id, parent_id, database_id]);
    position = m.p;
  }
  let finalProps = Object.assign({}, props);
  let tpl = template;
  if (database_id) {
    const dbp = await c.one('SELECT db_schema FROM pages WHERE id=$1 FOR UPDATE', [database_id]);
    if (!dbp) throw new HttpError(404, 'Base de datos no encontrada');
    const sch = dbp.db_schema || defaultSchema();
    sch.counter = (sch.counter || 0) + 1;
    finalProps.__uid = sch.counter;
    await c.q('UPDATE pages SET db_schema=$2 WHERE id=$1', [database_id, sch]);
    if (!tpl) tpl = await c.one('SELECT * FROM db_templates WHERE database_id=$1 AND is_default ORDER BY created_at LIMIT 1', [database_id]);
    if (tpl) {
      finalProps = Object.assign({}, resolveTemplateProps(tpl.props || {}, userId), finalProps);
      if (!title && tpl.title) title = tpl.title.replace('{{fecha}}', new Date().toLocaleDateString('es-ES'));
      if (!icon && tpl.icon) icon = tpl.icon;
    }
    teamspace_id = null;
  }
  const p = await c.one(`INSERT INTO pages (workspace_id, parent_id, teamspace_id, database_id, title, icon, cover, props, is_database, is_inline, is_private, db_schema, position, created_by, updated_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14) RETURNING ${PAGE_COLS}`,
  [workspace_id, parent_id, teamspace_id, database_id, String(title).slice(0, 500), icon, cover, finalProps, is_database, is_inline, is_private, is_database ? (schema || defaultSchema()) : null, position, userId]);
  if (is_database) {
    await c.q("INSERT INTO views (database_id, name, type, config, position) VALUES ($1,'Tabla','table',$2,1)", [p.id, { visible: ['title'], widths: {} }]);
  }
  if (tpl && tpl.blocks && tpl.blocks.length) await insertBlockTree(c, p.id, null, tpl.blocks, userId);
  if (database_id) await syncReverseRelations(c, database_id, p.id, {}, finalProps);
  return p;
}
function resolveTemplateProps(props, userId) {
  const out = {};
  const today = require('./tz').todayStr();
  for (const [k, v] of Object.entries(props)) {
    if (v === '@me') out[k] = [userId];
    else if (v && v.start === '@today') out[k] = Object.assign({}, v, { start: today });
    else out[k] = v;
  }
  return out;
}

/** Carga filas de una BD (sin borradas) */
async function dbRows(dbId, c = db) {
  return c.many('SELECT id, title, icon, cover, cover_pos, props, position, created_by, created_at, updated_by, updated_at FROM pages WHERE database_id=$1 AND deleted_at IS NULL ORDER BY position', [dbId]);
}
/** Grafo de BDs alcanzables por relaciones (para fórmulas/rollups) */
async function loadDbGraph(rootId, c = db) {
  const graph = new Map();
  const queue = [rootId];
  while (queue.length && graph.size < 12) {
    const id = queue.shift();
    if (graph.has(id)) continue;
    const p = await c.one('SELECT id, title, db_schema FROM pages WHERE id=$1 AND is_database', [id]);
    if (!p) continue;
    const schema = p.db_schema || defaultSchema();
    graph.set(id, { id, title: p.title, schema, rows: await dbRows(id, c) });
    Object.values(schema.props || {}).forEach((pr) => { if (pr.type === 'relation' && pr.relation && pr.relation.database_id && !graph.has(pr.relation.database_id)) queue.push(pr.relation.database_id); });
  }
  return graph;
}
async function usersMap(wsId, c = db) {
  const rows = await c.many('SELECT u.id, u.name, u.email, u.color FROM users u JOIN workspace_members m ON m.user_id=u.id WHERE m.workspace_id=$1', [wsId]);
  return Object.fromEntries(rows.map((u) => [u.id, u]));
}
/** Filas + valores calculados */
async function computedDb(dbId, wsId, c = db) {
  const graph = await loadDbGraph(dbId, c);
  const d = graph.get(dbId);
  if (!d) throw new HttpError(404, 'Base de datos no encontrada');
  const users = await usersMap(wsId, c);
  const engine = new Core.Engine({ getDb: (id) => graph.get(id), users });
  const computed = engine.computeAll(dbId);
  // Títulos de páginas relacionadas para mostrar chips
  const relTitles = {};
  for (const [id, g] of graph) if (id !== dbId) g.rows.forEach((r) => { relTitles[r.id] = { title: r.title, icon: r.icon, db: id }; });
  d.rows.forEach((r) => { relTitles[r.id] = { title: r.title, icon: r.icon, db: dbId }; });
  return { schema: d.schema, rows: d.rows, computed, relTitles, users, engine, graph };
}

/**
 * Relaciones bidireccionales: cuando una fila de dbId cambia su relación P (con prop espejo Q en la BD destino),
 * se añade/quita la fila en Q de las filas destino.
 */
async function syncReverseRelations(c, dbId, rowId, before, after) {
  const d = await c.one('SELECT db_schema FROM pages WHERE id=$1', [dbId]);
  if (!d || !d.db_schema) return;
  for (const p of Object.values(d.db_schema.props)) {
    if (p.type !== 'relation' || !p.relation || !p.relation.synced_prop) continue;
    if (!(p.id in after)) continue;
    const prev = new Set(before[p.id] || []), next = new Set(after[p.id] || []);
    const added = [...next].filter((x) => !prev.has(x)), removed = [...prev].filter((x) => !next.has(x));
    const q = p.relation.synced_prop;
    for (const t of added) await c.q(`UPDATE pages SET props = jsonb_set(props, ARRAY[$2::text], COALESCE(props->$2,'[]'::jsonb) || to_jsonb($3::text)) WHERE id=$1 AND NOT COALESCE(props->$2,'[]'::jsonb) ? $3`, [t, q, rowId]);
    for (const t of removed) await c.q(`UPDATE pages SET props = jsonb_set(props, ARRAY[$2::text], COALESCE((SELECT jsonb_agg(x) FROM jsonb_array_elements(props->$2) x WHERE x <> to_jsonb($3::text)),'[]'::jsonb)) WHERE id=$1`, [t, q, rowId]);
  }
}

/** Sanea valores de propiedades según el esquema */
function cleanProps(schema, input) {
  const out = {};
  for (const [k, v] of Object.entries(input || {})) {
    const p = schema.props[k];
    if (!p || Core.COMPUTED_TYPES.includes(p.type) || p.type === 'title' || p.type === 'unique_id') continue;
    if (v == null || v === '') { out[k] = null; continue; }
    switch (p.type) {
      case 'number': out[k] = isNaN(+v) ? null : +v; break;
      case 'checkbox': out[k] = !!v; break;
      case 'select': case 'status': out[k] = (p.options || []).some((o) => o.id === v) ? v : ((p.options || []).find((o) => o.name === v) || {}).id || null; break;
      case 'multi_select': out[k] = (Array.isArray(v) ? v : [v]).map((x) => ((p.options || []).find((o) => o.id === x || o.name === x) || {}).id).filter(Boolean); break;
      case 'person': case 'relation': out[k] = (Array.isArray(v) ? v : [v]).filter((x) => typeof x === 'string').slice(0, 500); break;
      case 'date': out[k] = typeof v === 'object' && v.start ? { start: String(v.start), end: v.end ? String(v.end) : null, reminder: v.reminder || null } : (typeof v === 'string' ? { start: v, end: null } : null); break;
      case 'files': out[k] = (Array.isArray(v) ? v : []).map((f) => ({ name: String(f.name || ''), url: String(f.url || '') })).filter((f) => /^(https?:|\/uploads\/)/.test(f.url)); break;
      default: out[k] = String(v).slice(0, 20000);
    }
  }
  return out;
}

/** Actualiza propiedades de una fila dentro de una transacción. Devuelve {before, after, changed} */
async function setRowProps(c, rowId, changes, userId, opts = {}) {
  const row = await c.one('SELECT id, database_id, title, props FROM pages WHERE id=$1 FOR UPDATE', [rowId]);
  if (!row || !row.database_id) throw new HttpError(400, 'No es una fila de base de datos');
  const d = await c.one('SELECT db_schema FROM pages WHERE id=$1', [row.database_id]);
  const clean = cleanProps(d.db_schema, changes);
  const before = row.props || {};
  const after = Object.assign({}, before, clean);
  const changed = Object.keys(clean).filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(clean[k] ?? null));
  if (!changed.length && !opts.title) return { before, after, changed, row, schema: d.db_schema };
  await c.q('UPDATE pages SET props=$2, updated_by=$3, updated_at=now() WHERE id=$1', [rowId, after, userId]);
  await syncReverseRelations(c, row.database_id, rowId, before, clean);
  // Recordatorios de propiedades de fecha
  for (const k of changed) {
    const p = d.db_schema.props[k];
    if (p.type === 'date') {
      const v = clean[k];
      if (v && v.reminder) {
        const at = reminderTime(v.start, v.reminder);
        if (at) await c.q(`INSERT INTO reminders (user_id, page_id, source, remind_at, message) VALUES ($1,$2,$3,$4,$5)
                         ON CONFLICT (page_id, source, user_id) DO UPDATE SET remind_at=EXCLUDED.remind_at, sent=false, message=EXCLUDED.message`, [userId, rowId, 'prop:' + k, at, `Recordatorio: «${row.title || 'Sin título'}» (${p.name})`]);
      } else await c.q('DELETE FROM reminders WHERE page_id=$1 AND source=$2', [rowId, 'prop:' + k]);
    }
  }
  return { before, after, changed, row, schema: d.db_schema };
}
/** reminder: "at" | "5m" | "1h" | "1d" | "2d" | "1w" (antes de la fecha) */
function reminderTime(start, reminder) {
  const d = Core.parseDateValue(start);
  if (!d) return null;
  if (!d._time) d.setHours(9, 0, 0, 0);
  const m = /^(\d+)([mhdw])$/.exec(reminder);
  if (m) d.setTime(d.getTime() - (+m[1]) * { m: 6e4, h: 36e5, d: 864e5, w: 6048e5 }[m[2]]);
  return d;
}

/** Duplica una página (con bloques y subpáginas) */
async function duplicatePage(c, pageId, userId, targetParent, depth = 0) {
  const src = await getPage(pageId, c);
  const copy = await createPage(c, {
    workspace_id: src.workspace_id, parent_id: targetParent !== undefined ? targetParent : src.parent_id, teamspace_id: src.teamspace_id, database_id: src.database_id,
    title: depth === 0 ? (src.title || 'Sin título') + ' (copia)' : src.title, icon: src.icon, cover: src.cover, props: src.props, is_database: src.is_database,
    is_inline: src.is_inline, is_private: src.is_private, schema: src.db_schema, userId,
  });
  if (src.cover_pos != null) await c.q('UPDATE pages SET cover_pos=$2 WHERE id=$1', [copy.id, src.cover_pos]);
  if (src.font || src.title_font) { await c.q('UPDATE pages SET font=$2, title_font=$3 WHERE id=$1', [copy.id, src.font, src.title_font]); copy.font = src.font; copy.title_font = src.title_font; }
  const blocks = await getBlocks(pageId, c);
  await insertBlockTree(c, copy.id, null, toTree(blocks), userId);
  if (src.is_database) {
    await c.q('DELETE FROM views WHERE database_id=$1', [copy.id]);
    await c.q('INSERT INTO views (database_id, name, type, config, position) SELECT $2, name, type, config, position FROM views WHERE database_id=$1', [pageId, copy.id]);
    for (const r of await dbRows(pageId, c)) {
      await c.q('INSERT INTO pages (workspace_id, database_id, title, icon, props, position, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$7)', [src.workspace_id, copy.id, r.title, r.icon, r.props, r.position, userId]);
    }
  }
  if (depth < 10) {
    const kids = await c.many('SELECT id FROM pages WHERE parent_id=$1 AND deleted_at IS NULL', [pageId]);
    for (const k of kids) await duplicatePage(c, k.id, userId, copy.id, depth + 1);
  }
  await refreshSearch(copy.id, c);
  return copy;
}

module.exports = {
  TEXT_TYPES, BLOCK_TYPES, cleanContent, getPage, getBlocks, blockSubtree, refreshSearch, snapshot, maybeSnapshot, restoreVersion, pruneVersions,
  insertBlockTree, toTree, defaultSchema, normalizeProp, createPage, dbRows, loadDbGraph, usersMap, computedDb, syncReverseRelations, cleanProps,
  setRowProps, reminderTime, duplicatePage, PAGE_COLS, COLORS, rid,
};
