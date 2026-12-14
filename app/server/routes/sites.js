'use strict';
/* Rutas públicas: sitios publicados, formularios, vistas compartidas, feed ICS, archivos */
const express = require('express');
const path = require('path');
const fs = require('fs');
const Tz = require('../lib/tz');
const db = require('../db');
const P = require('../lib/pages');
const R = require('../lib/render');
const Core = require('../../shared/core');
const rt = require('../lib/realtime');
const autos = require('../lib/automations');
const { requirePage, levelOf, visiblePages } = require('../lib/perms');
const { HttpError, ah, esc, isUuid, stripTags } = require('../lib/util');
const { EXPORT_CSS, displayProp } = require('./io');
const Icons = require('../../shared/icons');
const Fonts = require('../../shared/fonts');
const iconPre = (icon) => (icon ? Icons.html(icon) + ' ' : '');

const pub = express.Router();
const api = express.Router();
const UPLOAD_DIR = process.env.UPLOAD_DIR || '/data/uploads';
const BASE = process.env.PUBLIC_URL || '';

// ───────── Archivos subidos ─────────
pub.get('/uploads/:id/:name?', ah(async (req, res) => {
  if (!isUuid(req.params.id)) throw new HttpError(404, 'No encontrado');
  const row = await db.one('SELECT filename, mime FROM uploads WHERE id=$1', [req.params.id]);
  const file = path.join(UPLOAD_DIR, req.params.id);
  if (!row || !fs.existsSync(file)) throw new HttpError(404, 'No encontrado');
  res.setHeader('content-type', row.mime);
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('content-security-policy', "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'");
  res.setHeader('cache-control', 'private, max-age=31536000, immutable');
  const inline = /^(image|video|audio)\/|^application\/pdf$|^text\/plain$/.test(row.mime) && row.mime !== 'image/svg+xml';
  res.setHeader('content-disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.filename)}`);
  fs.createReadStream(file).pipe(res);
}));

// ───────── Sitios publicados ─────────
const SITE_CSS = EXPORT_CSS + `
body{max-width:none;margin:0;padding:0}.site-header{display:flex;align-items:center;gap:18px;padding:12px 24px;border-bottom:1px solid #eee;position:sticky;top:0;background:#fff;z-index:2}
.site-header a{color:#333;text-decoration:none}.icon svg{width:64px;height:64px}svg.ic{vertical-align:-.15em}.site-header .brand{font-weight:600}.site-header nav{display:flex;gap:14px;flex-wrap:wrap;font-size:.95em}
.wrap{max-width:860px;margin:0 auto;padding:24px 20px 80px}.cover{height:240px;background-size:cover;background-position:center}.crumbs{font-size:.85em;color:#777;margin-bottom:8px}.crumbs a{color:#777}
.subpages a{display:block;padding:6px 0}.dbtable{overflow:auto}.dbtable table{font-size:.92em}.made{color:#999;font-size:.8em;text-align:center;margin-top:60px}
@media (prefers-color-scheme: dark){body{background:#191919;color:#e6e6e3}.site-header{background:#191919;border-color:#333}.site-header a{color:#ddd}.callout{background:#252525}pre{background:#202020}td,th{border-color:#333}.bookmark{border-color:#333}}`;

async function siteRoot(slug) {
  return db.one('SELECT * FROM pages WHERE publish_slug=$1 AND published AND deleted_at IS NULL', [slug]);
}
async function inSite(root, pageId) {
  if (pageId === root.id) return true;
  if (root.publish_config && root.publish_config.include_subpages === false) return false;
  const chain = await require('../lib/perms').chainOf(pageId);
  return chain.some((p) => p.id === root.id) && !chain.some((p) => p.deleted_at);
}
async function renderDbHtml(dbId, viewId, root, link) {
  const d = await db.one('SELECT id, workspace_id, title, db_schema FROM pages WHERE id=$1 AND is_database AND deleted_at IS NULL', [dbId]);
  if (!d || !(await inSite(root, d.id))) return '';
  const comp = await P.computedDb(d.id, d.workspace_id);
  const view = viewId ? await db.one('SELECT * FROM views WHERE id=$1', [viewId]) : await db.one('SELECT * FROM views WHERE database_id=$1 ORDER BY position LIMIT 1', [d.id]);
  const cfg = (view && view.config) || {};
  const rows = Core.sortRows(comp.rows.filter((x) => Core.matchFilter(x, cfg.filter, comp.schema, comp.computed)), cfg.sorts, comp.schema, comp.computed);
  const cols = (cfg.visible && cfg.visible.length ? cfg.visible : comp.schema.order).filter((x) => comp.schema.props[x] && x !== 'title').slice(0, 8);
  return `<div class="dbtable"><h3>${esc(d.title)}</h3><table><tr><th>${esc(comp.schema.props.title.name)}</th>${cols.map((c) => `<th>${esc(comp.schema.props[c].name)}</th>`).join('')}</tr>
    ${rows.slice(0, 500).map((row) => `<tr><td><a href="${link(row.id)}">${row.icon && !/^(https?:|\/)/.test(row.icon) ? iconPre(row.icon) : ''}${esc(row.title || 'Sin título')}</a></td>${cols.map((c) => `<td>${esc(displayProp(comp.schema.props[c], row.props[c], comp.computed[row.id] && comp.computed[row.id][c], comp.relTitles, comp.users))}</td>`).join('')}</tr>`).join('')}</table></div>`;
}
async function renderSitePage(req, res, root, pageId, basePath) {
  if (!(await inSite(root, pageId))) throw new HttpError(404, 'Página no publicada');
  const page = await P.getPage(pageId);
  const cfg = root.publish_config || {};
  const link = (id) => (id === root.id ? basePath || '/' : `${basePath}/${id}`.replace(/\/\//g, '/'));
  const blocks = await P.getBlocks(page.id);
  const tree = P.toTree(blocks);
  const synced = {};
  for (const b of blocks.filter((x) => x.type === 'synced' && x.content.source)) synced[b.content.source] = P.toTree(await P.blockSubtree(b.content.source), b.content.source);
  const refIds = blocks.filter((x) => ['page', 'database'].includes(x.type)).map((x) => x.content.page_id).filter(isUuid);
  const refs = Object.fromEntries((refIds.length ? await db.many('SELECT id, title, icon FROM pages WHERE id = ANY($1)', [refIds]) : []).map((x) => [x.id, x]));
  const dbHtml = {};
  for (const b of blocks.filter((x) => x.type === 'database' || x.type === 'linked_view')) { const id = b.content.page_id || b.content.database_id; dbHtml[id + (b.content.view_id || '')] = await renderDbHtml(id, b.content.view_id, root, link); }
  let body = R.blocksToHtml(tree, { refs, synced, linkFor: (id) => link(id), renderDb: (id, vid) => dbHtml[id + (vid || '')] || '' });
  if (page.is_database) body = await renderDbHtml(page.id, null, root, link);
  let props = '';
  if (page.database_id) {
    const comp = await P.computedDb(page.database_id, page.workspace_id);
    props = `<table class="props">${comp.schema.order.filter((x) => x !== 'title' && comp.schema.props[x]).map((pid) => { const v = displayProp(comp.schema.props[pid], page.props[pid], comp.computed[page.id] && comp.computed[page.id][pid], comp.relTitles, comp.users); return v ? `<tr><td>${esc(comp.schema.props[pid].name)}</td><td>${esc(v)}</td></tr>` : ''; }).join('')}</table>`;
  }
  const subs = await db.many('SELECT id, title, icon FROM pages WHERE parent_id=$1 AND deleted_at IS NULL AND NOT is_inline ORDER BY position', [page.id]);
  const linked = new Set(refIds);
  const subHtml = subs.filter((s) => !linked.has(s.id)).map((s) => `<a href="${link(s.id)}">${Icons.html(s.icon || 'i:page')} ${esc(s.title || 'Sin título')}</a>`).join('');
  const chain = (await require('../lib/perms').chainOf(page.id)).reverse();
  const idx = chain.findIndex((x) => x.id === root.id);
  const crumbs = chain.slice(idx).map((x) => `<a href="${link(x.id)}">${esc(x.title || 'Sin título')}</a>`).join(' / ');
  const nav = (cfg.nav || []).map((n) => `<a href="${esc(isUuid(n.page_id) ? link(n.page_id) : n.url || '#')}">${esc(n.label || '')}</a>`).join('');
  const desc = cfg.seo_description || stripTags((blocks.find((b) => b.content.text) || { content: {} }).content.text || '').slice(0, 160);
  const title = page.id === root.id && cfg.seo_title ? cfg.seo_title : (page.title || 'Sin título') + (page.id !== root.id ? ' — ' + (cfg.site_title || root.title) : '');
  db.q('INSERT INTO site_views (page_id, path, referrer) VALUES ($1,$2,$3)', [root.id, req.originalUrl.slice(0, 300), (req.get('referer') || '').slice(0, 300)]).catch(() => {});
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.send(`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}">${cfg.indexable === false ? '<meta name="robots" content="noindex,nofollow">' : ''}
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">${page.cover ? `<meta property="og:image" content="${esc(page.cover)}">` : ''}
<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.16.9/katex.min.css"><link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/github.min.css">
${(() => { const f = Fonts.get(page.font || root.font); const used = R.fontsUsed(tree); const links = [...new Set([...(f ? [f.id] : []), ...(page.title_font && Fonts.get(page.title_font) ? [page.title_font] : []), ...used])].flatMap((id) => Fonts.cssUrls(id)).map((u) => `<link rel="stylesheet" href="${u}">`).join(''); return links + `<style>${f ? `body{font-family:${f.stack}}` : ''}${R.fontRulesCss(used)}</style>`; })()}<style>${SITE_CSS}</style></head><body>
<header class="site-header"><a class="brand" href="${link(root.id)}">${root.icon && !/^(https?:|\/)/.test(root.icon) ? iconPre(root.icon) : ''}${esc(cfg.site_title || root.title || 'Sitio')}</a><nav>${nav}</nav></header>
${page.cover ? `<div class="cover" style="background-image:${/^(linear|radial)-gradient\([#\w\s,.%()-]*\)$/.test(page.cover) ? esc(page.cover) : `url('${esc(page.cover)}')`};background-position:center ${page.cover_pos == null ? 50 : Number(page.cover_pos)}%"></div>` : ''}
<main class="wrap">${page.id !== root.id ? `<div class="crumbs">${crumbs}</div>` : ''}${page.icon && !/^(https?:|\/)/.test(page.icon) ? `<div class="icon">${Icons.html(page.icon)}</div>` : ''}<h1 class="title"${(() => { const tf = Fonts.get(page.title_font); return tf ? ` style="font-family:${tf.stack.replace(/"/g, '&quot;')}"` : ''; })()}>${esc(page.title || 'Sin título')}</h1>${props}${body}
${subHtml ? `<div class="subpages"><hr>${subHtml}</div>` : ''}<p class="made">Publicado con Kerno</p></main></body></html>`);
}
pub.get('/s/:slug/sitemap.xml', ah(async (req, res) => {
  const root = await siteRoot(req.params.slug);
  if (!root) throw new HttpError(404, 'Sitio no encontrado');
  const ids = await db.many(`WITH RECURSIVE t AS (SELECT id, updated_at FROM pages WHERE id=$1 UNION ALL SELECT p.id, p.updated_at FROM pages p JOIN t ON COALESCE(p.database_id, p.parent_id)=t.id WHERE p.deleted_at IS NULL) SELECT * FROM t LIMIT 5000`, [root.id]);
  const origin = BASE || `${req.protocol}://${req.get('host')}`;
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${ids.map((x) => `<url><loc>${origin}/s/${root.publish_slug}${x.id === root.id ? '' : '/' + x.id}</loc><lastmod>${new Date(x.updated_at).toISOString()}</lastmod></url>`).join('')}</urlset>`);
}));
pub.get('/s/:slug/:pageId?', ah(async (req, res) => {
  const root = await siteRoot(req.params.slug);
  if (!root) throw new HttpError(404, 'Sitio no encontrado');
  const pid = req.params.pageId && isUuid(req.params.pageId) ? req.params.pageId : root.id;
  await renderSitePage(req, res, root, pid, '/s/' + root.publish_slug);
}));
/** Dominio personalizado: publish_config.domain = host que apunta a este servidor */
async function customDomain(req, res, next) {
  const host = String(req.hostname || '').toLowerCase();
  if (!host || /^(localhost|\d+\.\d+\.\d+\.\d+)$/.test(host) || host === (process.env.APP_HOST || '').toLowerCase()) return next();
  try {
    const root = await db.one("SELECT * FROM pages WHERE published AND deleted_at IS NULL AND lower(publish_config->>'domain') = $1", [host]);
    if (!root) return next();
    const m = req.path.match(/^\/([0-9a-f-]{36})?$/);
    if (!m) return next();
    await renderSitePage(req, res, root, m[1] || root.id, '');
  } catch (e) { next(e); }
}

// ───────── Formularios ─────────
const FORM_CSS = `body{font-family:ui-sans-serif,system-ui,sans-serif;background:#f7f7f5;margin:0;color:#1f1f1e}.card{max-width:640px;margin:40px auto;background:#fff;border-radius:10px;padding:28px 32px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
h1{margin:0 0 6px}label{display:block;font-weight:600;margin:18px 0 6px}input,select,textarea{width:100%;box-sizing:border-box;padding:9px 10px;border:1px solid #d5d5d2;border-radius:6px;font:inherit;background:#fff;color:inherit}
textarea{min-height:90px}button{margin-top:22px;background:#2a78d6;color:#fff;border:0;border-radius:6px;padding:10px 18px;font:inherit;cursor:pointer}.desc{color:#666}.req{color:#d03b3b}.ok{color:#0a7a0a}
.checks label{font-weight:400;display:flex;gap:8px;align-items:center;margin:4px 0}.checks input{width:auto}
@media (prefers-color-scheme: dark){body{background:#111}.card{background:#1d1d1c}input,select,textarea{background:#252524;border-color:#3a3a38}.desc{color:#aaa}}`;
async function formByToken(token) {
  const v = await db.one("SELECT v.*, p.title AS db_title, p.db_schema, p.workspace_id FROM views v JOIN pages p ON p.id=v.database_id WHERE v.share_token=$1 AND v.type='form' AND p.deleted_at IS NULL", [token]);
  if (!v) throw new HttpError(404, 'Formulario no encontrado o cerrado');
  return v;
}
function formFields(v) {
  const s = v.db_schema;
  const ids = (v.config.fields && v.config.fields.length ? v.config.fields : s.order).filter((x) => s.props[x] && !Core.COMPUTED_TYPES.includes(s.props[x].type) && !['relation', 'unique_id', 'person', 'files', 'sprint', 'ai'].includes(s.props[x].type));
  if (!ids.includes('title')) ids.unshift('title');
  return ids.map((id) => s.props[id]);
}
pub.get('/form/:token', ah(async (req, res) => {
  const v = await formByToken(req.params.token);
  if (!v.config.public) { const { level } = req.user ? await levelOf(req.user, v.database_id) : { level: null }; if (!level) return res.redirect('/?next=' + encodeURIComponent(req.originalUrl)); }
  const req2 = new Set(v.config.required || ['title']);
  const labels = v.config.labels || {};
  const field = (p) => {
    const name = `f_${p.id}`; const lab = `<label for="${name}">${esc(labels[p.id] || p.name)}${req2.has(p.id) ? ' <span class="req">*</span>' : ''}</label>`;
    const r = req2.has(p.id) ? 'required' : '';
    switch (p.type) {
      case 'title': case 'text': return lab + (p.type === 'text' ? `<textarea id="${name}" name="${name}" ${r}></textarea>` : `<input id="${name}" name="${name}" ${r}>`);
      case 'number': return lab + `<input id="${name}" name="${name}" type="number" step="any" ${r}>`;
      case 'email': return lab + `<input id="${name}" name="${name}" type="email" ${r}>`;
      case 'url': return lab + `<input id="${name}" name="${name}" type="url" ${r}>`;
      case 'phone': return lab + `<input id="${name}" name="${name}" type="tel" ${r}>`;
      case 'date': return lab + `<input id="${name}" name="${name}" type="date" ${r}>`;
      case 'checkbox': return `<div class="checks"><label><input type="checkbox" name="${name}" value="1"> ${esc(labels[p.id] || p.name)}</label></div>`;
      case 'select': case 'status': return lab + `<select id="${name}" name="${name}" ${r}><option value="">—</option>${(p.options || []).map((o) => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('')}</select>`;
      case 'multi_select': return lab + `<div class="checks">${(p.options || []).map((o) => `<label><input type="checkbox" name="${name}" value="${esc(o.id)}"> ${esc(o.name)}</label>`).join('')}</div>`;
    }
    return '';
  };
  const done = req.query.ok === '1';
  res.type('html').send(`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(v.config.title || v.db_title)}</title><style>${FORM_CSS}</style></head>
<body><div class="card"><h1>${esc(v.config.title || v.db_title)}</h1>${v.config.description ? `<p class="desc">${esc(v.config.description)}</p>` : ''}
${done ? `<p class="ok">✔ ${esc(v.config.thanks || '¡Gracias! Tu respuesta se ha enviado.')}</p><p><a href="${esc(req.path)}">Enviar otra respuesta</a></p>` : `<form method="post">${formFields(v).map(field).join('')}<button type="submit">Enviar</button></form>`}</div></body></html>`);
}));
pub.post('/form/:token', express.urlencoded({ extended: true, limit: '1mb' }), ah(async (req, res) => {
  const v = await formByToken(req.params.token);
  let user = req.user;
  if (!v.config.public) { const { level } = user ? await levelOf(user, v.database_id) : { level: null }; if (!level) throw new HttpError(401, 'Inicia sesión para responder'); }
  const body = req.body || {};
  const props = {}; let title = '';
  const required = new Set(v.config.required || ['title']);
  for (const p of formFields(v)) {
    let val = body['f_' + p.id];
    if (p.type === 'multi_select') val = [].concat(val || []);
    if (required.has(p.id) && (val == null || val === '' || (Array.isArray(val) && !val.length))) throw new HttpError(400, 'Falta el campo obligatorio: ' + p.name);
    if (p.type === 'title') title = String(val || '').slice(0, 300);
    else if (p.type === 'checkbox') props[p.id] = !!val;
    else if (p.type === 'date') props[p.id] = val ? { start: String(val) } : null;
    else if (val != null && val !== '') props[p.id] = val;
  }
  const row = await db.tx(async (c) => {
    const np = await P.createPage(c, { workspace_id: v.workspace_id, database_id: v.database_id, title: title || 'Respuesta del ' + new Date().toLocaleString('es-ES'), userId: user ? user.id : null });
    await P.setRowProps(c, np.id, props, user ? user.id : null);
    return np;
  });
  rt.emit('db:' + v.database_id, { type: 'rows-changed', dbId: v.database_id, rowId: row.id });
  autos.run(v.database_id, { type: 'page_added', rowId: row.id, changed: [], after: props }, user).catch(() => {});
  if ((req.get('accept') || '').includes('application/json')) return res.json({ ok: true, id: row.id });
  res.redirect(req.originalUrl.split('?')[0] + '?ok=1');
}));

// ───────── Vistas compartidas (solo lectura, filtradas en el servidor) ─────────
pub.get('/v/:token', ah(async (req, res) => {
  const v = await db.one("SELECT v.*, p.title AS db_title, p.icon AS db_icon, p.workspace_id FROM views v JOIN pages p ON p.id=v.database_id WHERE v.share_token=$1 AND v.type<>'form' AND p.deleted_at IS NULL", [req.params.token]);
  if (!v) throw new HttpError(404, 'Vista no encontrada o ya no se comparte');
  const comp = await P.computedDb(v.database_id, v.workspace_id);
  const cfg = v.config || {};
  const rows = Core.sortRows(comp.rows.filter((x) => Core.matchFilter(x, cfg.filter, comp.schema, comp.computed)), cfg.sorts, comp.schema, comp.computed);
  const cols = (cfg.visible && cfg.visible.length ? cfg.visible : comp.schema.order).filter((x) => comp.schema.props[x] && x !== 'title');
  const cell = (row, c) => esc(displayProp(comp.schema.props[c], row.props[c], comp.computed[row.id] && comp.computed[row.id][c], comp.relTitles, comp.users));
  let content;
  if (v.type === 'board' && comp.schema.props[cfg.group_by]) {
    const groups = Core.groupRows(rows, cfg.group_by, comp.schema, comp.computed, comp.users);
    content = `<div style="display:flex;gap:14px;overflow:auto">${groups.map((g) => `<div style="min-width:240px;background:rgba(127,127,127,.08);border-radius:8px;padding:10px"><b>${esc(g.label)}</b> <small>${g.rows.length}</small>${g.rows.map((row) => `<div style="background:Canvas;border:1px solid rgba(127,127,127,.25);border-radius:6px;padding:8px;margin-top:8px"><b>${esc(row.title || 'Sin título')}</b>${cols.filter((c) => c !== cfg.group_by).slice(0, 4).map((c) => { const x = cell(row, c); return x ? `<div><small>${esc(comp.schema.props[c].name)}: ${x}</small></div>` : ''; }).join('')}</div>`).join('')}</div>`).join('')}</div>`;
  } else {
    content = `<div class="dbtable"><table><tr><th>${esc(comp.schema.props.title.name)}</th>${cols.map((c) => `<th>${esc(comp.schema.props[c].name)}</th>`).join('')}</tr>${rows.map((row) => `<tr><td>${esc(row.title || 'Sin título')}</td>${cols.map((c) => `<td>${cell(row, c)}</td>`).join('')}</tr>`).join('')}</table></div>`;
  }
  res.type('html').send(`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(v.db_title)} · ${esc(v.name)}</title><style>${SITE_CSS}</style></head>
  <body><main class="wrap" style="max-width:1200px"><h1 class="title">${Icons.html(v.db_icon || 'i:database')} ${esc(v.db_title)}</h1><p style="color:#888">Vista «${esc(v.name)}» · ${rows.length} elementos · solo lectura</p>${content}</main></body></html>`);
}));

// ───────── Feed ICS personal (suscribir desde Google Calendar / Apple / Outlook) ─────────
pub.get('/ics/:token.ics', ah(async (req, res) => {
  const user = await db.one('SELECT id, name FROM users WHERE ics_token=$1', [req.params.token]);
  if (!user) throw new HttpError(404, 'Calendario no encontrado');
  const wss = await db.many('SELECT workspace_id FROM workspace_members WHERE user_id=$1', [user.id]);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kerno//ES', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Kerno — ' + user.name];
  // Las horas de Kerno son «de pared» en su zona (Europe/Madrid): se convierten a UTC reales (ver lib/tz.js)
  const fmt = (s, allDay) => (allDay ? s.slice(0, 10).replace(/-/g, '') : Tz.toIcsUtc(s));
  const escIcs = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  for (const { workspace_id } of wss) {
    const all = await db.many('SELECT id, parent_id, database_id, teamspace_id, is_private, created_by, title, is_database, db_schema FROM pages WHERE workspace_id=$1 AND database_id IS NULL AND deleted_at IS NULL', [workspace_id]);
    const vis = (await visiblePages(user.id, workspace_id, all)).filter((x) => x.is_database);
    for (const d of vis) {
      const dps = Object.values(d.db_schema.props).filter((p) => p.type === 'date');
      if (!dps.length) continue;
      const rows = await db.many('SELECT id, title, props, updated_at FROM pages WHERE database_id=$1 AND deleted_at IS NULL', [d.id]);
      for (const row of rows) for (const p of dps) {
        const v = row.props[p.id]; if (!v || !v.start) continue;
        const allDay = !/T\d/.test(v.start);
        const endRaw = v.end || v.start;
        const end = allDay ? Tz.addDays(endRaw.slice(0, 10), 1) : (v.end && !Tz.isAllDay(v.end) && Tz.toUtcMs(v.end) > Tz.toUtcMs(v.start) ? v.end : Tz.addMinutes(Tz.toNaive(v.start), 60));
        lines.push('BEGIN:VEVENT', `UID:${row.id}-${p.id}@bloques`, `DTSTAMP:${fmt(new Date(row.updated_at).toISOString())}`,
          allDay ? `DTSTART;VALUE=DATE:${fmt(v.start, true)}` : `DTSTART:${fmt(v.start)}`, allDay ? `DTEND;VALUE=DATE:${fmt(end, true)}` : `DTEND:${fmt(end)}`,
          `SUMMARY:${escIcs(row.title || 'Sin título')}`, `DESCRIPTION:${escIcs(d.title + ' · ' + p.name)}`, BASE ? `URL:${BASE}/p/${row.id}` : '', 'END:VEVENT');
      }
    }
  }
  lines.push('END:VCALENDAR');
  res.setHeader('content-type', 'text/calendar; charset=utf-8');
  res.send(lines.filter(Boolean).join('\r\n'));
}));

// ───────── API autenticada relacionada ─────────
api.get('/pages/:id/analytics', ah(async (req, res) => {
  await requirePage(req, req.params.id, 'full');
  const [total, days, top, refs] = await Promise.all([
    db.one('SELECT count(*)::int AS n FROM site_views WHERE page_id=$1', [req.params.id]),
    db.many("SELECT to_char(date_trunc('day', ts),'YYYY-MM-DD') AS day, count(*)::int AS n FROM site_views WHERE page_id=$1 AND ts > now() - interval '30 days' GROUP BY 1 ORDER BY 1", [req.params.id]),
    db.many('SELECT path, count(*)::int AS n FROM site_views WHERE page_id=$1 GROUP BY 1 ORDER BY 2 DESC LIMIT 10', [req.params.id]),
    db.many("SELECT COALESCE(NULLIF(referrer,''),'(directo)') AS ref, count(*)::int AS n FROM site_views WHERE page_id=$1 GROUP BY 1 ORDER BY 2 DESC LIMIT 10", [req.params.id]),
  ]);
  res.json({ total: total.n, days, top, refs });
}));
api.get('/public/forms/:token', ah(async (req, res) => {
  const v = await formByToken(req.params.token);
  res.json({ title: v.config.title || v.db_title, description: v.config.description || '', fields: formFields(v).map((p) => ({ id: p.id, name: p.name, type: p.type, options: p.options })) });
}));

module.exports = { pub, api, customDomain };
