// Selección de varios bloques con el ratón (o Ctrl+A dos veces) y copiar/pegar conservando el formato de bloque
import { h, esc, strip, toast, errToast, confirmBox, menu } from './ui.js';
import * as A from './api.js';
import { titleOf } from './state.js';

export const CLIP_MIME = 'application/x-bloques+json';
const TEXTY = ['paragraph', 'h1', 'h2', 'h3', 'bulleted', 'numbered', 'todo', 'toggle', 'quote', 'callout', 'h1_toggle', 'h2_toggle', 'h3_toggle'];

/** HTML en línea seguro para pegar dentro de un bloque (negrita, cursiva, enlaces, colores, fuentes…) */
export function cleanInline(html) {
  const tpl = document.createElement('template'); tpl.innerHTML = html;
  const OK = { B: 1, STRONG: 1, I: 1, EM: 1, U: 1, S: 1, DEL: 1, STRIKE: 1, A: 1, CODE: 1, SPAN: 1, BR: 1, MARK: 1, SUB: 1, SUP: 1 };
  const walk = (node) => {
    for (const el of [...node.childNodes]) {
      if (el.nodeType === 8) { el.remove(); continue; }
      if (el.nodeType !== 1) continue;
      if (['SCRIPT', 'STYLE', 'META', 'LINK', 'TITLE', 'HEAD'].includes(el.tagName)) { el.remove(); continue; }
      walk(el);
      if (!OK[el.tagName]) { el.replaceWith(...el.childNodes); continue; }
      for (const at of [...el.attributes]) {
        const keep = (el.tagName === 'A' && at.name === 'href' && /^(https?:|mailto:|\/)/i.test(at.value)) || (el.tagName === 'SPAN' && ['data-font', 'data-page', 'data-user', 'data-date', 'data-tex'].includes(at.name)) || (at.name === 'class' && /^(mention[\w -]*|math-inline|(c|bg)-[a-z_]+)$/.test(at.value));
        if (!keep) el.removeAttribute(at.name);
      }
      if (el.tagName === 'SPAN' && !el.attributes.length) el.replaceWith(...el.childNodes);
    }
  };
  walk(tpl.content);
  const d = document.createElement('div'); d.append(tpl.content); return d.innerHTML;
}

/** Bloques → HTML sencillo (para pegar en otras aplicaciones) */
function treeToHtml(nodes) {
  let out = '', list = null;
  const close = () => { if (list) { out += `</${list}>`; list = null; } };
  for (const n of nodes) {
    const c = n.content || {}, t = c.text || '', kids = n.children && n.children.length ? treeToHtml(n.children) : '';
    const lt = n.type === 'bulleted' || n.type === 'todo' ? 'ul' : n.type === 'numbered' ? 'ol' : null;
    if (lt !== list) { close(); if (lt) { out += `<${lt}>`; list = lt; } }
    if (lt) { out += `<li>${n.type === 'todo' ? (c.checked ? '☑ ' : '☐ ') : ''}${t}${kids}</li>`; continue; }
    switch (n.type) {
      case 'h1': case 'h1_toggle': out += `<h1>${t}</h1>${kids}`; break;
      case 'h2': case 'h2_toggle': out += `<h2>${t}</h2>${kids}`; break;
      case 'h3': case 'h3_toggle': out += `<h3>${t}</h3>${kids}`; break;
      case 'quote': out += `<blockquote>${t}</blockquote>${kids}`; break;
      case 'callout': out += `<blockquote>${esc(c.icon && !/^i:|^\//.test(c.icon) ? c.icon + ' ' : '')}${t}</blockquote>${kids}`; break;
      case 'code': out += `<pre><code>${esc(c.code || '')}</code></pre>`; break;
      case 'divider': out += '<hr>'; break;
      case 'image': out += c.url ? `<img src="${esc(imageDataUrl(c.url) || new URL(c.url, location.origin).href)}" alt="${esc(strip(c.caption || ''))}">` : ''; break;
      case 'bookmark': case 'embed': case 'video': case 'file': case 'pdf': case 'audio': out += c.url ? `<p><a href="${esc(new URL(c.url, location.origin).href)}">${esc(c.url)}</a></p>` : ''; break;
      case 'equation': out += `<p>${esc(c.tex || '')}</p>`; break;
      default: out += `<p>${t}</p>${kids}`;
    }
  }
  close();
  return out;
}
/** La imagen ya cargada en la página, como data: URL (síncrono; solo imágenes de este servidor) */
function imageDataUrl(url) {
  try {
    const abs = new URL(url, location.origin).href;
    const img = [...document.querySelectorAll('.blocks img')].find((x) => x.complete && x.naturalWidth && x.src === abs);
    if (!img || new URL(abs).origin !== location.origin) return null;
    const k = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas'); cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    const png = /\.png(\?|$)/i.test(abs) || /\.gif(\?|$)/i.test(abs);
    const d = cv.toDataURL(png ? 'image/png' : 'image/jpeg', 0.92);
    return d.length < 12e6 ? d : null;
  } catch { return null; }
}
/** Con HTTPS, además se copia la imagen como imagen (la pegan WhatsApp, Discord, Word…) */
export function copyImageBinary(url, html, text) {
  if (!window.isSecureContext || !navigator.clipboard || !window.ClipboardItem) return false;
  const abs = new URL(url, location.origin).href;
  const img = [...document.querySelectorAll('.blocks img')].find((x) => x.complete && x.naturalWidth && x.src === abs);
  if (!img) return false;
  const blob = new Promise((res) => { try { const cv = document.createElement('canvas'); cv.width = img.naturalWidth; cv.height = img.naturalHeight; cv.getContext('2d').drawImage(img, 0, 0); cv.toBlob((b) => res(b), 'image/png'); } catch { res(null); } });
  navigator.clipboard.write([new ClipboardItem({ 'image/png': blob, 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]).catch(() => {});
  return true;
}
function treeToText(nodes, depth = 0) {
  const pad = '  '.repeat(depth);
  return nodes.map((n, i) => {
    const c = n.content || {}, t = strip(c.text || '');
    const pre = { h1: '# ', h2: '## ', h3: '### ', h1_toggle: '# ', h2_toggle: '## ', h3_toggle: '### ', bulleted: '- ', numbered: `${i + 1}. `, quote: '> ', toggle: '▸ ' }[n.type] || (n.type === 'todo' ? (c.checked ? '- [x] ' : '- [ ] ') : '');
    const line = n.type === 'code' ? '```\n' + (c.code || '') + '\n```' : n.type === 'divider' ? '---' : n.type === 'equation' ? '$$' + (c.tex || '') + '$$' : c.url && !t ? new URL(c.url, location.origin).href : t;
    return pad + pre + line + (n.children && n.children.length ? '\n' + treeToText(n.children, depth + 1) : '');
  }).join('\n');
}
const b64 = (s) => btoa(unescape(encodeURIComponent(s)));
const unb64 = (s) => decodeURIComponent(escape(atob(s)));

/** Escribe bloques en el portapapeles (formato propio + HTML + texto) */
export function writeClip(cd, tree, { inline = false } = {}) {
  const json = JSON.stringify({ v: 1, inline, blocks: tree });
  const html = inline ? tree[0].content.text : treeToHtml(tree);
  const plain = inline ? strip(html) : treeToText(tree);
  cd.setData('text/plain', plain);
  cd.setData('text/html', `<!--bloques:${b64(json)}-->` + html);
  if (tree.length === 1 && tree[0].type === 'image' && tree[0].content && tree[0].content.url) setTimeout(() => copyImageBinary(tree[0].content.url, `<!--bloques:${b64(json)}-->` + html, plain), 0);
  try { cd.setData(CLIP_MIME, json); } catch { /* el navegador no admite tipos propios: va dentro del HTML */ }
}
/** Lee bloques copiados desde Kerno (si los hay) */
export function readClip(cd) {
  let raw = '';
  try { raw = cd.getData(CLIP_MIME); } catch { /* */ }
  if (!raw) { const m = /<!--bloques:([A-Za-z0-9+/=]+)-->/.exec(cd.getData('text/html') || ''); if (m) try { raw = unb64(m[1]); } catch { /* */ } }
  if (!raw) return null;
  try { const d = JSON.parse(raw); return d && Array.isArray(d.blocks) ? d : null; } catch { return null; }
}

export function blockSelectionMixin(E) {
  Object.assign(E.prototype, {
    /** Árbol de un bloque para copiarlo (las páginas y BDs se copian como mención: así no se duplica ni se borra la página) */
    clipNode(id) {
      const b = this.all.get(id); if (!b) return null;
      if ((b.type === 'page' || b.type === 'database') && b.content.page_id) return { type: 'paragraph', content: { text: `<span class="mention mention-page" data-page="${b.content.page_id}">${esc(titleOf(b.content.page_id) || 'Página')}</span>` }, children: [] };
      const content = JSON.parse(JSON.stringify(b.content || {}));
      return { type: b.type, content, children: this.children(id).map((k) => this.clipNode(k.id)).filter(Boolean) };
    },
    initBlockSelection() {
      if (this._bselInit || !this.canEdit) return; this._bselInit = true;
      this.bsel = [];
      let drag = null, band = null;
      const caretAt = (x, y) => { if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(x, y); return r ? [r.startContainer, r.startOffset] : null; } const c = document.caretPositionFromPoint && document.caretPositionFromPoint(x, y); return c ? [c.offsetNode, c.offset] : null; };
      const rtAt = (x, y) => { const el = document.elementFromPoint(x, y); const rt = el && el.closest && el.closest('.rt'); return rt && this.root.contains(rt) ? rt : null; };
      const pageEl = () => this.root.closest('.page') || this.root.parentElement;
      const onDown = (e) => {
        // Cualquier clic (salvo el derecho sobre la selección) termina la selección de texto entre bloques
        if (e.target.closest && e.target.closest('.pop, .overlay')) return; // menús y ventanas no cambian la selección
        if (this.xsel && !(e.button === 2 && this.xselContains(e))) this.exitCross(false);
        if (e.button !== 0) return;
        if (this.bsel.length && !e.target.closest('.block.bsel')) this.clearBlockSel();
        const t = e.target;
        if (!t.closest || t.closest('.pop, .overlay, input, textarea, select, button, .block-handle, .column-gutter, .inline-db, .code-block, .equation-block, .simple-table, .bookmark, a, .page-head, .page-title, .cover')) return;
        const rt = t.closest('.rt');
        if (rt && this.root.contains(rt)) {
          const c0 = caretAt(e.clientX, e.clientY);
          if (c0) {
            drag = { rt, start: c0, cross: false, detail: e.detail };
            // Doble/triple clic: la palabra/línea que selecciona el navegador se guarda antes de mover el ratón
            if (e.detail >= 2) { const dr = drag; setTimeout(() => { const s0 = getSelection(); if (drag === dr && s0.rangeCount && !s0.isCollapsed && rt.contains(s0.anchorNode)) dr.base = s0.getRangeAt(0).cloneRange(); }, 0); }
          }
          return;
        }
        // Desde el margen de la página (fuera de los bloques): recuadro para seleccionar bloques enteros
        const pg = pageEl();
        if (pg && pg.contains(t) && !t.closest('.block') ) {
          const r = this.root.getBoundingClientRect();
          if (e.clientY < r.top - 10 || e.clientY > r.bottom + 40) return;
          band = { x: e.clientX, y: e.clientY, el: null };
        }
      };
      const onMove = (e) => {
        if (band) {
          if (!(e.buttons & 1)) { endBand(); return; }
          if (!band.el && Math.hypot(e.clientX - band.x, e.clientY - band.y) < 6) return;
          e.preventDefault(); getSelection().removeAllRanges();
          if (!band.el) { band.el = document.createElement('div'); band.el.className = 'sel-band'; document.body.append(band.el); if (document.activeElement && this.root.contains(document.activeElement)) document.activeElement.blur(); }
          const L = Math.min(band.x, e.clientX), T = Math.min(band.y, e.clientY), R = Math.max(band.x, e.clientX), Bm = Math.max(band.y, e.clientY);
          Object.assign(band.el.style, { left: L + 'px', top: T + 'px', width: R - L + 'px', height: Bm - T + 'px' });
          const hit = [...this.root.querySelectorAll('.block')].filter((el) => { const bb = (el.querySelector(':scope > .bb') || el).getBoundingClientRect(); return bb.bottom > T && bb.top < Bm; });
          const roots = hit.filter((el) => !hit.some((o) => o !== el && o.contains(el)));
          this.setBlockSel(roots.flatMap((el) => { const b = this.all.get(el.dataset.id); return !b ? [] : b.type === 'column' ? this.children(b.id).map((k) => k.id) : [b.id]; }));
          return;
        }
        if (!drag || !(e.buttons & 1)) { drag = null; return; }
        const rt = rtAt(e.clientX, e.clientY);
        if (!drag.cross) {
          if (!rt || rt === drag.rt) return;
          // Lo que ya estaba seleccionado al empezar a cruzar (la palabra del doble clic, la línea del triple clic) se mantiene
          const s0 = getSelection();
          if (!drag.base && s0.rangeCount && !s0.isCollapsed && drag.rt.contains(s0.anchorNode)) drag.base = s0.getRangeAt(0).cloneRange();
          drag.cross = true; this.enterCross();
        }
        e.preventDefault();
        const end = caretAt(e.clientX, e.clientY);
        if (end && this.root.contains(end[0].nodeType === 3 ? end[0].parentNode : end[0])) {
          let a0 = drag.start;
          if (drag.base) {
            const p = document.createRange(); p.setStart(end[0], end[1]);
            const forward = p.compareBoundaryPoints(Range.START_TO_START, drag.base) >= 0;
            a0 = forward ? [drag.base.startContainer, drag.base.startOffset] : [drag.base.endContainer, drag.base.endOffset];
            // Con doble clic se selecciona por palabras completas
            if (drag.detail === 2 && end[0].nodeType === 3) {
              const t = end[0].data; let o = end[1];
              if (forward) { while (o < t.length && /[\p{L}\p{N}_]/u.test(t[o])) o++; } else { while (o > 0 && /[\p{L}\p{N}_]/u.test(t[o - 1])) o--; }
              end[1] = o;
            }
          }
          this._xa = a0; this._xf = [end[0], end[1]];
          const apply = () => { if (!this.xsel) return; try { getSelection().setBaseAndExtent(a0[0], a0[1], end[0], end[1]); } catch { /* */ } }; // si ya se salió de la selección (otro clic), no se toca
          apply(); drag.last = apply;
          requestAnimationFrame(apply); // el navegador puede volver a ajustar la selección tras el movimiento
        }
      };
      const endBand = () => { if (band && band.el) band.el.remove(); band = null; };
      const onUp = () => {
        endBand();
        if (drag && drag.cross) {
          const last = drag.last;
          if (last) { last(); setTimeout(last, 0); }
          const s = getSelection(); if (!s.rangeCount || s.isCollapsed) this.exitCross(false);
        }
        drag = null;
      };
      const onKey = (e) => {
        if (this.xsel) {
          const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
          if (mod && ['c', 'x', 'v'].includes(k)) return; // eventos copy/cut/paste
          if (mod && k === 'a') { e.preventDefault(); this.exitCross(false); this.selectAllBlocks(); return; }
          if (['Shift', 'Control', 'Meta', 'Alt', 'CapsLock'].includes(e.key) || mod) return;
          if (e.key === 'Backspace' || e.key === 'Delete' || e.key === 'Enter') { e.preventDefault(); this.deleteCross(); return; }
          if (e.key.length === 1 && !e.altKey) { e.preventDefault(); this.deleteCross(e.key); return; }
          if (e.shiftKey && /^(Arrow(Up|Down|Left|Right)|Home|End)$/.test(e.key)) { e.preventDefault(); this.extendCross(e); return; }
          if (e.key === 'Escape' || e.key.startsWith('Arrow') || e.key === 'Tab') { e.preventDefault(); this.exitCross(true); }
          return;
        }
        // Mayús + flecha dentro de un bloque: en la última (o primera) línea, la selección continúa en el bloque siguiente (o anterior)
        if (e.shiftKey && !e.altKey && /^Arrow(Up|Down|Left|Right)$/.test(e.key) && !this.bsel.length) {
          const s1 = getSelection(); const rt1 = document.activeElement && document.activeElement.closest && document.activeElement.closest('.rt');
          if (!s1.rangeCount || !rt1 || !this.root.contains(rt1)) return; // (sin bloques seleccionados no hay nada más que hacer)
          const forward = e.key === 'ArrowDown' || e.key === 'ArrowRight';
          const rts = [...this.root.querySelectorAll('.rt')]; const i = rts.indexOf(rt1);
          if (!(forward ? rts[i + 1] : rts[i - 1])) return;
          const fr = document.createRange(); fr.setStart(s1.focusNode, s1.focusOffset);
          let edge;
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            const cr = this.caretBox(s1.focusNode, s1.focusOffset) || rt1.getBoundingClientRect(), rr = rt1.getBoundingClientRect();
            const lh = parseFloat(getComputedStyle(rt1).lineHeight) || 22;
            edge = forward ? rr.bottom - cr.bottom < lh * 0.7 : cr.top - rr.top < lh * 0.7;
          } else {
            const all = document.createRange(); all.selectNodeContents(rt1);
            const pre = document.createRange(); pre.setStart(all.startContainer, all.startOffset); pre.setEnd(s1.focusNode, s1.focusOffset);
            const pos = pre.toString().length, len = all.toString().length;
            edge = forward ? pos >= len : pos <= 0;
          }
          if (!edge) return;
          e.preventDefault();
          const a = [s1.anchorNode, s1.anchorOffset], f = [s1.focusNode, s1.focusOffset];
          this._xselX = (this.caretBox(f[0], f[1]) || rt1.getBoundingClientRect()).left;
          this.enterCross();
          this._xa = a; this._xf = f;
          try { getSelection().setBaseAndExtent(a[0], a[1], f[0], f[1]); } catch { return; }
          this.extendCross(e);
          return;
        }
        if (!this.bsel.length) return;
        const mod = e.ctrlKey || e.metaKey;
        if (mod && ['c', 'x'].includes(e.key.toLowerCase())) return; // lo gestionan los eventos copy/cut
        if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); this.selectAllBlocks(); return; }
        if (e.key === 'Escape') { e.preventDefault(); this.clearBlockSel(); return; }
        if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); this.deleteSelectedBlocks(); return; }
        if (mod || ['Shift', 'Control', 'Meta', 'Alt'].includes(e.key)) return;
        this.clearBlockSel();
      };
      const onCopy = (e) => {
        if (this.xsel) {
          const tree = this.crossClip();
          if (tree && tree.length) { e.preventDefault(); writeClip(e.clipboardData, tree); if (e.type === 'cut') this.deleteCross(); }
          return;
        }
        if (this.bsel.length) {
          e.preventDefault();
          writeClip(e.clipboardData, this.bsel.map((id) => this.clipNode(id)).filter(Boolean));
          if (e.type === 'cut') this.deleteSelectedBlocks(true);
          else toast(this.bsel.length === 1 ? 'Bloque copiado' : this.bsel.length + ' bloques copiados');
          return;
        }
        // Copiar dentro de un bloque: si se copia el bloque entero se conserva su tipo (encabezado, lista, tarea…)
        const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed) return;
        const rng = sel.getRangeAt(0);
        const node = rng.commonAncestorContainer.nodeType === 3 ? rng.commonAncestorContainer.parentElement : rng.commonAncestorContainer;
        const rt = node && node.closest && node.closest('.rt');
        if (!rt) {
          const blk = node && node.closest && node.closest('.block');
          const b0 = blk && this.root.contains(blk) && this.all.get(blk.dataset.id);
          if (b0 && b0.type !== 'paragraph') { e.preventDefault(); writeClip(e.clipboardData, [this.clipNode(b0.id)]); return; }
        }
        if (!rt || !this.root.contains(rt) || !rt._block) return;
        const b = this.all.get(rt._block.id) || rt._block;
        const frag = document.createElement('div'); frag.append(rng.cloneContents());
        // Si lo seleccionado está dentro de una negrita, enlace, color…, se conserva ese formato
        for (let anc = node; anc && anc !== rt; anc = anc.parentElement) {
          if (/^(B|STRONG|I|EM|U|S|DEL|A|CODE|MARK|SPAN)$/.test(anc.tagName)) { const w = anc.cloneNode(false); w.append(...frag.childNodes); frag.append(w); }
        }
        frag.querySelectorAll('.math-inline').forEach((m) => { m.textContent = m.dataset.tex || m.textContent; });
        const inner = cleanInline(frag.innerHTML);
        const whole = sel.toString().replace(/\s+/g, ' ').trim() === (rt.textContent || '').replace(/\s+/g, ' ').trim();
        e.preventDefault();
        if (whole && b.type !== 'paragraph') writeClip(e.clipboardData, [{ type: b.type, content: Object.assign(JSON.parse(JSON.stringify(b.content || {})), { text: inner }), children: [] }]);
        else writeClip(e.clipboardData, [{ type: 'paragraph', content: { text: inner }, children: [] }], { inline: true });
        if (e.type === 'cut') { document.execCommand('delete'); }
      };
      document.addEventListener('mousedown', onDown, true);
      document.addEventListener('mousemove', onMove, true);
      document.addEventListener('mouseup', onUp, true);
      document.addEventListener('keydown', onKey, true);
      // Pegar con texto seleccionado entre bloques: se sustituye la selección
      const onPasteX = (e) => {
        if (!this.xsel) return;
        e.preventDefault();
        const cd = e.clipboardData, own = readClip(cd), html = cd.getData('text/html'), text = cd.getData('text/plain');
        this.deleteCross().then((fb) => {
          if (!fb) return;
          setTimeout(() => {
            if (own && own.blocks.length && !own.inline) return this.insertTree(own.blocks, this.all.get(fb.id));
            if (own && own.inline) return document.execCommand('insertHTML', false, cleanInline(own.blocks[0].content.text || ''));
            if (html && /<(b|strong|i|em|u|a|span)[\s>]/i.test(html) && !text.includes('\n')) return document.execCommand('insertHTML', false, cleanInline(html));
            document.execCommand('insertText', false, text);
          }, 30);
        });
      };
      const onCtx = (e) => {
        const blk = e.target.closest && e.target.closest('.block');
        if (!blk || !this.root.contains(blk) || e.target.closest('.inline-db .db-body, .inline-db table, input, textarea, .code-block textarea')) return;
        if (this.xsel && this.xselContains(e)) return; // texto seleccionado: menú del navegador (copiar…)
        if (this.bsel.length && blk.closest('.block.bsel')) {
          e.preventDefault();
          const n = this.bsel.length;
          menu({ x: e.clientX, y: e.clientY }, [
            { title: n === 1 ? '1 bloque seleccionado' : n + ' bloques seleccionados' },
            { label: 'Copiar', icon: 'i:copy', right: 'Ctrl+C', onClick: () => document.execCommand('copy') },
            { label: 'Cortar', icon: 'i:scissors', right: 'Ctrl+X', onClick: () => document.execCommand('cut') },
            { label: 'Eliminar', icon: 'i:trash', right: 'Supr', danger: true, onClick: () => this.deleteSelectedBlocks() },
          ]);
          return;
        }
        const b = this.all.get(blk.dataset.id); if (!b) return;
        const s = getSelection();
        const onText = e.target.closest('.rt') && !['page'].includes(b.type);
        if (onText && !s.isCollapsed) return; // hay texto seleccionado: menú del navegador
        if (onText && e.target.closest('.rt').textContent.trim() && !e.shiftKey) return; // sobre texto: menú del navegador (pegar, ortografía…); Mayús+clic derecho = menú del bloque
        e.preventDefault();
        this.blockMenu(b, { x: e.clientX, y: e.clientY });
      };
      document.addEventListener('contextmenu', onCtx);
      document.addEventListener('copy', onCopy);
      document.addEventListener('cut', onCopy);
      document.addEventListener('paste', onPasteX, true);
      this.unsubs.push(() => { document.removeEventListener('mousedown', onDown, true); document.removeEventListener('mousemove', onMove, true); document.removeEventListener('mouseup', onUp, true); document.removeEventListener('keydown', onKey, true); document.removeEventListener('copy', onCopy); document.removeEventListener('cut', onCopy); document.removeEventListener('paste', onPasteX, true); document.removeEventListener('contextmenu', onCtx); this.exitCross(false); });
    },
    // ── Selección de texto entre varios bloques ──
    // Los bloques se editan por separado; para poder seleccionar de uno a otro se desactiva la edición mientras dura la selección
    enterCross() {
      if (this.xsel) return;
      this.xsel = [...this.root.querySelectorAll('.rt[contenteditable="true"]')];
      this.xsel.forEach((rt) => { rt.contentEditable = 'false'; });
      this.root.classList.add('xsel-mode');
    },
    exitCross(keepCaret) {
      if (!this.xsel) return;
      const s = getSelection(); let focusNode = null, focusOff = 0;
      if (keepCaret && s.rangeCount) { focusNode = s.focusNode; focusOff = s.focusOffset; }
      this.xsel.forEach((rt) => { if (document.body.contains(rt)) rt.contentEditable = 'true'; });
      this.xsel = null; this._xa = this._xf = null;
      this.root.classList.remove('xsel-mode');
      if (!keepCaret) { try { s.removeAllRanges(); } catch { /* */ } } // así el clic coloca el cursor donde se pulsa (Safari conservaba la selección anterior)
      if (keepCaret && focusNode) { const rt = (focusNode.nodeType === 3 ? focusNode.parentElement : focusNode).closest('.rt'); if (rt) { rt.focus(); try { s.collapse(focusNode, focusOff); } catch { /* */ } } }
    },
    caretBox(node, off) {
      try { const r = document.createRange(); r.setStart(node, off); r.collapse(true); const q = r.getClientRects()[0] || r.getBoundingClientRect(); if (q && (q.width || q.height)) return q; } catch { /* */ }
      const el = node && (node.nodeType === 3 ? node.parentElement : node); return el ? el.getBoundingClientRect() : null;
    },
    caretAtPoint(x, y) {
      if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(x, y); return r ? [r.startContainer, r.startOffset] : null; }
      const c = document.caretPositionFromPoint && document.caretPositionFromPoint(x, y); return c ? [c.offsetNode, c.offset] : null;
    },
    /** Amplía la selección entre bloques con el teclado (Mayús + flechas, Inicio, Fin) */
    extendCross(e) {
      const s = getSelection(); if (!s.rangeCount) return;
      const ok = (p) => p && p[0] && this.root.contains(p[0].nodeType === 3 ? p[0].parentNode : p[0]);
      const a = ok(this._xa) ? this._xa : [s.anchorNode, s.anchorOffset], f = ok(this._xf) ? this._xf : [s.focusNode, s.focusOffset];
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const down = e.key === 'ArrowDown';
        const box = this.caretBox(f[0], f[1]); if (!box) return;
        const x = this._xselX != null ? this._xselX : box.left;
        // Buscar la línea siguiente/anterior (saltando huecos entre bloques)
        let target = null;
        for (let dy = 6; dy < 400 && !target; dy += 6) {
          const y = down ? box.bottom + dy : box.top - dy;
          if (y < 0 || y > innerHeight) { window.scrollBy(0, down ? 60 : -60); return this.extendCross(e); }
          const c = this.caretAtPoint(x, y);
          if (!c) continue;
          const el = c[0].nodeType === 3 ? c[0].parentElement : c[0];
          if (!el || !el.closest('.rt') || !this.root.contains(el)) continue;
          const cb = this.caretBox(c[0], c[1]);
          if (cb && (down ? cb.top >= box.bottom - 2 : cb.bottom <= box.top + 2)) target = c;
        }
        if (!target) {
          // No hay más líneas: hasta el final (o el principio) del último (o primer) bloque
          const rts = [...this.root.querySelectorAll('.rt')]; const last = down ? rts[rts.length - 1] : rts[0];
          if (!last) return; const r = document.createRange(); r.selectNodeContents(last); r.collapse(!down); target = [r.startContainer, r.startOffset];
        }
        try { s.setBaseAndExtent(a[0], a[1], target[0], target[1]); this._xf = target; } catch { /* */ }
      } else if (s.modify) {
        const word = e.ctrlKey || e.altKey || e.metaKey;
        const map = { ArrowRight: ['forward', word ? 'word' : 'character'], ArrowLeft: ['backward', word ? 'word' : 'character'], End: ['forward', 'lineboundary'], Home: ['backward', 'lineboundary'] };
        const [dir, gran] = map[e.key] || [];
        if (!dir) return;
        try { s.setBaseAndExtent(a[0], a[1], f[0], f[1]); } catch { /* */ }
        s.modify('extend', dir, gran);
        this._xf = [s.focusNode, s.focusOffset];
        this._xselX = null;
      }
      const n = s.focusNode && (s.focusNode.nodeType === 3 ? s.focusNode.parentElement : s.focusNode);
      if (n && n.getBoundingClientRect) { const r = n.getBoundingClientRect(); if (r.bottom > innerHeight || r.top < 0) n.scrollIntoView({ block: 'nearest' }); }
    },
    xselContains(e) { const s = getSelection(); if (!s.rangeCount) return false; const r = s.getRangeAt(0); return [...r.getClientRects()].some((q) => e.clientX >= q.left && e.clientX <= q.right && e.clientY >= q.top && e.clientY <= q.bottom); },
    /** Bloques que toca la selección (en orden), con el HTML de la parte seleccionada de cada uno */
    crossParts() {
      const s = getSelection(); if (!s.rangeCount || s.isCollapsed) return null;
      const range = s.getRangeAt(0);
      const blocks = [...this.root.querySelectorAll('.block')].filter((el) => range.intersectsNode(el));
      // Solo los bloques «hoja» respecto a la selección: si un bloque contiene a otro seleccionado, se trata cada uno por su texto
      const parts = [];
      for (const el of blocks) {
        const b = this.all.get(el.dataset.id); if (!b || ['column', 'column_list'].includes(b.type)) continue;
        const rt = el.querySelector(':scope > .bb .rt');
        if (rt) {
          const sub = document.createRange(); sub.selectNodeContents(rt);
          if (range.compareBoundaryPoints(Range.START_TO_START, sub) > 0) sub.setStart(range.startContainer, range.startOffset);
          if (range.compareBoundaryPoints(Range.END_TO_END, sub) < 0) sub.setEnd(range.endContainer, range.endOffset);
          if (sub.collapsed && rt.textContent) continue;
          const d = document.createElement('div'); d.append(sub.cloneContents());
          d.querySelectorAll('.math-inline').forEach((m) => { m.textContent = m.dataset.tex || m.textContent; });
          parts.push({ el, b, rt, html: cleanInline(d.innerHTML) });
        } else if (!blocks.some((o) => o !== el && el.contains(o))) parts.push({ el, b, rt: null });
      }
      return parts.length ? { range, parts } : null;
    },
    crossClip() {
      const x = this.crossParts(); if (!x) return null;
      return x.parts.map((p) => (p.rt ? { type: p.b.type, content: Object.assign(JSON.parse(JSON.stringify(p.b.content || {})), { text: p.html }), children: [] } : this.clipNode(p.b.id))).filter(Boolean);
    },
    /** Borra lo seleccionado entre bloques (y escribe «text» en su lugar): une el principio del primero con el final del último */
    async deleteCross(text = '') {
      const x = this.crossParts(); if (!x) { this.exitCross(false); return null; }
      const { range, parts } = x;
      const first = parts.find((p) => p.rt), last = [...parts].reverse().find((p) => p.rt);
      if (!first) { this.exitCross(false); return null; }
      const htmlOf = (r) => { const d = document.createElement('div'); d.append(r.cloneContents()); return cleanInline(d.innerHTML); };
      const rb = document.createRange(); rb.selectNodeContents(first.rt); if (first.rt.contains(range.startContainer)) rb.setEnd(range.startContainer, range.startOffset);
      const before = first.rt.contains(range.startContainer) ? htmlOf(rb) : '';
      const ra = document.createRange(); ra.selectNodeContents(last.rt); if (last.rt.contains(range.endContainer)) ra.setStart(range.endContainer, range.endOffset);
      const after = last.rt.contains(range.endContainer) ? htmlOf(ra) : '';
      const lastKeeps = last !== first && this.children(last.b.id).length > 0; // con hijos no se une (no se pierden)
      const removeIds = parts.filter((p) => p !== first && (p !== last || !lastKeeps) && !p.el.contains(first.el)).map((p) => p.b.id)
        .filter((id, i, arr) => !arr.some((o) => o !== id && this.blockEl(o) && this.blockEl(o).contains(this.blockEl(id))));
      const pages = []; const scan = (id) => { const b = this.all.get(id); if (!b) return; if ((b.type === 'page' || b.type === 'database') && b.content.page_id) pages.push(b.content.page_id); this.children(id).forEach((k) => scan(k.id)); };
      removeIds.forEach(scan);
      if (pages.length && !await confirmBox(`En la selección hay ${pages.length === 1 ? 'una página o base de datos' : pages.length + ' páginas o bases de datos'}. ¿Moverlas a la papelera?`, { ok: 'Eliminar', danger: true })) return null;
      this.exitCross(false);
      const fb = this.all.get(first.b.id);
      const ins = text ? esc(text) : '';
      fb.content.text = before + ins + (lastKeeps ? '' : after);
      if (lastKeeps) { const lb = this.all.get(last.b.id); lb.content.text = after; this.saveContent(lb, { text: after }); }
      const rm = (id) => { this.children(id).forEach((k) => rm(k.id)); this.all.delete(id); };
      removeIds.forEach(rm);
      this.render();
      this.saveContent(fb, { text: fb.content.text });
      this.focusBlock(fb.id, strip(before).length + text.length);
      pages.forEach((p) => A.del('/pages/' + p).catch(() => {}));
      if (removeIds.length) { try { await A.post('/blocks/batch', { page_id: this.page.id, ops: removeIds.map((id) => ({ op: 'delete', id })) }); } catch (e) { errToast(e); this.reload(); } }
      return fb;
    },
    /** Selecciona los bloques entre dos (en orden de lectura); se guardan solo los de más arriba en el árbol */
    selectBlockRange(a, z) {
      const all = [...this.root.querySelectorAll('.block')];
      let i = all.indexOf(a), j = all.indexOf(z); if (i < 0 || j < 0) return;
      if (i > j) [i, j] = [j, i];
      // Si un extremo está dentro del otro (bloque con hijos), se selecciona el contenedor
      const picked = all.slice(i, j + 1);
      const roots = picked.filter((el) => !picked.some((o) => o !== el && o.contains(el)));
      // Una columna suelta no se copia como tal: se seleccionan sus bloques
      const ids = roots.flatMap((el) => { const b = this.all.get(el.dataset.id); if (!b) return []; return b.type === 'column' ? this.children(b.id).map((k) => k.id) : [b.id]; });
      this.setBlockSel(ids);
    },
    setBlockSel(ids) {
      this.root.querySelectorAll('.block.bsel').forEach((el) => el.classList.remove('bsel'));
      this.bsel = [...new Set(ids)].filter((id) => this.all.has(id));
      this.bsel.forEach((id) => { const el = this.blockEl(id); if (el) el.classList.add('bsel'); });
    },
    selectAllBlocks() {
      if (document.activeElement && this.root.contains(document.activeElement)) document.activeElement.blur();
      getSelection().removeAllRanges();
      this.setBlockSel(this.children(null).map((b) => b.id));
    },
    clearBlockSel() { if (this.bsel && this.bsel.length) this.setBlockSel([]); },
    async deleteSelectedBlocks(silent) {
      const ids = this.bsel.slice(); if (!ids.length) return;
      const pages = []; const scan = (id) => { const b = this.all.get(id); if (!b) return; if ((b.type === 'page' || b.type === 'database') && b.content.page_id) pages.push(b.content.page_id); this.children(id).forEach((k) => scan(k.id)); };
      ids.forEach(scan);
      if (pages.length && !await confirmBox(`Entre los bloques hay ${pages.length === 1 ? 'una página o base de datos' : pages.length + ' páginas o bases de datos'}. ¿Moverlas a la papelera junto con los bloques?`, { ok: 'Eliminar', danger: true })) return;
      const first = ids.map((id) => this.blockEl(id)).filter(Boolean)[0];
      const prevId = first ? this.prevEditable(first.dataset.id) : null;
      const parents = new Set(ids.map((id) => (this.all.get(id) || {}).parent_id));
      const rm = (x) => { this.children(x).forEach((k) => rm(k.id)); this.all.delete(x); };
      ids.forEach(rm);
      this.bsel = [];
      this.render();
      if (prevId && this.all.has(prevId)) this.focusBlock(prevId, -1);
      pages.forEach((p) => A.del('/pages/' + p).catch(() => {}));
      try { await A.post('/blocks/batch', { page_id: this.page.id, ops: ids.map((id) => ({ op: 'delete', id })) }); } catch (e) { errToast(e); this.reload(); }
      parents.forEach((p) => p && this.cleanupColumns && this.cleanupColumns(p));
      if (!silent) toast(ids.length === 1 ? 'Bloque eliminado' : ids.length + ' bloques eliminados');
    },
  });
}
export { TEXTY };
void h;
