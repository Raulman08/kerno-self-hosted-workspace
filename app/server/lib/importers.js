'use strict';
/* Importadores: Markdown, HTML (Google Docs / Confluence), CSV (Asana…), Trello JSON, Evernote ENEX y ZIP exportado de Notion */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Papa = require('papaparse');
const AdmZip = require('adm-zip');
const db = require('../db');
const P = require('./pages');
const R = require('./render');
const Core = require('../../shared/core');
const { esc, shortId, stripTags } = require('./util');

const UPLOAD_DIR = process.env.UPLOAD_DIR || '/data/uploads';
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.csv': 'text/csv', '.txt': 'text/plain', '.zip': 'application/zip' };

async function saveUpload(c, name, buf, userId) {
  const id = crypto.randomUUID();
  fs.writeFileSync(path.join(UPLOAD_DIR, id), buf);
  const ext = path.extname(name).toLowerCase();
  const clean = path.basename(name).replace(/[^\w.\- ()áéíóúñÁÉÍÓÚÑ]/g, '_').slice(0, 120) || 'archivo';
  await c.q('INSERT INTO uploads (id, filename, mime, size, created_by) VALUES ($1,$2,$3,$4,$5)', [id, clean, MIME[ext] || 'application/octet-stream', buf.length, userId]);
  return `/uploads/${id}/${encodeURIComponent(clean)}`;
}

// ───────── Inferencia de tipos para CSV ─────────
const MONTHS = { enero: 1, ene: 1, january: 1, jan: 1, febrero: 2, feb: 2, february: 2, marzo: 3, mar: 3, march: 3, abril: 4, abr: 4, april: 4, apr: 4, mayo: 5, may: 5, junio: 6, jun: 6, june: 6, julio: 7, jul: 7, july: 7, agosto: 8, ago: 8, august: 8, aug: 8, septiembre: 9, setiembre: 9, sep: 9, sept: 9, september: 9, octubre: 10, oct: 10, october: 10, noviembre: 11, nov: 11, november: 11, diciembre: 12, dic: 12, december: 12, dec: 12 };
const pad2 = (n) => String(n).padStart(2, '0');
/** Fechas tal como las exporta Notion (ISO, «6 de octubre de 2025 18:38», «October 6, 2025 6:38 PM», «06/10/2025», con «(GMT+2)» o «@») */
function toIsoDate(s) {
  s = String(s).trim().replace(/^@/, '').replace(/\s*\((GMT|UTC)[^)]*\)\s*$/i, '').trim();
  let m;
  if ((m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/.exec(s))) return `${m[1]}-${pad2(m[2])}-${pad2(m[3])}` + (m[4] ? `T${pad2(m[4])}:${m[5]}` : '');
  if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:,? (\d{1,2}):(\d{2}))?$/.exec(s))) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; const a = +m[1], b = +m[2]; const [d, mo] = a > 12 ? [a, b] : b > 12 ? [b, a] : [a, b]; return `${y}-${pad2(mo)}-${pad2(d)}` + (m[4] ? `T${pad2(m[4])}:${m[5]}` : ''); }
  const time = (h, mi, ap) => { if (h == null) return ''; let hh = +h; if (ap) { ap = ap.toLowerCase(); if (ap.startsWith('p') && hh < 12) hh += 12; if (ap.startsWith('a') && hh === 12) hh = 0; } return `T${pad2(hh)}:${mi}`; };
  // 6 de octubre de 2025 [18:38]
  if ((m = /^(\d{1,2})\s+de\s+([a-záéíóú]+)\.?(?:\s+de)?\s+(\d{4})(?:,?\s+(?:a las\s+)?(\d{1,2}):(\d{2})\s*([ap]\.?\s?m\.?)?)?$/i.exec(s)) && MONTHS[m[2].toLowerCase()]) return `${m[3]}-${pad2(MONTHS[m[2].toLowerCase()])}-${pad2(m[1])}` + time(m[4], m[5], m[6] && m[6].replace(/[\s.]/g, ''));
  // October 6, 2025 [6:38 PM]  ·  6 October 2025
  if ((m = /^([a-záéíóú]+)\.?\s+(\d{1,2}),?\s+(\d{4})(?:,?\s+(\d{1,2}):(\d{2})\s*(AM|PM)?)?$/i.exec(s)) && MONTHS[m[1].toLowerCase()]) return `${m[3]}-${pad2(MONTHS[m[1].toLowerCase()])}-${pad2(m[2])}` + time(m[4], m[5], m[6]);
  if ((m = /^(\d{1,2})\s+([a-záéíóú]+)\.?\s+(\d{4})(?:,?\s+(\d{1,2}):(\d{2}))?$/i.exec(s)) && MONTHS[m[2].toLowerCase()]) return `${m[3]}-${pad2(MONTHS[m[2].toLowerCase()])}-${pad2(m[1])}` + time(m[4], m[5]);
  return null;
}
const isDateLike = (v) => { const [a] = String(v).split('→'); return !!toIsoDate(a); };
function parseDateCell(s) {
  const [a, b] = String(s).split('→').map((x) => x.trim());
  const start = toIsoDate(a); if (!start) return null;
  return { start, end: b ? toIsoDate(b) : null };
}
const NOTION_LINK_RE = /\(([^()]*?(?:%20)?[0-9a-f]{32}(?:\.md)?)\)/;
function inferType(name, values) {
  const vals = values.filter((v) => v != null && String(v).trim() !== '');
  const lower = name.toLowerCase();
  if (!vals.length) return { type: 'text' };
  if (/^(created|creado|fecha de creaci[oó]n)/.test(lower) && vals.every(isDateLike)) return { type: 'created_time' };
  if (vals.every((v) => /^(true|false|yes|no|sí|si|x|✓|checked|unchecked|0|1)$/i.test(v)) && vals.some((v) => !/^[01]$/.test(v))) return { type: 'checkbox' };
  if (vals.every((v) => /^-?[\d.,]+\s*(€|\$|%)?$/.test(String(v).trim()) && !isNaN(parseFloat(String(v).replace(/[^\d.,-]/g, '').replace(',', '.'))))) {
    const s = vals.join(' ');
    return { type: 'number', format: s.includes('€') ? 'euro' : s.includes('$') ? 'dollar' : s.includes('%') ? 'percent' : 'number' };
  }
  if (vals.every(isDateLike)) return { type: 'date' };
  if (vals.every((v) => /^https?:\/\/\S+$/.test(v))) return { type: 'url' };
  if (vals.every((v) => /^[^@\s]+@[^@\s]+\.\w+$/.test(v))) return { type: 'email' };
  if (vals.some((v) => (NOTION_LINK_RE.test(v) && /\.md\)|%20[0-9a-f]{32}/.test(v)) || /notion\.so\/[^)\s]*[0-9a-f]{32}/.test(v))) return { type: 'relation_pending' };
  if (/^(status|estado)$/.test(lower)) return { type: 'status', options: [...new Set(vals)] };
  const multi = vals.some((v) => v.includes(', '));
  const tokens = multi ? vals.flatMap((v) => v.split(', ').map((x) => x.trim())) : vals;
  const distinct = new Set(tokens);
  const hinted = /etiqueta|tags?$|categor|tipo|type|estado|status|prioridad|priority|visto|membership|g[eé]nero|plataforma/.test(lower);
  const short = Math.max(...[...distinct].map((x) => x.length)) < 50;
  if (short && (hinted ? distinct.size <= 60 : distinct.size <= Math.max(5, Math.min(25, tokens.length / 2)))) return { type: multi ? 'multi_select' : 'select', options: [...distinct] };
  return { type: 'text' };
}
function cellValue(prop, raw) {
  const s = raw == null ? '' : String(raw).trim();
  if (!s) return null;
  switch (prop.type) {
    case 'number': return parseFloat(s.replace(/[^\d.,-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
    case 'checkbox': return /^(true|yes|sí|si|x|✓|checked|1)$/i.test(s);
    case 'date': return parseDateCell(s);
    case 'select': case 'status': return (prop.options.find((o) => o.name === s) || {}).id || null;
    case 'multi_select': return s.split(', ').map((t) => (prop.options.find((o) => o.name === t.trim()) || {}).id).filter(Boolean);
    default: return s;
  }
}

/** Crea una BD a partir de filas tipo objeto. Devuelve {database, rowIds:{index: id}} */
async function createDbFromRecords(c, { workspace_id, parent_id, title, icon, headers, records, userId, titleCol, hints = {} }) {
  const tcol = titleCol || headers.find((h) => /^(name|nombre|title|título|titulo|task name|tarea)$/i.test(h)) || headers[0];
  const schema = { props: { title: { id: 'title', name: tcol || 'Nombre', type: 'title' } }, order: ['title'], counter: 0 };
  const colProp = {};
  const pendingRel = [];
  for (const h of headers) {
    if (h === tcol) continue;
    const inf = hints[h] || inferType(h, records.map((r) => r[h]));
    const id = shortId();
    if (inf.type === 'relation_pending') { pendingRel.push({ col: h, id }); colProp[h] = { id, name: h, type: 'text' }; }
    else colProp[h] = P.normalizeProp(Object.assign({ id, name: h }, inf, inf.options ? { options: inf.options.map((n) => (typeof n === 'string' ? { name: n } : n)) } : {}));
    schema.props[id] = colProp[h]; schema.order.push(id);
  }
  const database = await P.createPage(c, { workspace_id, parent_id, title, icon: icon || 'i:database:purple', is_database: true, schema, userId });
  await c.q('UPDATE views SET config=$2 WHERE database_id=$1', [database.id, { visible: schema.order, widths: {} }]);
  const rowIds = [];
  for (const rec of records) {
    const props = {};
    let createdAt = null;
    for (const h of headers) {
      if (h === tcol) continue;
      const p = colProp[h];
      if (p.type === 'created_time') { const d = parseDateCell(rec[h]); if (d) createdAt = d.start; continue; }
      const v = cellValue(p, rec[h]); if (v != null && !(Array.isArray(v) && !v.length)) props[p.id] = v;
    }
    const row = await P.createPage(c, { workspace_id, database_id: database.id, title: String(rec[tcol] || '').slice(0, 500), userId });
    await c.q('UPDATE pages SET props = props || $2, created_at = COALESCE($3::timestamptz, created_at) WHERE id=$1', [row.id, props, createdAt]);
    rowIds.push(row.id);
  }
  return { database, rowIds, schema, colProp, pendingRel, titleCol: tcol };
}

// ───────── Formatos simples ─────────
async function importMarkdown(c, { workspace_id, parent_id, name, text, userId }) {
  let blocks = R.mdToBlocks(text);
  let title = path.basename(name).replace(/\.(md|markdown|txt)$/i, '');
  if (blocks[0] && blocks[0].type === 'h1') { title = stripTags(blocks[0].content.text); blocks = blocks.slice(1); }
  const page = await P.createPage(c, { workspace_id, parent_id, title, userId });
  await P.insertBlockTree(c, page.id, null, blocks.map(dropLocal), userId);
  await P.refreshSearch(page.id, c);
  return page;
}
function dropLocal(b) { const n = { type: b.type, content: Object.assign({}, b.content), children: (b.children || []).map(dropLocal) }; delete n.content._local; return n; }
async function importHtml(c, { workspace_id, parent_id, name, text, userId }) {
  const t = (String(text).match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1];
  let blocks = R.htmlToBlocks(text);
  let title = (t && t.trim()) || path.basename(name).replace(/\.html?$/i, '');
  if (blocks[0] && blocks[0].type === 'h1' && stripTags(blocks[0].content.text).trim() === title) blocks = blocks.slice(1);
  const page = await P.createPage(c, { workspace_id, parent_id, title, userId });
  await P.insertBlockTree(c, page.id, null, blocks.filter((b) => !(b.type === 'image' && !/^https?:/.test(b.content.url))).map(dropLocal), userId);
  await P.refreshSearch(page.id, c);
  return page;
}
async function importCsv(c, { workspace_id, parent_id, name, text, userId }) {
  const parsed = Papa.parse(String(text).replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: true });
  if (!parsed.meta.fields || !parsed.meta.fields.length) throw new Error('CSV sin cabecera');
  const headers = parsed.meta.fields.filter((h) => h != null && h !== '');
  const res = await createDbFromRecords(c, { workspace_id, parent_id, title: path.basename(name).replace(/\.csv$/i, '').replace(/\s[0-9a-f]{32}(_all)?$/, ''), headers, records: parsed.data.slice(0, 20000), userId });
  return res.database;
}
async function importTrello(c, { workspace_id, parent_id, json, userId }) {
  const lists = (json.lists || []).filter((l) => !l.closed);
  const labels = json.labels || [];
  const members = new Map((json.members || []).map((m) => [m.id, m.fullName]));
  const cards = (json.cards || []).filter((x) => !x.closed);
  const colorMap = { green: 'green', yellow: 'yellow', orange: 'orange', red: 'red', purple: 'purple', blue: 'blue', sky: 'blue', lime: 'green', pink: 'pink', black: 'gray' };
  const statusOpts = lists.map((l, i) => ({ id: shortId(), name: l.name, group: i === lists.length - 1 ? 'done' : i === 0 ? 'todo' : 'in_progress', color: ['gray', 'blue', 'yellow', 'purple', 'orange', 'green'][i % 6] }));
  const labelOpts = labels.filter((l) => l.name).map((l) => ({ id: shortId(), name: l.name, color: colorMap[l.color] || 'gray' }));
  const schema = {
    props: {
      title: { id: 'title', name: 'Tarjeta', type: 'title' },
      lista: { id: 'lista', name: 'Lista', type: 'status', options: statusOpts },
      etiquetas: { id: 'etiquetas', name: 'Etiquetas', type: 'multi_select', options: labelOpts },
      vence: { id: 'vence', name: 'Vence', type: 'date' },
      miembros: { id: 'miembros', name: 'Miembros', type: 'text' },
      enlace: { id: 'enlace', name: 'Trello', type: 'url' },
    }, order: ['title', 'lista', 'etiquetas', 'vence', 'miembros', 'enlace'], counter: 0,
  };
  const database = await P.createPage(c, { workspace_id, parent_id, title: json.name || 'Tablero de Trello', icon: 'i:board:blue', is_database: true, schema, userId });
  await c.q("INSERT INTO views (database_id, name, type, config, position) VALUES ($1,'Tablero','board',$2,0)", [database.id, { group_by: 'lista', visible: ['etiquetas', 'vence'] }]);
  const checklists = new Map((json.checklists || []).map((cl) => [cl.id, cl]));
  for (const card of cards.sort((a, b) => a.pos - b.pos)) {
    const listIdx = lists.findIndex((l) => l.id === card.idList);
    const props = {
      lista: listIdx >= 0 ? statusOpts[listIdx].id : null,
      etiquetas: (card.idLabels || []).map((id) => { const l = labels.find((x) => x.id === id); return l && (labelOpts.find((o) => o.name === l.name) || {}).id; }).filter(Boolean),
      vence: card.due ? { start: card.due.slice(0, 10), end: null } : null,
      miembros: (card.idMembers || []).map((m) => members.get(m)).filter(Boolean).join(', ') || null,
      enlace: card.shortUrl || null,
    };
    const row = await P.createPage(c, { workspace_id, database_id: database.id, title: card.name, userId });
    await c.q('UPDATE pages SET props = props || $2 WHERE id=$1', [row.id, props]);
    const blocks = card.desc ? R.mdToBlocks(card.desc).map(dropLocal) : [];
    for (const clId of card.idChecklists || []) {
      const cl = checklists.get(clId); if (!cl) continue;
      blocks.push({ type: 'h3', content: { text: esc(cl.name) } });
      (cl.checkItems || []).sort((a, b) => a.pos - b.pos).forEach((it) => blocks.push({ type: 'todo', content: { text: esc(it.name), checked: it.state === 'complete' } }));
    }
    if (blocks.length) { await P.insertBlockTree(c, row.id, null, blocks, userId); await P.refreshSearch(row.id, c); }
  }
  return database;
}
async function importEnex(c, { workspace_id, parent_id, name, text, userId }) {
  const notes = String(text).split(/<note>/).slice(1);
  const folder = await P.createPage(c, { workspace_id, parent_id, title: path.basename(name).replace(/\.enex$/i, '') || 'Evernote', icon: 'i:book:green', userId });
  for (const n of notes.slice(0, 5000)) {
    const title = ((n.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || 'Nota').replace(/&amp;/g, '&');
    const content = (n.match(/<content>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*<\/content>/) || [])[1] || '';
    const html = content.replace(/<\?xml[^>]*>/, '').replace(/<!DOCTYPE[^>]*>/, '').replace(/<en-note[^>]*>/, '<div>').replace(/<\/en-note>/, '</div>').replace(/<en-todo checked="true"\s*\/?>/g, '☑ ').replace(/<en-todo[^>]*\/?>/g, '☐ ').replace(/<en-media[^>]*\/?>/g, '');
    const created = (n.match(/<created>(\d{8}T\d{6}Z)<\/created>/) || [])[1];
    const page = await P.createPage(c, { workspace_id, parent_id: folder.id, title, userId });
    if (created) await c.q('UPDATE pages SET created_at=$2 WHERE id=$1', [page.id, created.replace(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/, '$1-$2-$3T$4:$5:$6Z')]);
    const blocks = R.htmlToBlocks(html).map((b) => {
      const t = b.content && b.content.text;
      if (t && /^☑ |^☐ /.test(stripTags(t))) return { type: 'todo', content: { checked: t.includes('☑'), text: t.replace(/☑ |☐ /, '') } };
      return b;
    });
    await P.insertBlockTree(c, page.id, null, blocks.map(dropLocal), userId);
    await P.refreshSearch(page.id, c);
  }
  return folder;
}

// ───────── ZIP exportado de Notion (Markdown & CSV) ─────────
const NID = /^(.*?)\s([0-9a-f]{32})$/;
function splitName(base) { const m = NID.exec(base); return m ? { title: m[1], nid: m[2] } : { title: base, nid: null }; }
/** Contenido de un ZIP (con ZIPs dentro) que descomprime cada archivo solo al leerlo. Se usa como un Map. */
class ZipFiles {
  constructor(entries = new Map()) { this.E = entries; }
  get(k) { const e = this.E.get(k); return e ? e.getData() : undefined; }
  has(k) { return this.E.has(k); }
  keys() { return this.E.keys(); }
  sizeOf(k) { const e = this.E.get(k); return e ? e.header.size : 0; }
  get size() { return this.E.size; }
  *entries() { for (const k of this.E.keys()) yield [k, this.get(k)]; }
  [Symbol.iterator]() { return this.entries(); }
  /** Copia con un prefijo común quitado de las rutas */
  stripPrefix(pre) { const m = new Map(); for (const [k, e] of this.E) m.set(k.slice(pre.length), e); return new ZipFiles(m); }
}
function readZipDeep(buf, prefix = '', out = new Map()) {
  const zip = new AdmZip(buf);
  for (const e of zip.getEntries()) {
    if (e.isDirectory) continue;
    const name = e.entryName.replace(/\\/g, '/');
    if (/\.zip$/i.test(name)) readZipDeep(e.getData(), prefix, out);
    else out.set(prefix + name, e);
  }
  return prefix === '' && !(out instanceof ZipFiles) ? new ZipFiles(out) : out;
}

async function importNotionZip(c, { workspace_id, parent_id, buffer, userId, log = () => {} }) {
  const files = readZipDeep(buffer);
  const paths = Array.from(files.keys());
  // Eliminar prefijo común (carpeta "Export-xxxx")
  const first = paths[0] ? paths[0].split('/')[0] : '';
  const strip = paths.every((p) => p.startsWith(first + '/')) && paths.some((p) => p.split('/').length > 1) ? first + '/' : '';
  const F = files.stripPrefix(strip);
  const root = await P.createPage(c, { workspace_id, parent_id, title: 'Importado de Notion', icon: 'i:inbox:blue', userId });
  const nidMap = new Map(); // notion id -> nuevo id
  const createdPages = [];
  const relCols = []; // {database, prop, col, records, rowIds}
  const dirs = (dir) => {
    const prefix = dir ? dir + '/' : '';
    const entries = new Set();
    for (const k of F.keys()) if (k.startsWith(prefix)) { const rest = k.slice(prefix.length); entries.add(rest.split('/')[0] + (rest.includes('/') ? '/' : '')); }
    return Array.from(entries);
  };
  async function uploadRef(fromDir, ref) {
    let rel; try { rel = decodeURIComponent(ref); } catch { rel = ref; }
    if (/^https?:/.test(rel)) return rel;
    const full = path.posix.normalize(path.posix.join(fromDir, rel));
    const buf = F.get(full);
    return buf ? saveUpload(c, path.posix.basename(full), buf, userId) : null;
  }
  async function fixBlocks(blocks, dir) {
    for (const b of blocks) {
      if (b.type === 'image' && b.content._local) { const u = await uploadRef(dir, b.content._local); if (u) b.content.url = u; else { b.type = 'paragraph'; b.content = { text: esc('[imagen no encontrada: ' + b.content._local + ']') }; } }
      if (b.content) delete b.content._local;
      // Enlaces a archivos adjuntos del export
      if (b.content && b.content.text && /href="(?!https?:|mailto:)[^"]+"/.test(b.content.text)) {
        const links = Array.from(b.content.text.matchAll(/href="((?!https?:|mailto:)[^"]+)"/g)).map((m) => m[1]);
        for (const l of links) if (!/\.(md|csv)$/i.test(decodeURIComponent(l))) { const u = await uploadRef(dir, l); if (u) b.content.text = b.content.text.split(`href="${l}"`).join(`href="${u}"`); }
      }
      if (b.children) await fixBlocks(b.children, dir);
    }
  }
  /** Página markdown (también filas): devuelve bloques limpios y propiedades "Clave: valor" iniciales */
  function parseNotionMd(text, knownProps) {
    let lines = String(text).replace(/\r\n?/g, '\n').split('\n');
    let title = null;
    if (/^#\s/.test(lines[0] || '')) { title = lines[0].replace(/^#\s+/, '').trim(); lines = lines.slice(1); }
    const props = {};
    let i = 0; while (i < lines.length && !lines[i].trim()) i++;
    while (i < lines.length && /^[^:\n]{1,60}:\s/.test(lines[i]) && (!knownProps || knownProps.has(lines[i].split(':')[0].trim()))) { const k = lines[i].indexOf(':'); props[lines[i].slice(0, k).trim()] = lines[i].slice(k + 1).trim(); i++; }
    if (!Object.keys(props).length) i = 0;
    return { title, props, blocks: R.mdToBlocks(lines.slice(i).join('\n')) };
  }
  const norm = (x) => String(x || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
  /** Carpeta de subpáginas de un archivo: mismo nombre, mismo id de Notion, mismo título o título recortado */
  function findFolder(base, folders, used) {
    if (folders.includes(base) && !used.has(base)) return base;
    const { title, nid } = splitName(base);
    const free = folders.filter((f) => !used.has(f));
    let f = nid && free.find((x) => splitName(x).nid === nid); if (f) return f;
    f = free.find((x) => norm(splitName(x).title) === norm(title)); if (f) return f;
    return free.find((x) => { const t = norm(splitName(x).title); return t.length >= 8 && norm(title).startsWith(t); }) || null;
  }
  /** ¿La carpeta contiene páginas (no solo adjuntos)? */
  const hasPages = (dir) => [...F.keys()].some((k) => k.startsWith(dir + '/') && /\.(md|csv)$/i.test(k));
  async function processDir(dir, parentId, depth) {
    if (depth > 30) return;
    const entries = dirs(dir);
    const prefix = dir ? dir + '/' : '';
    const csvs = entries.filter((e) => /\.csv$/i.test(e));
    const mds = entries.filter((e) => /\.md$/i.test(e));
    const folders = entries.filter((e) => e.endsWith('/')).map((e) => e.slice(0, -1));
    const handledFolders = new Set();
    const dbByTitle = new Map(); // título normalizado → id de la BD creada en esta carpeta
    // Bases de datos (preferir *_all.csv cuando exista)
    const dbBases = new Set(csvs.map((f) => f.replace(/(_all)?\.csv$/i, '')));
    for (const base of dbBases) {
      const file = csvs.includes(base + '_all.csv') ? base + '_all.csv' : base + '.csv';
      const { title, nid } = splitName(base);
      const parsed = Papa.parse(F.get(prefix + file).toString('utf8').replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: true });
      const headers = (parsed.meta.fields || []).filter(Boolean);
      log('Base de datos: ' + title + ' (' + parsed.data.length + ' filas)');
      const res = await createDbFromRecords(c, { workspace_id, parent_id: parentId, title, headers, records: parsed.data, userId });
      if (nid) nidMap.set(nid, res.database.id);
      createdPages.push(res.database.id);
      dbByTitle.set(norm(title), res.database.id);
      // Contenido de cada fila: carpeta del CSV (mismo nombre, id o título)
      const rowFolder = findFolder(base, folders, handledFolders);
      if (rowFolder) {
        handledFolders.add(rowFolder);
        const rowDir = prefix + rowFolder;
        const rowFiles = dirs(rowDir).filter((e) => /\.md$/i.test(e));
        const known = new Set(headers);
        const used = new Set();
        const rowUsed = new Set();
        for (const rf of rowFiles) {
          const { title: rt, nid: rnid } = splitName(rf.replace(/\.md$/i, ''));
          const parsedMd = parseNotionMd(F.get(rowDir + '/' + rf).toString('utf8'), known);
          const want = norm(parsedMd.title || rt);
          let idx = parsed.data.findIndex((rec, i2) => !used.has(i2) && norm(rec[res.titleCol]) === want);
          if (idx < 0) idx = parsed.data.findIndex((rec, i2) => !used.has(i2) && !norm(rec[res.titleCol]) && /^(untitled|sin título)$/.test(want));
          let rowId;
          if (idx >= 0) { used.add(idx); rowId = res.rowIds[idx]; }
          else { const np = await P.createPage(c, { workspace_id, database_id: res.database.id, title: parsedMd.title || rt, userId }); rowId = np.id; }
          if (rnid) nidMap.set(rnid, rowId);
          await fixBlocks(parsedMd.blocks, rowDir);
          if (parsedMd.blocks.length) await P.insertBlockTree(c, rowId, null, parsedMd.blocks, userId);
          createdPages.push(rowId);
          const subFolders = dirs(rowDir).filter((e) => e.endsWith('/')).map((e) => e.slice(0, -1));
          const sub = findFolder(rf.replace(/\.md$/i, ''), subFolders, rowUsed);
          if (sub && hasPages(rowDir + '/' + sub)) { rowUsed.add(sub); await processDir(rowDir + '/' + sub, rowId, depth + 1); }
        }
      }
      res.pendingRel.forEach((pr) => relCols.push({ database: res.database, propId: pr.id, col: pr.col, records: parsed.data, rowIds: res.rowIds }));
    }
    // Páginas
    for (const md of mds) {
      const base = md.replace(/\.md$/i, '');
      const { title, nid } = splitName(base);
      const parsedMd = parseNotionMd(F.get(prefix + md).toString('utf8'));
      // La página .md de una base de datos (mismo título que su CSV) no es otra página: su contenido va a la BD
      const dbId = dbByTitle.get(norm(parsedMd.title || title));
      if (dbId) {
        if (nid) nidMap.set(nid, dbId);
        const extra = parsedMd.blocks.filter((b) => !(b.content && /\.csv/i.test(String(b.content.text || ''))));
        if (extra.some((b) => stripTags(String((b.content && b.content.text) || '')).trim() || b.type !== 'paragraph')) { await fixBlocks(extra, dir); await P.insertBlockTree(c, dbId, null, extra, userId); }
        continue;
      }
      const page = await P.createPage(c, { workspace_id, parent_id: parentId, title: parsedMd.title || title, userId });
      if (nid) nidMap.set(nid, page.id);
      log('Página: ' + (parsedMd.title || title));
      await fixBlocks(parsedMd.blocks, dir);
      await P.insertBlockTree(c, page.id, null, parsedMd.blocks, userId);
      createdPages.push(page.id);
      // Si en la carpeta solo hay una página y una carpeta sin emparejar (p. ej. título con caracteres especiales), van juntas
      const freeF = folders.filter((f) => !handledFolders.has(f) && hasPages(prefix + f));
      const folder = findFolder(base, folders, handledFolders) || (mds.length === 1 && freeF.length === 1 ? freeF[0] : null);
      if (folder) { handledFolders.add(folder); if (hasPages(prefix + folder)) await processDir(prefix + folder, page.id, depth + 1); }
    }
    // Carpetas huérfanas (sin .md correspondiente) que contienen páginas
    for (const f of folders) {
      if (handledFolders.has(f)) continue;
      if (!hasPages(prefix + f)) continue; // carpetas solo con adjuntos (p. ej. «attachments»)
      const { title, nid } = splitName(f);
      const page = await P.createPage(c, { workspace_id, parent_id: parentId, title, userId });
      if (nid) nidMap.set(nid, page.id);
      createdPages.push(page.id);
      await processDir(prefix + f, page.id, depth + 1);
    }
  }
  await processDir('', root.id, 0);

  // Relaciones: celdas "Título (Ruta%20<id>.md)" o "Título (https://www.notion.so/...<id>)"
  const rowsByDb = new Map();
  const dbRowTitles = async (dbId) => { if (!rowsByDb.has(dbId)) rowsByDb.set(dbId, await c.many('SELECT id, title FROM pages WHERE database_id=$1', [dbId])); return rowsByDb.get(dbId); };
  for (const rc of relCols) {
    const targets = new Map();
    let targetDb = null;
    for (let i = 0; i < rc.records.length; i++) {
      const cell = String(rc.records[i][rc.col] || '');
      const ids = [];
      for (const m of cell.matchAll(/([^,(]*?)\s*\(([^)]*)\)/g)) {
        const title = m[1].trim().replace(/^,\s*/, '');
        const hexes = Array.from(m[2].matchAll(/([0-9a-f]{32})/g)).map((x) => x[1]);
        let rowId = hexes.length ? nidMap.get(hexes[hexes.length - 1]) : null;
        let dbId = null;
        if (rowId) { const t = await c.one('SELECT database_id FROM pages WHERE id=$1', [rowId]); dbId = t && t.database_id; }
        if (!rowId && hexes.length > 1) { dbId = nidMap.get(hexes[hexes.length - 2]); if (dbId) { const hit = (await dbRowTitles(dbId)).find((r) => r.title === title); rowId = hit && hit.id; } }
        if (!rowId && title) { for (const did of new Set([...nidMap.values()])) { const isDb = await c.one('SELECT 1 FROM pages WHERE id=$1 AND is_database', [did]); if (!isDb || did === rc.database.id) continue; const hit = (await dbRowTitles(did)).find((r) => r.title === title); if (hit) { rowId = hit.id; dbId = did; break; } } }
        if (rowId) { ids.push(rowId); targetDb = targetDb || dbId; }
      }
      targets.set(rc.rowIds[i], ids);
    }
    if (!targetDb) continue;
    const s = (await c.one('SELECT db_schema FROM pages WHERE id=$1', [rc.database.id])).db_schema;
    s.props[rc.propId] = { id: rc.propId, name: rc.col, type: 'relation', relation: { database_id: targetDb } };
    await c.q('UPDATE pages SET db_schema=$2 WHERE id=$1', [rc.database.id, s]);
    for (const [rowId, ids] of targets) await c.q('UPDATE pages SET props = jsonb_set(props, ARRAY[$2], $3::jsonb) WHERE id=$1', [rowId, rc.propId, JSON.stringify([...new Set(ids)])]);
  }
  // Enlaces internos *.md → menciones de página
  const blocks = await c.many("SELECT b.id, b.content FROM blocks b JOIN pages p ON p.id=b.page_id WHERE p.id = ANY($1) AND b.content->>'text' LIKE '%.md%'", [createdPages]);
  for (const b of blocks) {
    const text = b.content.text.replace(/<a href="([^"]*?([0-9a-f]{32})\.md)"[^>]*>([\s\S]*?)<\/a>/g, (all, href, nid, label) => (nidMap.get(nid) ? `<span class="mention mention-page" data-page="${nidMap.get(nid)}">${label}</span>` : label));
    if (text !== b.content.text) await c.q('UPDATE blocks SET content = jsonb_set(content, ARRAY[$2], to_jsonb($3::text)) WHERE id=$1', [b.id, 'text', text]);
  }
  for (const id of createdPages) await P.refreshSearch(id, c);
  return { page: root, count: createdPages.length };
}

/** Detecta el formato y lo importa dentro de una transacción */
async function importFile({ workspace_id, parent_id, file, userId, log }) {
  const name = file.originalname || 'archivo';
  const ext = path.extname(name).toLowerCase();
  const buf = fs.readFileSync(file.path);
  try {
    return await db.tx(async (c) => {
      if (ext === '.zip') {
        const entries = readZipDeep(buf);
        const keys = Array.from(entries.keys());
        const NH = require('./notion-html');
        if (NH.isNotionHtmlZip(keys, (k) => entries.get(k).toString('utf8'))) return NH.importNotionHtmlZip(c, { workspace_id, parent_id, buffer: buf, userId, log });
        if (keys.some((k) => /[0-9a-f]{32}\.(md|csv)$/i.test(k)) || keys.some((k) => /\.(md|csv)$/i.test(k))) return importNotionZip(c, { workspace_id, parent_id, buffer: buf, userId, log });
        // ZIP de HTML (Confluence / Google Takeout)
        const folder = await P.createPage(c, { workspace_id, parent_id, title: path.basename(name, '.zip'), icon: 'i:package:brown', userId });
        for (const k of entries.keys()) if (/\.html?$/i.test(k)) await importHtml(c, { workspace_id, parent_id: folder.id, name: path.basename(k), text: entries.get(k).toString('utf8'), userId });
        return { page: folder };
      }
      const text = buf.toString('utf8');
      if (['.md', '.markdown', '.txt'].includes(ext)) return { page: await importMarkdown(c, { workspace_id, parent_id, name, text, userId }) };
      if (['.html', '.htm'].includes(ext)) return { page: await importHtml(c, { workspace_id, parent_id, name, text, userId }) };
      if (ext === '.csv') return { page: await importCsv(c, { workspace_id, parent_id, name, text, userId }) };
      if (ext === '.enex') return { page: await importEnex(c, { workspace_id, parent_id, name, text, userId }) };
      if (ext === '.json') {
        const json = JSON.parse(text);
        if (json.cards && json.lists) return { page: await importTrello(c, { workspace_id, parent_id, json, userId }) };
        if (Array.isArray(json.data) && json.data[0] && 'gid' in json.data[0]) { // Asana JSON
          const records = json.data.map((t) => ({ Nombre: t.name, Completada: t.completed ? 'true' : 'false', Vence: t.due_on || '', Responsable: (t.assignee && t.assignee.name) || '', Notas: t.notes || '' }));
          const res = await createDbFromRecords(c, { workspace_id, parent_id, title: 'Asana', headers: ['Nombre', 'Completada', 'Vence', 'Responsable', 'Notas'], records, userId });
          return { page: res.database };
        }
        throw new Error('JSON no reconocido (se admite Trello y Asana)');
      }
      throw new Error('Formato no soportado: ' + ext);
    });
  } finally { fs.unlink(file.path, () => {}); }
}

module.exports = { toIsoDate, importFile, importMarkdown, importHtml, importCsv, importNotionZip, createDbFromRecords, saveUpload, inferType, readZipDeep };
