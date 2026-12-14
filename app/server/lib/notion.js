'use strict';
/*
 * Importación directa desde la API de Notion (token de integración interna).
 * Requiere que el usuario comparta las páginas/BDs con la integración en Notion.
 */
const db = require('../db');
const P = require('./pages');
const { esc, shortId } = require('./util');
const { saveUpload } = require('./importers');

const API = 'https://api.notion.com/v1';
const VERSION = '2022-06-28';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const COLOR = { default: 'default', gray: 'gray', brown: 'brown', orange: 'orange', yellow: 'yellow', green: 'green', blue: 'blue', purple: 'purple', pink: 'pink', red: 'red' };
const plainId = (id) => String(id || '').replace(/-/g, '');

function client(token) {
  let last = 0;
  async function call(method, url, body, attempt = 0) {
    const wait = 340 - (Date.now() - last); if (wait > 0) await sleep(wait); // ~3 peticiones/s
    last = Date.now();
    const res = await fetch(API + url, { method, headers: { Authorization: 'Bearer ' + token, 'Notion-Version': VERSION, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    if (res.status === 429 || res.status >= 500) {
      if (attempt > 5) throw new Error('Notion no responde (' + res.status + ')');
      await sleep((+res.headers.get('retry-after') || 2 ** attempt) * 1000);
      return call(method, url, body, attempt + 1);
    }
    const j = await res.json();
    if (!res.ok) throw new Error('Notion: ' + (j.message || res.status));
    return j;
  }
  async function paginate(method, url, body) {
    const out = []; let cursor;
    do {
      const sep = url.includes('?') ? '&' : '?';
      const j = method === 'GET' ? await call('GET', url + (cursor ? sep + 'start_cursor=' + cursor : '') + (url.includes('page_size') ? '' : sep + 'page_size=100')) : await call(method, url, Object.assign({ page_size: 100 }, body || {}, cursor ? { start_cursor: cursor } : {}));
      out.push(...j.results); cursor = j.has_more ? j.next_cursor : null;
    } while (cursor);
    return out;
  }
  return { call, paginate };
}

function richText(arr, ctx) {
  return (arr || []).map((t) => {
    let s;
    if (t.type === 'mention') {
      const m = t.mention;
      if (m.type === 'page' || m.type === 'database') { ctx.pendingMentions = true; return `<span class="mention mention-page" data-page="notion:${plainId(m[m.type].id)}">${esc(t.plain_text)}</span>`; }
      if (m.type === 'date') return `<span class="mention mention-date" data-date="${esc(m.date.start)}">${esc(t.plain_text)}</span>`;
      s = esc(t.plain_text);
    } else if (t.type === 'equation') return `<span class="math-inline" data-tex="${esc(t.equation.expression)}">${esc(t.equation.expression)}</span>`;
    else s = esc(t.plain_text).replace(/\n/g, '<br>');
    const a = t.annotations || {};
    if (a.code) s = `<code>${s}</code>`;
    if (a.bold) s = `<b>${s}</b>`;
    if (a.italic) s = `<i>${s}</i>`;
    if (a.strikethrough) s = `<s>${s}</s>`;
    if (a.underline) s = `<u>${s}</u>`;
    if (a.color && a.color !== 'default') s = `<span class="${a.color.endsWith('_background') ? 'bg-' + a.color.replace('_background', '') : 'c-' + a.color}">${s}</span>`;
    const href = t.href || (t.text && t.text.link && t.text.link.url);
    if (href && /^https?:/.test(href)) s = `<a href="${esc(href)}">${s}</a>`;
    else if (href && /^\//.test(href)) { const id = plainId(href.split('#')[0].slice(1).slice(-32)); if (/^[0-9a-f]{32}$/.test(id)) { ctx.pendingMentions = true; s = `<span class="mention mention-page" data-page="notion:${id}">${s}</span>`; } }
    return s;
  }).join('');
}
/** Icono de Notion → icono de Kerno (emoji, iconos propios de Notion con su color, o imagen subida) */
async function iconOf(c, ic, userId, ctx) {
  if (!ic) return null;
  if (ic.type === 'emoji') return ic.emoji;
  if (ic.type === 'external') return require('./notion-html').mapIcon(ic.external.url) || ic.external.url;
  if (ic.type === 'custom_emoji' && ic.custom_emoji) return ic.custom_emoji.url || null;
  if (ic.type === 'file') return (await fileUrl(c, ic, userId, ctx)) || null;
  return null;
}
const plain = (arr) => (arr || []).map((t) => t.plain_text).join('');

async function fileUrl(c, f, userId, ctx) {
  if (!f) return '';
  if (f.type === 'external') return f.external.url;
  if (f.type === 'file') {
    try {
      const r = await fetch(f.file.url);
      if (!r.ok) return '';
      const buf = Buffer.from(await r.arrayBuffer());
      const name = decodeURIComponent(new URL(f.file.url).pathname.split('/').pop() || 'archivo');
      ctx.files++;
      return saveUpload(c, name, buf, userId);
    } catch { return ''; }
  }
  return '';
}

/** Convierte bloques de Notion (recursivo) en árbol de bloques propio */
async function convertBlocks(api, c, blockId, ctx, depth = 0) {
  if (depth > 12) return [];
  const list = await api.paginate('GET', `/blocks/${blockId}/children`);
  const out = [];
  for (const b of list) {
    const v = b[b.type] || {};
    const kids = async () => (b.has_children && !['child_page', 'child_database'].includes(b.type) ? convertBlocks(api, c, b.id, ctx, depth + 1) : []);
    const color = v.color && v.color !== 'default' ? v.color.replace('_background', '') : undefined;
    let node = null;
    switch (b.type) {
      case 'paragraph': node = { type: 'paragraph', content: { text: richText(v.rich_text, ctx), color } }; break;
      case 'heading_1': case 'heading_2': case 'heading_3': {
        const n = b.type.slice(-1);
        node = { type: v.is_toggleable ? `h${n}_toggle` : `h${n}`, content: { text: richText(v.rich_text, ctx), color } }; break;
      }
      case 'bulleted_list_item': node = { type: 'bulleted', content: { text: richText(v.rich_text, ctx) } }; break;
      case 'numbered_list_item': node = { type: 'numbered', content: { text: richText(v.rich_text, ctx) } }; break;
      case 'to_do': node = { type: 'todo', content: { text: richText(v.rich_text, ctx), checked: !!v.checked } }; break;
      case 'toggle': node = { type: 'toggle', content: { text: richText(v.rich_text, ctx) } }; break;
      case 'quote': node = { type: 'quote', content: { text: richText(v.rich_text, ctx) } }; break;
      case 'callout': node = { type: 'callout', content: { text: richText(v.rich_text, ctx), icon: (v.icon && (v.icon.emoji || (v.icon.external && require('./notion-html').mapIcon(v.icon.external.url)))) || '💡', color: COLOR[(v.color || 'gray').replace('_background', '')] || 'gray' } }; break;
      case 'divider': node = { type: 'divider', content: {} }; break;
      case 'code': node = { type: 'code', content: { code: plain(v.rich_text), language: String(v.language || 'plain').toLowerCase().replace('plain text', 'plain') } }; break;
      case 'equation': node = { type: 'equation', content: { tex: v.expression } }; break;
      case 'image': case 'video': case 'audio': case 'pdf': case 'file':
        node = { type: b.type, content: { url: await fileUrl(c, v, ctx.userId, ctx), caption: richText(v.caption, ctx), name: v.name || (v.file && decodeURIComponent(new URL(v.file.url).pathname.split('/').pop())) || '' } }; break;
      case 'bookmark': case 'link_preview': node = { type: 'bookmark', content: { url: v.url } }; break;
      case 'embed': node = { type: 'embed', content: { url: v.url } }; break;
      case 'table_of_contents': node = { type: 'toc', content: {} }; break;
      case 'breadcrumb': node = { type: 'breadcrumb', content: {} }; break;
      case 'column_list': node = { type: 'column_list', content: {} }; break;
      case 'column': node = { type: 'column', content: { ratio: v.width_ratio ? Math.round(v.width_ratio * 100) / 100 : 1 } }; break;
      case 'synced_block': node = { type: 'synced', content: {} }; break; // se importa como original con su contenido
      case 'child_page': node = { type: 'page', content: { page_id: 'notion:' + plainId(b.id) } }; ctx.childRefs = true; break;
      case 'child_database': node = { type: 'database', content: { page_id: 'notion:' + plainId(b.id) } }; ctx.childRefs = true; break;
      case 'link_to_page': { const id = v.page_id || v.database_id; ctx.pendingMentions = true; node = { type: 'paragraph', content: { text: `<span class="mention mention-page" data-page="notion:${plainId(id)}">↗ página</span>` } }; break; }
      case 'table': {
        const rows = await api.paginate('GET', `/blocks/${b.id}/children`);
        node = { type: 'table_simple', content: { header: !!v.has_column_header, rows: rows.filter((r) => r.type === 'table_row').map((r) => r.table_row.cells.map((cell) => richText(cell, ctx))) } };
        out.push(node); continue;
      }
      default: node = { type: 'paragraph', content: { text: esc(`[Bloque de Notion no soportado: ${b.type}]`), color: 'gray' } };
    }
    if (b.type === 'synced_block' && v.synced_from && v.synced_from.block_id) {
      // Copia: traer el contenido del original
      const orig = await convertBlocks(api, c, v.synced_from.block_id, ctx, depth + 1).catch(() => []);
      node.children = orig;
    } else node.children = await kids();
    out.push(node);
  }
  return out;
}

// ───────── Propiedades ─────────
const ROLLUP_FN = { count: 'count_all', count_values: 'count_values', unique: 'count_unique', empty: 'count_empty', not_empty: 'count_not_empty', percent_empty: 'percent_empty', percent_not_empty: 'percent_not_empty', sum: 'sum', average: 'average', median: 'median', min: 'min', max: 'max', range: 'range', earliest_date: 'earliest_date', latest_date: 'latest_date', date_range: 'date_range', checked: 'checked', unchecked: 'unchecked', percent_checked: 'percent_checked', percent_unchecked: 'percent_unchecked', show_original: 'show_original', show_unique: 'show_unique', count_per_group: 'count_values', percent_per_group: 'percent_done' };
const NUM_FMT = { number: 'number', number_with_commas: 'number_with_commas', percent: 'percent', euro: 'euro', dollar: 'dollar', pound: 'pound', yen: 'yen' };
function mapSchema(nprops) {
  const schema = { props: {}, order: [], counter: 0 };
  const byNotion = {};
  for (const [name, np] of Object.entries(nprops)) {
    const id = np.type === 'title' ? 'title' : shortId();
    byNotion[np.id] = id;
    const base = { id, name, type: np.type };
    const opts = (o) => (o || []).map((x) => ({ id: shortId(), name: x.name, color: COLOR[x.color] || 'gray', _nid: x.id }));
    switch (np.type) {
      case 'title': base.name = name; break;
      case 'rich_text': base.type = 'text'; break;
      case 'number': base.format = NUM_FMT[np.number.format] || 'number'; break;
      case 'select': base.options = opts(np.select.options); break;
      case 'multi_select': base.options = opts(np.multi_select.options); break;
      case 'status': {
        const groupOf = {};
        (np.status.groups || []).forEach((g) => (g.option_ids || []).forEach((oid) => { groupOf[oid] = /complete|done|complet/i.test(g.name) ? 'done' : /progress|curso/i.test(g.name) ? 'in_progress' : 'todo'; }));
        base.options = opts(np.status.options).map((o) => Object.assign(o, { group: groupOf[o._nid] || 'todo' }));
        break;
      }
      case 'date': case 'checkbox': case 'url': case 'email': case 'files': case 'created_time': case 'created_by': case 'last_edited_time': case 'last_edited_by': break;
      case 'phone_number': base.type = 'phone'; break;
      case 'people': base.type = 'person'; base._people = true; break;
      case 'unique_id': base.prefix = np.unique_id.prefix || ''; break;
      case 'formula': base.formula = { expression: String(np.formula.expression || '').replace(/\{\{notion:block_property:([^:]+):[^}]*\}\}/g, (m, pid) => `prop("${decodeURIComponent(pid)}")`) }; base._nformula = true; break;
      case 'relation': base.relation = { database_id: 'notion:' + plainId(np.relation.database_id) }; base._dual = np.relation.dual_property && np.relation.dual_property.synced_property_id; break;
      case 'rollup': base.rollup = { relation_prop: '__n:' + np.rollup.relation_property_id, target_prop: '__n:' + np.rollup.rollup_property_id, fn: ROLLUP_FN[np.rollup.function] || 'show_original' }; break;
      default: base.type = 'text';
    }
    schema.props[id] = base; schema.order.push(id);
  }
  // Rollups que apuntan a la propia BD (relación) se resuelven aquí; el destino se resuelve tras crear todas
  Object.values(schema.props).forEach((p) => { if (p.type === 'rollup') p.rollup.relation_prop = byNotion[p.rollup.relation_prop.slice(4)] || null; });
  return { schema, byNotion };
}
async function mapValues(c, schema, nprops, ctx) {
  const props = {};
  let title = '';
  for (const [name, v] of Object.entries(nprops)) {
    const p = Object.values(schema.props).find((x) => x.name === name);
    if (!p) continue;
    switch (v.type) {
      case 'title': title = plain(v.title); break;
      case 'rich_text': props[p.id] = plain(v.rich_text) || null; break;
      case 'number': props[p.id] = v.number; break;
      case 'select': props[p.id] = v.select ? (p.options.find((o) => o._nid === v.select.id || o.name === v.select.name) || {}).id || null : null; break;
      case 'status': props[p.id] = v.status ? (p.options.find((o) => o._nid === v.status.id || o.name === v.status.name) || {}).id || null : null; break;
      case 'multi_select': props[p.id] = v.multi_select.map((s) => (p.options.find((o) => o._nid === s.id || o.name === s.name) || {}).id).filter(Boolean); break;
      case 'date': props[p.id] = v.date ? { start: v.date.start, end: v.date.end || null } : null; break;
      case 'checkbox': props[p.id] = v.checkbox; break;
      case 'url': props[p.id] = v.url; break;
      case 'email': props[p.id] = v.email; break;
      case 'phone_number': props[p.id] = v.phone_number; break;
      case 'people': props[p.id] = []; props['__people_' + p.id] = v.people.map((x) => x.name).filter(Boolean).join(', '); break;
      case 'files': { const fs2 = []; for (const f of v.files) { const url = await fileUrl(c, f, ctx.userId, ctx); if (url) fs2.push({ name: f.name, url }); } props[p.id] = fs2; break; }
      case 'relation': props[p.id] = v.relation.map((r) => 'notion:' + plainId(r.id)); break;
      case 'unique_id': if (v.unique_id && v.unique_id.number != null) props.__uid = v.unique_id.number; break;
    }
  }
  return { title, props };
}

/**
 * Ejecuta la importación. progress(msg) informa del avance.
 * Devuelve {root, pages, databases, rows, files}.
 */
async function importFromNotion({ token, workspace_id, parent_id, userId, progress = () => {} }) {
  const api = client(token);
  progress('Buscando contenido compartido con la integración…');
  const items = await api.paginate('POST', '/search', {});
  const pages = items.filter((x) => x.object === 'page' && !x.archived && !x.in_trash);
  const dbs = items.filter((x) => x.object === 'database' && !x.archived && !x.in_trash);
  if (!items.length) throw new Error('La integración no tiene acceso a ninguna página. En Notion: abre la página → ⋯ → Conexiones → añade tu integración.');
  progress(`Encontradas ${pages.length} páginas y ${dbs.length} bases de datos`);
  const ctx = { userId, files: 0 };
  const idMap = new Map(); // notion plain id -> nuevo id
  const allIds = new Set(items.map((x) => plainId(x.id)));
  const parentOf = (x) => { const p = x.parent || {}; const pid = p.page_id || p.database_id || null; return pid && allIds.has(plainId(pid)) ? plainId(pid) : null; };
  const stats = { pages: 0, databases: 0, rows: 0 };

  return db.tx(async (c) => {
    const root = await P.createPage(c, { workspace_id, parent_id, title: 'Importado de Notion (API)', icon: 'i:inbox:blue', userId });
    // 1) BDs y páginas en orden topológico (padre antes que hijo)
    const nodes = [...dbs.map((d) => ({ kind: 'db', obj: d })), ...pages.filter((p) => !(p.parent && p.parent.type === 'database_id' && allIds.has(plainId(p.parent.database_id)))).map((p) => ({ kind: 'page', obj: p }))];
    const rows = pages.filter((p) => p.parent && p.parent.type === 'database_id' && allIds.has(plainId(p.parent.database_id)));
    const schemaInfo = new Map();
    const pendingBlocks = [];
    let remaining = nodes.slice(), guard = 0;
    while (remaining.length && guard++ < 100) {
      const next = [];
      for (const n of remaining) {
        const par = parentOf(n.obj);
        if (par && !idMap.has(par)) { next.push(n); continue; }
        const parentId = par ? idMap.get(par) : root.id;
        const icon = await iconOf(c, n.obj.icon, userId, ctx);
        const cover = n.obj.cover ? (n.obj.cover.external && n.obj.cover.external.url) || (await fileUrl(c, n.obj.cover, userId, ctx)) : null;
        if (n.kind === 'db') {
          const { schema, byNotion } = mapSchema(n.obj.properties);
          const page = await P.createPage(c, { workspace_id, parent_id: parentId, title: plain(n.obj.title) || 'Base de datos', icon, cover, is_database: true, schema, userId });
          await c.q('UPDATE views SET config=$2 WHERE database_id=$1', [page.id, { visible: schema.order, widths: {} }]);
          idMap.set(plainId(n.obj.id), page.id);
          schemaInfo.set(page.id, { schema, byNotion, nid: plainId(n.obj.id) });
          stats.databases++;
          progress('BD: ' + (plain(n.obj.title) || 'Sin título'));
        } else {
          const titleProp = Object.values(n.obj.properties || {}).find((x) => x.type === 'title');
          const page = await P.createPage(c, { workspace_id, parent_id: parentId, title: titleProp ? plain(titleProp.title) : 'Sin título', icon, cover, userId });
          idMap.set(plainId(n.obj.id), page.id);
          pendingBlocks.push({ nid: n.obj.id, id: page.id });
          stats.pages++;
        }
      }
      if (next.length === remaining.length) break;
      remaining = next;
    }
    // 2) Filas de BD
    for (const rw of rows) {
      const dbId = idMap.get(plainId(rw.parent.database_id));
      const info = schemaInfo.get(dbId);
      if (!info) continue;
      const { title, props } = await mapValues(c, info.schema, rw.properties, ctx);
      const page = await P.createPage(c, { workspace_id, database_id: dbId, title, icon: await iconOf(c, rw.icon, userId, ctx), userId });
      await c.q('UPDATE pages SET props = props || $2, created_at=$3 WHERE id=$1', [page.id, props, rw.created_time || new Date().toISOString()]);
      idMap.set(plainId(rw.id), page.id);
      pendingBlocks.push({ nid: rw.id, id: page.id });
      stats.rows++;
      if (stats.rows % 25 === 0) progress(`Filas importadas: ${stats.rows}`);
    }
    // 3) Resolver relaciones / rollups / personas en esquemas
    for (const [dbId, info] of schemaInfo) {
      const s = info.schema;
      for (const p of Object.values(s.props)) {
        if (p.type === 'relation') {
          const target = idMap.get(String(p.relation.database_id).replace('notion:', ''));
          if (!target) { p.type = 'text'; delete p.relation; continue; }
          p.relation = { database_id: target };
          if (p._dual) { const tInfo = schemaInfo.get(target); const mirror = tInfo && tInfo.byNotion[p._dual]; if (mirror) p.relation.synced_prop = mirror; }
        }
        if (p.type === 'rollup') {
          const rel = s.props[p.rollup.relation_prop];
          const tInfo = rel && rel.relation && schemaInfo.get(rel.relation.database_id);
          const tp = tInfo && tInfo.byNotion[p.rollup.target_prop.slice(4)];
          p.rollup.target_prop = tp || 'title';
        }
        if (p._people) { p.type = 'text'; } // las personas de Notion no existen aquí: se guardan como texto
        delete p._dual; delete p._people; delete p._nformula;
        (p.options || []).forEach((o) => delete o._nid);
      }
      await c.q('UPDATE pages SET db_schema=$2 WHERE id=$1', [dbId, s]);
      const rowsDb = await c.many('SELECT id, props FROM pages WHERE database_id=$1', [dbId]);
      for (const row of rowsDb) {
        const np = Object.assign({}, row.props);
        for (const p of Object.values(s.props)) {
          if (p.type === 'relation' && Array.isArray(np[p.id])) np[p.id] = np[p.id].map((x) => idMap.get(String(x).replace('notion:', ''))).filter(Boolean);
          if ('__people_' + p.id in np) { np[p.id] = np['__people_' + p.id] || null; delete np['__people_' + p.id]; }
        }
        Object.keys(np).forEach((k) => { if (k.startsWith('__people_')) delete np[k]; });
        await c.q('UPDATE pages SET props=$2 WHERE id=$1', [row.id, np]);
      }
    }
    // 4) Contenido (bloques) de cada página y fila
    let n = 0;
    for (const pb of pendingBlocks) {
      const tree = await convertBlocks(api, c, pb.nid, ctx);
      const fix = (nodes) => nodes.forEach((b) => {
        if ((b.type === 'page' || b.type === 'database') && String(b.content.page_id).startsWith('notion:')) b.content.page_id = idMap.get(b.content.page_id.slice(7)) || null;
        if (b.content.text && b.content.text.includes('data-page="notion:')) b.content.text = b.content.text.replace(/data-page="notion:([0-9a-f]{32})"/g, (m, id) => (idMap.get(id) ? `data-page="${idMap.get(id)}"` : 'data-x=""'));
        if (b.children) fix(b.children);
      });
      fix(tree);
      const clean = (nodes) => nodes.filter((b) => !((b.type === 'page' || b.type === 'database') && !b.content.page_id)).map((b) => Object.assign(b, { children: clean(b.children || []) }));
      await P.insertBlockTree(c, pb.id, null, clean(tree), userId);
      await P.refreshSearch(pb.id, c);
      if (++n % 10 === 0) progress(`Contenido: ${n}/${pendingBlocks.length} páginas`);
    }
    progress('Importación completada');
    return { root, ...stats, files: ctx.files };
  });
}

module.exports = { importFromNotion };
