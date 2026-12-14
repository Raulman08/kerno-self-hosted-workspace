// Editor de bloques
import { h, ensureFont, fontStack, fontPicker, $, $$, esc, strip, debounce, throttle, toast, errToast, popover, menu, modal, emojiPicker, pickFile, COLORS, COLOR_NAMES, iconHtml, avatar, fmtDate, copyText, promptBox, confirmBox, keyNav, todayIso, closeAllPops, pushUndo, isMouseSelecting } from './ui.js';
import * as A from './api.js';
import { blockSelectionMixin, readClip, cleanInline } from './clipboard.js';
import { historyMixin } from './history.js';
import { state, go, setTitle, titleOf } from './state.js';
import { renderDatabase, renderRowProps } from './database.js';

const TEXT = ['paragraph', 'h1', 'h2', 'h3', 'bulleted', 'numbered', 'todo', 'toggle', 'quote', 'callout', 'h1_toggle', 'h2_toggle', 'h3_toggle'];
const CHILDREN_OK = ['paragraph', 'bulleted', 'numbered', 'todo', 'toggle', 'quote', 'callout', 'h1_toggle', 'h2_toggle', 'h3_toggle', 'synced', 'column_list', 'column'];
const LANGS = ['plain', 'bash', 'c', 'cpp', 'csharp', 'css', 'dart', 'diff', 'dockerfile', 'go', 'graphql', 'haskell', 'html', 'java', 'javascript', 'json', 'kotlin', 'latex', 'lua', 'makefile', 'markdown', 'matlab', 'nginx', 'objectivec', 'perl', 'php', 'powershell', 'python', 'r', 'ruby', 'rust', 'scala', 'scss', 'shell', 'sql', 'swift', 'toml', 'typescript', 'vbnet', 'xml', 'yaml'];
const TYPE_LABEL = { paragraph: 'Texto', h1: 'Encabezado 1', h2: 'Encabezado 2', h3: 'Encabezado 3', bulleted: 'Lista con viñetas', numbered: 'Lista numerada', todo: 'Lista de tareas', toggle: 'Lista desplegable', quote: 'Cita', callout: 'Llamada', h1_toggle: 'Encabezado desplegable 1', h2_toggle: 'Encabezado desplegable 2', h3_toggle: 'Encabezado desplegable 3', code: 'Código' };
const TYPE_ICON = { paragraph: 'i:type', h1: 'H1', h2: 'H2', h3: 'H3', bulleted: 'i:list', numbered: 'i:list-ordered', todo: 'i:check-square', toggle: 'i:toggle', quote: 'i:quote', callout: 'i:callout', h1_toggle: '▸H1', h2_toggle: '▸H2', h3_toggle: '▸H3', code: '</>' };
const PH = { paragraph: "Escribe '/' para comandos, '@' para mencionar…", h1: 'Encabezado 1', h2: 'Encabezado 2', h3: 'Encabezado 3', bulleted: 'Lista', numbered: 'Lista', todo: 'Tarea', toggle: 'Desplegable', quote: 'Cita vacía', callout: 'Escribe algo…', h1_toggle: 'Encabezado desplegable 1', h2_toggle: 'Encabezado desplegable 2', h3_toggle: 'Encabezado desplegable 3' };
const posBetween = (a, b) => (a == null && b == null ? 1 : a == null ? b - 1 : b == null ? a + 1 : (a + b) / 2);
const toggleOpen = new Set(JSON.parse(sessionStorage.getItem('bq-open-toggles') || '[]'));
const saveToggles = () => { try { sessionStorage.setItem('bq-open-toggles', JSON.stringify([...toggleOpen].slice(-500))); } catch { /* */ } };
// ───────── Enlaces automáticos (google.com, www.x.es, https://…) ─────────
const TLDS = 'com|es|org|net|io|dev|app|ai|co|eu|info|me|tv|gg|xyz|uk|de|fr|it|pt|mx|ar|cl|pe|us|ly|to|so|cat|gal|eus|edu|gov|tech|site|online|store|shop|blog|news|link|page|pro|biz|ch|nl|be|at|se|no|fi|dk|pl|ru|jp|cn|in|br|ca|au|nz|ie|is|fm|sh|cc|ws|im';
const URL_SRC = `(?:https?:\\/\\/[^\\s<>"]+|www\\.[^\\s<>"]+|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+(?:${TLDS})(?::\\d{2,5})?(?:[/?#][^\\s<>"]*)?)`;
const URL_FULL = new RegExp(`^${URL_SRC}$`, 'i');
const URL_ANY = new RegExp(`(^|[\\s(\\[{"'¿¡])(${URL_SRC})`, 'gi');
const trimUrl = (s) => { while (/[.,;:!?)\]}'"»]$/.test(s)) { if (s.endsWith(')') && (s.match(/\(/g) || []).length >= (s.match(/\)/g) || []).length) break; s = s.slice(0, -1); } return s; };
const hrefOf = (s) => (/^https?:\/\//i.test(s) ? s : 'https://' + s);
const NO_LINK = 'a,code,pre,.mention,.math-inline,[contenteditable="false"]';
function wrapLink(textNode, start, len) {
  const mid = textNode.splitText(start); const rest = mid.splitText(len);
  const a = document.createElement('a'); a.href = hrefOf(mid.data);
  mid.parentNode.insertBefore(a, mid); a.append(mid);
  return rest;
}
/** Convierte en enlace todo texto con forma de URL dentro de root. Devuelve true si cambió algo */
function linkifyAll(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement && n.parentElement.closest(NO_LINK) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
  let changed = false;
  for (let node of nodes) {
    for (;;) {
      URL_ANY.lastIndex = 0; const m = URL_ANY.exec(node.data); if (!m) break;
      const url = trimUrl(m[2]); if (!url || (!/^(https?:\/\/|www\.)/i.test(url) && !URL_FULL.test(url))) break;
      node = wrapLink(node, m.index + m[1].length, url.length); changed = true;
    }
  }
  return changed;
}
/** Convierte en enlace la palabra justo antes del cursor (al escribir espacio o Intro). skip = caracteres ya escritos tras ella */
function linkifyBeforeCaret(rt, skip = 0) {
  const s = getSelection(); if (!s.rangeCount || !s.isCollapsed) return false;
  const node = s.anchorNode, off = s.anchorOffset;
  if (!node || node.nodeType !== 3 || !rt.contains(node) || (node.parentElement && node.parentElement.closest(NO_LINK))) return false;
  const before = node.data.slice(0, off - skip); const m = /(\S+)$/.exec(before); if (!m) return false;
  const lead = (/^[(\[{"'¿¡]+/.exec(m[1]) || [''])[0]; const url = trimUrl(m[1].slice(lead.length));
  if (!url || !URL_FULL.test(url) || /@/.test(m[1])) return false;
  const start = m.index + lead.length;
  const rest = wrapLink(node, start, url.length);
  const r = document.createRange(); r.setStart(rest, off - start - url.length); r.collapse(true); s.removeAllRanges(); s.addRange(r);
  return true;
}

// ───────── Utilidades de cursor ─────────
function textOffset(root, node, off) {
  const r = document.createRange(); r.setStart(root, 0);
  try { r.setEnd(node, off); } catch { return 0; }
  return r.toString().length;
}
export function caretOffset(el) { const s = getSelection(); if (!s.rangeCount || !el.contains(s.anchorNode)) return null; return textOffset(el, s.focusNode, s.focusOffset); }
export function setCaret(el, offset) {
  el.focus();
  const s = getSelection(); const r = document.createRange();
  if (offset == null || offset < 0) { r.selectNodeContents(el); r.collapse(false); s.removeAllRanges(); s.addRange(r); return; }
  const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let n, left = offset;
  while ((n = tw.nextNode())) { if (left <= n.length) { r.setStart(n, left); r.collapse(true); s.removeAllRanges(); s.addRange(r); return; } left -= n.length; }
  r.selectNodeContents(el); r.collapse(false); s.removeAllRanges(); s.addRange(r);
}
const atStart = (el) => { const s = getSelection(); return s.isCollapsed && caretOffset(el) === 0; };
const atEnd = (el) => { const s = getSelection(); return s.isCollapsed && caretOffset(el) === el.textContent.length; };
function caretRect() {
  const s = getSelection(); if (!s.rangeCount) return null;
  const r = s.getRangeAt(0).cloneRange(); let rect = r.getClientRects()[0];
  if (!rect) { const span = document.createElement('span'); span.textContent = '​'; r.insertNode(span); rect = span.getBoundingClientRect(); span.remove(); }
  return rect;
}
/** HTML limpio de un elemento editable (las fórmulas en línea se guardan como data-tex) */
export function cleanHtml(el) {
  const c = el.cloneNode(true);
  $$('.math-inline', c).forEach((m) => { m.textContent = m.dataset.tex || ''; });
  $$('.remote-caret', c).forEach((m) => m.remove());
  let html = c.innerHTML.replace(/<div><br><\/div>/g, '<br>').replace(/<\/?div>/g, (t) => (t === '<div>' ? '<br>' : ''));
  if (html === '<br>') html = '';
  return html;
}
export function renderInline(el) {
  $$('[data-font]', el).forEach((m) => ensureFont(m.dataset.font));
  $$('.math-inline', el).forEach((m) => { m.setAttribute('contenteditable', 'false'); const tex = m.dataset.tex || m.textContent; m.dataset.tex = tex; try { window.katex.render(tex, m, { throwOnError: false }); } catch { m.textContent = tex; } });
  $$('.mention', el).forEach((m) => { m.setAttribute('contenteditable', 'false'); if (m.dataset.page) { const t = titleOf(m.dataset.page); if (t) m.textContent = t; } if (m.dataset.reminder) m.classList.add('has-rem'); });
}

// ───────── Editor ─────────
export class PageEditor {
  constructor(root, data, opts = {}) {
    this.root = root; this.opts = opts; this.comments = [];
    this.load(data);
    this.saveTimers = new Map();
    this.unsubs = [];
    // iPhone/Android: la selección con el dedo no lanza mouseup, así que se escucha selectionchange
    const selCheck = () => {
      const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed) return;
      const n = sel.anchorNode && (sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode);
      const rt = n && n.closest && n.closest('.rt');
      // Si hay otro menú abierto (selector de fuente, colores…) no se toca; la barra de formato sí se renueva
      if (!rt || !rt._block || !this.root.contains(rt) || document.querySelector('.pop:not(.toolbar-pop)')) return;
      const r = sel.getRangeAt(0);
      if (this._barRange && this._barRange.compareBoundaryPoints(Range.START_TO_START, r) === 0 && this._barRange.compareBoundaryPoints(Range.END_TO_END, r) === 0 && document.querySelector('.pop.toolbar-pop')) return;
      this.maybeToolbar(rt, rt._block);
    };
    // Con el ratón la barra sale al soltar el botón (no mientras se arrastra); en el móvil, tras una pausa
    this._onSel = debounce(() => { if (!isMouseSelecting()) selCheck(); }, 450);
    this._onSelEnd = () => selCheck();
    document.addEventListener('selectionchange', this._onSel);
    document.addEventListener('bq:selectend', this._onSelEnd);
    this.render();
    this.initBlockSelection();
    this.initHistory();
    // La barra de formato se cierra en cuanto deja de haber texto seleccionado (p. ej. al hacer clic para seguir escribiendo)
    this._onSelClose = () => {
      const pop = this._barPop; if (!pop || pop.closed) return;
      if (document.querySelector('.pop:not(.toolbar-pop)')) return;
      const s = getSelection();
      if (!s.rangeCount || s.isCollapsed) pop.close();
    };
    document.addEventListener('selectionchange', this._onSelClose);
    this.unsubs.push(() => document.removeEventListener('selectionchange', this._onSelClose));
    this.bindRealtime();
  }
  load(data) {
    this.data = data; this.page = data.page; this.level = data.level;
    this.canEdit = ['edit', 'full'].includes(this.level);
    this.all = new Map(); this.syncedSrc = {};
    data.blocks.forEach((b) => this.all.set(b.id, b));
    for (const [src, s] of Object.entries(data.synced || {})) {
      this.syncedSrc[src] = s;
      (s.blocks || []).forEach((b) => this.all.set(b.id, b));
    }
    (data.refs || []).forEach((r) => setTitle(r.id, r.title, r.icon));
    (data.children || []).forEach((r) => setTitle(r.id, r.title, r.icon));
  }
  destroy() { document.removeEventListener('selectionchange', this._onSel); document.removeEventListener('bq:selectend', this._onSelEnd); this.unsubs.forEach((u) => u()); this.flushAll(); Object.keys(this.syncedSrc).forEach((s) => A.ws.unsub('synced:' + s)); $$('.block[data-type="synced"]', this.root).forEach((x) => A.ws.unsub('synced:' + x.dataset.id)); }
  editableFor(b) {
    if (!b) return this.canEdit;
    if (b.page_id === this.page.id) return this.canEdit;
    const src = Object.values(this.syncedSrc).find((s) => s.page_id === b.page_id);
    return src ? ['edit', 'full'].includes(src.level) : this.canEdit;
  }
  pageIdForParent(pid) {
    if (!pid) return this.page.id;
    const b = this.all.get(pid); if (b) return b.page_id;
    const s = this.syncedSrc[pid]; return s ? s.page_id : this.page.id;
  }
  children(pid) {
    const out = [];
    for (const b of this.all.values()) if ((b.parent_id || null) === (pid || null) && (pid || b.page_id === this.page.id)) out.push(b);
    return out.sort((a, b) => a.position - b.position);
  }

  // ───────── Render ─────────
  render() {
    const focus = this.focusState();
    this.root.innerHTML = '';
    this.root.classList.add('blocks');
    const kids = this.children(null);
    this.renderList(this.root, kids);
    if (this.canEdit) {
      const hint = h('div', { class: 'add-block-hint' }, kids.length ? '' : 'Haz clic para empezar a escribir, o pulsa «/» para insertar bloques');
      hint.addEventListener('click', () => {
        const last = kids[kids.length - 1];
        if (last && TEXT.includes(last.type) && !strip(last.content.text || '').trim() && !this.children(last.id).length) return this.focusBlock(last.id, -1);
        this.createBlock({ parent_id: null, after: last ? last.id : null, type: 'paragraph' });
      });
      this.root.append(hint);
    }
    this.restoreFocus(focus);
  }
  renderList(container, list) {
    let num = 0;
    for (const b of list) {
      num = b.type === 'numbered' ? num + 1 : 0;
      container.append(this.renderBlock(b, num));
    }
  }
  rerenderBlock(id) {
    const old = this.root.querySelector(`.block[data-id="${id}"]`);
    const b = this.all.get(id);
    if (!old || !b) return this.render();
    const focus = this.focusState();
    const parent = old.parentElement;
    let num = 0;
    if (b.type === 'numbered') { let p = old.previousElementSibling; num = 1; while (p && p.dataset.type === 'numbered') { num++; p = p.previousElementSibling; } }
    const el = this.renderBlock(b, num);
    parent.replaceChild(el, old);
    // Renumerar listas siguientes
    let n = el.nextElementSibling, k = num;
    while (n && n.dataset.type === 'numbered') { k++; const m = $('.marker.num', n); if (m) m.textContent = k + '.'; n = n.nextElementSibling; }
    this.restoreFocus(focus);
  }
  focusState() {
    const a = document.activeElement;
    if (!a || !this.root.contains(a)) return null;
    const blk = a.closest('.block');
    return blk ? { id: blk.dataset.id, offset: a.isContentEditable ? caretOffset(a) : null, cell: a.dataset.cell } : null;
  }
  restoreFocus(f) {
    if (!f) return;
    const el = this.root.querySelector(`.block[data-id="${f.id}"] ${f.cell ? `[data-cell="${f.cell}"]` : '.rt'}`);
    if (el) setCaret(el, f.offset);
  }
  blockEl(id) { return this.root.querySelector(`.block[data-id="${id}"]`); }
  focusBlock(id, offset = -1) {
    const el = this.root.querySelector(`.block[data-id="${id}"] > .bb .rt, .block[data-id="${id}"] > .bb .callout .rt`);
    if (el) { setCaret(el, offset); return true; }
    return false;
  }

  renderBlock(b, num) {
    const editable = this.editableFor(b);
    const c = b.content || {};
    const el = h('div', { class: `block t-${b.type}` + (c.bg && c.bg !== 'default' ? ' bgc' : '') + (c.wide && !b.parent_id ? ' wide-block' : ''), dataset: { id: b.id, type: b.type }, id: 'b-' + b.id });
    const bb = h('div', { class: 'bb' + (c.bg && c.bg !== 'default' ? ' bg-' + c.bg : '') });
    el.append(bb);
    if (editable) bb.append(this.handle(b, el));
    const body = this.renderBody(b, el, editable, num);
    if (body) bb.append(body);
    // Tarjetas (marcadores web): se pueden coger y arrastrar enteras, como en Notion
    if (editable && body && body.classList && body.classList.contains('bookmark')) { this.makeDraggable(body, b, el); body.classList.add('drag-card'); }
    const open = toggleOpen.has(b.id);
    if (CHILDREN_OK.includes(b.type) && !['column_list', 'column', 'synced', 'callout'].includes(b.type)) {
      const kids = this.children(b.id);
      const isToggle = /toggle/.test(b.type);
      if (kids.length || (isToggle && open)) {
        const cc = h('div', { class: 'block-children' + (isToggle && !open ? ' hidden' : '') });
        if (isToggle && open && !kids.length && editable) cc.append(h('div', { class: 'toggle-empty', onclick: () => this.createBlock({ parent_id: b.id, type: 'paragraph' }) }, 'Desplegable vacío. Haz clic o arrastra bloques aquí.'));
        this.renderList(cc, kids);
        el.append(cc);
      }
    }
    const nComments = this.comments.filter((x) => x.block_id === b.id && !x.resolved && !x.parent_id).length;
    if (nComments) { el.classList.add('has-comment'); bb.append(h('span', { class: 'comment-count', title: 'Comentarios', onclick: () => this.opts.onComments && this.opts.onComments(b.id) }, 'i:comment ' + nComments)); }
    if (editable) this.bindDnD(el, b);
    return el;
  }
  handle(b, el) {
    const plus = h('button', { class: 'icon-btn', title: 'Añadir bloque debajo (Alt: encima)', onclick: (e) => {
      if (e.altKey) return this.createBlock({ parent_id: b.parent_id, before: b.id, type: 'paragraph', slash: true });
      this.createBlock({ parent_id: b.parent_id, after: b.id, type: 'paragraph', slash: true });
    } }, 'i:plus');
    const drag = h('button', { class: 'icon-btn drag', title: 'Arrastra para mover · clic para opciones', draggable: 'true' }, 'i:grip');
    drag.addEventListener('click', () => this.blockMenu(b, drag));
    this.makeDraggable(drag, b, el);
    return h('div', { class: 'block-handle' }, plus, drag);
  }
  /** Convierte `src` en origen de arrastre del bloque b (asa ⋮⋮ o la propia tarjeta) */
  makeDraggable(src, b, el) {
    src.draggable = true;
    src.addEventListener('dragstart', (e) => { e.stopPropagation(); this.dragId = b.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/x-bloques-block', b.id); e.dataTransfer.setDragImage(el, 10, 10); el.style.opacity = '.4'; });
    src.addEventListener('dragend', () => { el.style.opacity = ''; this.dragId = null; this.clearDrop(); });
  }
  makeRt(b, editable, cls = '') {
    const rt = h('div', { class: 'rt ' + cls, 'data-ph': PH[b.type] || '', spellcheck: 'true' });
    rt.innerHTML = b.content.text || '';
    linkifyAll(rt);
    renderInline(rt);
    if (b.content.font) { ensureFont(b.content.font); rt.style.fontFamily = fontStack(b.content.font); }
    rt._block = b;
    if (editable) { rt.contentEditable = 'true'; this.bindRt(rt, b); }
    rt.addEventListener('click', (e) => this.onRtClick(e, b));
    return rt;
  }
  renderBody(b, el, editable, num) {
    const c = b.content || {};
    const color = c.color && c.color !== 'default' ? ' c-' + c.color : '';
    switch (b.type) {
      case 'paragraph': case 'h1': case 'h2': case 'h3': case 'quote': return this.makeRt(b, editable, color);
      case 'bulleted': return h('div', { class: 'row grow', style: { alignItems: 'flex-start', gap: '0' } }, h('div', { class: 'marker' }, ['•', '◦', '▪'][this.depth(b) % 3]), this.makeRt(b, editable, color));
      case 'numbered': { const d = this.depth(b) % 3; const label = d === 1 ? String.fromCharCode(96 + ((num - 1) % 26) + 1) : d === 2 ? ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'][(num - 1) % 10] : num; return h('div', { class: 'row grow', style: { alignItems: 'flex-start', gap: '0' } }, h('div', { class: 'marker num' }, label + '.'), this.makeRt(b, editable, color)); }
      case 'todo': {
        const cb = h('input', { type: 'checkbox' }); cb.checked = !!c.checked; cb.disabled = !editable;
        cb.addEventListener('change', () => { b.content.checked = cb.checked; el.classList.toggle('todo-done', cb.checked); this.saveContent(b, { checked: cb.checked }); });
        if (c.checked) el.classList.add('todo-done');
        return h('div', { class: 'row grow', style: { alignItems: 'flex-start', gap: '0' } }, h('div', { class: 'marker' }, cb), this.makeRt(b, editable, color));
      }
      case 'toggle': case 'h1_toggle': case 'h2_toggle': case 'h3_toggle': {
        const open = toggleOpen.has(b.id);
        const arrow = h('div', { class: 'toggle-arrow' + (open ? ' open' : '') }, 'i:chevron-right');
        arrow.addEventListener('click', () => { if (toggleOpen.has(b.id)) toggleOpen.delete(b.id); else toggleOpen.add(b.id); saveToggles(); this.rerenderBlock(b.id); });
        return h('div', { class: 'row grow', style: { alignItems: 'flex-start', gap: '0' } }, arrow, this.makeRt(b, editable, color));
      }
      case 'callout': {
        const icon = h('div', { class: 'callout-icon', html: iconHtml(c.icon || 'i:lightbulb:yellow') });
        if (editable) icon.addEventListener('click', () => emojiPicker(icon, (e) => { b.content.icon = e || 'i:lightbulb:yellow'; icon.innerHTML = iconHtml(b.content.icon); this.saveContent(b, { icon: b.content.icon }); }, { allowRemove: false }));
        const bodyEl = h('div', { class: 'callout-body' }, this.makeRt(b, editable, c.text_color && c.text_color !== 'default' ? ' c-' + c.text_color : ''));
        const kids = this.children(b.id);
        if (kids.length) { const cc = h('div', { class: 'block-children', style: { paddingLeft: '0' } }); this.renderList(cc, kids); bodyEl.append(cc); }
        return h('div', { class: 'callout bg-' + (c.bg || c.calloutBg || (c.color && c.color !== 'default' ? c.color : 'gray')) }, icon, bodyEl);
      }
      case 'divider': return h('div', { class: 'divider' }, h('hr'));
      case 'code': return this.codeBody(b, editable);
      case 'equation': return this.equationBody(b, editable);
      case 'image': case 'video': case 'audio': case 'file': case 'pdf': return this.mediaBody(b, editable);
      case 'bookmark': return this.bookmarkBody(b, editable);
      case 'embed': return this.embedBody(b, editable);
      case 'toc': return this.tocBody();
      case 'breadcrumb': return h('div', { class: 'row small muted', style: { padding: '4px 2px', flexWrap: 'wrap' } }, (this.data.breadcrumbs || []).map((x, i, arr) => [h('a', { style: { cursor: 'pointer' }, onclick: () => go('/p/' + x.id) }, (x.icon && !/^(http|\/)/.test(x.icon) ? x.icon + ' ' : '') + (x.title || 'Sin título')), i < arr.length - 1 ? ' / ' : '']));
      case 'column_list': return this.columnsBody(b, editable);
      case 'column': { const box = h('div', { class: 'grow' }); this.renderList(box, this.children(b.id)); return box; }
      case 'synced': return this.syncedBody(b, editable);
      case 'button': return this.buttonBody(b, editable);
      case 'page': case 'database': return this.pageRefBody(b, editable);
      case 'linked_view': return this.linkedViewBody(b, editable);
      case 'table_simple': return this.tableBody(b, editable);
    }
    return h('div', { class: 'faint small' }, 'Bloque desconocido: ' + b.type);
  }
  depth(b) { let d = 0, p = b.parent_id; while (p && this.all.get(p) && ['bulleted', 'numbered'].includes(this.all.get(p).type)) { d++; p = this.all.get(p).parent_id; } return d; }

  // ───────── Cuerpos especiales ─────────
  codeBody(b, editable) {
    const c = b.content;
    const lang = h('select', { disabled: !editable }, LANGS.map((l) => h('option', { value: l, selected: l === (c.language || 'plain') }, l)));
    lang.addEventListener('change', () => { b.content.language = lang.value; this.saveContent(b, { language: lang.value }); show(); });
    const copy = h('button', { class: 'btn sm ghost', onclick: () => copyText(b.content.code || '') }, 'Copiar');
    const pre = h('pre', null, h('code', { class: 'hljs' }));
    const ta = h('textarea', { spellcheck: 'false', class: 'hidden' });
    const wrap = h('div', { class: 'code-block' }, h('div', { class: 'code-bar' }, lang, copy), pre, ta);
    const show = () => {
      const code = b.content.code || '';
      const el = pre.firstChild;
      try { el.innerHTML = window.hljs && b.content.language !== 'plain' && window.hljs.getLanguage(b.content.language) ? window.hljs.highlight(code, { language: b.content.language }).value : esc(code); } catch { el.textContent = code; }
      if (!code) el.innerHTML = '<span class="faint">Escribe código…</span>';
    };
    show();
    const fit = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; };
    if (editable) {
      pre.addEventListener('click', () => { pre.classList.add('hidden'); ta.classList.remove('hidden'); ta.value = b.content.code || ''; fit(); ta.focus(); });
      ta.addEventListener('input', () => { fit(); b.content.code = ta.value; this.saveContentDebounced(b, { code: ta.value }); });
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') { e.preventDefault(); const s = ta.selectionStart; ta.setRangeText('  ', s, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); }
        if (e.key === 'Escape') ta.blur();
      });
      ta.addEventListener('blur', () => { this.flush(b.id); ta.classList.add('hidden'); pre.classList.remove('hidden'); show(); });
    }
    return wrap;
  }
  equationBody(b, editable) {
    const box = h('div', { class: 'equation-block' });
    const draw = () => { if (!b.content.tex) { box.innerHTML = '<span class="faint">Ecuación vacía — haz clic para escribir LaTeX</span>'; return; } try { window.katex.render(b.content.tex, box, { displayMode: true, throwOnError: false }); } catch { box.textContent = b.content.tex; } };
    setTimeout(draw, 0);
    if (editable) box.addEventListener('click', () => {
      const ta = h('textarea', { class: 'input mono', rows: 4, placeholder: 'p. ej. \\int_0^1 x^2\\,dx' }); ta.value = b.content.tex || '';
      const prev = h('div', { style: { padding: '8px', minHeight: '40px', overflowX: 'auto' } });
      const upd = () => { try { window.katex.render(ta.value || ' ', prev, { displayMode: true, throwOnError: false }); } catch { prev.textContent = ta.value; } };
      ta.addEventListener('input', upd); upd();
      const pop = popover(box, h('div', { style: { width: '420px' } }, ta, prev, h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn primary sm', onclick: () => pop.close() }, 'Hecho'))),
        { onClose: () => { if (ta.value !== b.content.tex) { b.content.tex = ta.value; this.saveContent(b, { tex: ta.value }); draw(); } } });
      setTimeout(() => ta.focus(), 0);
    });
    return box;
  }
  mediaBody(b, editable) {
    const c = b.content; const t = b.type;
    const NAMES = { image: 'imagen', video: 'vídeo', audio: 'audio', file: 'archivo', pdf: 'PDF' };
    if (!c.url) {
      const ph = h('div', { class: 'placeholder-card' }, h('span', null, { image: 'i:image', video: 'i:video', audio: 'i:audio', file: 'i:paperclip', pdf: 'i:pdf' }[t]), `Añade un ${NAMES[t]}`);
      if (editable) ph.addEventListener('click', () => this.mediaPicker(b, ph));
      return ph;
    }
    const wrap = h('div', { class: 'media' });
    if (t === 'image') {
      const img = h('img', { src: c.url, alt: strip(c.caption || ''), loading: 'lazy' });
      const mw = h('div', { class: 'media-wrap', style: { width: c.width ? c.width + '%' : null } }, img);
      if (editable) {
        const rz = h('div', { class: 'resize' }); mw.append(rz);
        rz.addEventListener('mousedown', (e) => {
          e.preventDefault(); const startX = e.clientX, startW = mw.offsetWidth, full = wrap.offsetWidth;
          const mv = (ev) => { mw.style.width = Math.max(10, Math.min(100, ((startW + ev.clientX - startX) / full) * 100)) + '%'; };
          const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); const w = Math.round(parseFloat(mw.style.width)); b.content.width = w; this.saveContent(b, { width: w }); };
          addEventListener('mousemove', mv); addEventListener('mouseup', up);
        });
      }
      img.addEventListener('dblclick', () => window.open(c.url, '_blank'));
      img.addEventListener('click', (e) => { if (this.setBlockSel && !e.shiftKey) { e.stopPropagation(); getSelection().removeAllRanges(); if (document.activeElement && this.root.contains(document.activeElement)) document.activeElement.blur(); this.setBlockSel([b.id]); } });
      wrap.append(mw);
    } else if (t === 'video') {
      const e = window.Embeds.embed(c.url);
      wrap.append(/\/uploads\/|\.(mp4|webm|ogg|mov)(\?|$)/i.test(c.url) ? h('video', { src: c.url, controls: true }) : h('iframe', { class: 'embed-frame', src: e.src, style: { height: '400px' }, allowfullscreen: true, allow: 'autoplay; encrypted-media; picture-in-picture' }));
    } else if (t === 'audio') wrap.append(h('audio', { src: c.url, controls: true }));
    else if (t === 'pdf') wrap.append(h('iframe', { class: 'embed-frame', src: c.url, style: { height: (c.height || 600) + 'px' } }));
    else wrap.append(h('a', { class: 'placeholder-card', href: c.url, target: '_blank', rel: 'noopener' }, 'i:paperclip', h('span', { class: 'grow' }, c.name || decodeURIComponent(c.url.split('/').pop())), c.size ? h('span', { class: 'faint small' }, Math.round(c.size / 1024) + ' KB') : null));
    if (t === 'image' || t === 'video') {
      const cap = h('div', { class: 'caption' }); cap.innerHTML = c.caption || '';
      if (editable) { cap.contentEditable = 'true'; cap.addEventListener('input', () => { b.content.caption = cap.innerHTML; this.saveContentDebounced(b, { caption: cap.innerHTML }); }); cap.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); this.createBlock({ parent_id: b.parent_id, after: b.id, type: 'paragraph' }); } }); }
      if (editable || c.caption) wrap.append(cap);
    }
    return wrap;
  }
  mediaPicker(b, anchor) {
    const accept = { image: 'image/*', video: 'video/*', audio: 'audio/*', pdf: 'application/pdf', file: '' }[b.type];
    const url = h('input', { class: 'input', placeholder: 'Pega el enlace…' });
    const status = h('div', { class: 'small muted', style: { marginTop: '6px' } });
    const setUrl = (u, extra = {}) => { pop.close(); Object.assign(b.content, { url: u }, extra); this.saveContent(b, Object.assign({ url: u }, extra)); this.rerenderBlock(b.id); };
    const pop = popover(anchor, h('div', { style: { width: '380px' } },
      h('button', { class: 'btn primary', style: { width: '100%', justifyContent: 'center' }, onclick: () => pickFile(accept, async (f) => { status.textContent = 'Subiendo ' + f.name + '…'; try { const r = await A.upload(f); setUrl(r.url, { name: r.name, size: r.size }); } catch (e) { status.textContent = ''; errToast(e); } }) }, 'Subir archivo'),
      h('div', { class: 'faint small', style: { margin: '8px 0 4px', textAlign: 'center' } }, 'o'),
      url, h('button', { class: 'btn', style: { width: '100%', justifyContent: 'center', marginTop: '6px' }, onclick: () => url.value.trim() && setUrl(url.value.trim()) }, 'Insertar enlace'), status));
    url.addEventListener('keydown', (e) => { if (e.key === 'Enter' && url.value.trim()) setUrl(url.value.trim()); });
    setTimeout(() => url.focus(), 0);
  }
  bookmarkBody(b, editable) {
    const c = b.content;
    if (!c.url) {
      const ph = h('div', { class: 'placeholder-card' }, 'i:bookmark', 'Añade un marcador web');
      if (editable) ph.addEventListener('click', async () => { const u = await promptBox('Enlace del marcador', '', { placeholder: 'https://…' }); if (u && /^https?:\/\//.test(u.trim())) this.setBookmark(b, u.trim()); });
      return ph;
    }
    if (!c.meta) { this.setBookmark(b, c.url, true); }
    const m = c.meta || {};
    const card = h('a', { class: 'bookmark' + (m.kind && m.kind.startsWith('github') ? ' gh-card' : ''), href: c.url, target: '_blank', rel: 'noopener' },
      h('div', { class: 'bm-text' }, h('div', { class: 'bm-title ellipsis' }, m.title || c.url), h('div', { class: 'bm-desc' }, m.description || ''),
        m.kind === 'github_repo' ? h('div', { class: 'gh-meta' }, m.language ? '● ' + m.language : '', m.stars != null ? 'i:star-fill ' + m.stars : '', m.updated ? 'actualizado ' + fmtDate(m.updated) : '') : null,
        m.kind === 'github_issue' ? h('div', { class: 'gh-meta' }, h('span', { class: 'gh-state ' + (m.status || '') }, m.status || ''), m.author ? '@' + m.author : '') : null,
        h('div', { class: 'bm-url' }, m.favicon ? h('img', { src: m.favicon, alt: '', onerror: (e) => e.target.remove() }) : null, h('span', { class: 'ellipsis' }, c.url))),
      m.image ? h('div', { class: 'bm-img', style: { backgroundImage: `url("${m.image.replace(/"/g, '%22')}")` } }) : null);
    return card;
  }
  async setBookmark(b, url, silent) {
    try {
      const meta = await A.get('/unfurl?url=' + encodeURIComponent(url));
      b.content.url = url; b.content.meta = meta;
      if (this.editableFor(b)) this.saveContent(b, { url, meta });
      this.rerenderBlock(b.id);
    } catch (e) { if (!silent) errToast(e); }
  }
  embedBody(b, editable) {
    const c = b.content;
    if (!c.url) {
      const ph = h('div', { class: 'placeholder-card' }, 'i:embed', h('span', null, 'Incrustar contenido', h('div', { class: 'small faint' }, 'Figma, Google Drive, Miro, YouTube, Loom, Spotify, CodePen, Maps, Typeform…')));
      if (editable) ph.addEventListener('click', async () => { const u = await promptBox('Enlace a incrustar', '', { placeholder: 'https://…' }); if (u && /^https?:\/\//.test(u.trim())) { b.content.url = u.trim(); this.saveContent(b, { url: b.content.url }); this.rerenderBlock(b.id); } });
      return ph;
    }
    const e = window.Embeds.embed(c.url);
    let src = e.src; if (src.startsWith('data:gist:')) src = 'https://gist.github.com/' + src.slice(10) + '.pibb';
    const frame = h('iframe', { class: 'embed-frame', src, style: { height: (c.height || 420) + 'px' }, allowfullscreen: true, loading: 'lazy', allow: 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture', sandbox: 'allow-scripts allow-same-origin allow-popups allow-forms allow-presentation' });
    const meta = h('div', { class: 'embed-meta' }, h('span', null, e.provider || new URL(c.url).hostname), editable ? h('span', null, ['S', 'M', 'L'].map((s, i) => h('button', { class: 'btn sm ghost', onclick: () => { const ht = [280, 420, 640][i]; b.content.height = ht; frame.style.height = ht + 'px'; this.saveContent(b, { height: ht }); } }, s)), h('a', { class: 'btn sm ghost', href: c.url, target: '_blank', rel: 'noopener' }, 'Abrir ↗')) : null);
    return h('div', { class: 'embed-wrap' }, frame, meta);
  }
  headings() {
    const out = [];
    const walk = (pid) => this.children(pid).forEach((b) => { if (/^h[123]/.test(b.type)) out.push({ id: b.id, level: +b.type[1], text: strip(b.content.text || '') || 'Encabezado sin título' }); if (b.type !== 'synced' && b.type !== 'database') walk(b.id); });
    walk(null);
    return out;
  }
  tocBody() {
    const hs = this.headings();
    return h('div', { class: 'toc' }, hs.length ? hs.map((x) => h('a', { class: 'l' + x.level, onclick: () => { const t = this.blockEl(x.id); t && t.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }, x.text)) : h('div', { class: 'faint small' }, 'Añade encabezados para crear la tabla de contenidos.'));
  }
  columnsBody(b, editable) {
    const cols = this.children(b.id).filter((x) => x.type === 'column');
    const wrap = h('div', { class: 'columns' });
    cols.forEach((col, i) => {
      const colEl = h('div', { class: 'column', dataset: { col: col.id }, style: { flex: String(col.content.ratio || 1) } });
      const list = h('div', { class: 'col-list' });
      const kids = this.children(col.id);
      this.renderList(list, kids);
      colEl.append(list);
      if (editable) {
        const add = h('div', { class: 'add-block-hint', style: { minHeight: '24px' } });
        add.addEventListener('click', () => { const last = kids[kids.length - 1]; this.createBlock({ parent_id: col.id, after: last ? last.id : null, type: 'paragraph' }); });
        colEl.append(add);
        // Soltar en un hueco de la columna (entre tarjetas o debajo de la última): se calcula la posición por la altura del ratón
        const colZone = (e) => {
          if (!this.dragId || this.dragId === col.id || this.isAncestor(this.dragId, col.id)) return null;
          const blk = e.target.closest('.block');
          if (blk && colEl.contains(blk)) return null; // lo gestiona el propio bloque
          if (!kids.length) return { empty: true };
          const others = kids.filter((k) => k.id !== this.dragId);
          for (const k of others) { const kel = this.blockEl(k.id); if (!kel) continue; const r = kel.getBoundingClientRect(); if (e.clientY < r.top + r.height / 2) return { id: k.id, zone: 'before' }; }
          const last = others[others.length - 1];
          return last ? { id: last.id, zone: 'after' } : { empty: true };
        };
        colEl.addEventListener('dragover', (e) => {
          const z = colZone(e); if (!z) return;
          e.preventDefault(); e.stopPropagation(); this.clearDrop();
          if (z.empty) colEl.classList.add('drop-inside'); else { const kel = this.blockEl(z.id); kel && kel.classList.add('drop-' + z.zone); }
          this.colDrop = z;
        });
        colEl.addEventListener('dragleave', (e) => { if (!colEl.contains(e.relatedTarget)) { colEl.classList.remove('drop-inside'); this.clearDrop(); } });
        colEl.addEventListener('drop', (e) => {
          const z = colZone(e); colEl.classList.remove('drop-inside'); this.clearDrop(); if (!z) return;
          e.preventDefault(); e.stopPropagation();
          const id = this.dragId; this.dragId = null;
          if (z.empty) this.moveBlock(id, { parent_id: col.id, after: null });
          else this.moveBlock(id, { parent_id: col.id, [z.zone]: z.id });
        });
        if (i < cols.length - 1) {
          const gut = h('div', { class: 'column-gutter' }); colEl.append(gut);
          gut.addEventListener('mousedown', (e) => {
            e.preventDefault();
            const next = cols[i + 1], a = colEl, bEl = colEl.nextElementSibling;
            const total = (col.content.ratio || 1) + (next.content.ratio || 1), startX = e.clientX, wA = a.offsetWidth, wB = bEl.offsetWidth;
            const mv = (ev) => { const dx = ev.clientX - startX; const ra = Math.max(0.15, Math.min(total - 0.15, (total * (wA + dx)) / (wA + wB))); col.content.ratio = ra; next.content.ratio = total - ra; a.style.flex = String(ra); bEl.style.flex = String(total - ra); };
            const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); this.saveContent(col, { ratio: col.content.ratio }); this.saveContent(next, { ratio: next.content.ratio }); };
            addEventListener('mousemove', mv); addEventListener('mouseup', up);
          });
        }
      }
      wrap.append(colEl);
    });
    return wrap;
  }
  syncedBody(b, editable) {
    const c = b.content;
    const wrap = h('div', { class: 'synced-block' });
    if (c.source) {
      const src = this.syncedSrc[c.source];
      A.ws.sub('synced:' + c.source);
      if (!src || src.missing) { wrap.append(h('div', { class: 'faint small' }, 'El bloque original se ha eliminado.')); return wrap; }
      if (src.forbidden) { wrap.append(h('div', { class: 'faint small' }, 'i:lock No tienes acceso al bloque original.')); return wrap; }
      wrap.append(h('div', { class: 'synced-label' }, 'i:sync Sincronizado desde', h('a', { style: { cursor: 'pointer', textDecoration: 'underline' }, onclick: () => go('/p/' + src.page_id + '#b-' + c.source) }, titleOf(src.page_id) || 'otra página')));
      const list = h('div'); this.renderList(list, this.children(c.source)); wrap.append(list);
      if (['edit', 'full'].includes(src.level)) { const add = h('div', { class: 'add-block-hint', style: { minHeight: '20px' } }); add.addEventListener('click', () => { const k = this.children(c.source); this.createBlock({ parent_id: c.source, after: k.length ? k[k.length - 1].id : null, type: 'paragraph' }); }); wrap.append(add); }
    } else {
      A.ws.sub('synced:' + b.id);
      const refs = c.refs || 0;
      wrap.append(h('div', { class: 'synced-label' }, 'i:sync Bloque sincronizado original', editable ? h('a', { style: { cursor: 'pointer', textDecoration: 'underline' }, onclick: () => { try { localStorage.setItem('bq-sync-clip', b.id); } catch { /* */ } copyText('bloques-sync:' + b.id); toast('Copiado. Pégalo en cualquier página para sincronizarlo.'); } }, 'Copiar y sincronizar') : null));
      const list = h('div'); this.renderList(list, this.children(b.id)); wrap.append(list);
      if (editable) { const add = h('div', { class: 'add-block-hint', style: { minHeight: '20px' } }); add.addEventListener('click', () => { const k = this.children(b.id); this.createBlock({ parent_id: b.id, after: k.length ? k[k.length - 1].id : null, type: 'paragraph' }); }); wrap.append(add); }
      void refs;
    }
    return wrap;
  }
  buttonBody(b, editable) {
    const c = b.content;
    const btn = h('button', { class: 'btn' }, (c.icon || 'i:zap') + ' ', c.label || 'Botón');
    btn.addEventListener('click', async () => {
      const acts = c.actions || [];
      if (!acts.length) { if (editable) return this.buttonConfig(b); return; }
      try {
        acts.filter((a) => a.type === 'open_url' && a.url).forEach((a) => window.open(a.url, '_blank', 'noopener'));
        if (acts.some((a) => a.type !== 'open_url')) {
          btn.disabled = true;
          const r = await A.post(`/blocks/${b.id}/run`);
          btn.disabled = false;
          const parts = []; if (r.inserted) parts.push(`${r.inserted} bloques insertados`); if (r.created.length) parts.push(`${r.created.length} páginas creadas`); if (r.edited) parts.push(`${r.edited} registros editados`);
          toast(parts.join(' · ') || 'Hecho');
          if (r.inserted) this.reload();
        }
      } catch (e) { btn.disabled = false; errToast(e); }
    });
    return h('div', { class: 'button-block row' }, btn, editable ? h('button', { class: 'icon-btn', title: 'Configurar botón', onclick: () => this.buttonConfig(b) }, 'i:settings') : null);
  }
  pageRefBody(b, editable) {
    const id = b.content.page_id;
    if (b.type === 'database' && id) {
      const box = h('div', { class: 'inline-db' });
      renderDatabase(box, id, { inline: true, blockId: b.id, viewId: b.content.view_id, editor: this });
      return box;
    }
    const ref = (this.data.refs || []).find((r) => r.id === id);
    const deleted = ref && ref.deleted_at;
    const t = state.titles.get(id) || ref || {};
    if (editable && id && this._editTitleFor === b.id) return this.pageTitleEditor(b, id, t);
    return h('div', { class: 'page-link-block', onclick: () => id && go('/p/' + id) }, h('span', { html: iconHtml(t.icon || 'i:page') }), h('span', null, (t.title || 'Sin título') + (deleted ? ' (en la papelera)' : '')),
      editable && id && !deleted ? h('button', { class: 'icon-btn pl-rename', title: 'Cambiar el nombre aquí', onclick: (e) => { e.stopPropagation(); this._editTitleFor = b.id; this.rerenderBlock(b.id); } }, 'i:pen') : null);
  }
  /** Nombre de una subpágina editable en la propia línea: Intro guarda y sigue escribiendo debajo; Esc guarda */
  pageTitleEditor(b, id, t) {
    const inp = h('input', { class: 'pl-title-input', value: t.title || '', placeholder: 'Nombre de la página', maxlength: '500', 'aria-label': 'Nombre de la página' });
    let done = false;
    const save = async (next) => {
      if (done) return; done = true;
      const title = inp.value.trim();
      this._editTitleFor = null;
      setTitle(id, title, t.icon);
      this.rerenderBlock(b.id);
      if (next) this.createBlock({ parent_id: b.parent_id, after: b.id, type: 'paragraph' });
      if (title !== (t.title || '')) A.patch('/pages/' + id, { title }).catch(errToast);
    };
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); save(true); }
      else if (e.key === 'Escape') { e.preventDefault(); save(false); }
      else if (e.key === 'Tab') { e.preventDefault(); save(true); }
    });
    inp.addEventListener('blur', () => save(false));
    inp.addEventListener('click', (e) => e.stopPropagation());
    setTimeout(() => { if (document.body.contains(inp)) { inp.focus(); inp.select(); } }, 0);
    return h('div', { class: 'page-link-block editing' }, h('span', { html: iconHtml(t.icon || 'i:page') }), inp,
      h('button', { class: 'btn sm ghost', title: 'Abrir la página', onmousedown: (e) => e.preventDefault(), onclick: async (e) => { e.stopPropagation(); await save(false); go('/p/' + id); } }, 'Abrir'));
  }
  linkedViewBody(b, editable) {
    const box = h('div', { class: 'inline-db' });
    if (!b.content.database_id) {
      const ph = h('div', { class: 'placeholder-card' }, 'i:link', 'Elige una base de datos para crear una vista vinculada');
      if (editable) ph.addEventListener('click', () => this.pickDatabase(ph, async (dbId) => {
        const view = await A.post(`/databases/${dbId}/views`, { name: 'Vista en «' + (this.page.title || 'página') + '»', type: 'table', config: { linked_from: this.page.id } });
        b.content.database_id = dbId; b.content.view_id = view.id; this.saveContent(b, { database_id: dbId, view_id: view.id }); this.rerenderBlock(b.id);
      }));
      box.append(ph); return box;
    }
    renderDatabase(box, b.content.database_id, { inline: true, linked: true, blockId: b.id, viewId: b.content.view_id, editor: this });
    return box;
  }
  tableBody(b, editable) {
    const c = b.content;
    if (!c.rows || !c.rows.length) c.rows = [['', ''], ['', '']];
    const tbl = h('table', { class: 'simple-table' });
    const save = debounce(() => this.saveContent(b, { rows: c.rows, header: c.header }), 500);
    c.rows.forEach((row, ri) => {
      const tr = h('tr', { class: ri === 0 && c.header ? 'head' : '' });
      row.forEach((cell, ci) => {
        const td = h('td', { dataset: { cell: ri + ':' + ci } }); td.innerHTML = cell || '';
        if (editable) {
          td.contentEditable = 'true';
          td.addEventListener('input', () => { c.rows[ri][ci] = cleanHtml(td); save(); });
          td.addEventListener('keydown', (e) => { if (e.key === 'Tab') { e.preventDefault(); const tds = $$('td', tbl); const i = tds.indexOf(td) + (e.shiftKey ? -1 : 1); if (tds[i]) setCaret(tds[i], -1); } });
        }
        tr.append(td);
      });
      tbl.append(tr);
    });
    const wrap = h('div', { class: 'grow' }, h('div', { class: 'table-scroll' }, tbl));
    if (editable) wrap.append(h('div', { class: 'table-tools' },
      h('button', { class: 'btn sm', onclick: () => { c.rows.push(c.rows[0].map(() => '')); save.flush(); this.rerenderBlock(b.id); } }, '+ Fila'),
      h('button', { class: 'btn sm', onclick: () => { c.rows.forEach((r) => r.push('')); save.flush(); this.rerenderBlock(b.id); } }, '+ Columna'),
      h('button', { class: 'btn sm', onclick: () => { if (c.rows.length > 1) { c.rows.pop(); save.flush(); this.rerenderBlock(b.id); } } }, '− Fila'),
      h('button', { class: 'btn sm', onclick: () => { if (c.rows[0].length > 1) { c.rows.forEach((r) => r.pop()); save.flush(); this.rerenderBlock(b.id); } } }, '− Columna'),
      h('button', { class: 'btn sm', onclick: () => { c.header = !c.header; save.flush(); this.rerenderBlock(b.id); } }, c.header ? 'Quitar cabecera' : 'Fila de cabecera')));
    return wrap;
  }

  // ───────── Guardado ─────────
  saveContent(b, partial) {
    if (!this.editableFor(b)) return;
    if (!('text' in partial)) this.scheduleHist(250, 'cambio');
    A.patch(`/blocks/${b.id}`, { content: partial }).catch(errToast);
  }
  saveContentDebounced(b, partial) {
    this.scheduleHist(900, 'cambio');
    const prev = this.saveTimers.get(b.id);
    const merged = Object.assign({}, prev ? prev.partial : {}, partial);
    if (prev) clearTimeout(prev.t);
    this.saveTimers.set(b.id, { partial: merged, t: setTimeout(() => this.flush(b.id), 450) });
  }
  flush(id) { const p = this.saveTimers.get(id); if (!p) return; clearTimeout(p.t); this.saveTimers.delete(id); const b = this.all.get(id); if (b) this.saveContent(b, p.partial); }
  flushAll() { Array.from(this.saveTimers.keys()).forEach((id) => this.flush(id)); }

  // ───────── Creación / estructura ─────────
  siblings(parentId) { return this.children(parentId); }
  async createBlock({ parent_id = null, after = null, before = null, type = 'paragraph', content = {}, focus = true, slash = false, offset = 0 }) {
    const sibs = this.siblings(parent_id);
    let pos;
    if (after) { const i = sibs.findIndex((x) => x.id === after); pos = posBetween(sibs[i] ? sibs[i].position : null, sibs[i + 1] ? sibs[i + 1].position : null); }
    else if (before) { const i = sibs.findIndex((x) => x.id === before); pos = posBetween(sibs[i - 1] ? sibs[i - 1].position : null, sibs[i] ? sibs[i].position : null); }
    else pos = posBetween(sibs.length ? sibs[sibs.length - 1].position : null, null);
    const b = { id: A.uuid(), page_id: this.pageIdForParent(parent_id), parent_id, type, content: Object.assign({ text: '' }, content), position: pos };
    this.all.set(b.id, b);
    if (parent_id && /toggle/.test((this.all.get(parent_id) || {}).type || '')) { toggleOpen.add(parent_id); saveToggles(); }
    this.render();
    if (focus) this.focusBlock(b.id, offset);
    A.post('/blocks', { id: b.id, page_id: b.page_id, parent_id, type, content: b.content, position: pos }).catch((e) => { errToast(e); this.all.delete(b.id); this.render(); });
    if (slash) setTimeout(() => { const rt = this.blockEl(b.id) && $('.rt', this.blockEl(b.id)); if (rt) { document.execCommand('insertText', false, '/'); } }, 10);
    return b;
  }
  async deleteBlock(id, { focusPrev = true } = {}) {
    const b = this.all.get(id); if (!b) return;
    if ((b.type === 'page' || b.type === 'database') && b.content.page_id) {
      const ok = await confirmBox(`¿Mover «${titleOf(b.content.page_id) || 'Sin título'}» a la papelera?`, { ok: 'Mover a la papelera', danger: true });
      if (!ok) return;
      A.del('/pages/' + b.content.page_id).catch(errToast);
    }
    const prev = this.prevEditable(id);
    const rm = (x) => { this.children(x).forEach((k) => rm(k.id)); this.all.delete(x); };
    rm(id);
    this.render();
    if (focusPrev && prev) this.focusBlock(prev, -1);
    A.del('/blocks/' + id).catch(errToast);
    this.cleanupColumns(b.parent_id);
  }
  /** Lista plana (orden visual) de bloques con texto editable */
  flatOrder() { return $$('.block', this.root).filter((el) => $(':scope > .bb .rt', el) || $(':scope > .bb .callout .rt', el)).map((el) => el.dataset.id); }
  prevEditable(id) { const f = this.flatOrder(); const i = f.indexOf(id); return i > 0 ? f[i - 1] : null; }
  nextEditable(id) { const f = this.flatOrder(); const i = f.indexOf(id); return i >= 0 && i < f.length - 1 ? f[i + 1] : null; }
  async moveBlock(id, { parent_id = null, after = null, before = null, extraOps = [] }) {
    const b = this.all.get(id); if (!b || id === parent_id) return;
    // impedir mover dentro de sí mismo
    let p = parent_id; while (p) { if (p === id) return; p = (this.all.get(p) || {}).parent_id; }
    const oldParent = b.parent_id;
    const sibs = this.siblings(parent_id).filter((x) => x.id !== id);
    let pos;
    if (after) { const i = sibs.findIndex((x) => x.id === after); pos = posBetween(sibs[i] ? sibs[i].position : null, sibs[i + 1] ? sibs[i + 1].position : null); }
    else if (before) { const i = sibs.findIndex((x) => x.id === before); pos = posBetween(sibs[i - 1] ? sibs[i - 1].position : null, sibs[i] ? sibs[i].position : null); }
    else pos = sibs.length ? sibs[0].position - 1 : 1;
    const toPage = this.pageIdForParent(parent_id);
    b.parent_id = parent_id; b.position = pos;
    const ops = [...extraOps, { op: 'update', id, parent_id, position: pos, to_page_id: toPage !== b.page_id ? toPage : undefined }];
    b.page_id = toPage;
    this.render();
    try { await A.post('/blocks/batch', { page_id: this.page.id, ops }); } catch (e) { errToast(e); this.reload(); return; }
    this.cleanupColumns(oldParent);
  }
  /** Columnas vacías se eliminan; una sola columna se deshace */
  async cleanupColumns(parentId) {
    const col = parentId && this.all.get(parentId);
    if (!col || col.type !== 'column') return;
    const list = this.all.get(col.parent_id);
    if (!list || list.type !== 'column_list') return;
    const ops = [];
    if (!this.children(col.id).length) { ops.push({ op: 'delete', id: col.id }); this.all.delete(col.id); }
    const cols = this.children(list.id).filter((x) => x.type === 'column');
    if (cols.length <= 1) {
      const kids = cols.length ? this.children(cols[0].id) : [];
      const sibs = this.siblings(list.parent_id);
      const i = sibs.findIndex((x) => x.id === list.id);
      const lo = list.position, hi = sibs[i + 1] ? sibs[i + 1].position : lo + 1;
      kids.forEach((k, j) => { const pos = lo + ((hi - lo) * (j + 1)) / (kids.length + 1); k.parent_id = list.parent_id; k.position = pos; ops.push({ op: 'update', id: k.id, parent_id: list.parent_id, position: pos }); });
      cols.forEach((c2) => { ops.push({ op: 'delete', id: c2.id }); this.all.delete(c2.id); });
      ops.push({ op: 'delete', id: list.id }); this.all.delete(list.id);
    }
    if (!ops.length) return;
    this.render();
    A.post('/blocks/batch', { page_id: this.page.id, ops }).catch((e) => { errToast(e); this.reload(); });
  }
  /** Coloca el bloque arrastrado al lado de target formando columnas */
  async dropBeside(dragId, targetId, side) {
    const target = this.all.get(targetId), drag = this.all.get(dragId);
    if (!target || !drag || dragId === targetId) return;
    const parent = target.parent_id && this.all.get(target.parent_id);
    const ops = [];
    if (parent && parent.type === 'column') {
      // Añadir nueva columna a la lista existente
      const list = this.all.get(parent.parent_id);
      const cols = this.children(list.id);
      const i = cols.findIndex((x) => x.id === parent.id);
      const pos = side === 'left' ? posBetween(cols[i - 1] ? cols[i - 1].position : null, cols[i].position) : posBetween(cols[i].position, cols[i + 1] ? cols[i + 1].position : null);
      const nc = { id: A.uuid(), page_id: list.page_id, parent_id: list.id, type: 'column', content: { ratio: 1 }, position: pos };
      this.all.set(nc.id, nc);
      ops.push({ op: 'create', id: nc.id, parent_id: list.id, type: 'column', content: { ratio: 1 }, position: pos });
      const oldParent = drag.parent_id;
      drag.parent_id = nc.id; drag.position = 1;
      ops.push({ op: 'update', id: dragId, parent_id: nc.id, position: 1, to_page_id: drag.page_id !== list.page_id ? list.page_id : undefined });
      this.render();
      try { await A.post('/blocks/batch', { page_id: this.page.id, ops }); } catch (e) { errToast(e); return this.reload(); }
      return this.cleanupColumns(oldParent);
    }
    const listId = A.uuid(), c1 = A.uuid(), c2 = A.uuid();
    const pageId = target.page_id;
    const L = { id: listId, page_id: pageId, parent_id: target.parent_id, type: 'column_list', content: {}, position: target.position };
    const left = side === 'left' ? dragId : targetId, right = side === 'left' ? targetId : dragId;
    const oldParent = drag.parent_id;
    this.all.set(listId, L);
    this.all.set(c1, { id: c1, page_id: pageId, parent_id: listId, type: 'column', content: { ratio: 1 }, position: 1 });
    this.all.set(c2, { id: c2, page_id: pageId, parent_id: listId, type: 'column', content: { ratio: 1 }, position: 2 });
    ops.push({ op: 'create', id: listId, parent_id: target.parent_id, type: 'column_list', content: {}, position: target.position });
    ops.push({ op: 'create', id: c1, parent_id: listId, type: 'column', content: { ratio: 1 }, position: 1 });
    ops.push({ op: 'create', id: c2, parent_id: listId, type: 'column', content: { ratio: 1 }, position: 2 });
    [[left, c1], [right, c2]].forEach(([bid, col]) => { const x = this.all.get(bid); x.parent_id = col; x.position = 1; ops.push({ op: 'update', id: bid, parent_id: col, position: 1, to_page_id: x.page_id !== pageId ? pageId : undefined }); x.page_id = pageId; });
    this.render();
    try { await A.post('/blocks/batch', { page_id: this.page.id, ops }); } catch (e) { errToast(e); return this.reload(); }
    this.cleanupColumns(oldParent);
  }
  bindDnD(el, b) {
    el.addEventListener('dragover', (e) => {
      const dt = e.dataTransfer && Array.from(e.dataTransfer.types || []);
      if (!this.dragId && !(dt && dt.includes('Files'))) return;
      if (this.dragId === b.id || (this.dragId && this.isAncestor(this.dragId, b.id))) return;
      if (e.target.closest('.block') !== el) return;
      e.preventDefault(); e.stopPropagation();
      const r = el.querySelector('.bb').getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      let zone = y < r.height / 2 ? 'before' : 'after';
      const inCol = !!el.closest('.column'), edge = inCol ? 18 : 40;
      if (this.dragId && b.type !== 'column_list' && x < edge && r.width > 200) zone = 'left';
      else if (this.dragId && b.type !== 'column_list' && x > r.width - edge && r.width > 200) zone = 'right';
      else if (this.dragId && CHILDREN_OK.includes(b.type) && !['column_list', 'column'].includes(b.type) && x > 80 && zone === 'after' && /toggle/.test(b.type)) zone = 'inside';
      this.clearDrop(); el.classList.add('drop-' + zone); this.dropZone = { id: b.id, zone };
    });
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('drop-before', 'drop-after', 'drop-left', 'drop-right', 'drop-inside'); });
    el.addEventListener('drop', async (e) => {
      if (e.target.closest('.block') !== el) return;
      const z = this.dropZone; this.clearDrop();
      if (e.dataTransfer.files && e.dataTransfer.files.length && !this.dragId) { e.preventDefault(); e.stopPropagation(); return this.dropFiles(Array.from(e.dataTransfer.files), b); }
      if (!this.dragId || !z || z.id !== b.id) return;
      e.preventDefault(); e.stopPropagation();
      const id = this.dragId; this.dragId = null;
      if (z.zone === 'left' || z.zone === 'right') return this.dropBeside(id, b.id, z.zone);
      if (z.zone === 'inside') return this.moveBlock(id, { parent_id: b.id, after: (this.children(b.id).slice(-1)[0] || {}).id || null });
      this.moveBlock(id, { parent_id: b.parent_id, [z.zone]: b.id });
    });
  }
  isAncestor(anc, id) { let p = (this.all.get(id) || {}).parent_id; while (p) { if (p === anc) return true; p = (this.all.get(p) || {}).parent_id; } return false; }
  clearDrop() { $$('.drop-before,.drop-after,.drop-left,.drop-right,.drop-inside', this.root).forEach((x) => x.classList.remove('drop-before', 'drop-after', 'drop-left', 'drop-right', 'drop-inside')); this.dropZone = null; }
  async dropFiles(files, near) {
    let after = near ? near.id : null;
    for (const f of files) {
      const type = f.type.startsWith('image/') ? 'image' : f.type.startsWith('video/') ? 'video' : f.type.startsWith('audio/') ? 'audio' : f.type === 'application/pdf' ? 'pdf' : 'file';
      try { const r = await A.upload(f); const nb = await this.createBlock({ parent_id: near ? near.parent_id : null, after, type, content: { url: r.url, name: r.name, size: r.size }, focus: false }); after = nb.id; } catch (e) { errToast(e); }
    }
  }

  // ───────── Texto enriquecido ─────────
  bindRt(rt, b) {
    const sendTyping = throttle(() => A.ws.typing(b.id, cleanHtml(rt)), 200);
    rt.addEventListener('input', (e) => {
      if (e && e.inputType === 'insertText' && e.data && /^\s$/.test(e.data)) linkifyBeforeCaret(rt, 1);
      const html = cleanHtml(rt);
      // Historial: lo escrito se agrupa por bloque y por pausas
      if (this._typingId && this._typingId !== b.id) this.commitHist();
      this._typingId = b.id;
      b.content.text = html;
      this.scheduleHist(900, 'escribir');
      if (this.markdownShortcut(rt, b)) return;
      this.saveContentDebounced(b, { text: html });
      sendTyping();
      this.checkTriggers(rt, b);
    });
    rt.addEventListener('focus', () => { A.ws.cursor(b.id, 0); this.focusedId = b.id; });
    rt.addEventListener('blur', () => { if (linkifyAll(rt)) { const html = cleanHtml(rt); b.content.text = html; this.saveContent(b, { text: html }); } this.flush(b.id); if (this.focusedId === b.id) this.focusedId = null; });
    rt.addEventListener('keydown', (e) => this.onKey(e, rt, b));
    rt.addEventListener('paste', (e) => this.onPaste(e, rt, b));
    rt.addEventListener('keyup', (e) => { if (e.key === 'Shift') this.maybeToolbar(rt, b); }); // al soltar Mayús, tras seleccionar con el teclado
  }
  onRtClick(e, b) {
    const m = e.target.closest('.mention');
    if (m) {
      e.preventDefault();
      if (m.dataset.page) return go('/p/' + m.dataset.page);
      if (m.dataset.date && this.editableFor(b)) return this.editDateMention(m, b);
    }
    const a = e.target.closest('a');
    if (a && a.href && (getSelection().isCollapsed || !this.editableFor(b))) { e.preventDefault(); window.open(a.href, '_blank', 'noopener'); }
    const math = e.target.closest('.math-inline');
    if (math && this.editableFor(b)) this.editInlineMath(math, b);
  }
  markdownShortcut(rt, b) {
    if (b.type !== 'paragraph') return false;
    const t = rt.textContent;
    const rules = [[/^#\s/, 'h1'], [/^##\s/, 'h2'], [/^###\s/, 'h3'], [/^[-*+]\s/, 'bulleted'], [/^1[.)]\s/, 'numbered'], [/^\[\s?\]\s/, 'todo'], [/^\[x\]\s/i, 'todo', { checked: true }], [/^>\s/, 'toggle'], [/^"\s/, 'quote'], [/^```/, 'code'], [/^---$/, 'divider'], [/^\$\$\s/, 'equation']];
    for (const [re, type, extra] of rules) {
      const m = t.match(re);
      if (!m || caretOffset(rt) !== m[0].length) continue;
      const rest = cleanHtml(rt).replace(/^(?:\s|&nbsp;)*(?:#{1,3}|[-*+]|1[.)]|\[\s?\]|\[x\]|>|"|```|---|\$\$)(?:\s|&nbsp;|\u00a0)?/i, '');
      const remaining = strip(rest).trim() ? rest : '';
      this.turnInto(b, type, Object.assign({ text: type === 'code' || type === 'divider' || type === 'equation' ? '' : remaining.replace(/^\s+/, '') }, extra || {}));
      return true;
    }
    return false;
  }
  async turnInto(b, type, extraContent = {}) {
    closeAllPops();
    const content = Object.assign({}, b.content, extraContent);
    if (type === 'code') { content.code = strip(b.content.text || ''); content.language = content.language || 'plain'; delete content.text; }
    if (b.type === 'code' && TEXT.includes(type)) { content.text = esc(b.content.code || ''); }
    if (type === 'page') {
      const p = await A.post('/pages', { parent_id: this.page.id, title: strip(b.content.text || '') });
      setTitle(p.id, p.title, p.icon);
      b.type = 'page'; b.content = { page_id: p.id };
      this._editTitleFor = b.id;
      this.rerenderBlock(b.id);
      await A.patch('/blocks/' + b.id, { type: 'page', content: { page_id: p.id }, replace: true });
      return;
    }
    b.type = type; b.content = content;
    this.rerenderBlock(b.id);
    if (TEXT.includes(type)) this.focusBlock(b.id, 0);
    A.patch('/blocks/' + b.id, { type, content, replace: true }).catch(errToast);
  }
  onKey(e, rt, b) {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
      const s = getSelection(); const txt = (rt.textContent || '').trim();
      if (!txt || (s.toString().trim() === txt)) { e.preventDefault(); this.selectAllBlocks(); return; }
    }
    if (this.trigger && this.trigger.pop && !this.trigger.pop.closed && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab'].includes(e.key)) {
      e.preventDefault();
      const box = this.trigger.pop.el.firstElementChild || this.trigger.pop.el;
      const key = e.key === 'Tab' ? 'Enter' : e.key;
      box.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); return this.linkSelection(rt, b); }
    if (mod && e.key.toLowerCase() === 'e') { e.preventDefault(); return this.wrapSelection(rt, 'code'); }
    if (mod && e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); return document.execCommand('strikeThrough'); }
    if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); return this.duplicate(b); }
    if (e.key === 'Enter' && mod && b.type === 'todo') { e.preventDefault(); b.content.checked = !b.content.checked; this.saveContent(b, { checked: b.content.checked }); return this.rerenderBlock(b.id); }
    if (e.key === 'Enter' && mod && /toggle/.test(b.type)) { e.preventDefault(); if (toggleOpen.has(b.id)) toggleOpen.delete(b.id); else toggleOpen.add(b.id); saveToggles(); return this.rerenderBlock(b.id); }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      linkifyBeforeCaret(rt);
      const empty = !rt.textContent.trim() && !rt.querySelector('.mention,.math-inline');
      if (empty && ['bulleted', 'numbered', 'todo', 'toggle', 'quote'].includes(b.type)) {
        if (b.parent_id && ['bulleted', 'numbered', 'todo', 'toggle'].includes((this.all.get(b.parent_id) || {}).type)) return this.outdent(b);
        return this.turnInto(b, 'paragraph');
      }
      // Dividir el bloque en el cursor
      const sel = getSelection(); const r = sel.getRangeAt(0);
      r.deleteContents();
      const tail = document.createRange(); tail.setStart(r.startContainer, r.startOffset); tail.setEnd(rt, rt.childNodes.length);
      const frag = tail.extractContents();
      const tmp = h('div'); tmp.append(frag);
      const rightHtml = cleanHtml(tmp);
      const leftHtml = cleanHtml(rt);
      b.content.text = leftHtml; this.flush(b.id); this.saveContent(b, { text: leftHtml });
      const nextType = ['bulleted', 'numbered', 'todo'].includes(b.type) ? b.type : 'paragraph';
      const isOpenToggle = /toggle/.test(b.type) && toggleOpen.has(b.id);
      const kids = this.children(b.id);
      if (isOpenToggle || (kids.length && TEXT.includes(b.type) && !/toggle/.test(b.type) && !['h1', 'h2', 'h3'].includes(b.type))) {
        return this.createBlock({ parent_id: b.id, before: kids[0] ? kids[0].id : null, after: null, type: 'paragraph', content: { text: rightHtml } }).then((nb) => { if (!kids[0]) return; });
      }
      return this.createBlock({ parent_id: b.parent_id, after: b.id, type: nextType, content: { text: rightHtml, ...(nextType === 'todo' ? { checked: false } : {}) } });
    }
    if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); document.execCommand('insertLineBreak'); return; }
    if (e.key === 'Backspace' && atStart(rt) && getSelection().isCollapsed) {
      if (b.type !== 'paragraph' && TEXT.includes(b.type)) { e.preventDefault(); return this.turnInto(b, 'paragraph'); }
      if (b.parent_id && ['bulleted', 'numbered', 'todo', 'toggle', 'paragraph', 'quote'].includes((this.all.get(b.parent_id) || {}).type)) { e.preventDefault(); return this.outdent(b); }
      const prevId = this.prevEditable(b.id);
      const prev = prevId && this.all.get(prevId);
      e.preventDefault();
      if (!prev) { if (!rt.textContent && this.children(null).length > 1) this.deleteBlock(b.id, { focusPrev: false }); return; }
      if (!TEXT.includes(prev.type)) return;
      // Fusionar con el anterior
      const prevEl = this.blockEl(prev.id) && $(':scope > .bb .rt', this.blockEl(prev.id)) || $(`.block[data-id="${prev.id}"] .rt`, this.root);
      const len = prevEl ? prevEl.textContent.length : 0;
      prev.content.text = (prev.content.text || '') + cleanHtml(rt);
      this.saveContent(prev, { text: prev.content.text });
      const kids = this.children(b.id);
      const ops = kids.map((k) => { k.parent_id = prev.id; return { op: 'update', id: k.id, parent_id: prev.id }; });
      this.all.delete(b.id);
      this.render();
      this.focusBlock(prev.id, len);
      if (ops.length) A.post('/blocks/batch', { page_id: this.page.id, ops }).then(() => A.del('/blocks/' + b.id)).catch(errToast);
      else A.del('/blocks/' + b.id).catch(errToast);
      return;
    }
    if (e.key === 'Delete' && atEnd(rt)) {
      const nextId = this.nextEditable(b.id); const next = nextId && this.all.get(nextId);
      if (next && TEXT.includes(next.type) && !this.children(next.id).length) {
        e.preventDefault(); const off = rt.textContent.length;
        b.content.text = cleanHtml(rt) + (next.content.text || ''); this.saveContent(b, { text: b.content.text });
        this.all.delete(next.id); this.render(); this.focusBlock(b.id, off); A.del('/blocks/' + next.id).catch(errToast);
      }
      return;
    }
    if (e.key === 'Tab') { e.preventDefault(); return e.shiftKey ? this.outdent(b) : this.indent(b); }
    if (e.key === 'ArrowUp' && !e.shiftKey) { const r = caretRect(), rr = rt.getBoundingClientRect(); if (r && r.top - rr.top < 12) { const p = this.prevEditable(b.id); if (p) { e.preventDefault(); this.focusBlock(p, -1); } } }
    if (e.key === 'ArrowDown' && !e.shiftKey) { const r = caretRect(), rr = rt.getBoundingClientRect(); if (r && rr.bottom - r.bottom < 12) { const n = this.nextEditable(b.id); if (n) { e.preventDefault(); this.focusBlock(n, 0); } } }
    if (e.key === 'Escape') { rt.blur(); const el = this.blockEl(b.id); el.classList.add('selected'); this.selected = b.id; const off = (ev) => { if (!el.contains(ev.target)) { el.classList.remove('selected'); this.selected = null; document.removeEventListener('mousedown', off); } }; document.addEventListener('mousedown', off); }
  }
  indent(b) {
    const sibs = this.siblings(b.parent_id);
    const i = sibs.findIndex((x) => x.id === b.id);
    const prev = sibs[i - 1];
    if (!prev || !CHILDREN_OK.includes(prev.type) || ['column_list', 'column', 'synced'].includes(prev.type)) return;
    const off = caretOffset($(`.block[data-id="${b.id}"] .rt`, this.root));
    const kids = this.children(prev.id);
    if (/toggle/.test(prev.type)) { toggleOpen.add(prev.id); saveToggles(); }
    this.moveBlock(b.id, { parent_id: prev.id, after: kids.length ? kids[kids.length - 1].id : null }).then(() => this.focusBlock(b.id, off));
    if (!kids.length) { b.parent_id = prev.id; }
  }
  outdent(b) {
    const parent = b.parent_id && this.all.get(b.parent_id);
    if (!parent || ['column', 'synced'].includes(parent.type)) return;
    const off = caretOffset($(`.block[data-id="${b.id}"] .rt`, this.root));
    this.moveBlock(b.id, { parent_id: parent.parent_id, after: parent.id }).then(() => this.focusBlock(b.id, off || 0));
  }
  async duplicate(b) {
    const copy = (src, parentId, pos) => {
      const id = A.uuid();
      const nb = { id, page_id: this.pageIdForParent(parentId), parent_id: parentId, type: src.type, content: JSON.parse(JSON.stringify(src.content)), position: pos };
      this.all.set(id, nb);
      const ops = [{ op: 'create', id, parent_id: parentId, type: nb.type, content: nb.content, position: pos }];
      this.children(src.id).forEach((k) => ops.push(...copy(k, id, k.position)));
      return ops;
    };
    const sibs = this.siblings(b.parent_id); const i = sibs.findIndex((x) => x.id === b.id);
    const ops = copy(b, b.parent_id, posBetween(b.position, sibs[i + 1] ? sibs[i + 1].position : null));
    this.render();
    A.post('/blocks/batch', { page_id: this.page.id, ops }).catch((e) => { errToast(e); this.reload(); });
  }
  async onPaste(e, rt, b) {
    const cd = e.clipboardData;
    if (cd.files && cd.files.length && !cd.getData('text/html')) { e.preventDefault(); return this.dropFiles(Array.from(cd.files), b); }
    const own = readClip(cd);
    const htmlIn = cd.getData('text/html');
    if (!own && htmlIn && /<img[\s>]/i.test(htmlIn) && !strip(htmlIn.replace(/<img[^>]*>/gi, '')).trim()) {
      e.preventDefault();
      const imgFiles = Array.from(cd.files || []).filter((f) => /^image\//.test(f.type));
      if (imgFiles.length) return this.dropFiles(imgFiles, b);
      const src = (/<img[^>]+src="([^"]+)"/i.exec(htmlIn) || [])[1];
      if (src && /^data:image\//.test(src)) { const blob = await (await fetch(src)).blob(); return this.dropFiles([new File([blob], 'imagen.' + (blob.type.split('/')[1] || 'png'), { type: blob.type })], b); }
      if (src && /^https?:/.test(src)) { if (!strip(rt.innerHTML).trim()) return this.turnIntoMedia(b, 'image', src); return this.insertTree([{ type: 'image', content: { url: src } }], b); }
    }
    if (own && own.blocks.length) {
      e.preventDefault();
      if (own.inline || (own.blocks.length === 1 && own.blocks[0].type === 'paragraph' && !(own.blocks[0].children || []).length && strip(rt.innerHTML).trim())) { document.execCommand('insertHTML', false, cleanInline(own.blocks[0].content.text || '')); return; }
      // Bloque(s) completos: si la línea está vacía se convierte en ellos; si no, se insertan debajo
      return this.insertTree(own.blocks, b);
    }
    const text = cd.getData('text/plain');
    const html = cd.getData('text/html');
    let syncId = /^bloques-sync:([0-9a-f-]{36})$/.exec(text.trim());
    if (syncId) {
      e.preventDefault();
      const nb = await this.createBlock({ parent_id: b.parent_id, after: b.id, type: 'synced', content: { source: syncId[1] }, focus: false });
      void nb; setTimeout(() => this.reload(), 400);
      return;
    }
    const isUrl = /^https?:\/\/\S+$/.test(text.trim()) || URL_FULL.test(text.trim());
    if (isUrl && getSelection().isCollapsed && rt.textContent.trim()) { e.preventDefault(); const u = text.trim(); document.execCommand('insertHTML', false, `<a href="${esc(hrefOf(u))}">${esc(u)}</a>&nbsp;`); return; }
    if (isUrl && !getSelection().isCollapsed) { e.preventDefault(); document.execCommand('createLink', false, hrefOf(text.trim())); return; }
    if (isUrl && !rt.textContent.trim()) {
      e.preventDefault();
      const url = hrefOf(text.trim());
      const em = window.Embeds.embed(url);
      menu(caretRect() || rt, [
        { label: 'Dejar como enlace', icon: 'i:link', onClick: () => { document.execCommand('insertHTML', false, `<a href="${esc(url)}">${esc(url)}</a>`); } },
        { label: 'Crear marcador', icon: 'i:bookmark', onClick: () => this.turnIntoMedia(b, 'bookmark', url) },
        em.provider ? { label: 'Incrustar (' + em.provider + ')', icon: 'i:embed', onClick: () => this.turnIntoMedia(b, /youtube|vimeo|loom/i.test(em.provider) ? 'video' : 'embed', url) } : null,
        /\.(png|jpe?g|gif|webp|svg)(\?|$)/i.test(url) ? { label: 'Imagen', icon: 'i:image', onClick: () => this.turnIntoMedia(b, 'image', url) } : null,
        /\.pdf(\?|$)/i.test(url) ? { label: 'PDF', icon: 'i:pdf', onClick: () => this.turnIntoMedia(b, 'pdf', url) } : null,
      ]);
      return;
    }
    const multi = text.includes('\n') && text.trim().split('\n').length > 1;
    if (multi || (html && /<(p|h[1-6]|li|table|pre|blockquote)[\s>]/i.test(html))) {
      e.preventDefault();
      try {
        const useHtml = html && !/^\s*(#|-|\*|\d+\.)\s/m.test(text);
        const { blocks } = await A.post('/convert', useHtml ? { html } : { markdown: text });
        await this.insertTree(blocks, b);
      } catch (err) { errToast(err); }
      return;
    }
    e.preventDefault();
    // Una sola línea: se conserva el formato en línea (negrita, cursiva, enlaces, colores…)
    if (html && /<(b|strong|i|em|u|s|del|a|code|mark)[\s>]/i.test(html)) { document.execCommand('insertHTML', false, cleanInline(html)); return; }
    document.execCommand('insertText', false, text);
  }
  turnIntoMedia(b, type, url) {
    b.type = type; b.content = { url };
    this.rerenderBlock(b.id);
    A.patch('/blocks/' + b.id, { type, content: { url }, replace: true }).catch(errToast);
    if (type === 'bookmark') this.setBookmark(b, url);
  }
  /** Inserta un árbol de bloques tras b (si b está vacío, lo sustituye) */
  async insertTree(tree, b) {
    if (!tree.length) return;
    const ops = [];
    const sibs = this.siblings(b.parent_id); const i = sibs.findIndex((x) => x.id === b.id);
    const lo = b.position, hi = sibs[i + 1] ? sibs[i + 1].position : b.position + tree.length + 1;
    const replace = TEXT.includes(b.type) && !strip(b.content.text || '').trim() && !this.children(b.id).length;
    let lastId = null;
    const add = (node, parentId, pos) => {
      const id = A.uuid();
      this.all.set(id, { id, page_id: this.pageIdForParent(parentId), parent_id: parentId, type: node.type, content: node.content, position: pos });
      ops.push({ op: 'create', id, parent_id: parentId, type: node.type, content: node.content, position: pos });
      (node.children || []).forEach((k, j) => add(k, id, j + 1));
      return id;
    };
    tree.forEach((node, j) => { lastId = add(node, b.parent_id, lo + ((hi - lo) * (j + 1)) / (tree.length + 1)); });
    if (replace) { ops.push({ op: 'delete', id: b.id }); this.all.delete(b.id); }
    this.render();
    if (lastId) this.focusBlock(lastId, -1);
    try { await A.post('/blocks/batch', { page_id: this.page.id, ops }); } catch (e) { errToast(e); this.reload(); }
  }

  // ───────── Barra de formato ─────────
  maybeToolbar(rt, b) {
    if (isMouseSelecting() || this.xsel) return;
    const s = getSelection();
    if (!s.rangeCount || s.isCollapsed || !rt.contains(s.anchorNode) || !this.editableFor(b)) return;
    const rect = s.getRangeAt(0).getBoundingClientRect();
    if (!rect.width) return;
    const savedRange = s.getRangeAt(0).cloneRange();
    this._barRange = savedRange;
    const restore = () => { const sel = getSelection(); sel.removeAllRanges(); sel.addRange(savedRange); };
    const cmd = (c, v) => () => { restore(); document.execCommand(c, false, v); rt.dispatchEvent(new Event('input')); };
    const bar = h('div', { class: 'inline-toolbar' },
      h('button', { title: 'Convertir en', onclick: (e) => this.turnMenu(b, e.currentTarget) }, (TYPE_LABEL[b.type] || 'Texto') + ' ▾'),
      h('button', { title: 'Preguntar a la IA', onclick: () => { restore(); this.aiOnText(b, s.toString(), bar) } }, 'i:sparkles IA'),
      h('button', { title: 'Comentar', onclick: () => { const q = savedRange.toString(); pop.close(); this.opts.onComments && this.opts.onComments(b.id, q); } }, 'i:comment'),
      h('button', { title: 'Negrita (Ctrl+B)', onclick: cmd('bold'), html: '<b>B</b>' }),
      h('button', { title: 'Cursiva (Ctrl+I)', onclick: cmd('italic'), html: '<i>i</i>' }),
      h('button', { title: 'Subrayado (Ctrl+U)', onclick: cmd('underline'), html: '<u>U</u>' }),
      h('button', { title: 'Tachado', onclick: cmd('strikeThrough'), html: '<s>S</s>' }),
      h('button', { title: 'Código (Ctrl+E)', onclick: () => { restore(); this.wrapSelection(rt, 'code'); } }, '</>'),
      h('button', { title: 'Ecuación en línea', onclick: () => { restore(); this.wrapSelection(rt, 'math'); } }, '√x'),
      h('button', { title: 'Enlace (Ctrl+K)', onclick: () => { restore(); this.linkSelection(rt, b); } }, 'i:link'),
      h('button', { title: 'Fuente del texto seleccionado', class: 'tb-font', onclick: (e) => {
        const n0 = savedRange.commonAncestorContainer; const n = n0.nodeType === 3 ? n0.parentElement : n0;
        const holder = n && n.closest('[data-font]'); const cur = holder && rt.contains(holder) ? holder.dataset.font : null;
        fontPicker(e.currentTarget, cur, (id) => { restore(); this.applyInlineFont(rt, id); }, { defaultLabel: 'Quitar fuente', defaultHint: 'Vuelve a la fuente del bloque o de la página' });
      } }, 'Aa'),
      h('button', { title: 'Color', onclick: (e) => { const anchor = e.currentTarget; menu(anchor, [{ title: 'Color del texto' }, ...COLORS.map((c) => ({ label: COLOR_NAMES[c], iconHtml: true, icon: `<span class="color-dot c-${c}">A</span>`, onClick: () => { restore(); this.wrapSelection(rt, 'c-' + c); } })), { title: 'Fondo' }, ...COLORS.slice(1).map((c) => ({ label: 'Fondo ' + COLOR_NAMES[c].toLowerCase(), iconHtml: true, icon: `<span class="color-dot bg-${c}">A</span>`, onClick: () => { restore(); this.wrapSelection(rt, 'bg-' + c); } }))], { stack: true }); } }, 'A ▾'));
    // En pantallas táctiles se coloca debajo para no tapar el menú Copiar/Pegar del sistema
    const touch = matchMedia('(pointer: coarse)').matches;
    const live = () => { const rr = savedRange.getBoundingClientRect(); return { left: rr.left, right: rr.right, top: rr.top, bottom: rr.bottom + (touch ? 10 : 0), width: rr.width, height: rr.height }; };
    const pop = popover(live, bar, { above: !touch, keepOn: rt, dock: touch, class: 'toolbar-pop' + (touch ? ' docked' : '') });
    this._barPop = pop;
  }
  applyInlineFont(rt, id) {
    const sel = getSelection(); if (!sel.rangeCount) return;
    const r = sel.getRangeAt(0); if (r.collapsed || !rt.contains(r.commonAncestorContainer)) return;
    const oldHtml = rt.innerHTML;
    const startEl = r.startContainer.nodeType === 3 ? r.startContainer.parentElement : r.startContainer;
    const outer = startEl.closest('span[data-font]');
    const frag = r.extractContents();
    // Las fuentes anteriores dentro de la selección se sustituyen (se conserva negrita, color, enlaces…)
    frag.querySelectorAll('[data-font]').forEach((sp) => { if (sp.tagName === 'SPAN' && sp.attributes.length === 1) sp.replaceWith(...sp.childNodes); else sp.removeAttribute('data-font'); });
    const wrap = document.createElement('span');
    if (id) wrap.dataset.font = id; else wrap.dataset.tmp = '1';
    wrap.appendChild(frag);
    r.insertNode(wrap);
    if (outer && rt.contains(outer) && outer.contains(wrap)) {
      // Partir el fragmento exterior para que lo seleccionado no herede su fuente
      const parent = outer.parentNode;
      const between = []; for (let n = wrap.parentNode; n && n !== outer; n = n.parentNode) between.push(n); // negrita, cursiva, color… intermedios
      const left = document.createRange(); left.setStart(outer, 0); left.setEndBefore(wrap);
      const right = document.createRange(); right.setStartAfter(wrap); right.setEnd(outer, outer.childNodes.length);
      const lpart = outer.cloneNode(false); lpart.appendChild(left.extractContents());
      const rpart = outer.cloneNode(false); rpart.appendChild(right.extractContents());
      let content = [...wrap.childNodes];
      for (const anc of between) { const c = anc.cloneNode(false); c.append(...content); content = [c]; }
      wrap.replaceChildren(...content);
      parent.insertBefore(lpart, outer); parent.insertBefore(wrap, outer); parent.insertBefore(rpart, outer); parent.removeChild(outer);
      [lpart, rpart].forEach((x) => { if (!x.textContent && x.parentNode) x.parentNode.removeChild(x); });
    }
    let first = wrap.firstChild, last = wrap.lastChild;
    if (!id) { const kids = [...wrap.childNodes]; wrap.replaceWith(...kids); first = kids[0]; last = kids[kids.length - 1]; }
    rt.normalize();
    // Posición de la selección resultante en caracteres (para recolocarla tras reinsertar)
    const textOffset = (node, before) => { const x = document.createRange(); x.setStart(rt, 0); before ? x.setStartBefore(rt.firstChild || rt) : null; x.setStart(rt, 0); if (before) x.setEndBefore(node); else x.setEndAfter(node); return x.toString().length; };
    const selStart = first && rt.contains(first) ? textOffset(first, true) : 0, selEnd = last && rt.contains(last) ? textOffset(last, false) : 0;
    // Se rehace como una sola edición del navegador (insertHTML) para que Ctrl+Z la deshaga como cualquier otro cambio de texto
    const newHtml = rt.innerHTML;
    rt.innerHTML = oldHtml; rt.focus();
    const all = document.createRange(); all.selectNodeContents(rt); sel.removeAllRanges(); sel.addRange(all);
    let ok = false;
    try { ok = document.execCommand('insertHTML', false, newHtml) && (!id || rt.querySelector('[data-font="' + id + '"]')); } catch { ok = false; }
    if (!ok) rt.innerHTML = newHtml; // navegador sin insertHTML: se aplica igual (sin deshacer nativo)
    rt.normalize();
    // Recolocar la selección sobre el texto al que se cambió la fuente
    const walk = document.createTreeWalker(rt, NodeFilter.SHOW_TEXT); let n, pos = 0; const nr = document.createRange(); let started = false;
    while ((n = walk.nextNode())) {
      const len = n.data.length;
      if (!started && selStart <= pos + len) { nr.setStart(n, selStart - pos); started = true; }
      if (started && selEnd <= pos + len) { nr.setEnd(n, selEnd - pos); sel.removeAllRanges(); sel.addRange(nr); break; }
      pos += len;
    }
    if (id) ensureFont(id);
    rt.dispatchEvent(new Event('input'));
    toast(id ? 'Fuente aplicada: ' + window.Fonts.get(id).name : 'Fuente quitada');
  }
  wrapSelection(rt, kind) {
    const s = getSelection(); if (!s.rangeCount || s.isCollapsed) return;
    const txt = s.toString();
    if (kind === 'code') document.execCommand('insertHTML', false, `<code>${esc(txt)}</code>&#8203;`);
    else if (kind === 'math') { document.execCommand('insertHTML', false, `<span class="math-inline" data-tex="${esc(txt)}">${esc(txt)}</span>&#8203;`); renderInline(rt); }
    else if (kind === 'c-default') document.execCommand('insertText', false, txt);
    else document.execCommand('insertHTML', false, `<span class="${kind}">${esc(txt)}</span>`);
    rt.dispatchEvent(new Event('input'));
    closeAllPops();
  }
  async linkSelection(rt, b) {
    const s = getSelection(); const range = s.rangeCount ? s.getRangeAt(0).cloneRange() : null;
    const url = await promptBox('Enlace', 'https://', { placeholder: 'https://… o pega el enlace de una página' });
    if (!url || !range) return;
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
    const pageMatch = url.match(/\/p\/([0-9a-f-]{36})/);
    if (pageMatch) document.execCommand('insertHTML', false, `<span class="mention mention-page" data-page="${pageMatch[1]}">${esc(range.toString() || titleOf(pageMatch[1]) || 'página')}</span>&#8203;`);
    else if (range.collapsed) document.execCommand('insertHTML', false, `<a href="${esc(url)}">${esc(url)}</a>`);
    else document.execCommand('createLink', false, url);
    renderInline(rt);
    rt.dispatchEvent(new Event('input'));
  }
  editInlineMath(m, b) {
    const ta = h('input', { class: 'input mono', value: m.dataset.tex || '' });
    const pop = popover(m, h('div', { style: { width: '320px' } }, ta, h('div', { class: 'small faint', style: { marginTop: '4px' } }, 'LaTeX · Enter para guardar')), {});
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter') { m.dataset.tex = ta.value; renderInline(m.parentElement); pop.close(); const rt = m.closest('.rt'); rt && rt.dispatchEvent(new Event('input')); } });
    setTimeout(() => ta.focus(), 0);
  }
  editDateMention(m, b) {
    const d = h('input', { type: 'datetime-local', class: 'input', value: (m.dataset.date || '').slice(0, 16).length === 10 ? m.dataset.date + 'T09:00' : (m.dataset.date || '').slice(0, 16) });
    const rem = h('select', { class: 'select', style: { marginTop: '6px' } }, [['', 'Sin recordatorio'], ['at', 'A la hora del evento'], ['15m', '15 minutos antes'], ['1h', '1 hora antes'], ['1d', '1 día antes']].map(([v, l]) => h('option', { value: v, selected: v === (m.dataset.reminder || '') }, l)));
    const pop = popover(m, h('div', { style: { width: '280px' } }, d, rem, h('div', { class: 'row', style: { justifyContent: 'flex-end', marginTop: '8px' } }, h('button', { class: 'btn primary sm', onclick: () => {
      const val = d.value; if (!val) return;
      m.dataset.date = val; m.textContent = '@' + fmtDate(val, true);
      if (rem.value) { m.dataset.reminder = rem.value; this.createReminder(b, val, rem.value, m.textContent); } else delete m.dataset.reminder;
      renderInline(m.parentElement); pop.close(); const rt = m.closest('.rt'); rt && rt.dispatchEvent(new Event('input'));
    } }, 'Guardar'))));
  }
  createReminder(b, when, rem, label) {
    const at = new Date(when.length === 10 ? when + 'T09:00' : when);
    const m = /^(\d+)([mhd])$/.exec(rem); if (m) at.setTime(at.getTime() - (+m[1]) * { m: 6e4, h: 36e5, d: 864e5 }[m[2]]);
    A.post('/reminders', { page_id: this.page.id, block_id: b.id, remind_at: at.toISOString(), message: `Recordatorio en «${this.page.title || 'Sin título'}»: ${label}` }).then(() => toast('Recordatorio programado para ' + at.toLocaleString('es-ES'))).catch(errToast);
  }

  // ───────── Disparadores "/" y "@" ─────────
  checkTriggers(rt, b) {
    const s = getSelection(); if (!s.rangeCount || !s.isCollapsed) return this.closeTrigger();
    const node = s.focusNode; if (!node || node.nodeType !== 3) return this.closeTrigger();
    const before = node.textContent.slice(0, s.focusOffset);
    const m = before.match(/(^|[\s (])([/@])([^\s/@]{0,40}(?: [^\s/@]{0,20}){0,2})$/);
    if (!m) return this.closeTrigger();
    const char = m[2], query = m[3];
    const start = s.focusOffset - query.length - 1;
    if (this.trigger && this.trigger.node === node && this.trigger.start === start && this.trigger.char === char) { this.trigger.query = query; this.trigger.update(query); return; }
    this.closeTrigger();
    this.trigger = { node, start, char, query, rt, b };
    if (char === '/') this._slashBlock = { id: b.id, t: Date.now() };
    if (char === '/') this.openSlash(); else this.openMention();
  }
  closeTrigger() { if (this.trigger) { const p = this.trigger.pop; this.trigger = null; if (p && !p.closed) p.close(); } }
  consumeTrigger() {
    const t = this.trigger; if (!t) return;
    const r = document.createRange();
    try { r.setStart(t.node, t.start); r.setEnd(t.node, Math.min(t.node.length, t.start + 1 + t.query.length)); r.deleteContents(); } catch { /* nodo cambiado */ }
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    t.b.content.text = cleanHtml(t.rt);
    this.closeTrigger();
    return t;
  }
  slashItems() {
    const dbItem = (label, view, icon, kw) => ({ label, icon, kw: 'base de datos database bd ' + kw, run: (b) => this.insertDatabase(b, view) });
    return [
      { group: 'Bloques básicos' },
      ...['paragraph', 'h1', 'h2', 'h3', 'todo', 'bulleted', 'numbered', 'toggle', 'quote', 'callout', 'h1_toggle', 'h2_toggle', 'h3_toggle'].map((t) => ({ label: TYPE_LABEL[t], icon: TYPE_ICON[t], kw: t + ' ' + { paragraph: 'texto text', h1: 'titulo heading', h2: 'titulo heading subtitulo', h3: 'titulo heading', todo: 'tarea checkbox casilla', bulleted: 'viñetas bullet', numbered: 'numero ordenada', toggle: 'desplegable plegable', quote: 'cita', callout: 'aviso nota llamada destacado', h1_toggle: 'desplegable encabezado', h2_toggle: 'desplegable encabezado', h3_toggle: 'desplegable encabezado' }[t], type: t })),
      { label: 'Página', icon: 'i:page', kw: 'subpagina page nueva', run: (b) => this.turnInto(b, 'page') },
      { label: 'Divisor', icon: 'i:divider', kw: 'separador divider linea hr', type: 'divider' },
      { label: 'Enlace a página', icon: 'i:external', kw: 'link pagina mencion', run: (b) => this.pickPage(this.blockEl(b.id), (p) => this.replaceWith(b, 'page', { page_id: p.id })) },
      { label: 'Tabla simple', icon: 'i:layout', kw: 'table cuadricula grid simple', type: 'table_simple', content: { rows: [['', '', ''], ['', '', '']], header: true } },
      { label: 'Código', icon: 'i:code', kw: 'code programacion snippet', type: 'code', content: { code: '', language: 'javascript' } },
      { label: 'Tabla de contenidos', icon: 'i:toc', kw: 'indice toc contenidos', type: 'toc' },
      { label: 'Ruta de navegación', icon: 'i:breadcrumb', kw: 'breadcrumb migas', type: 'breadcrumb' },
      { group: 'Bases de datos' },
      dbItem('Base de datos: Tabla', 'table', 'i:database', 'tabla table'), dbItem('Base de datos: Tablero', 'board', 'i:board', 'kanban tablero board'), dbItem('Base de datos: Lista', 'list', 'i:list', 'lista list'),
      dbItem('Base de datos: Galería', 'gallery', 'i:gallery', 'galeria gallery tarjetas'), dbItem('Base de datos: Calendario', 'calendar', 'i:calendar', 'calendario calendar'), dbItem('Base de datos: Cronograma', 'timeline', 'i:timeline', 'cronograma gantt timeline'),
      dbItem('Base de datos: Gráfico', 'chart', 'i:chart', 'grafico chart barras'), dbItem('Formulario', 'form', 'i:form', 'formulario form encuesta'),
      { label: 'Vista vinculada de base de datos', icon: 'i:relation', kw: 'linked view vinculada espejo', type: 'linked_view', content: {} },
      { group: 'Multimedia' },
      { label: 'Imagen', icon: 'i:image', kw: 'image foto picture', type: 'image', content: {}, after: (nb) => setTimeout(() => { const el = this.blockEl(nb.id); el && this.mediaPicker(nb, el); }, 50) },
      { label: 'Vídeo', icon: 'i:video', kw: 'video youtube vimeo', type: 'video', content: {}, after: (nb) => setTimeout(() => { const el = this.blockEl(nb.id); el && this.mediaPicker(nb, el); }, 50) },
      { label: 'Audio', icon: 'i:audio', kw: 'audio sonido musica', type: 'audio', content: {}, after: (nb) => setTimeout(() => { const el = this.blockEl(nb.id); el && this.mediaPicker(nb, el); }, 50) },
      { label: 'Archivo', icon: 'i:paperclip', kw: 'file archivo adjunto', type: 'file', content: {}, after: (nb) => setTimeout(() => { const el = this.blockEl(nb.id); el && this.mediaPicker(nb, el); }, 50) },
      { label: 'PDF', icon: 'i:pdf', kw: 'pdf documento', type: 'pdf', content: {}, after: (nb) => setTimeout(() => { const el = this.blockEl(nb.id); el && this.mediaPicker(nb, el); }, 50) },
      { label: 'Marcador web', icon: 'i:bookmark', kw: 'bookmark marcador enlace url', type: 'bookmark', content: {} },
      { label: 'Incrustar', icon: 'i:embed', kw: 'embed incrustar iframe figma drive miro github loom typeform spotify codepen maps', type: 'embed', content: {} },
      { label: 'Ecuación', icon: 'i:formula', kw: 'equation latex math formula ecuacion', type: 'equation', content: { tex: '' } },
      { group: 'Avanzado' },
      { label: '2 columnas', icon: 'i:columns', kw: 'columnas columns layout', run: (b) => this.insertColumns(b, 2) },
      { label: '3 columnas', icon: 'i:columns', kw: 'columnas columns layout', run: (b) => this.insertColumns(b, 3) },
      { label: '4 columnas', icon: 'i:columns', kw: 'columnas columns layout', run: (b) => this.insertColumns(b, 4) },
      { label: 'Bloque sincronizado', icon: 'i:sync', kw: 'synced sincronizado', run: (b) => this.insertSynced(b) },
      { label: 'Botón', icon: 'i:button', kw: 'button boton automatizacion plantilla', type: 'button', content: { label: 'Nuevo botón', actions: [] }, after: (nb) => setTimeout(() => this.buttonConfig(nb), 50) },
      { group: 'Insertar en línea' },
      { label: 'Mencionar persona', icon: 'i:at', kw: 'mention persona usuario', run: (b) => { this.focusBlock(b.id, -1); document.execCommand('insertText', false, '@'); } },
      { label: 'Fecha o recordatorio', icon: 'i:calendar', kw: 'fecha recordatorio date reminder hoy', run: (b) => { this.focusBlock(b.id, -1); document.execCommand('insertText', false, '@hoy'); } },
      { label: 'Ecuación en línea', icon: 'i:equation', kw: 'inline math latex', run: (b) => { this.focusBlock(b.id, -1); document.execCommand('insertHTML', false, '<span class="math-inline" data-tex="x^2">x^2</span>&#8203;'); const rt = $('.rt', this.blockEl(b.id)); renderInline(rt); rt.dispatchEvent(new Event('input')); } },
      { group: 'IA' },
      { label: 'Escribir con IA', icon: 'i:sparkles', kw: 'ai ia escribir generar redactar', run: (b) => this.aiWrite(b) },
      { label: 'Generar base de datos con IA', icon: 'i:sparkles', kw: 'ai ia base datos generar estructura', run: (b) => this.aiGenerateDb(b) },
      { label: 'Resumir la página con IA', icon: 'i:sparkles', kw: 'ai ia resumen resumir', run: (b) => this.aiSummarizePage(b) },
      { group: 'Color' },
      ...COLORS.slice(1).map((c) => ({ label: 'Texto ' + COLOR_NAMES[c].toLowerCase(), iconHtml: `<span class="color-dot c-${c}">A</span>`, kw: 'color texto ' + c, run: (b) => this.setColor(b, c) })),
      ...COLORS.slice(1).map((c) => ({ label: 'Fondo ' + COLOR_NAMES[c].toLowerCase(), iconHtml: `<span class="color-dot bg-${c}">A</span>`, kw: 'color fondo background ' + c, run: (b) => this.setBg(b, c) })),
    ];
  }
  openSlash() {
    const t = this.trigger;
    const all = this.slashItems();
    const box = h('div', { style: { width: '300px' } });
    const draw = (q) => {
      box.innerHTML = '';
      const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
      const nq = norm(q || '');
      let group = null, count = 0;
      for (const it of all) {
        if (it.group) { group = it.group; continue; }
        if (nq && !norm(it.label + ' ' + (it.kw || '')).includes(nq)) continue;
        if (group) { box.append(h('div', { class: 'menu-title' }, nq ? '' : group)); group = null; }
        const row = h('div', { class: 'menu-item' + (count === 0 ? ' active' : '') }, h('span', { class: 'mi-big', html: it.iconHtml || iconHtml(it.icon || '') }), h('span', { class: 'grow' }, it.label));
        row.addEventListener('mousedown', (e) => e.preventDefault()); row.addEventListener('click', () => pick(it));
        box.append(row); count++;
      }
      if (!count) box.append(h('div', { class: 'menu-item faint' }, 'Sin resultados'));
      if (!count && nq.length > 12) this.closeTrigger();
    };
    const pick = (it) => {
      const tr = this.consumeTrigger(); if (!tr) return;
      const b = tr.b;
      if (it.run) return it.run(b);
      const empty = TEXT.includes(b.type) && !strip(b.content.text || '').trim() && !this.children(b.id).length;
      if (empty && it.type && TEXT.includes(it.type)) return this.turnInto(b, it.type);
      if (empty) return this.replaceWith(b, it.type, it.content || {}).then((nb) => it.after && it.after(nb));
      this.saveContent(b, { text: b.content.text });
      this.createBlock({ parent_id: b.parent_id, after: b.id, type: it.type, content: it.content || {}, focus: TEXT.includes(it.type) }).then((nb) => it.after && it.after(nb));
    };
    draw(t.query);
    const rect = caretRect();
    t.pop = popover(rect || t.rt, box, { keepOn: t.rt, onClose: () => { if (this.trigger === t) this.trigger = null; } });
    keyNav(box, t.pop);
    t.update = (q) => { draw(q); t.pop.place(); };
  }
  async replaceWith(b, type, content) {
    b.type = type; b.content = content;
    this.rerenderBlock(b.id);
    await A.patch('/blocks/' + b.id, { type, content, replace: true }).catch(errToast);
    return b;
  }
  openMention() {
    const t = this.trigger;
    const box = h('div', { style: { width: '320px' } });
    let pages = [];
    const search = debounce(async (q) => { try { pages = await A.get(`/search?ws=${state.ws.id}&q=${encodeURIComponent(q)}`); } catch { pages = []; } draw(t.query); }, 180);
    const insert = (html) => { const tr = this.consumeTrigger(); if (!tr) return; document.execCommand('insertHTML', false, html + '&#8203;'); renderInline(tr.rt); tr.rt.dispatchEvent(new Event('input')); };
    const dateItem = (label, iso) => ({ label, icon: 'i:calendar', sub: fmtDate(iso), run: () => insert(`<span class="mention mention-date" data-date="${iso}">@${esc(fmtDate(iso))}</span>`) });
    const draw = (q) => {
      const nq = (q || '').toLowerCase();
      box.innerHTML = '';
      const people = state.members.filter((m) => !nq || m.name.toLowerCase().includes(nq) || m.email.toLowerCase().includes(nq)).slice(0, 5);
      const d = new Date(); const tom = new Date(Date.now() + 864e5);
      const dates = [dateItem('Hoy', todayIso()), dateItem('Mañana', `${tom.getFullYear()}-${String(tom.getMonth() + 1).padStart(2, '0')}-${String(tom.getDate()).padStart(2, '0')}`),
        { label: 'Recordatorio…', icon: 'i:alarm', sub: 'Elige fecha y hora', run: () => { const tr = this.consumeTrigger(); if (!tr) return; const iso = todayIso(); document.execCommand('insertHTML', false, `<span class="mention mention-date" data-date="${iso}">@${esc(fmtDate(iso))}</span>&#8203;`); renderInline(tr.rt); tr.rt.dispatchEvent(new Event('input')); const m = $$('.mention-date', tr.rt).pop(); if (m) this.editDateMention(m, tr.b); } }]
        .filter((x) => !nq || x.label.toLowerCase().startsWith(nq) || 'fecha recordatorio hoy mañana'.includes(nq));
      void d;
      const items = [];
      if (people.length) { items.push({ title: 'Personas' }); people.forEach((m) => items.push({ label: m.name, iconEl: avatar(m, 'sm'), sub: m.email, run: () => insert(`<span class="mention mention-user" data-user="${m.id}">@${esc(m.name)}</span>`) })); }
      if (dates.length) { items.push({ title: 'Fechas' }); items.push(...dates); }
      items.push({ title: 'Enlazar a página' });
      pages.slice(0, 8).forEach((p) => items.push({ label: p.title || 'Sin título', iconHtml: iconHtml(p.icon || (p.is_database ? 'i:database' : 'i:page')), run: () => { setTitle(p.id, p.title, p.icon); insert(`<span class="mention mention-page" data-page="${p.id}">${esc(p.title || 'Sin título')}</span>`); } }));
      if (q) items.push({ label: `Nueva subpágina «${q}»`, icon: 'i:plus', run: async () => { const tr = this.consumeTrigger(); if (!tr) return; const p = await A.post('/pages', { parent_id: this.page.id, title: q }); setTitle(p.id, p.title); document.execCommand('insertHTML', false, `<span class="mention mention-page" data-page="${p.id}">${esc(q)}</span>&#8203;`); renderInline(tr.rt); tr.rt.dispatchEvent(new Event('input')); } });
      let first = true;
      items.forEach((it) => {
        if (it.title) return box.append(h('div', { class: 'menu-title' }, it.title));
        const row = h('div', { class: 'menu-item' + (first ? ' active' : '') }, it.iconEl ? it.iconEl : h('span', { class: 'mi-ico', html: it.iconHtml || iconHtml(it.icon || '') }), h('span', { class: 'grow ellipsis' }, it.label, it.sub ? h('div', { class: 'mi-sub' }, it.sub) : null));
        row.addEventListener('mousedown', (e) => e.preventDefault()); row.addEventListener('click', () => it.run());
        box.append(row); first = false;
      });
    };
    draw(t.query); search(t.query);
    t.pop = popover(caretRect() || t.rt, box, { keepOn: t.rt, onClose: () => { if (this.trigger === t) this.trigger = null; } });
    keyNav(box, t.pop);
    t.update = (q) => { draw(q); search(q); t.pop.place(); };
  }

  // ───────── Inserciones complejas ─────────
  async insertDatabase(b, view) {
    try {
      const title = view === 'form' ? 'Formulario' : 'Base de datos';
      const schema = view === 'form' ? { props: { title: { id: 'title', name: 'Nombre', type: 'title' }, email: { id: 'email', name: 'Email', type: 'email' }, msg: { id: 'msg', name: 'Mensaje', type: 'text' } }, order: ['title', 'email', 'msg'] }
        : { props: { title: { id: 'title', name: 'Nombre', type: 'title' }, estado: { id: 'estado', name: 'Estado', type: 'status' }, fecha: { id: 'fecha', name: 'Fecha', type: 'date' }, etiquetas: { id: 'etiquetas', name: 'Etiquetas', type: 'multi_select', options: [] } }, order: ['title', 'estado', 'fecha', 'etiquetas'] };
      const d = await A.post('/pages', { parent_id: this.page.id, title, is_database: true, is_inline: true, schema });
      setTitle(d.id, d.title, d.icon);
      const info = await A.get('/databases/' + d.id);
      const def = info.views[0];
      const cfg = { visible: schema.order };
      if (view === 'board') cfg.group_by = 'estado';
      if (view === 'calendar' || view === 'timeline') cfg.date_prop = 'fecha';
      if (view === 'chart') Object.assign(cfg, { chart: 'bar', x: 'estado', agg: 'count' });
      if (view === 'form') Object.assign(cfg, { fields: schema.order, title: 'Formulario', public: false });
      const names = { table: 'Tabla', board: 'Tablero', list: 'Lista', gallery: 'Galería', calendar: 'Calendario', timeline: 'Cronograma', chart: 'Gráfico', form: 'Formulario' };
      if (view === 'table') await A.patch('/views/' + def.id, { config: cfg });
      else { await A.patch('/views/' + def.id, { type: view, name: names[view], config: cfg }); if (view === 'form') await A.post(`/databases/${d.id}/views`, { name: 'Respuestas', type: 'table', config: { visible: schema.order } }); }
      const empty = TEXT.includes(b.type) && !strip(b.content.text || '').trim();
      if (empty) await this.replaceWith(b, 'database', { page_id: d.id });
      else await this.createBlock({ parent_id: b.parent_id, after: b.id, type: 'database', content: { page_id: d.id }, focus: false });
    } catch (e) { errToast(e); }
  }
  async insertColumns(b, n) {
    const ops = []; const listId = A.uuid();
    const empty = TEXT.includes(b.type) && !strip(b.content.text || '').trim() && !this.children(b.id).length;
    const sibs = this.siblings(b.parent_id); const i = sibs.findIndex((x) => x.id === b.id);
    const pos = empty ? b.position : posBetween(b.position, sibs[i + 1] ? sibs[i + 1].position : null);
    const pageId = this.pageIdForParent(b.parent_id);
    this.all.set(listId, { id: listId, page_id: pageId, parent_id: b.parent_id, type: 'column_list', content: {}, position: pos });
    ops.push({ op: 'create', id: listId, parent_id: b.parent_id, type: 'column_list', content: {}, position: pos });
    let firstPara = null;
    for (let k = 0; k < n; k++) {
      const cid = A.uuid(), pid = A.uuid();
      this.all.set(cid, { id: cid, page_id: pageId, parent_id: listId, type: 'column', content: { ratio: 1 }, position: k + 1 });
      this.all.set(pid, { id: pid, page_id: pageId, parent_id: cid, type: 'paragraph', content: { text: '' }, position: 1 });
      ops.push({ op: 'create', id: cid, parent_id: listId, type: 'column', content: { ratio: 1 }, position: k + 1 }, { op: 'create', id: pid, parent_id: cid, type: 'paragraph', content: { text: '' }, position: 1 });
      if (!firstPara) firstPara = pid;
    }
    if (empty) { ops.push({ op: 'delete', id: b.id }); this.all.delete(b.id); }
    this.render(); this.focusBlock(firstPara, 0);
    A.post('/blocks/batch', { page_id: this.page.id, ops }).catch((e) => { errToast(e); this.reload(); });
  }
  async insertSynced(b) {
    const sid = A.uuid(), pid = A.uuid();
    const empty = TEXT.includes(b.type) && !strip(b.content.text || '').trim();
    const text = empty ? '' : '';
    const sibs = this.siblings(b.parent_id); const i = sibs.findIndex((x) => x.id === b.id);
    const pos = empty ? b.position : posBetween(b.position, sibs[i + 1] ? sibs[i + 1].position : null);
    const ops = [{ op: 'create', id: sid, parent_id: b.parent_id, type: 'synced', content: {}, position: pos }, { op: 'create', id: pid, parent_id: sid, type: 'paragraph', content: { text }, position: 1 }];
    this.all.set(sid, { id: sid, page_id: this.pageIdForParent(b.parent_id), parent_id: b.parent_id, type: 'synced', content: {}, position: pos });
    this.all.set(pid, { id: pid, page_id: this.pageIdForParent(b.parent_id), parent_id: sid, type: 'paragraph', content: { text }, position: 1 });
    if (empty) { ops.push({ op: 'delete', id: b.id }); this.all.delete(b.id); }
    this.render(); this.focusBlock(pid, 0);
    A.post('/blocks/batch', { page_id: this.page.id, ops }).catch((e) => { errToast(e); this.reload(); });
  }
  setColor(b, c) { b.content.color = c; this.saveContent(b, { color: c }); this.rerenderBlock(b.id); }
  setBg(b, c) { b.content.bg = c; this.saveContent(b, { bg: c }); this.rerenderBlock(b.id); }

  // ───────── Menús de bloque ─────────
  turnMenu(b, anchor) {
    const types = ['paragraph', 'h1', 'h2', 'h3', 'todo', 'bulleted', 'numbered', 'toggle', 'h1_toggle', 'h2_toggle', 'h3_toggle', 'quote', 'callout', 'code'];
    return menu(anchor, [...types.map((t) => ({ label: TYPE_LABEL[t], icon: TYPE_ICON[t], checked: b.type === t, onClick: () => this.turnInto(b, t) })), { label: 'Página', icon: 'i:page', onClick: () => this.turnInto(b, 'page') }], { stack: true });
  }
  blockMenu(b, anchor) {
    const el = this.blockEl(b.id); el && el.classList.add('menu-open');
    const isText = TEXT.includes(b.type) || b.type === 'code';
    const link = location.origin + '/p/' + this.page.id + '#b-' + b.id;
    const pid = b.content && b.content.page_id;
    const WIDE_OK = ['database', 'linked_view', 'table_simple', 'image', 'video', 'embed', 'pdf', 'code', 'column_list', 'bookmark', 'callout', 'toc'];
    const items = [
      { title: b.type === 'page' ? (titleOf(pid) || 'Página') : TYPE_LABEL[b.type] || { database: 'Base de datos', image: 'Imagen', video: 'Vídeo', bookmark: 'Marcador', embed: 'Incrustado', divider: 'Divisor', table_simple: 'Tabla', column_list: 'Columnas' }[b.type] || b.type },
      b.type === 'page' && pid ? { label: 'Abrir', icon: 'i:external', onClick: () => go('/p/' + pid) } : null,
      b.type === 'page' && pid && state.openPeek ? { label: 'Abrir en vista lateral', icon: 'i:layout', onClick: () => state.openPeek(pid) } : null,
      b.type === 'page' && pid && this.editableFor(b) ? { label: 'Cambiar nombre', icon: 'i:pen', onClick: () => { this._editTitleFor = b.id; this.rerenderBlock(b.id); } } : null,
      b.type === 'page' ? { sep: true } : null,
      { label: b.type === 'page' || b.type === 'database' ? 'Eliminar (a la papelera)' : 'Eliminar', icon: 'i:trash', right: 'Supr', danger: b.type === 'page' || b.type === 'database', onClick: () => this.deleteBlock(b.id) },
      !b.parent_id && WIDE_OK.includes(b.type) && this.editableFor(b) ? { label: 'Ancho completo', icon: 'i:arrows-h', checked: !!b.content.wide, onClick: () => { const cur = this.all.get(b.id) || b; const v = !cur.content.wide; cur.content.wide = v; this.saveContent(cur, { wide: v }); this.rerenderBlock(cur.id); } } : null,
      { label: 'Copiar', icon: 'i:clipboard', right: 'Ctrl+C', onClick: () => { this.setBlockSel([b.id]); document.execCommand('copy'); } },
      { label: 'Duplicar', icon: 'i:copy', right: 'Ctrl+D', onClick: () => this.duplicate(b) },
      isText ? { label: 'Convertir en', icon: 'i:swap', children: () => ['paragraph', 'h1', 'h2', 'h3', 'todo', 'bulleted', 'numbered', 'toggle', 'h1_toggle', 'h2_toggle', 'h3_toggle', 'quote', 'callout', 'code'].map((t) => ({ label: TYPE_LABEL[t], icon: TYPE_ICON[t], checked: t === b.type, onClick: () => this.turnInto(b, t) })).concat([{ label: 'Página', icon: 'i:page', onClick: () => this.turnInto(b, 'page') }]) } : null,
      { label: 'Copiar enlace al bloque', icon: 'i:link', onClick: () => copyText(link) },
      { label: 'Comentar', icon: 'i:comment', onClick: () => this.opts.onComments && this.opts.onComments(b.id) },
      { label: 'Mover a…', icon: 'i:corner-right', onClick: () => this.pickPage(anchor, async (p) => { try { await A.post('/blocks/batch', { page_id: this.page.id, ops: [{ op: 'update', id: b.id, to_page_id: p.id, parent_id: null }] }); this.reload(); toast('Movido a «' + (p.title || 'Sin título') + '»'); } catch (e) { errToast(e); } }) },
      b.type !== 'synced' ? { label: 'Convertir en bloque sincronizado', icon: 'i:sync', onClick: () => this.wrapInSynced(b) } : null,
      isText && b.type !== 'code' ? { label: 'IA', icon: 'i:sparkles', children: () => this.aiMenuItems(b) } : null,
      isText && b.type !== 'code' ? { label: 'Fuente', icon: 'i:type', right: b.content.font && window.Fonts.get(b.content.font) ? window.Fonts.get(b.content.font).name : '', onClick: () => fontPicker(anchor, b.content.font || null, (id) => {
        const prev = b.content.font || null;
        const set = (v) => { const cur = (this.all && this.all.get(b.id)) || b; cur.content.font = v; this.saveContent(cur, { font: v }); this.rerenderBlock(cur.id); };
        set(id); void prev; // el historial del editor registra el cambio
      }, { defaultLabel: 'Predeterminada', defaultHint: 'La fuente de la página' }) } : null,
      isText ? { label: 'Color', icon: 'i:palette', children: () => [{ title: 'Texto' }, ...COLORS.map((c) => ({ label: COLOR_NAMES[c], iconHtml: true, icon: `<span class="color-dot c-${c}">A</span>`, checked: (b.content.color || 'default') === c, onClick: () => this.setColor(b, c) })), { title: 'Fondo' }, ...COLORS.map((c) => ({ label: COLOR_NAMES[c], iconHtml: true, icon: `<span class="color-dot bg-${c}">A</span>`, checked: (b.content.bg || 'default') === c, onClick: () => this.setBg(b, c) }))] } : null,
      b.type === 'synced' && !b.content.source ? { label: 'Copiar y sincronizar', icon: 'i:copy', onClick: () => { copyText('bloques-sync:' + b.id); } } : null,
      b.type === 'synced' && b.content.source ? { label: 'Desincronizar (copia local)', icon: 'i:scissors', onClick: () => this.unsync(b) } : null,
      ['image', 'video', 'audio', 'file', 'pdf'].includes(b.type) ? { label: 'Reemplazar archivo', icon: 'i:swap', onClick: () => this.mediaPicker(b, anchor) } : null,
      b.type === 'embed' || b.type === 'bookmark' ? { label: 'Cambiar enlace', icon: 'i:edit', onClick: async () => { const u = await promptBox('Enlace', b.content.url || ''); if (u) { b.content.url = u; b.content.meta = null; this.saveContent(b, { url: u, meta: null }); this.rerenderBlock(b.id); } } } : null,
      { sep: true },
      { el: h('div', { class: 'small faint', style: { padding: '4px 9px' } }, 'Última edición: ' + (b.updated_at ? fmtDate(b.updated_at, true) : 'ahora') + (b.updated_by && state.membersById[b.updated_by] ? ' · ' + state.membersById[b.updated_by].name : '')) },
    ];
    menu(anchor, items, { onClose: () => el && el.classList.remove('menu-open') });
  }
  async wrapInSynced(b) {
    const sid = A.uuid();
    this.all.set(sid, { id: sid, page_id: b.page_id, parent_id: b.parent_id, type: 'synced', content: {}, position: b.position });
    const ops = [{ op: 'create', id: sid, parent_id: b.parent_id, type: 'synced', content: {}, position: b.position }, { op: 'update', id: b.id, parent_id: sid, position: 1 }];
    b.parent_id = sid; b.position = 1;
    this.render();
    try { await A.post('/blocks/batch', { page_id: this.page.id, ops }); copyText('bloques-sync:' + sid); toast('Bloque sincronizado creado y copiado. Pégalo en otra página.'); } catch (e) { errToast(e); this.reload(); }
  }
  async unsync(b) {
    const kids = this.children(b.content.source);
    const tree = (list) => list.map((k) => ({ type: k.type, content: k.content, children: tree(this.children(k.id)) }));
    const t = tree(kids);
    const ops = [];
    const add = (node, parentId, pos) => { const id = A.uuid(); ops.push({ op: 'create', id, parent_id: parentId, type: node.type, content: node.content, position: pos }); node.children.forEach((k, j) => add(k, id, j + 1)); };
    const sibs = this.siblings(b.parent_id); const i = sibs.findIndex((x) => x.id === b.id);
    const hi = sibs[i + 1] ? sibs[i + 1].position : b.position + t.length + 1;
    t.forEach((n, j) => add(n, b.parent_id, b.position + ((hi - b.position) * (j + 1)) / (t.length + 1)));
    ops.push({ op: 'delete', id: b.id });
    try { await A.post('/blocks/batch', { page_id: this.page.id, ops }); this.reload(); } catch (e) { errToast(e); }
  }
  async buttonConfig(b) {
    const c = JSON.parse(JSON.stringify(b.content || {}));
    c.actions = c.actions || [];
    const dbs = state.tree.filter((p) => p.is_database);
    const body = h('div');
    const draw = () => {
      body.innerHTML = '';
      const label = h('input', { class: 'input', value: c.label || '' }); label.addEventListener('input', () => { c.label = label.value; });
      const icon = h('button', { class: 'btn', onclick: () => emojiPicker(icon, (e) => { c.icon = e; icon.innerHTML = iconHtml(e || 'i:zap'); }, { allowUpload: false }) }, c.icon || 'i:zap');
      body.append(h('label', { class: 'field' }, h('span', null, 'Etiqueta'), h('div', { class: 'row' }, icon, label)));
      body.append(h('div', { class: 'menu-title' }, 'Acciones (se ejecutan en orden)'));
      c.actions.forEach((a, i) => {
        const box = h('div', { class: 'form-q' });
        const typeSel = h('select', { class: 'select' }, [['insert_blocks', 'Insertar bloques'], ['add_page', 'Añadir página a una BD'], ['edit_pages', 'Editar páginas de una BD'], ['open_url', 'Abrir enlace']].map(([v, l]) => h('option', { value: v, selected: a.type === v }, l)));
        typeSel.addEventListener('change', () => { c.actions[i] = { type: typeSel.value }; draw(); });
        box.append(h('div', { class: 'row' }, typeSel, h('button', { class: 'icon-btn', title: 'Quitar', onclick: () => { c.actions.splice(i, 1); draw(); } }, 'i:close')));
        if (a.type === 'insert_blocks') {
          const ta = h('textarea', { class: 'input', rows: 5, placeholder: 'Contenido en Markdown. Variables: {{fecha}}, {{usuario}}\n- [ ] Tarea 1\n- [ ] Tarea 2' });
          ta.value = a.markdown || (a.blocks || []).map((x) => strip(x.content.text || '')).join('\n');
          ta.addEventListener('input', () => { a.markdown = ta.value; });
          const where = h('select', { class: 'select', style: { marginTop: '6px' } }, h('option', { value: 'below', selected: a.where !== 'top' }, 'Debajo del botón'), h('option', { value: 'top', selected: a.where === 'top' }, 'Encima del botón'));
          where.addEventListener('change', () => { a.where = where.value; });
          box.append(h('div', { style: { marginTop: '6px' } }, ta), where);
        } else if (a.type === 'open_url') {
          const u = h('input', { class: 'input', placeholder: 'https://…', value: a.url || '', style: { marginTop: '6px' } }); u.addEventListener('input', () => { a.url = u.value; }); box.append(u);
        } else {
          const dbSel = h('select', { class: 'select', style: { marginTop: '6px' } }, h('option', { value: '' }, 'Elige base de datos…'), dbs.map((d) => h('option', { value: d.id, selected: a.database_id === d.id }, (d.icon && !/^(http|\/)/.test(d.icon) ? d.icon + ' ' : '') + (d.title || 'Sin título'))));
          dbSel.addEventListener('change', () => { a.database_id = dbSel.value; a.props = {}; a.filter = null; draw(); });
          box.append(dbSel);
          if (a.type === 'add_page') { const t = h('input', { class: 'input', placeholder: 'Título (admite {{fecha}})', value: a.title || '', style: { marginTop: '6px' } }); t.addEventListener('input', () => { a.title = t.value; }); box.append(t); }
          if (a.database_id) {
            const holder = h('div', { style: { marginTop: '6px' } }); box.append(holder);
            A.get('/databases/' + a.database_id).then((info) => {
              const props = Object.values(info.schema.props).filter((p) => ['select', 'status', 'checkbox', 'text', 'number', 'date', 'person', 'multi_select', 'url'].includes(p.type));
              a.props = a.props || {};
              const valueInput = (p, cur, onChange) => {
                if (p.type === 'select' || p.type === 'status' || p.type === 'multi_select') { const s = h('select', { class: 'select' }, h('option', { value: '' }, '—'), (p.options || []).map((o) => h('option', { value: o.id, selected: (Array.isArray(cur) ? cur[0] : cur) === o.id }, o.name))); s.addEventListener('change', () => onChange(p.type === 'multi_select' ? (s.value ? [s.value] : []) : s.value || null)); return s; }
                if (p.type === 'checkbox') { const s = h('select', { class: 'select' }, h('option', { value: 'true', selected: cur === true }, 'Marcado'), h('option', { value: 'false', selected: cur === false }, 'Sin marcar')); s.addEventListener('change', () => onChange(s.value === 'true')); setTimeout(() => cur == null && onChange(true)); return s; }
                if (p.type === 'person') { const s = h('select', { class: 'select' }, h('option', { value: '@me', selected: cur === '@me' }, 'Quien pulsa el botón'), state.members.map((m) => h('option', { value: m.id, selected: Array.isArray(cur) && cur[0] === m.id }, m.name))); s.addEventListener('change', () => onChange(s.value === '@me' ? '@me' : [s.value])); setTimeout(() => cur == null && onChange('@me')); return s; }
                if (p.type === 'date') { const s = h('select', { class: 'select' }, h('option', { value: '@today' }, 'Hoy')); setTimeout(() => onChange('@today')); return s; }
                const i2 = h('input', { class: 'input', value: cur == null ? '' : cur }); i2.addEventListener('input', () => onChange(p.type === 'number' ? +i2.value : i2.value)); return i2;
              };
              const rows = h('div');
              const drawRows = () => {
                rows.innerHTML = '';
                Object.keys(a.props).forEach((pid) => { const p = info.schema.props[pid]; if (!p) return; rows.append(h('div', { class: 'row', style: { marginTop: '4px' } }, h('span', { style: { width: '140px' }, class: 'small' }, 'Fijar ' + p.name), valueInput(p, a.props[pid], (v) => { a.props[pid] = v; }), h('button', { class: 'icon-btn', onclick: () => { delete a.props[pid]; drawRows(); } }, 'i:close'))); });
                const add = h('select', { class: 'select', style: { marginTop: '4px' } }, h('option', { value: '' }, '+ Fijar propiedad…'), props.filter((p) => !(p.id in a.props)).map((p) => h('option', { value: p.id }, p.name)));
                add.addEventListener('change', () => { if (add.value) { a.props[add.value] = null; drawRows(); } });
                rows.append(add);
              };
              drawRows();
              if (a.type === 'edit_pages') {
                const fp = h('select', { class: 'select' }, h('option', { value: '' }, 'Todas las páginas'), props.filter((p) => ['select', 'status', 'checkbox', 'person'].includes(p.type)).map((p) => h('option', { value: p.id, selected: a.filter && a.filter.rules && a.filter.rules[0] && a.filter.rules[0].prop === p.id }, 'Donde ' + p.name + '…')));
                const fv = h('span');
                const drawFv = () => {
                  fv.innerHTML = ''; const p = info.schema.props[fp.value]; if (!p) { a.filter = null; return; }
                  const rule = (a.filter && a.filter.rules && a.filter.rules[0]) || { prop: p.id };
                  if (p.type === 'checkbox') { const s = h('select', { class: 'select' }, h('option', { value: 'is_checked' }, 'está marcado'), h('option', { value: 'is_not_checked', selected: rule.cond === 'is_not_checked' }, 'no está marcado')); s.addEventListener('change', () => { a.filter = { op: 'and', rules: [{ prop: p.id, cond: s.value }] }; }); a.filter = { op: 'and', rules: [{ prop: p.id, cond: s.value }] }; fv.append(s); }
                  else if (p.type === 'person') { a.filter = { op: 'and', rules: [{ prop: p.id, cond: 'contains', value: state.me.id }] }; fv.append(h('span', { class: 'small' }, ' contiene a quien pulsa')); }
                  else { const s = h('select', { class: 'select' }, (p.options || []).map((o) => h('option', { value: o.id, selected: rule.value === o.id }, 'es ' + o.name))); const upd = () => { a.filter = { op: 'and', rules: [{ prop: p.id, cond: 'is', value: s.value }] }; }; s.addEventListener('change', upd); upd(); fv.append(s); }
                };
                fp.addEventListener('change', drawFv); drawFv();
                holder.append(h('div', { class: 'row' }, fp, fv));
              }
              holder.append(rows);
            }).catch(errToast);
          }
        }
        body.append(box);
      });
      body.append(h('button', { class: 'btn', onclick: () => { c.actions.push({ type: 'insert_blocks' }); draw(); } }, '+ Añadir acción'));
    };
    draw();
    modal('Configurar botón', body, { size: 'lg', actions: [{ label: 'Cancelar' }, { label: 'Guardar', primary: true, onClick: async () => {
      for (const a of c.actions) if (a.type === 'insert_blocks' && a.markdown != null) { const r = await A.post('/convert', { markdown: a.markdown }); a.blocks = r.blocks; delete a.markdown; }
      b.content = c; await A.patch('/blocks/' + b.id, { content: c, replace: true }); this.rerenderBlock(b.id);
    } }] });
  }

  // ───────── Selectores ─────────
  pickPage(anchor, cb, { databasesOnly = false } = {}) {
    const box = h('div', { style: { width: '320px' } });
    const inp = h('input', { class: 'input', placeholder: databasesOnly ? 'Buscar base de datos…' : 'Buscar página…' });
    const list = h('div', { style: { marginTop: '4px' } });
    box.append(inp, list);
    const draw = async () => {
      let res;
      if (databasesOnly) res = state.tree.filter((p) => p.is_database && (!inp.value || (p.title || '').toLowerCase().includes(inp.value.toLowerCase())));
      else res = await A.get(`/search?ws=${state.ws.id}&q=${encodeURIComponent(inp.value)}`).catch(() => []);
      list.innerHTML = '';
      res.filter((p) => !p.database_id || !databasesOnly).slice(0, 20).forEach((p) => { const row = h('div', { class: 'menu-item' }, h('span', { class: 'mi-ico', html: iconHtml(p.icon || (p.is_database ? 'i:database' : 'i:page')) }), h('span', { class: 'grow ellipsis' }, p.title || 'Sin título')); row.addEventListener('click', () => { pop.close(); cb(p); }); list.append(row); });
      if (!list.children.length) list.append(h('div', { class: 'faint small', style: { padding: '6px' } }, 'Sin resultados'));
    };
    const pop = popover(anchor, box);
    inp.addEventListener('input', debounce(draw, 150)); draw(); setTimeout(() => inp.focus(), 0);
    keyNav(box, pop);
  }
  pickDatabase(anchor, cb) { this.pickPage(anchor, (p) => cb(p.id), { databasesOnly: true }); }

  // ───────── IA ─────────
  aiMenuItems(b) {
    const run = (action, extra = {}) => this.aiOnText(b, strip(b.content.text || ''), null, action, extra);
    return [
      { label: 'Mejorar redacción / corregir', icon: 'i:check', onClick: () => run('fix') }, { label: 'Resumir', icon: 'i:text', onClick: () => run('summarize') },
      { label: 'Ampliar', icon: 'i:expand', onClick: () => run('expand') }, { label: 'Hacer más corto', icon: 'i:minimize', onClick: () => run('shorter') },
      { label: 'Continuar escribiendo', icon: 'i:pen', onClick: () => run('continue') }, { label: 'Extraer tareas', icon: 'i:check-square', onClick: () => run('actions') },
      { label: 'Cambiar tono', icon: 'i:smile', children: () => ['profesional', 'cercano', 'formal', 'entusiasta', 'directo', 'diplomático'].map((t) => ({ label: t, onClick: () => run('tone', { tone: t }) })) },
      { label: 'Traducir', icon: 'i:globe', children: () => ['inglés', 'español', 'francés', 'alemán', 'italiano', 'portugués', 'catalán', 'chino', 'japonés'].map((l) => ({ label: l, onClick: () => run('translate', { lang: l }) })) },
    ];
  }
  async aiOnText(b, text, anchor, action, extra = {}) {
    if (!action) { closeAllPops(); return menu(anchor || this.blockEl(b.id), this.aiMenuItems(b).map((it) => Object.assign({}, it, { onClick: it.onClick ? () => this.aiOnText(b, text, null, it.label && /Mejorar/.test(it.label) ? 'fix' : /Resumir/.test(it.label) ? 'summarize' : /Ampliar/.test(it.label) ? 'expand' : /corto/.test(it.label) ? 'shorter' : /Continuar/.test(it.label) ? 'continue' : 'actions') : null, children: it.children ? () => it.children().map((x) => ({ label: x.label, onClick: () => this.aiOnText(b, text, null, /Traducir/.test(it.label) ? 'translate' : 'tone', /Traducir/.test(it.label) ? { lang: x.label } : { tone: x.label }) })) : null }))); }
    const out = h('div', { class: 'ai-answer' }, 'Pensando…');
    const m = modal('i:sparkles IA', h('div', null, out), { size: 'lg', actions: [{ label: 'Descartar' }, { label: 'Insertar debajo', onClick: () => this.aiInsert(b, out.dataset.result, false) }, { label: action === 'continue' ? 'Añadir' : 'Reemplazar', primary: true, onClick: () => this.aiInsert(b, out.dataset.result, action !== 'continue') }] });
    try {
      const r = await A.post('/ai/write', Object.assign({ action, text }, extra));
      out.textContent = r.text; out.dataset.result = r.text;
      if (r.provider === 'local') out.append(h('div', { class: 'small faint', style: { marginTop: '10px' } }, 'Modo local sin LLM. Configura ANTHROPIC_API_KEY u OLLAMA_URL para resultados completos.'));
    } catch (e) { out.textContent = e.message; out.dataset.result = ''; void m; }
  }
  async aiInsert(b, text, replace) {
    if (!text) return false;
    const { blocks } = await A.post('/convert', { markdown: text });
    if (replace && blocks.length === 1 && TEXT.includes(blocks[0].type)) { b.content.text = blocks[0].content.text; this.saveContent(b, { text: b.content.text }); this.rerenderBlock(b.id); return; }
    if (replace && TEXT.includes(b.type)) { b.content.text = ''; }
    await this.insertTree(blocks, b);
    if (replace && this.all.has(b.id) && !strip(b.content.text || '')) { /* insertTree sustituye si estaba vacío */ }
  }
  async aiWrite(b) {
    const prompt = await promptBox('i:sparkles Escribir con IA', '', { placeholder: 'p. ej. «Un plan de lanzamiento para una tienda online en 5 pasos»', multiline: true, ok: 'Generar' });
    if (!prompt) return;
    toast('Generando…');
    try { const r = await A.post('/ai/write', { action: 'write', prompt }); const { blocks } = await A.post('/convert', { markdown: r.text }); await this.insertTree(blocks, b); } catch (e) { errToast(e); }
  }
  async aiGenerateDb(b) {
    const prompt = await promptBox('i:sparkles Generar base de datos', '', { placeholder: 'p. ej. «Base de datos de clientes con email, teléfono, estado, fecha de alta y valor del contrato»', multiline: true, ok: 'Generar' });
    if (!prompt) return;
    toast('Diseñando la base de datos…');
    try {
      const r = await A.post('/ai/generate-db', { parent_id: this.page.id, prompt });
      if (TEXT.includes(b.type) && !strip(b.content.text || '')) { this.all.delete(b.id); A.del('/blocks/' + b.id).catch(() => {}); }
      setTimeout(() => this.reload(), 300);
      toast('Base de datos creada' + (r.provider === 'local' ? ' (modo local por reglas)' : ''));
    } catch (e) { errToast(e); }
  }
  async aiSummarizePage(b) {
    const text = $$('.rt', this.root).map((x) => x.textContent).join('\n');
    this.aiOnText(b, text, null, 'summarize');
  }

  // ───────── Tiempo real ─────────
  bindRealtime() {
    const on = (ev, fn) => this.unsubs.push(A.bus.on(ev, fn));
    on('ws:block', (m) => {
      const relevant = m.pageId === this.page.id || m.synced && (this.syncedSrc[m.synced] || this.all.has(m.synced));
      if (!relevant && !(m.block && this.all.has(m.block.id))) return;
      if (m.op === 'delete') { const gone = []; const rm = (x) => { this.children(x).forEach((k) => rm(k.id)); this.all.delete(x); gone.push(x); }; rm(m.block.id); gone.forEach((x) => this.syncShadow(x)); return this.render(); }
      const cur = this.all.get(m.block.id);
      const structural = !cur || cur.parent_id !== m.block.parent_id || cur.position !== m.block.position || cur.type !== m.block.type;
      if (cur && this.focusedId === m.block.id && !structural) { Object.assign(cur, m.block, { content: Object.assign({}, m.block.content, { text: cur.content.text }) }); return; }
      this.all.set(m.block.id, Object.assign({}, cur || {}, m.block));
      this.syncShadow(m.block.id);
      if (structural) this.render(); else this.rerenderBlock(m.block.id);
    });
    on('ws:typing', (m) => {
      if (!this.all.has(m.blockId) || this.focusedId === m.blockId) return;
      const el = this.blockEl(m.blockId); const rt = el && $(':scope > .bb .rt', el) || (el && $('.rt', el));
      if (rt) { rt.innerHTML = m.html; renderInline(rt); this.all.get(m.blockId).content.text = m.html; this.syncShadow(m.blockId); }
    });
    on('ws:reload', () => this.reload());
    on('ws:presence', (m) => { if (m.pageId === this.page.id) this.showPresence(m.users); });
  }
  showPresence(users) {
    $$('.remote-cursor', this.root).forEach((x) => { x.classList.remove('remote-cursor'); x.style.removeProperty('--rc'); delete x.querySelector('.bb').dataset.remote; });
    const others = users.filter((u) => u.clientId !== A.clientId);
    others.forEach((u) => { if (!u.blockId) return; const el = this.blockEl(u.blockId); if (!el) return; el.classList.add('remote-cursor'); el.style.setProperty('--rc', u.color); el.querySelector('.bb').dataset.remote = u.name; });
    this.opts.onPresence && this.opts.onPresence(users);
  }
  async reload() {
    try {
      const data = await A.get('/pages/' + this.page.id);
      this.load(data); this.render(); this.resetShadow();
      this.opts.onReload && this.opts.onReload(data);
    } catch (e) { errToast(e); }
  }
  setComments(list) { this.comments = list || []; this.render(); }
}

blockSelectionMixin(PageEditor);
historyMixin(PageEditor);
