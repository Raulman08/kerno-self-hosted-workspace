'use strict';
/*
 * Importación del ZIP de Notion en formato HTML («Exportar → HTML»).
 * A diferencia del formato Markdown, conserva: portada, icono, columnas, llamadas con su icono y color,
 * desplegables, enlaces a páginas con su icono y bases de datos (con los tipos de propiedad de la cabecera).
 */
const path = require('path');
const { parse } = require('node-html-parser');
const Papa = require('papaparse');
const P = require('./pages');
const Icons = require('../../shared/icons');
const { esc, cleanRich, stripTags } = require('./util');
const { saveUpload, createDbFromRecords, readZipDeep, toIsoDate } = require('./importers');

const NID = /^(.*?)\s([0-9a-f]{32})$/;
const splitName = (base) => { const m = NID.exec(base); return m ? { title: m[1], nid: m[2] } : { title: base, nid: null }; };
const norm = (x) => String(x || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
const tag = (n) => (n.rawTagName || '').toLowerCase();
const cls = (n) => (n.getAttribute && n.getAttribute('class')) || '';
const hasCls = (n, c) => (' ' + cls(n) + ' ').includes(' ' + c + ' ');
const elems = (n) => (n.childNodes || []).filter((x) => x.nodeType === 1);
const COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];
const colorOf = (n) => { const m = /block-color-([a-z]+?)(_background)?(?:\s|$)/.exec(cls(n)); return m ? { color: COLORS.includes(m[1]) ? m[1] : 'gray', bg: !!m[2] } : null; };

// Iconos propios de Notion (notion.so/icons/<nombre>_<color>.svg) → iconos de Kerno
const NOTION_ICONS = [
  [/calendar|date|agenda/, 'calendar'], [/checklist|check|todo|task|tick/, 'check-square'], [/school|graduat|education|student|university/, 'graduation'],
  [/bullet|list|menu/, 'list'], [/star|favorite/, 'star'], [/heart|love/, 'heart'], [/movie|film|clapper|cinema|video|tv|popcorn/, 'film'],
  [/location|map|pin|place|marker/, 'pin'], [/money|cash|wallet|bank|coin|dollar|euro|finance|card|piggy/, 'wallet'],
  [/people|group|users|friends|team|community/, 'users'], [/person|user|profile|account|walk|run|fitness|gym|sport/, 'user'],
  [/translate|language|globe|world|earth|internet/, 'globe'], [/microscope|science|flask|lab|research|atom|experiment/, 'sparkles'],
  [/search|magnif|find/, 'search'], [/project|presentation|slides|chart|graph|analytics|stats/, 'chart'], [/home|house/, 'home'],
  [/mail|envelope|inbox/, 'mail'], [/music|note|song|audio|headphone/, 'audio'], [/code|terminal|developer|bracket/, 'code'],
  [/gear|settings|cog/, 'settings'], [/bulb|idea/, 'lightbulb'], [/document|page|file|paper/, 'page'], [/folder/, 'folder'],
  [/clock|time|alarm|watch|timer/, 'clock'], [/bookmark/, 'bookmark'], [/book|library|read/, 'book'], [/image|photo|picture|camera/, 'image'],
  [/cart|shop|store|bag/, 'cart'], [/gift|present|wish/, 'gift'], [/trophy|award|medal/, 'trophy'], [/target|goal/, 'target'], [/key/, 'key'],
  [/lock|secure|security/, 'lock'], [/cloud/, 'cloud'], [/sun/, 'sun'], [/moon|night/, 'moon'], [/fire|flame/, 'flame'], [/leaf|plant|tree|nature|food|diet|salad|apple/, 'leaf'],
  [/coffee|cup|tea/, 'coffee'], [/rocket|launch/, 'rocket'], [/flag/, 'flag'], [/briefcase|work|job|office/, 'briefcase'], [/recipe|cook|chef|kitchen/, 'coffee'],
];
function mapIcon(src) {
  const m = /notion\.(?:so|com)\/icons\/([a-z0-9-]+?)(?:_([a-z]+))?\.svg/i.exec(String(src || ''));
  if (!m) return null;
  const name = m[1].toLowerCase().replace(/-/g, ' ');
  const exact = m[1].toLowerCase();
  const color0 = { lightgray: 'gray', gray: 'gray', brown: 'brown', orange: 'orange', yellow: 'yellow', green: 'green', blue: 'blue', purple: 'purple', pink: 'pink', red: 'red' }[(m[2] || '').toLowerCase()] || 'gray';
  const PREF = { currency: 'coins', groups: 'users', language: 'languages', 'movie-camera': 'video', 'frying-pan': 'cooking-pot', cash: 'banknote', 'map-pin-alternate': 'map-pin', people: 'users-round', list: 'list', school: 'school', checklist: 'list-checks', 'bullet-list': 'list', location: 'map-pin', 'movie-clapper': 'clapperboard', money: 'banknote', translate: 'languages', microscope: 'microscope', cooking: 'chef-hat', 'chef-hat': 'chef-hat', walk: 'person-standing', groups: 'users', graduate: 'graduation-cap', 'graduation-cap': 'graduation-cap', project: 'folder-kanban', briefcase: 'briefcase' };
  const direct = PREF[exact] || (Icons.has(exact) ? exact : null);
  if (direct && Icons.has(direct)) return `i:${direct}:${color0}`;
  const hit = NOTION_ICONS.find(([re, ic]) => re.test(name) && Icons.has(ic));
  if (!hit) return 'i:page:gray';
  const color = { lightgray: 'gray', gray: 'gray', brown: 'brown', orange: 'orange', yellow: 'yellow', green: 'green', blue: 'blue', purple: 'purple', pink: 'pink', red: 'red' }[(m[2] || '').toLowerCase()] || 'gray';
  return `i:${hit[1]}:${color}`;
}

async function importNotionHtmlZip(c, { workspace_id, parent_id, buffer, userId, log = () => {} }) {
  const files = readZipDeep(buffer);
  const all = [...files.keys()];
  const first = all[0] ? all[0].split('/')[0] : '';
  const strip = all.every((p) => p.startsWith(first + '/')) && all.some((p) => p.split('/').length > 1) && !/\.html?$/i.test(first) ? first + '/' : '';
  const F = files.stripPrefix(strip); // se descomprime cada archivo al leerlo
  const root = await P.createPage(c, { workspace_id, parent_id, title: 'Importado de Notion', icon: 'i:inbox:blue', userId });
  const pathToId = new Map(); // ruta del .html → id de la nueva página
  const created = [];
  const uploadCache = new Map();
  const resolve = (fromDir, ref) => { let r = ref; try { r = decodeURIComponent(ref); } catch { /* */ } return path.posix.normalize(path.posix.join(fromDir, r.split('#')[0])); };

  async function asset(fromDir, src) {
    if (!src) return null;
    if (/^https?:/.test(src)) return mapIcon(src) || src;
    const full = resolve(fromDir, src);
    if (uploadCache.has(full)) return uploadCache.get(full);
    const buf = F.get(full);
    const url = buf ? await saveUpload(c, path.posix.basename(full), buf, userId) : null;
    uploadCache.set(full, url);
    return url;
  }
  // ── Texto en línea: formato, colores, ecuaciones y enlaces a otras páginas ──
  function inline(node, dir) {
    let html = node.innerHTML;
    html = html.replace(/<span class="notion-text-equation-token"[^>]*>[\s\S]*?<annotation encoding="application\/x-tex">([\s\S]*?)<\/annotation>[\s\S]*?<\/span>(?:<\/span>)*/g, (m, tex) => `<span class="math-inline" data-tex="${tex}">${tex}</span>`);
    html = html.replace(/<mark class="highlight-([a-z]+?)(_background)?">([\s\S]*?)<\/mark>/g, (m, col, bg, t) => `<span class="${bg ? 'bg-' : 'c-'}${COLORS.includes(col) ? col : 'gray'}">${t}</span>`);
    html = html.replace(/<del>([\s\S]*?)<\/del>/g, '<s>$1</s>').replace(/<span style="border-bottom:0\.05em solid">([\s\S]*?)<\/span>/g, '<u>$1</u>');
    html = html.replace(/<img[^>]*class="icon"[^>]*>/g, '');
    html = html.replace(/<a href="([^"]+?\.html?)(?:#[^"]*)?"[^>]*>([\s\S]*?)<\/a>/g, (m, href, label) => (/^https?:/.test(href) ? m : `<span class="mention mention-page" data-page="path:${encodeURIComponent(resolve(dir, href))}">${stripTags(label)}</span>`));
    return cleanRich(html.replace(/\n/g, '<br>'));
  }
  // ── Bloques ──
  async function convert(nodes, dir, out = []) {
    for (const n of nodes) {
      if (n.nodeType === 3) { const t = n.text.trim(); if (t) out.push({ type: 'paragraph', content: { text: esc(t) } }); continue; }
      if (n.nodeType !== 1) continue;
      const t = tag(n), col = colorOf(n);
      const colorProps = col ? (col.bg ? { bg: col.color } : { color: col.color }) : {};
      const kidsOf = async (el) => { const ind = elems(el).find((x) => hasCls(x, 'indented')); return ind ? convert(ind.childNodes, dir) : []; };
      if (/^h[1-6]$/.test(t)) { out.push({ type: 'h' + Math.min(3, +t[1]), content: { text: inline(n, dir), ...colorProps } }); continue; }
      if (t === 'p') { const txt = inline(n, dir); out.push({ type: 'paragraph', content: { text: txt, ...colorProps }, children: await kidsOf(n) }); continue; }
      if (t === 'hr') { out.push({ type: 'divider', content: {} }); continue; }
      if (t === 'blockquote') { out.push({ type: 'quote', content: { text: inline(n, dir), ...colorProps } }); continue; }
      if (t === 'pre') { const code = n.querySelector('code') || n; const lang = /language-([\w+#-]+)/.exec(cls(code)); out.push({ type: 'code', content: { code: code.text, language: lang ? lang[1].toLowerCase().replace('plain', 'plain') : 'plain' } }); continue; }
      if (t === 'ul' || t === 'ol') {
        const todo = hasCls(n, 'to-do-list'), toggle = hasCls(n, 'toggle');
        for (const li of elems(n).filter((x) => tag(x) === 'li')) {
          if (toggle) {
            const det = li.querySelector('details'); const sum = det && det.querySelector('summary');
            const rest = det ? det.childNodes.filter((x) => x !== sum) : [];
            if (sum) sum.remove && sum.remove();
            out.push({ type: 'toggle', content: { text: sum ? inline(sum, dir) : '' }, children: await convert(rest, dir) });
            continue;
          }
          const nested = elems(li).filter((x) => ['ul', 'ol'].includes(tag(x)) || hasCls(x, 'indented'));
          nested.forEach((x) => x.remove());
          if (todo) {
            const checked = !!li.querySelector('.checkbox-on');
            li.querySelectorAll('.checkbox').forEach((x) => x.remove());
            out.push({ type: 'todo', content: { text: inline(li, dir).trim(), checked }, children: await convert(nested.flatMap((x) => (hasCls(x, 'indented') ? x.childNodes : [x])), dir) });
          } else out.push({ type: t === 'ol' ? 'numbered' : 'bulleted', content: { text: inline(li, dir).trim() }, children: await convert(nested.flatMap((x) => (hasCls(x, 'indented') ? x.childNodes : [x])), dir) });
        }
        continue;
      }
      if (t === 'details') { const sum = n.querySelector('summary'); const rest = n.childNodes.filter((x) => x !== sum); out.push({ type: 'toggle', content: { text: sum ? inline(sum, dir) : '' }, children: await convert(rest, dir) }); continue; }
      if (t === 'figure') {
        if (hasCls(n, 'callout')) {
          const divs = elems(n);
          const iconEl = divs[0] && (divs[0].querySelector('.icon') || divs[0].querySelector('img'));
          let icon = 'i:lightbulb:yellow';
          if (iconEl) icon = tag(iconEl) === 'img' ? (await asset(dir, iconEl.getAttribute('src'))) || icon : iconEl.text.trim() || icon;
          const body = divs[1] || n;
          const blocky = elems(body).some((x) => ['p', 'div', 'figure', 'ul', 'ol', 'table', 'h1', 'h2', 'h3', 'pre', 'blockquote', 'hr', 'details'].includes(tag(x)));
          let parts = [], firstText = '';
          if (blocky) { parts = await convert(body.childNodes, dir); if (parts.length && parts[0].type === 'paragraph' && !(parts[0].children || []).length) firstText = parts.shift().content.text; }
          else firstText = inline(body, dir);
          out.push({ type: 'callout', content: { icon, text: firstText, bg: col ? col.color : 'gray' }, children: parts });
          continue;
        }
        if (hasCls(n, 'link-to-page')) {
          const a = n.querySelector('a');
          if (a) out.push({ type: 'page', content: { page_id: 'path:' + encodeURIComponent(resolve(dir, a.getAttribute('href') || '')) } });
          continue;
        }
        // Marcador web (tarjeta con título, descripción, icono del sitio e imagen de portada)
        const bm = n.querySelector('a.bookmark') || (n.querySelector('.bookmark-info') && n.querySelector('a'));
        if (bm && /^https?:/.test(bm.getAttribute('href') || '')) {
          const q = (sel) => n.querySelector(sel);
          const meta = { title: q('.bookmark-title') ? q('.bookmark-title').text.trim() : '', description: q('.bookmark-description') ? q('.bookmark-description').text.trim() : '' };
          const fav = q('img.bookmark-icon'), cov = q('img.bookmark-image');
          if (fav) meta.favicon = fav.getAttribute('src');
          if (cov) meta.image = cov.getAttribute('src');
          const cap = n.querySelector('figcaption');
          out.push({ type: 'bookmark', content: { url: bm.getAttribute('href'), meta, ...(cap ? { caption: inline(cap, dir) } : {}) } });
          continue;
        }
        if (hasCls(n, 'equation')) { const ann = n.querySelector('annotation'); out.push({ type: 'equation', content: { tex: ann ? ann.text.trim() : n.text.trim() } }); continue; }
        if (hasCls(n, 'image') || n.querySelector('img')) {
          const img = n.querySelectorAll('img').find((x) => !hasCls(x, 'icon')) || n.querySelector('img'); const cap = n.querySelector('figcaption');
          const url = img && (await asset(dir, img.getAttribute('src')));
          if (url) out.push({ type: 'image', content: { url, caption: cap ? inline(cap, dir) : '' } });
          continue;
        }
        const a = n.querySelector('a');
        if (a && /^https?:/.test(a.getAttribute('href') || '')) { out.push({ type: hasCls(n, 'embed') ? 'embed' : 'bookmark', content: { url: a.getAttribute('href') } }); continue; }
        await convert(n.childNodes, dir, out); continue;
      }
      if (t === 'div' && hasCls(n, 'column-list')) {
        const cols = elems(n).filter((x) => hasCls(x, 'column'));
        const wOf = (x) => { const st = x.getAttribute('style') || ''; const f = /\*\s*([\d.]+)\s*\)\s*;?\s*$/.exec(st) || /\*\s*([\d.]+)\)/.exec(st); if (f) return parseFloat(f[1]) * 100; const m = /width:\s*([\d.]+)%/.exec(st); return m ? parseFloat(m[1]) : 0; };
        const ws = cols.map(wOf); const total = ws.reduce((a, b) => a + b, 0);
        const children = [];
        for (let i = 0; i < cols.length; i++) children.push({ type: 'column', content: { ratio: total ? Math.round(((ws[i] || total / cols.length) * cols.length / total) * 100) / 100 : 1 }, children: await convert(cols[i].childNodes, dir) });
        out.push({ type: 'column_list', content: {}, children });
        continue;
      }
      if (t === 'nav' && hasCls(n, 'table_of_contents')) { out.push({ type: 'toc', content: {} }); continue; }
      if (t === 'table' && hasCls(n, 'simple-table')) {
        const rows = n.querySelectorAll('tr').map((tr) => tr.querySelectorAll('th,td').map((td) => inline(td, dir)));
        if (rows.length) out.push({ type: 'table_simple', content: { rows, header: !!n.querySelector('thead') } });
        continue;
      }
      if ((t === 'div' && hasCls(n, 'collection-content')) || (t === 'table' && hasCls(n, 'collection-content'))) {
        const dbId = await importCollection(n, dir, null);
        if (dbId) out.push({ type: 'database', content: { page_id: dbId } });
        continue;
      }
      if (t === 'img') { const url = await asset(dir, n.getAttribute('src')); if (url) out.push({ type: 'image', content: { url } }); continue; }
      if (['script', 'style'].includes(t)) continue;
      if (t === 'div' || t === 'section' || t === 'span' || t === 'a') {
        const blockKids = elems(n).some((x) => ['p', 'div', 'figure', 'ul', 'ol', 'table', 'h1', 'h2', 'h3', 'pre', 'blockquote', 'hr', 'details', 'nav'].includes(tag(x)));
        if (blockKids) await convert(n.childNodes, dir, out);
        else { const txt = inline(n, dir); if (stripTags(txt).trim()) out.push({ type: 'paragraph', content: { text: txt } }); }
        continue;
      }
      const txt = inline(n, dir); if (stripTags(txt).trim()) out.push({ type: 'paragraph', content: { text: txt } });
    }
    // Notion deja párrafos vacíos como separación: se conservan como máximo de uno en uno
    return out.filter((b, i, arr) => !(b.type === 'paragraph' && !stripTags(b.content.text || '').trim() && !(b.children || []).length && (i === 0 || (arr[i - 1].type === 'paragraph' && !stripTags(arr[i - 1].content.text || '').trim()))));
  }

  // ── Bases de datos (tabla de la exportación HTML) ──
  const TYPE_FROM_SVG = { typesTitle: 'title', typesText: 'text', typesNumber: 'number', typesSelect: 'select', typesMultipleSelect: 'multi_select', typesStatus: 'status', typesDate: 'date', typesCheckbox: 'checkbox', typesUrl: 'url', typesEmail: 'email', typesPhoneNumber: 'phone', typesCreatedAt: 'created_time', typesFile: 'text', typesPerson: 'text', typesRelation: 'relation_pending', typesRollup: 'text', typesFormula: 'text', typesLastEditedTime: 'text', typesCreatedBy: 'text', typesLastEditedBy: 'text' };
  const rowFiles = new Set();
  const rowFolderUsed = new Set();
  const walked = new Set(); // carpetas ya importadas (no se repiten) // archivos .html que son filas (se importan dentro de su BD, no como páginas)
  // BD exportada como «Título <id>_all.csv»: sus filas son los .html de la carpeta «Título/» junto al CSV
  function csvRowDir(csv) {
    const d = path.posix.dirname(csv), base = path.posix.basename(csv).replace(/(_all)?\.csv$/i, '');
    const { title } = splitName(base);
    const folders = dirsOf(d === '.' ? '' : d).filter((e) => e.endsWith('/')).map((e) => e.slice(0, -1));
    const f = folders.find((x) => x === title) || folders.find((x) => norm(x) === norm(title)) || folders.find((x) => norm(splitName(x).title) === norm(title));
    return f ? (d === '.' ? '' : d + '/') + f : null;
  }
  const rowHtmls = (rd) => [...F.keys()].filter((k) => k.startsWith(rd + '/') && !k.slice(rd.length + 1).includes('/') && /\.html?$/i.test(k));
  function scanRows() {
    for (const k of F.keys()) {
      if (!/\.html?$/i.test(k)) continue;
      const html = F.get(k).toString('utf8');
      if (!html.includes('collection-content')) continue;
      const dir = path.posix.dirname(k);
      for (const m of html.matchAll(/<td class="cell-title"><a href="([^"]+)"/g)) rowFiles.add(resolve(dir, m[1]));
      for (const m of html.matchAll(/<a href="([^"]+?\.csv)"/g)) { const rd = csvRowDir(resolve(dir, m[1])); if (rd) for (const f of rowHtmls(rd)) rowFiles.add(f); }
      if (!/<table[^>]*collection-content/.test(html)) {
        const d = parse(html); for (const cc of d.querySelectorAll('.collection-content')) for (const a of cc.querySelectorAll('a')) { const hr = a.getAttribute('href') || ''; if (/\.html?$/i.test(hr) && !/^https?:/.test(hr)) rowFiles.add(resolve(dir, hr)); }
      }
    }
  }
  async function importCollection(node, dir, asPageId) {
    let table = tag(node) === 'table' ? node : node.querySelector('table.collection-content') || node.querySelector('table');
    const titleEl = node.querySelector && node.querySelector('.collection-title');
    const title = titleEl ? titleEl.text.trim() : 'Base de datos';
    const csvA = node.querySelectorAll ? node.querySelectorAll('a').find((a) => /\.csv$/i.test(a.getAttribute('href') || '')) : null;
    const csvPath = csvA && resolve(dir, csvA.getAttribute('href'));
    if (!table && csvPath && F.has(csvPath)) return importCsvCollection(csvPath, title, asPageId);
    if (!table) {
      // Otras disposiciones (galería, lista…): solo enlaces a las páginas de las filas
      const links = node.querySelectorAll('a').filter((a) => /\.html?(#.*)?$/i.test(a.getAttribute('href') || '') && !/^https?:/.test(a.getAttribute('href')));
      if (!links.length) return null;
      table = parse('<table><thead><tr><th>Nombre</th></tr></thead><tbody>' + links.map((a) => `<tr><td class="cell-title"><a href="${a.getAttribute('href')}">${esc(a.text.trim())}</a></td></tr>`).join('') + '</tbody></table>').querySelector('table');
    }
    const ths = table.querySelectorAll('thead th');
    const headers = ths.map((th) => th.text.trim() || 'Propiedad');
    const hints = {};
    ths.forEach((th, i) => { const svg = th.querySelector('svg'); const k = svg && Object.keys(TYPE_FROM_SVG).find((x) => (svg.getAttribute('class') || '').includes(x)); if (k && TYPE_FROM_SVG[k] !== 'title') hints[headers[i]] = TYPE_FROM_SVG[k]; });
    const trs = table.querySelectorAll('tbody tr');
    const records = [], rowLinks = [];
    for (const tr of trs) {
      const rec = {}; let link = null;
      tr.querySelectorAll('td').forEach((td, i) => {
        const h = headers[i]; if (!h) return;
        if (hasCls(td, 'cell-title')) { const a = td.querySelector('a'); if (a) link = resolve(dir, a.getAttribute('href') || ''); rec[h] = td.text.trim(); return; }
        const cb = td.querySelector('.checkbox'); if (cb) { rec[h] = hasCls(cb, 'checkbox-on') ? 'true' : 'false'; return; }
        const sel = td.querySelectorAll('.selected-value'); if (sel.length) { rec[h] = sel.map((x) => x.text.trim()).join(', '); return; }
        const time = td.querySelector('time'); if (time) { rec[h] = time.text.replace(/^@/, '').trim(); return; }
        rec[h] = td.text.trim();
      });
      records.push(rec); rowLinks.push(link);
    }
    // Tipos: los de la cabecera si se pueden aplicar; si no, se infieren de los valores
    const typed = {};
    for (const h of headers.slice(1)) {
      const k = hints[h];
      if (k === 'date' || k === 'created_time') { if (records.every((r) => !r[h] || toIsoDate(String(r[h]).split('→')[0]))) typed[h] = { type: k }; }
      else if (k === 'checkbox' || k === 'url' || k === 'email' || k === 'phone' || k === 'text') typed[h] = { type: k };
      else if (k === 'select' || k === 'status' || k === 'multi_select') {
        const vals = records.flatMap((r) => (r[h] ? (k === 'multi_select' ? String(r[h]).split(', ') : [String(r[h])]) : []));
        typed[h] = { type: k, options: [...new Set(vals)].map((name) => ({ name, group: k === 'status' ? (/complet|hecho|done|termin|leído|visto/i.test(name) ? 'done' : /curso|progress|doing|leyendo/i.test(name) ? 'in_progress' : 'todo') : undefined })) };
      } else if (k === 'number') { if (records.every((r) => !r[h] || !isNaN(parseFloat(String(r[h]).replace(/[^\d.,-]/g, '').replace(',', '.'))))) typed[h] = { type: 'number' }; }
    }
    return finishCollection({ title, headers, records, rowLinks, typed, asPageId });
  }
  async function importCsvCollection(csvPath, title, asPageId) {
    const parsed = Papa.parse(F.get(csvPath).toString('utf8').replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: true });
    const headers = (parsed.meta.fields || []).filter(Boolean);
    if (!headers.length) return null;
    // Valores con enlaces de Notion («Título (Carpeta/Título id.html)») → solo el título
    const records = parsed.data.map((r) => { const o = {}; for (const k of Object.keys(r)) o[k] = String(r[k] == null ? '' : r[k]).replace(/\s*\((?:[^()]|\([^()]*\))*?\.(?:html?|md)\)/g, '').trim(); return o; });
    // Filas → su página .html (por título; las «Untitled» por orden)
    const rd = csvRowDir(csvPath);
    const files = rd ? rowHtmls(rd) : [];
    const titleOf = (f) => { const d = parse(F.get(f).toString('utf8')); const t = d.querySelector('.page-title'); return t ? t.text.trim() : splitName(path.posix.basename(f).replace(/\.html?$/i, '')).title; };
    const pool = files.map((f) => ({ f, t: norm(titleOf(f)), used: false }));
    const rowLinks = records.map((rec) => {
      const want = norm(rec[headers[0]]);
      const hit = pool.find((x) => !x.used && x.t === want) || (!want ? pool.find((x) => !x.used && /^(untitled|sin título)$/.test(x.t)) : null);
      if (hit) { hit.used = true; return hit.f; }
      return null;
    });
    // Páginas de la carpeta que no están en el CSV (p. ej. filtradas): se añaden como filas
    for (const x of pool.filter((y) => !y.used)) { records.push({ [headers[0]]: titleOf(x.f) }); rowLinks.push(x.f); }
    return finishCollection({ title, headers, records, rowLinks, typed: {}, asPageId });
  }
  async function finishCollection({ title, headers, records, rowLinks, typed, asPageId }) {
    const res = await createDbFromRecords(c, { workspace_id, parent_id: asPageId ? null : currentParent, title, headers, records, userId, titleCol: headers[0], hints: typed });
    let dbId = res.database.id;
    if (asPageId) {
      // BD a página completa: la página ya creada pasa a ser la BD (se copian esquema, vistas y filas)
      await c.q('UPDATE pages SET is_database=true, db_schema=(SELECT db_schema FROM pages WHERE id=$2) WHERE id=$1', [asPageId, dbId]);
      await c.q('UPDATE views SET database_id=$1 WHERE database_id=$2', [asPageId, dbId]);
      await c.q('UPDATE pages SET database_id=$1 WHERE database_id=$2', [asPageId, dbId]);
      await c.q('DELETE FROM pages WHERE id=$1', [dbId]);
      dbId = asPageId;
    } else { await c.q('UPDATE pages SET is_inline=true WHERE id=$1', [dbId]); }
    created.push(dbId);
    log('Base de datos: ' + title + ' (' + records.length + ' filas)');
    for (let i = 0; i < rowLinks.length; i++) {
      const rowId = res.rowIds[i];
      created.push(rowId);
      if (!rowLinks[i]) continue;
      pathToId.set(rowLinks[i], rowId);
      if (F.has(rowLinks[i])) {
        await fillPage(rowId, rowLinks[i], { isRow: true });
        const rdir = path.posix.dirname(rowLinks[i]), rbase = path.posix.basename(rowLinks[i]).replace(/\.html?$/i, '');
        const folders = dirsOf(rdir === '.' ? '' : rdir).filter((e) => e.endsWith('/')).map((e) => e.slice(0, -1));
        const f = findFolder(rbase, folders, rowFolderUsed);
        const full = (rdir === '.' ? '' : rdir + '/') + (f || '');
        if (f && hasPages(full)) { rowFolderUsed.add(f); await walk(full, rowId, 1); }
      }
    }
    const withCover = await c.one('SELECT count(*)::int n, count(cover)::int c FROM pages WHERE database_id=$1 AND deleted_at IS NULL', [dbId]);
    if (withCover.n && withCover.c * 2 >= withCover.n) {
      await c.q("UPDATE views SET name='Galería', type='gallery', config = config || $2 WHERE database_id=$1 AND position=1", [dbId, { card_cover: 'cover', card_size: 'medium' }]);
      await c.q("INSERT INTO views (database_id, name, type, config, position) SELECT $1, 'Tabla', 'table', config - 'card_cover' - 'card_size', 2 FROM views WHERE database_id=$1 AND position=1", [dbId]);
    }
    return dbId;
  }

  // ── Páginas ──
  let currentParent = root.id;
  async function fillPage(pageId, file, { isRow = false } = {}) {
    const dir = path.posix.dirname(file);
    const doc = parse(F.get(file).toString('utf8'), { blockTextElements: { script: false, style: false } });
    const header = doc.querySelector('header');
    const patch = {};
    const cover = header && header.querySelector('.page-cover-image');
    if (cover) {
      patch.cover = await asset(dir, cover.getAttribute('src'));
      const m = /object-position:\s*\S+\s+([\d.]+)%/.exec(cover.getAttribute('style') || '');
      if (m && +m[1] >= 0 && +m[1] <= 100) await c.q('UPDATE pages SET cover_pos=$2 WHERE id=$1', [pageId, +m[1]]);
    }
    const iconHolder = header && header.querySelector('.page-header-icon');
    if (iconHolder) { const img = iconHolder.querySelector('img'); patch.icon = img ? await asset(dir, img.getAttribute('src')) : iconHolder.text.trim() || null; }
    if (patch.cover || patch.icon) await c.q('UPDATE pages SET cover=COALESCE($2,cover), icon=COALESCE($3,icon) WHERE id=$1', [pageId, patch.cover || null, patch.icon || null]);
    const body = doc.querySelector('.page-body');
    const prev = currentParent; currentParent = pageId;
    // BD a página completa: no hay cuerpo, solo la tabla
    const coll = doc.querySelector('table.collection-content') || doc.querySelector('div.collection-content');
    const onlyTable = !isRow && (!body || !elems(body).length) && coll;
    if (onlyTable) { await importCollection(coll, dir, pageId); currentParent = prev; return; }
    if (!body) { currentParent = prev; return; }
    const blocks = await convert(body.childNodes, dir);
    currentParent = prev;
    if (blocks.length) await P.insertBlockTree(c, pageId, null, blocks, userId);
    else if (!isRow) { const t = (doc.querySelector('.page-title') || {}).text || file; log('Aviso: «' + String(t).trim() + '» no tiene contenido en el ZIP'); diag.empty.push({ file, html: F.get(file).toString('utf8').slice(0, 40000) }); }
  }
  const dirsOf = (d) => { const pre = d ? d + '/' : ''; const s = new Set(); for (const k of F.keys()) if (k.startsWith(pre)) { const rest = k.slice(pre.length); s.add(rest.split('/')[0] + (rest.includes('/') ? '/' : '')); } return [...s]; };
  const hasPages = (d) => [...F.keys()].some((k) => k.startsWith(d + '/') && /\.html?$/i.test(k) && !rowFiles.has(k) && ![...walked].some((w) => w && (w === d || w.startsWith(d + '/')) && k.startsWith(w + '/')));
  function findFolder(base, folders, used) {
    if (folders.includes(base) && !used.has(base)) return base;
    const { title, nid } = splitName(base);
    const free = folders.filter((f) => !used.has(f));
    return (nid && free.find((x) => splitName(x).nid === nid)) || free.find((x) => norm(splitName(x).title) === norm(title)) || free.find((x) => { const t = norm(splitName(x).title); return t.length >= 8 && norm(title).startsWith(t); }) || null;
  }
  async function walk(dir, parentId, depth) {
    if (depth > 30 || walked.has(dir)) return;
    walked.add(dir);
    const pre = dir ? dir + '/' : '';
    const entries = dirsOf(dir);
    const htmls = entries.filter((e) => /\.html?$/i.test(e) && !rowFiles.has(pre + e) && e !== 'index.html');
    const folders = entries.filter((e) => e.endsWith('/')).map((e) => e.slice(0, -1));
    const used = new Set();
    for (const h of htmls) {
      const file = pre + h;
      const base = h.replace(/\.html?$/i, '');
      const doc = parse(F.get(file).toString('utf8'));
      const t = doc.querySelector('.page-title') || doc.querySelector('title');
      const title = t ? t.text.trim() : splitName(base).title;
      const page = await P.createPage(c, { workspace_id, parent_id: parentId, title, userId });
      pathToId.set(file, page.id); created.push(page.id);
      log('Página: ' + title);
      await fillPage(page.id, file);
      const freeF = folders.filter((f) => !used.has(f) && !walked.has(pre + f) && hasPages(pre + f));
      const folder = findFolder(base, folders, used) || (htmls.length === 1 && freeF.length === 1 ? freeF[0] : null);
      if (folder) { used.add(folder); if (hasPages(pre + folder)) await walk(pre + folder, page.id, depth + 1); }
    }
    for (const f of folders) if (!used.has(f) && !walked.has(pre + f) && hasPages(pre + f)) {
      const page = await P.createPage(c, { workspace_id, parent_id: parentId, title: splitName(f).title, userId });
      created.push(page.id);
      await walk(pre + f, page.id, depth + 1);
    }
  }
  const diag = { at: new Date().toISOString(), files: [...F.keys()].map((k) => [k, F.sizeOf(k)]), empty: [] };
  scanRows();
  // Si solo hay una página raíz (lo normal al exportar «Mi Espacio Personal»), esa página ES la raíz importada
  await walk('', root.id, 0);
  // Filas cuyo archivo existe pero no estaban en ninguna tabla procesada → se tratan como páginas sueltas
  // (no debería ocurrir; se registran para depurar)
  // ── Resolver enlaces «path:» → ids de página ──
  const bl = await c.many("SELECT b.id, b.type, b.content FROM blocks b WHERE b.page_id = ANY($1) AND (b.content::text LIKE '%path:%')", [created]);
  for (const b of bl) {
    const ct = Object.assign({}, b.content);
    if (b.type === 'page' && String(ct.page_id || '').startsWith('path:')) {
      const id = pathToId.get(decodeURIComponent(ct.page_id.slice(5)));
      if (id) await c.q('UPDATE blocks SET content=$2 WHERE id=$1', [b.id, { page_id: id }]);
      else await c.q("UPDATE blocks SET type='paragraph', content=$2 WHERE id=$1", [b.id, { text: esc(path.posix.basename(decodeURIComponent(ct.page_id.slice(5))).replace(/\s[0-9a-f]{32}\.html?$/, '')) }]);
      continue;
    }
    if (ct.text) {
      ct.text = ct.text.replace(/<span([^>]*?)data-page="path:([^"]+)"([^>]*)>([\s\S]*?)<\/span>/g, (m, pre, p, post, label) => { const id = pathToId.get(decodeURIComponent(p)); return id ? `<span${pre}data-page="${id}"${post}>${label}</span>` : label; });
      await c.q('UPDATE blocks SET content=$2 WHERE id=$1', [b.id, ct]);
    }
  }
  try { require('fs').writeFileSync('/tmp/bloques-import-' + Date.now() + '.json', JSON.stringify(diag)); } catch { /* diagnóstico opcional */ }
  // Las subpáginas que ya aparecen como enlace en su padre se colocan en el orden del enlace (no se duplican en «Subpáginas»)
  for (const id of created) await P.refreshSearch(id, c);
  // Si la exportación tiene una única página principal, se usa como raíz en lugar de «Importado de Notion»
  const tops = await c.many('SELECT id, title FROM pages WHERE parent_id=$1 AND deleted_at IS NULL', [root.id]);
  if (tops.length === 1) {
    await c.q('UPDATE pages SET parent_id=$2 WHERE id=$1', [tops[0].id, parent_id || null]);
    await c.q('DELETE FROM pages WHERE id=$1', [root.id]);
    return { page: Object.assign({}, tops[0]), count: created.length };
  }
  return { page: root, count: created.length };
}

/** ¿Es una exportación HTML de Notion? */
function isNotionHtmlZip(keys, getText) {
  const html = keys.filter((k) => /\.html?$/i.test(k));
  if (!html.length) return false;
  return html.slice(0, 5).some((k) => { const t = getText(k); return /<article[^>]+class="page /.test(t) || /class="page-title"/.test(t); });
}

module.exports = { importNotionHtmlZip, isNotionHtmlZip, mapIcon };
