'use strict';
const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');
const multer = require('multer');
const archiver = require('archiver');
const Papa = require('papaparse');
const db = require('../db');
const P = require('../lib/pages');
const R = require('../lib/render');
const I = require('../lib/importers');
const N = require('../lib/notion');
const Core = require('../../shared/core');
const Icons = require('../../shared/icons');
const rt = require('../lib/realtime');
const { requirePage, requireMember, visiblePages } = require('../lib/perms');
const { HttpError, ah, esc, rid, safeFetch, slugify, stripTags } = require('../lib/util');

const r = express.Router();

// ───────── Buscador de portadas (Unsplash si hay clave; si no, Openverse + Wikimedia Commons, sin clave) ─────────
const coverCache = new Map();
r.get('/covers/search', ah(async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  const page = Math.max(1, Math.min(20, parseInt(req.query.page, 10) || 1));
  if (!q) return res.json({ results: [] });
  const key = q.toLowerCase() + '|' + page;
  const hit = coverCache.get(key);
  if (hit && Date.now() - hit.t < 30 * 60e3) return res.json(hit.v);
  const results = [];
  const UNSPLASH = process.env.UNSPLASH_ACCESS_KEY;
  if (UNSPLASH) {
    try {
      const u = await safeFetch(`https://api.unsplash.com/search/photos?query=${encodeURIComponent(q)}&page=${page}&per_page=24&orientation=landscape&client_id=${UNSPLASH}`);
      if (u.ok) for (const p of JSON.parse(u.text).results || []) results.push({ thumb: p.urls.small, full: p.urls.regular, credit: p.user && p.user.name, link: p.links && p.links.html, source: 'Unsplash', track: p.links && p.links.download_location });
    } catch { /* sigue con las fuentes libres */ }
  }
  if (!results.length) {
    const [ov, wm] = await Promise.all([
      safeFetch(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page=${page}&page_size=20&aspect_ratio=wide&mature=false`, { maxBytes: 4e6 }).catch(() => null),
      safeFetch(`https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrsearch=${encodeURIComponent(q + ' filetype:bitmap')}&gsrnamespace=6&gsrlimit=12&gsroffset=${(page - 1) * 12}&prop=imageinfo&iiprop=url|size|extmetadata&iiurlwidth=1600`, { maxBytes: 4e6 }).catch(() => null),
    ]);
    try { for (const p of JSON.parse(ov.text).results || []) if (p.url && (!p.width || p.width >= 800)) results.push({ thumb: p.thumbnail || p.url, full: p.url, credit: p.creator, link: p.foreign_landing_url, source: 'Openverse · ' + (p.license || '').toUpperCase() }); } catch { /* */ }
    try {
      const pages = Object.values((JSON.parse(wm.text).query || {}).pages || {}).sort((a, b) => a.index - b.index);
      for (const p of pages) { const ii = (p.imageinfo || [])[0]; if (!ii || !ii.thumburl || ii.width < ii.height) continue; const md = ii.extmetadata || {}; results.push({ thumb: ii.thumburl.replace(/\/\d+px-/, '/400px-'), full: ii.thumburl, credit: stripTags((md.Artist && md.Artist.value) || ''), link: ii.descriptionurl, source: 'Wikimedia Commons' }); }
    } catch { /* */ }
  }
  const v = { results, source: UNSPLASH && results[0] && results[0].source === 'Unsplash' ? 'unsplash' : 'libre' };
  coverCache.set(key, { t: Date.now(), v }); if (coverCache.size > 300) coverCache.delete(coverCache.keys().next().value);
  res.json(v);
}));
// Guarda en el servidor la imagen elegida (no depende de que el enlace original siga existiendo)
r.post('/covers/save', ah(async (req, res) => {
  const url = String((req.body || {}).url || '');
  if (!/^https:\/\//.test(url)) throw new HttpError(400, 'URL no válida');
  const resp = await safeFetch(url, { raw: true, timeout: 20000 });
  const type = (resp.headers.get('content-type') || '').split(';')[0];
  if (!resp.ok || !/^image\/(jpeg|png|webp|gif|avif)$/.test(type)) throw new HttpError(400, 'No se pudo descargar la imagen');
  const buf = Buffer.from(await resp.arrayBuffer());
  if (buf.length > 15e6) throw new HttpError(400, 'Imagen demasiado grande');
  const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/avif': '.avif' }[type];
  const saved = await db.tx((c) => I.saveUpload(c, 'portada' + ext, buf, req.user.id));
  const track = String((req.body || {}).track || '');
  if (track.startsWith('https://api.unsplash.com/') && process.env.UNSPLASH_ACCESS_KEY) safeFetch(track + (track.includes('?') ? '&' : '?') + 'client_id=' + process.env.UNSPLASH_ACCESS_KEY).catch(() => {}); // requisito de la API de Unsplash
  res.json({ url: saved });
}));
const UPLOAD_DIR = process.env.UPLOAD_DIR || '/data/uploads';
const upload = multer({ dest: os.tmpdir(), limits: { fileSize: +(process.env.MAX_IMPORT_MB || 4096) * 1024 * 1024 } });

// ───────── Trabajos de importación (progreso consultable) ─────────
const jobs = new Map();
function newJob(userId, label) {
  const id = rid(8);
  const job = { id, userId, label, status: 'running', log: [], result: null, error: null, started: Date.now() };
  jobs.set(id, job);
  setTimeout(() => jobs.delete(id), 6 * 3600 * 1000);
  return job;
}
const logTo = (job) => (msg) => { job.log.push(msg); if (job.log.length > 300) job.log.splice(0, job.log.length - 300); rt.emitUser(job.userId, { type: 'import-progress', job: { id: job.id, status: job.status, last: msg } }); };
r.get('/import/jobs/:id', (req, res) => {
  const j = jobs.get(req.params.id);
  if (!j || j.userId !== req.user.id) return res.status(404).json({ error: 'Trabajo no encontrado' });
  res.json(j);
});

async function importTarget(req) {
  const { workspace_id, parent_id } = req.body || {};
  if (parent_id) { const { page } = await requirePage(req, parent_id, 'edit'); return { workspace_id: page.workspace_id, parent_id }; }
  const role = await requireMember(req, workspace_id);
  if (role === 'guest') throw new HttpError(403, 'Los invitados no pueden importar');
  return { workspace_id, parent_id: null };
}

r.post('/import', upload.single('file'), ah(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Falta el archivo');
  const target = await importTarget(req);
  const job = newJob(req.user.id, req.file.originalname);
  res.json({ job: job.id });
  const log = logTo(job);
  log('Procesando ' + req.file.originalname);
  I.importFile(Object.assign({ file: req.file, userId: req.user.id, log }, target))
    .then((out) => { job.status = 'done'; job.result = { page_id: out.page.id, title: out.page.title, count: out.count }; log('Listo'); rt.emit('ws:' + target.workspace_id, { type: 'tree-changed' }); })
    .catch((e) => { job.status = 'error'; job.error = e.message; log('Error: ' + e.message); console.error('[import]', e); });
}));

r.post('/import/notion-api', ah(async (req, res) => {
  const token = String((req.body || {}).token || '').trim();
  if (!/^(secret_|ntn_)\w+/.test(token)) throw new HttpError(400, 'El token de Notion debe empezar por "ntn_" o "secret_"');
  const target = await importTarget(req);
  const job = newJob(req.user.id, 'Notion (API)');
  res.json({ job: job.id });
  const log = logTo(job);
  N.importFromNotion(Object.assign({ token, userId: req.user.id, progress: log }, target))
    .then((out) => { job.status = 'done'; job.result = { page_id: out.root.id, title: out.root.title, pages: out.pages, databases: out.databases, rows: out.rows, files: out.files }; rt.emit('ws:' + target.workspace_id, { type: 'tree-changed' }); })
    .catch((e) => { job.status = 'error'; job.error = e.message; log('Error: ' + e.message); console.error('[notion]', e.message); });
}));

// ───────── Exportación ─────────
function fileSafe(s) { return String(s || 'Sin título').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 80).trim() || 'Sin título'; }
const EXPORT_CSS = `body{font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;max-width:860px;margin:40px auto;padding:0 20px;color:#1f1f1e;line-height:1.6}
h1.title{font-size:2.4em;margin:.2em 0}.icon{font-size:3em}.icon svg{width:1em;height:1em}img,video{max-width:100%;border-radius:6px}.callout{display:flex;gap:10px;padding:14px;border-radius:6px;background:#f1f1ef}
blockquote{border-left:3px solid #ccc;margin:0;padding-left:14px}pre{background:#f6f6f4;padding:14px;border-radius:6px;overflow:auto}code{font-family:ui-monospace,Menlo,monospace;font-size:.9em}
.columns{display:flex;gap:24px}.column{flex:1;min-width:0}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top}
.todo-list{list-style:none;padding-left:4px}.done{text-decoration:line-through;color:#888}.bookmark{display:flex;justify-content:space-between;border:1px solid #ddd;border-radius:6px;padding:12px;text-decoration:none;color:inherit}
.bookmark img{max-width:180px;max-height:100px;object-fit:cover}.toc a{display:block}.toc-2{padding-left:16px}.toc-3{padding-left:32px}.embed iframe{width:100%;height:420px;border:0}
.props td:first-child{color:#777;width:180px}.mention{color:#2a78d6}@media print{body{margin:0}}`;

async function pageExportData(pageId) {
  const page = await P.getPage(pageId);
  const blocks = await P.getBlocks(pageId);
  const tree = P.toTree(blocks);
  const synced = {};
  for (const b of blocks.filter((x) => x.type === 'synced' && x.content.source)) synced[b.content.source] = P.toTree(await P.blockSubtree(b.content.source), b.content.source);
  const refIds = blocks.filter((x) => ['page', 'database', 'linked_view'].includes(x.type)).map((x) => x.content.page_id || x.content.database_id).filter(Boolean);
  const refs = Object.fromEntries((refIds.length ? await db.many('SELECT id, title, icon FROM pages WHERE id = ANY($1)', [refIds]) : []).map((x) => [x.id, x]));
  return { page, tree, synced, refs };
}
function propsTable(page, schema, computed, relTitles, users) {
  if (!schema) return [];
  return schema.order.filter((pid) => pid !== 'title' && schema.props[pid]).map((pid) => {
    const p = schema.props[pid];
    return [p.name, displayProp(p, page.props[pid], computed && computed[pid], relTitles, users)];
  }).filter((x) => x[1] !== '');
}
function displayProp(p, v, comp, relTitles = {}, users = {}) {
  if (Core.COMPUTED_TYPES.includes(p.type) || p.type === 'unique_id') return Core.display(comp);
  if (v == null || v === '') return '';
  switch (p.type) {
    case 'select': case 'status': return ((p.options || []).find((o) => o.id === v) || {}).name || '';
    case 'multi_select': return (v || []).map((id) => ((p.options || []).find((o) => o.id === id) || {}).name).filter(Boolean).join(', ');
    case 'checkbox': return v ? 'Sí' : 'No';
    case 'date': return v.start + (v.end ? ' → ' + v.end : '');
    case 'person': return (v || []).map((id) => (users[id] || {}).name || '').join(', ');
    case 'relation': return (v || []).map((id) => (relTitles[id] || {}).title || '').join(', ');
    case 'files': return (v || []).map((f) => f.name || f.url).join(', ');
    case 'number': return String(v);
    default: return String(v);
  }
}
async function rowContext(page) {
  if (!page.database_id) return null;
  const comp = await P.computedDb(page.database_id, page.workspace_id);
  return { schema: comp.schema, computed: comp.computed[page.id], relTitles: comp.relTitles, users: comp.users };
}
async function pageToMd(pageId, linkFor) {
  const { page, tree, refs } = await pageExportData(pageId);
  const rc = await rowContext(page);
  const props = rc ? propsTable(page, rc.schema, rc.computed, rc.relTitles, rc.users).map(([k, v]) => `${k}: ${v}`).join('\n') + '\n\n' : '';
  return `# ${Icons.plain(page.icon) ? Icons.plain(page.icon) + ' ' : ''}${page.title || 'Sin título'}\n\n${props}${R.blocksToMd(tree, { refs, linkFor })}`;
}
async function pageToHtml(pageId, linkFor, print) {
  const { page, tree, synced, refs } = await pageExportData(pageId);
  const rc = await rowContext(page);
  const props = rc ? `<table class="props">${propsTable(page, rc.schema, rc.computed, rc.relTitles, rc.users).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>` : '';
  const body = R.blocksToHtml(tree, { refs, synced, linkFor });
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(page.title || 'Sin título')}</title>
<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.16.9/katex.min.css"><link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/github.min.css"><style>${EXPORT_CSS}${R.fontRulesCss(R.fontsUsed(tree))}${page.font && require('../../shared/fonts').get(page.font) ? `body{font-family:${require('../../shared/fonts').get(page.font).stack}}` : ''}</style></head>
<body>${page.icon && !/^(https?:|\/)/.test(page.icon) ? `<div class="icon">${Icons.html(page.icon)}</div>` : ''}<h1 class="title">${esc(page.title || 'Sin título')}</h1>${props}${body}${print ? '<script>window.onload=()=>setTimeout(()=>window.print(),300)</script>' : ''}</body></html>`;
}
async function dbToCsv(dbId) {
  const d = await db.one('SELECT workspace_id FROM pages WHERE id=$1', [dbId]);
  const comp = await P.computedDb(dbId, d.workspace_id);
  const cols = comp.schema.order.filter((x) => comp.schema.props[x]);
  const data = Core.sortRows(comp.rows, [], comp.schema, comp.computed).map((row) => cols.map((pid) => (pid === 'title' ? row.title : displayProp(comp.schema.props[pid], row.props[pid], comp.computed[row.id] && comp.computed[row.id][pid], comp.relTitles, comp.users))));
  return '﻿' + Papa.unparse({ fields: cols.map((pid) => comp.schema.props[pid].name), data });
}

r.get('/pages/:id/export', ah(async (req, res) => {
  const { page } = await requirePage(req, req.params.id, 'view');
  const fmt = req.query.format || 'md';
  const name = fileSafe((await P.getPage(page.id)).title);
  const linkFor = (id) => '/p/' + id;
  if (fmt === 'csv') {
    if (!page.is_database) throw new HttpError(400, 'Solo las bases de datos se exportan a CSV');
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}.csv`);
    return res.send(await dbToCsv(page.id));
  }
  if (fmt === 'html' || fmt === 'pdf') {
    const html = await pageToHtml(page.id, linkFor, fmt === 'pdf');
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (fmt === 'html') res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}.html`);
    return res.send(html);
  }
  res.setHeader('content-type', 'text/markdown; charset=utf-8');
  res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}.md`);
  res.send(await pageToMd(page.id, linkFor));
}));

/** Exportación completa del workspace (o de un árbol) a ZIP manteniendo la estructura de carpetas */
r.get('/workspaces/:ws/export', ah(async (req, res) => {
  await requireMember(req, req.params.ws);
  const fmt = req.query.format === 'html' ? 'html' : 'md';
  const all = await db.many('SELECT id, parent_id, database_id, teamspace_id, is_private, created_by, title, is_database FROM pages WHERE workspace_id=$1 AND deleted_at IS NULL', [req.params.ws]);
  const vis = await visiblePages(req.user.id, req.params.ws, all);
  const visIds = new Set(vis.map((x) => x.id));
  const rootId = req.query.root || null;
  const byParent = new Map();
  vis.forEach((p) => { const k = p.database_id || p.parent_id || null; if (!byParent.has(k)) byParent.set(k, []); byParent.get(k).push(p); });
  // Nombres de archivo únicos y rutas relativas para enlaces
  const pathOf = new Map();
  function assign(parentKey, dir) {
    const used = new Set();
    for (const p of byParent.get(parentKey) || []) {
      let base = fileSafe(p.title), i = 1; while (used.has(base.toLowerCase())) base = fileSafe(p.title) + ' (' + ++i + ')';
      used.add(base.toLowerCase());
      pathOf.set(p.id, { dir, base });
      assign(p.id, dir ? dir + '/' + base : base);
    }
  }
  if (rootId) { if (!visIds.has(rootId)) throw new HttpError(403, 'Sin acceso'); const rp = vis.find((x) => x.id === rootId); pathOf.set(rp.id, { dir: '', base: fileSafe(rp.title) }); assign(rp.id, fileSafe(rp.title)); }
  else assign(null, '');
  res.setHeader('content-type', 'application/zip');
  res.setHeader('content-disposition', `attachment; filename="bloques-export-${new Date().toISOString().slice(0, 10)}.zip"`);
  const zip = archiver('zip', { zlib: { level: 6 } });
  zip.on('error', (e) => { console.error('[export]', e); res.destroy(e); });
  zip.pipe(res);
  const uploads = new Set();
  const ext = fmt === 'html' ? '.html' : '.md';
  for (const [id, loc] of pathOf) {
    const p = vis.find((x) => x.id === id);
    const depth = loc.dir ? loc.dir.split('/').length : 0;
    const up = '../'.repeat(depth);
    const linkFor = (target) => { const t = pathOf.get(target); return t ? encodeURI(up + (t.dir ? t.dir + '/' : '') + t.base + ext) : '#'; };
    let content = fmt === 'html' ? await pageToHtml(id, linkFor) : await pageToMd(id, linkFor);
    content = content.replace(/\/uploads\/([0-9a-f-]{36})\/([^"')\s]+)/g, (m, uid2, nm) => { uploads.add(uid2); return encodeURI(up) + '_archivos/' + uid2 + '_' + nm; });
    zip.append(content, { name: (loc.dir ? loc.dir + '/' : '') + loc.base + ext });
    if (p.is_database) zip.append(await dbToCsv(id), { name: (loc.dir ? loc.dir + '/' : '') + loc.base + '.csv' });
  }
  for (const u of uploads) {
    const row = await db.one('SELECT filename FROM uploads WHERE id=$1', [u]);
    const f = path.join(UPLOAD_DIR, u);
    if (row && fs.existsSync(f)) zip.file(f, { name: '_archivos/' + u + '_' + encodeURIComponent(row.filename) });
  }
  await zip.finalize();
}));

/** Conversión para pegar contenido / respuestas de IA: Markdown o HTML → árbol de bloques */
r.post('/convert', ah(async (req, res) => {
  const { markdown, html } = req.body || {};
  const strip = (nodes) => nodes.map((b) => { const c = Object.assign({}, b.content); delete c._local; return { type: b.type, content: c, children: strip(b.children || []) }; });
  if (html) return res.json({ blocks: strip(R.htmlToBlocks(String(html).slice(0, 2000000))) });
  res.json({ blocks: strip(R.mdToBlocks(String(markdown || '').slice(0, 2000000))) });
}));

// ───────── Web Clipper / captura rápida ─────────
r.post('/clip', ah(async (req, res) => {
  const { url, title, selection, note, database_id, parent_id, workspace_id, full_page } = req.body || {};
  let target;
  if (database_id) target = { ...(await requirePage(req, database_id, 'edit')), kind: 'db' };
  else if (parent_id) target = { ...(await requirePage(req, parent_id, 'edit')), kind: 'page' };
  else { await requireMember(req, workspace_id); target = { page: { workspace_id }, kind: 'root' }; }
  const blocks = [];
  if (note) blocks.push({ type: 'callout', content: { icon: 'i:pen:yellow', color: 'yellow', text: esc(note).replace(/\n/g, '<br>') } });
  let pageTitle = title;
  if (url && /^https?:/.test(url)) {
    let meta = {};
    try { meta = await require('./pages').unfurl(url); } catch { /* sin metadatos */ }
    pageTitle = pageTitle || meta.title || url;
    blocks.push({ type: 'bookmark', content: { url, meta } });
    if (selection) blocks.push({ type: 'quote', content: { text: esc(selection).replace(/\n/g, '<br>') } });
    else if (full_page !== false) {
      try {
        const page = await safeFetch(url, { maxBytes: 3 * 1024 * 1024 });
        const html = page.text.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<nav[\s\S]*?<\/nav>|<footer[\s\S]*?<\/footer>|<header[\s\S]*?<\/header>|<aside[\s\S]*?<\/aside>|<form[\s\S]*?<\/form>/gi, '');
        const main = (html.match(/<article[\s\S]*?<\/article>/i) || html.match(/<main[\s\S]*?<\/main>/i) || html.match(/<body[\s\S]*?<\/body>/i) || [html])[0];
        const content = R.htmlToBlocks(main).filter((b) => !(b.type === 'paragraph' && stripTags(b.content.text).trim().length < 2)).map((b) => {
          if (b.type === 'image' && b.content.url) { try { b.content.url = new URL(b.content.url, url).href; } catch { b.content.url = ''; } }
          delete b.content._local; return b;
        }).filter((b) => b.type !== 'image' || b.content.url).slice(0, 400);
        if (content.length) blocks.push({ type: 'divider', content: {} }, ...content);
      } catch (e) { blocks.push({ type: 'paragraph', content: { text: esc('(No se pudo descargar el contenido: ' + e.message + ')') } }); }
    }
  } else if (selection) blocks.push({ type: 'paragraph', content: { text: esc(selection).replace(/\n/g, '<br>') } });
  const created = await db.tx(async (c) => {
    const p = await P.createPage(c, { workspace_id: target.page.workspace_id, database_id: target.kind === 'db' ? target.page.id : null, parent_id: target.kind === 'page' ? target.page.id : null, title: String(pageTitle || 'Nota rápida').slice(0, 300), icon: url ? 'i:bookmark:blue' : 'i:pen:yellow', userId: req.user.id });
    if (target.kind === 'db') {
      const s = (await c.one('SELECT db_schema FROM pages WHERE id=$1', [target.page.id])).db_schema;
      const urlProp = Object.values(s.props).find((x) => x.type === 'url');
      if (urlProp && url) await P.setRowProps(c, p.id, { [urlProp.id]: url }, req.user.id);
    }
    await P.insertBlockTree(c, p.id, null, blocks, req.user.id);
    await P.refreshSearch(p.id, c);
    return p;
  });
  if (target.kind === 'db') rt.emit('db:' + target.page.id, { type: 'rows-changed', dbId: target.page.id });
  rt.emit('ws:' + target.page.workspace_id, { type: 'tree-changed' });
  res.json({ id: created.id, title: created.title, url: '/p/' + created.id });
}));

module.exports = r;
module.exports.pageToHtml = pageToHtml;
module.exports.displayProp = displayProp;
module.exports.EXPORT_CSS = EXPORT_CSS;
