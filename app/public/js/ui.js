// Utilidades de interfaz: DOM, popovers, menús, modales, avisos, selectores
// append/prepend nativos convierten null en el texto "null": se filtran los valores vacíos
for (const proto of [Element.prototype, DocumentFragment.prototype]) {
  for (const m of ['append', 'prepend']) {
    const orig = proto[m];
    proto[m] = function (...nodes) { return orig.apply(this, nodes.filter((n) => n != null && n !== false)); };
  }
}
const ICON_TOKEN = /^i:([a-z0-9-]+)(?::([a-z]+))?(?:\s+([\s\S]*))?$/;
/** Elemento con un icono SVG del juego propio */
export function ico(name, cls = '') {
  const s = document.createElement('span');
  s.className = 'ico-wrap ' + cls;
  const p = window.Icons.parse(name.startsWith('i:') ? name : 'i:' + name);
  s.innerHTML = p ? window.Icons.svg(p.name, { color: p.color }) : '';
  return s;
}
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    if (typeof c === 'string' && c.startsWith('i:')) {
      const m = ICON_TOKEN.exec(c);
      if (m && window.Icons && window.Icons.has(m[1])) { el.append(ico('i:' + m[1] + (m[2] ? ':' + m[2] : ''))); if (m[3]) el.append(document.createTextNode(' ' + m[3])); continue; }
    }
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
export const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const strip = (html) => { const d = document.createElement('div'); d.innerHTML = html || ''; return d.textContent || ''; };
export function debounce(fn, ms) { let t; const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; d.flush = (...a) => { clearTimeout(t); fn(...a); }; d.cancel = () => clearTimeout(t); return d; }
export function throttle(fn, ms) { let last = 0, t; return (...a) => { const now = Date.now(); clearTimeout(t); if (now - last > ms) { last = now; fn(...a); } else t = setTimeout(() => { last = Date.now(); fn(...a); }, ms - (now - last)); }; }

// ───────── Avisos ─────────
export function toast(msg, kind) {
  const t = h('div', { class: 'toast' + (kind === 'err' ? ' err' : '') }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), kind === 'err' ? 5000 : 2800);
}
export const errToast = (e) => toast(e && e.message ? e.message : String(e), 'err');

// ───────── Popovers ─────────
const layer = () => document.getElementById('layer');
const openPops = [];
/*
 * Ctrl+Z / Ctrl+Shift+Z (o Ctrl+Y) para cambios que el navegador no registra (fuentes de bloque, página y título).
 * Se intercalan con el deshacer nativo del texto por orden de tiempo: si lo último que pasó fue escribir, deshace el navegador.
 */
const UNDO = { stack: [], redo: [], lastNative: 0 };
const FLUSH = new Map();
export function pushUndo(entry) { UNDO.stack.push(Object.assign({ t: performance.now() }, entry)); if (UNDO.stack.length > 100) UNDO.stack.shift(); UNDO.redo.length = 0; }
/** Antes de deshacer, cada editor guarda lo que se estaba escribiendo */
export function setUndoFlush(owner, fn) { if (fn) FLUSH.set(owner, fn); else FLUSH.delete(owner); }
/** Al cerrar una página se olvidan sus pasos (no se deshace algo de otra página) */
export function dropUndo(owner) { for (const arr of [UNDO.stack, UNDO.redo]) for (let i = arr.length - 1; i >= 0; i--) if (arr[i].owner === owner) arr.splice(i, 1); }
document.addEventListener('input', (e) => { if (e.isTrusted && e.inputType !== 'historyUndo' && e.inputType !== 'historyRedo') UNDO.lastNative = performance.now(); }, true);
let undoBusy = false;
document.addEventListener('keydown', async (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const k = e.key.toLowerCase();
  const isUndo = k === 'z' && !e.shiftKey, isRedo = (k === 'z' && e.shiftKey) || (k === 'y' && !e.shiftKey);
  if (!isUndo && !isRedo) return;
  const t = document.activeElement;
  const field = t && (/^(INPUT|SELECT)$/.test(t.tagName) || (t.tagName === 'TEXTAREA' && !t.closest('.blocks .code-block')) || (t.isContentEditable && !t.closest('.blocks')));
  const inPage = !field && (!!(t && t.closest && t.closest('.blocks')) || !t || t === document.body || !!document.querySelector('.blocks.xsel-mode'));
  if (inPage) { FLUSH.forEach((fn) => { try { fn(); } catch { /* */ } }); }
  const from = isUndo ? UNDO.stack : UNDO.redo, to = isUndo ? UNDO.redo : UNDO.stack;
  const top = from[from.length - 1];
  if (!inPage) {
    // Campos de texto normales (título, buscadores…): deshacer del navegador salvo que lo último sea un cambio de la app
    if (!top || top.t < UNDO.lastNative) return;
  }
  e.preventDefault(); e.stopImmediatePropagation();
  if (!top || undoBusy) return;
  undoBusy = true;
  from.pop();
  try { await (isUndo ? top.undo() : top.redo()); top.t = performance.now(); to.push(top); toast((isUndo ? 'Deshecho: ' : 'Rehecho: ') + top.label); } catch (err) { errToast(err); }
  undoBusy = false;
}, true);

// ¿Se está arrastrando con el ratón? (mientras se selecciona no deben salir barras ni menús)
let mouseDown = false, shiftDown = false;
export const isMouseSelecting = () => mouseDown || shiftDown;
document.addEventListener('keydown', (e) => { if (e.key === 'Shift') shiftDown = true; }, true);
document.addEventListener('keyup', (e) => { if (e.key === 'Shift' && shiftDown) { shiftDown = false; setTimeout(() => document.dispatchEvent(new Event('bq:selectend')), 0); } }, true);
document.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse' && e.button === 0) mouseDown = true; }, true);
const mouseUp = () => { if (!mouseDown) return; mouseDown = false; setTimeout(() => document.dispatchEvent(new Event('bq:selectend')), 0); };
document.addEventListener('pointerup', mouseUp, true);
document.addEventListener('pointercancel', mouseUp, true);
window.addEventListener('blur', () => { mouseDown = false; shiftDown = false; });

export function closeAllPops() { while (openPops.length) openPops.pop().close(); }
/** anchor: Element | {x,y} | DOMRect */
export function popover(anchor, content, opts = {}) {
  const pop = h('div', { class: 'pop' + (opts.wide ? ' wide' : '') + (opts.class ? ' ' + opts.class : '') });
  pop.append(content);
  layer().append(pop);
  // anchor: elemento, rectángulo, punto {x,y} o función que devuelve el rectángulo actual
  const getRect = () => {
    const a = typeof anchor === 'function' ? anchor() : anchor;
    return a instanceof Element ? a.getBoundingClientRect() : a.width != null ? a : { left: a.x, right: a.x, top: a.y, bottom: a.y, width: 0, height: 0 };
  };
  let closed = false;
  const vv = window.visualViewport;
  const place = () => {
    const r = getRect();
    // Área realmente visible (en el móvil, sin la parte tapada por el teclado)
    const pw = pop.offsetWidth, ph = pop.offsetHeight, vw = vv ? vv.width : innerWidth, vh = vv ? vv.height : innerHeight;
    let x = opts.align === 'right' ? r.right - pw : r.left;
    let y = opts.above ? r.top - ph - 4 : r.bottom + 4;
    // Barra «anclada» (móvil): abajo de la parte visible, justo encima del teclado; así no tapa el menú nativo de copiar/pegar
    if (opts.dock) { x = (vw - pw) / 2; y = vh - ph - 8; } else
    if (y + ph > vh - 8) y = Math.max(8, r.top - ph - 4);
    if (y < 8) y = 8;
    x = Math.min(Math.max(8, x), vw - pw - 8);
    pop.style.left = x + 'px'; pop.style.top = y + 'px';
    // Corrección: en iOS, con el teclado abierto, «position: fixed» y getBoundingClientRect usan referencias
    // distintas (la vista visible se desplaza). Se mide dónde ha quedado y se compensa la diferencia.
    if (!pop.getAnimations || !pop.getAnimations().length) {
      const got = pop.getBoundingClientRect();
      const dx = x - got.left, dy = y - got.top;
      if (Math.abs(dx) > 1) pop.style.left = (x + dx) + 'px';
      if (Math.abs(dy) > 1) pop.style.top = (y + dy) + 'px';
    }
  };
  place();
  // Recolocar si el teclado aparece/desaparece o la vista visible se desplaza
  const onViewport = () => { if (!closed) requestAnimationFrame(place); };
  if (vv) { vv.addEventListener('resize', onViewport); vv.addEventListener('scroll', onViewport); }
  // Animación de entrada: crece desde el punto de anclaje (dedo, cursor o elemento)
  if (!opts.noAnim && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const pr = pop.getBoundingClientRect();
    const ax = getRect();
    const ox = Math.max(0, Math.min(pr.width, (ax.left + (ax.width || 0) / 2) - pr.left));
    const oy = Math.max(0, Math.min(pr.height, (ax.top + (ax.height || 0) / 2) - pr.top));
    pop.style.transformOrigin = `${ox}px ${oy}px`;
    pop.classList.add(anchor instanceof Element ? 'pop-in' : 'pop-in-point');
  }
  const onDown = (e) => { if (!pop.contains(e.target) && !(opts.keepOn && opts.keepOn.contains(e.target)) && !e.target.closest('.pop')) close(); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  setTimeout(() => { document.addEventListener('mousedown', onDown, true); }, 0);
  document.addEventListener('keydown', onKey, true);
  function close() {
    if (closed) return; closed = true;
    if (!opts.noAnim && !matchMedia('(prefers-reduced-motion: reduce)').matches) { pop.classList.remove('pop-in', 'pop-in-point'); pop.classList.add('pop-out'); pop.style.pointerEvents = 'none'; setTimeout(() => pop.remove(), 130); } else pop.remove();
    document.removeEventListener('mousedown', onDown, true); document.removeEventListener('keydown', onKey, true);
    if (vv) { vv.removeEventListener('resize', onViewport); vv.removeEventListener('scroll', onViewport); }
    const i = openPops.indexOf(api); if (i >= 0) openPops.splice(i, 1);
    if (opts.onClose) opts.onClose();
  }
  const api = { el: pop, close, place, get closed() { return closed; } };
  if (!opts.stack) closeAllPopsExcept(api, opts.parent);
  openPops.push(api);
  return api;
}
function closeAllPopsExcept(keep, parent) { openPops.slice().forEach((p) => { if (p !== keep && p !== parent && !(parent && p.el.contains(parent.el))) p.close(); }); }

/** items: [{label, icon, sub, right, onClick, danger, sep, title, checked, html}] */
export function menu(anchor, items, opts = {}) {
  const box = h('div', { role: 'menu' });
  let pop;
  const render = (list) => {
    box.innerHTML = '';
    if (opts.search) {
      const inp = h('input', { class: 'input', placeholder: opts.search === true ? 'Buscar…' : opts.search, style: { marginBottom: '4px' } });
      inp.addEventListener('input', () => { const q = inp.value.toLowerCase(); $$('.menu-item', box).forEach((it) => it.classList.toggle('hidden', !it.textContent.toLowerCase().includes(q))); });
      box.append(inp); setTimeout(() => inp.focus(), 0);
    }
    for (const it of list) {
      if (!it) continue;
      if (it.sep) { box.append(h('div', { class: 'menu-sep' })); continue; }
      if (it.title) { box.append(h('div', { class: 'menu-title' }, it.title)); continue; }
      if (it.el) { box.append(it.el); continue; }
      const row = h('div', { class: 'menu-item' + (it.danger ? ' danger' : ''), role: 'menuitem', tabindex: -1 },
        it.icon != null ? h('span', { class: 'mi-ico', html: it.iconHtml ? it.icon : null }, it.iconHtml ? null : it.icon) : null,
        h('span', { class: 'grow ellipsis' }, it.html ? h('span', { html: it.html }) : it.label, it.sub ? h('div', { class: 'mi-sub' }, it.sub) : null),
        it.checked ? h('span', { class: 'mi-right' }, 'i:check') : it.right ? h('span', { class: 'mi-right' }, it.right) : it.children ? h('span', { class: 'mi-right' }, 'i:chevron-right') : null);
      row.addEventListener('click', (e) => {
        e.stopPropagation();
        if (it.children) { menu(row, typeof it.children === 'function' ? it.children() : it.children, { stack: true, parent: pop, side: true }); return; }
        if (!it.keepOpen) pop.close();
        it.onClick && it.onClick(e);
      });
      box.append(row);
    }
  };
  render(items);
  pop = popover(anchor, box, Object.assign({}, opts));
  if (opts.side && anchor instanceof Element) { const r = anchor.getBoundingClientRect(); pop.el.style.left = Math.min(innerWidth - pop.el.offsetWidth - 8, r.right + 4) + 'px'; pop.el.style.top = Math.min(innerHeight - pop.el.offsetHeight - 8, r.top) + 'px'; }
  keyNav(box, pop);
  return pop;
}
export function keyNav(box, pop) {
  box.addEventListener('keydown', (e) => {
    const items = $$('.menu-item:not(.hidden)', box);
    if (!items.length) return;
    let i = items.findIndex((x) => x.classList.contains('active'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); items.forEach((x) => x.classList.remove('active'));
      i = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
      items[i].classList.add('active'); items[i].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && i >= 0) { e.preventDefault(); items[i].click(); }
  });
}

// ───────── Modales ─────────
export function modal(title, body, opts = {}) {
  const ov = h('div', { class: 'overlay' });
  const box = h('div', { class: 'modal' + (opts.size ? ' ' + opts.size : '') }, title ? h('h2', null, title) : null, body);
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); opts.onClose && opts.onClose(); };
  const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.pop')) close(); };
  if (opts.actions) {
    const bar = h('div', { class: 'modal-actions' });
    opts.actions.forEach((a) => bar.append(h('button', { class: 'btn ' + (a.primary ? 'primary' : a.danger ? 'danger' : ''), onclick: async () => { if (a.onClick) { const r = await a.onClick(); if (r === false) return; } close(); } }, a.label)));
    box.append(bar);
  }
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  document.addEventListener('keydown', onKey);
  ov.append(box);
  document.body.append(ov);
  const f = box.querySelector('[autofocus], input, textarea'); if (f) setTimeout(() => f.focus(), 30);
  return { el: box, close };
}
export function confirmBox(msg, { ok = 'Aceptar', danger = false } = {}) {
  return new Promise((res) => {
    const m = modal(null, h('div', null, h('p', { style: { marginTop: 0 } }, msg)), { actions: [{ label: 'Cancelar', onClick: () => res(false) }, { label: ok, primary: !danger, danger, onClick: () => res(true) }], onClose: () => res(false) });
    return m;
  });
}
export function promptBox(title, value = '', { placeholder = '', ok = 'Aceptar', multiline = false } = {}) {
  return new Promise((res) => {
    const inp = multiline ? h('textarea', { class: 'input', rows: 5, placeholder }) : h('input', { class: 'input', placeholder });
    inp.value = value;
    let done = false;
    const m = modal(title, inp, { actions: [{ label: 'Cancelar' }, { label: ok, primary: true, onClick: () => { done = true; res(inp.value); } }], onClose: () => { if (!done) res(null); } });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !multiline) { done = true; res(inp.value); m.close(); } });
  });
}

// ───────── Selectores ─────────
const EMOJI = '📄 📝 📌 📎 📁 🗂️ 🗃️ 📚 📖 📓 📒 📕 🧾 🗒️ 📋 ✅ ☑️ 🎯 🚀 💡 🔥 ⭐ 🌟 ✨ 💼 🏢 🏠 🏡 🛒 💰 💶 💳 📈 📉 📊 🧮 🗓️ 📅 ⏰ ⌛ 🔔 📣 💬 🗨️ 📧 ✉️ 📦 🎁 🔑 🔒 🔓 🛠️ 🔧 ⚙️ 🧪 🧬 🔬 💻 🖥️ 📱 ⌨️ 🖱️ 🌐 🔗 🧭 🗺️ ✈️ 🚗 🚲 🏃 🧘 🍎 🍕 ☕ 🍷 🎵 🎬 📷 🎨 🖌️ ✏️ 🖊️ 📐 🧠 ❤️ 💚 💙 💜 🧡 💛 🤝 👋 👥 👤 🙂 😀 😎 🤖 🐶 🐱 🌱 🌳 🌸 ☀️ 🌙 ⚡ 🌈 ❄️ 🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ ❗ ❓ ⚠️ 🚫 ♻️ 🏁 🏆 🎓 🧩 🎲 🛡️ 🔐 🧱'.split(' ');
// ── Selector de iconos: ~2.200 iconos con color, buscador en español y categorías ──
const ICON_CATS = [
  ['star', 'Destacados', null],
  ['clock', 'Recientes', null],
  ['briefcase', 'Trabajo', /briefcase|folder|file|clipboard|calendar|presentation|kanban|list|check|notebook|sticky|pen|pencil|paperclip|archive|inbox|printer|stamp|signature|chart|table|layout|target|timer|alarm/],
  ['users', 'Personas', /user|person|baby|smile|frown|laugh|hand|contact|accessibility|venus|mars|heart-handshake|glasses|shirt|crown/],
  ['home', 'Casa', /house|home|bed|sofa|lamp|bath|door|key|armchair|refrigerator|microwave|washing|plug|lightbulb|fan|heater|toilet|shower|fence|warehouse|blinds|sofa|vacuum|cooking-pot|paint-roller|hammer|wrench|drill|shovel/],
  ['coffee', 'Comida', /food|apple|cake|coffee|cup|pizza|sandwich|soup|salad|beer|wine|milk|egg|fish|beef|ham|carrot|cherry|grape|banana|citrus|cookie|croissant|dessert|ice-cream|utensils|chef|cooking|popcorn|candy|drumstick|glass|martini|wheat|bean|nut|vegan|lollipop|donut|hop|bottle|torus|cup-soda|chopsticks|refrigerator/],
  ['leaf', 'Naturaleza', /leaf|tree|flower|sun|moon|cloud|rain|snow|wind|mountain|waves|sprout|plant|bird|cat|dog|rabbit|turtle|squirrel|bug|feather|paw|shell|snail|rat|panda|worm|flame|droplet|earth|rainbow|thermometer|tornado|umbrella|clover|shrub|trees|palmtree|fish|origami|haze|sunrise|sunset|cherry|vegan/],
  ['pin', 'Viajes', /map|pin|plane|car|bus|train|bike|ship|sailboat|compass|navigation|tent|luggage|hotel|landmark|castle|church|building|store|hospital|fuel|rocket|tram|truck|road|signpost|ticket|flag|caravan|anchor|mountain|tower|globe|earth|passport|backpack/],
  ['wallet', 'Dinero', /dollar|euro|pound|coins|coin|wallet|banknote|credit|card|piggy|receipt|shopping|cart|bag|gift|tag|percent|trending|bitcoin|currency|hand-coins|gem|vault|calculator|badge-dollar|chart/],
  ['graduation', 'Estudios', /book|graduation|school|library|ruler|microscope|flask|atom|dna|brain|calculator|sigma|pi|test-tube|telescope|languages|backpack|notebook|shapes|pencil|highlighter|lectern|scroll|orbit|magnet|beaker/],
  ['heart', 'Salud y deporte', /heart|activity|pill|stethoscope|syringe|hospital|dumbbell|bike|trophy|medal|footprints|salad|bone|ambulance|bandage|thermometer|volleyball|dribbble|goal|biceps|person-standing|weight|sport|run|swim|tennis|ski|cross|hand-heart|brain|eye/],
  ['film', 'Ocio', /music|film|clapperboard|camera|image|video|tv|gamepad|dice|headphones|mic|radio|guitar|piano|drum|palette|brush|paint|ticket|popcorn|disc|speaker|podcast|puzzle|joystick|drama|party|sparkles|wand|ghost|skull|swords|chess|cake|balloon|ferris|tent/],
  ['cpu', 'Tecnología', /cpu|server|database|code|terminal|laptop|monitor|smartphone|tablet|keyboard|mouse|wifi|bluetooth|battery|cloud|git|bot|qr|hard-drive|usb|router|cable|binary|braces|bug|webhook|satellite|printer|plug|memory|app|blocks|component|container|network|radar|scan|shield|lock|key/],
  ['mail', 'Comunicación', /mail|message|phone|send|bell|at-sign|megaphone|rss|share|inbox|voicemail|contact|speech|reply|quote|languages|newspaper|radio/],
  ['layers', 'Formas y flechas', /arrow|chevron|circle|square|triangle|hexagon|octagon|pentagon|diamond|shapes|move|corner|star|shield|zap|spade|club|cross|plus|minus|asterisk|hash/],
  ['blocks', 'Todos', /./],
];
// Palabras en español → términos en inglés de los iconos
const ICON_ES = {
  casa: 'house home', hogar: 'house home', calendario: 'calendar', fecha: 'calendar date', agenda: 'calendar book', tarea: 'check list-checks square-check', tareas: 'check list-checks list-todo', lista: 'list', colegio: 'school', escuela: 'school', instituto: 'school', universidad: 'graduation university', estudio: 'book graduation', estudios: 'book graduation', libro: 'book', libros: 'book library', lectura: 'book', leer: 'book', deseo: 'gift heart star', deseos: 'gift star', regalo: 'gift', gusto: 'heart star', gustos: 'heart star', favorito: 'star heart', estrella: 'star', corazon: 'heart', amor: 'heart', pareja: 'heart', relacion: 'heart users', pelicula: 'film clapperboard popcorn', peliculas: 'film clapperboard popcorn', cine: 'film clapperboard popcorn', serie: 'tv', series: 'tv', tele: 'tv', sitio: 'map-pin', sitios: 'map-pin map', lugar: 'map-pin', lugares: 'map-pin map', mapa: 'map', viaje: 'plane luggage', viajes: 'plane luggage map', avion: 'plane', coche: 'car', bici: 'bike', tren: 'train', dinero: 'banknote wallet coins', finanzas: 'banknote wallet chart', financias: 'banknote wallet', cartera: 'wallet', banco: 'landmark piggy', ahorro: 'piggy', gasto: 'receipt', gastos: 'receipt', compra: 'shopping cart', compras: 'shopping cart bag', tienda: 'store shopping', amigo: 'users user', amigos: 'users', familia: 'users home', persona: 'user person', personas: 'users', gente: 'users', idioma: 'languages', idiomas: 'languages', ingles: 'languages', traducir: 'languages', investigacion: 'microscope flask search', investigaciones: 'microscope flask', ciencia: 'flask atom microscope', receta: 'chef-hat cooking utensils', recetas: 'chef-hat cooking utensils', cocina: 'chef-hat cooking utensils', comida: 'utensils pizza apple', dieta: 'salad apple carrot', fruta: 'apple banana cherry', verdura: 'carrot salad', cafe: 'coffee', bebida: 'cup glass', proyecto: 'folder-kanban briefcase rocket', proyectos: 'folder-kanban briefcase rocket', trabajo: 'briefcase', oficina: 'briefcase building', reunion: 'users calendar', nota: 'sticky-note notebook', notas: 'sticky-note notebook', diario: 'book-open notebook', idea: 'lightbulb', ideas: 'lightbulb', objetivo: 'target goal', objetivos: 'target goal', meta: 'target flag', salud: 'heart-pulse activity', medico: 'stethoscope hospital', medicina: 'pill', deporte: 'dumbbell trophy bike', gimnasio: 'dumbbell', correr: 'footprints', musica: 'music headphones', cancion: 'music', juego: 'gamepad dice', juegos: 'gamepad dice puzzle', foto: 'camera image', fotos: 'camera image', imagen: 'image', video: 'video', arte: 'palette brush', dibujo: 'pencil brush', correo: 'mail', mensaje: 'message', telefono: 'phone', llamada: 'phone', ajustes: 'settings', configuracion: 'settings', herramienta: 'wrench hammer', reloj: 'clock', tiempo: 'clock cloud sun', clima: 'cloud sun', sol: 'sun', luna: 'moon', noche: 'moon', nube: 'cloud', lluvia: 'cloud-rain', nieve: 'snowflake', arbol: 'tree', planta: 'sprout leaf', plantas: 'sprout leaf flower', flor: 'flower', naturaleza: 'tree leaf mountain', montana: 'mountain', playa: 'umbrella waves', mar: 'waves sailboat', perro: 'dog', gato: 'cat', mascota: 'dog cat paw', animal: 'paw rabbit bird', pajaro: 'bird', pez: 'fish', fuego: 'flame', agua: 'droplet', ordenador: 'laptop monitor', movil: 'smartphone', codigo: 'code terminal', programacion: 'code terminal', servidor: 'server', datos: 'database', base: 'database', seguridad: 'shield lock', clave: 'key', contrasena: 'key lock', candado: 'lock', documento: 'file', documentos: 'file folder', archivo: 'file archive', carpeta: 'folder', grafico: 'chart', estadisticas: 'chart', premio: 'trophy medal award', trofeo: 'trophy', bandera: 'flag', cohete: 'rocket', bombilla: 'lightbulb', buscar: 'search', busqueda: 'search', usuario: 'user', bebe: 'baby', cumpleanos: 'cake party', fiesta: 'party', tarta: 'cake', ropa: 'shirt', moda: 'shirt', coleccion: 'library', noticias: 'newspaper', periodico: 'newspaper', ayuda: 'help life-buoy', mundo: 'globe earth', web: 'globe', internet: 'globe wifi', inicio: 'house', hoy: 'sun calendar', semana: 'calendar', mes: 'calendar', ano: 'calendar', check: 'check', hecho: 'check', importante: 'star alert', alerta: 'alert bell', aviso: 'bell alert', campana: 'bell', etiqueta: 'tag', etiquetas: 'tags tag', precio: 'tag dollar euro', euro: 'euro', dolar: 'dollar', pizza: 'pizza', huevo: 'egg', pan: 'croissant wheat', helado: 'ice-cream', vino: 'wine', cerveza: 'beer', hospital: 'hospital', casa_: 'house',
};
const fold = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
let ICON_TAGS = null;
async function iconTags() {
  if (ICON_TAGS) return ICON_TAGS;
  try { ICON_TAGS = await (await fetch('/shared/icons-tags.json')).json(); } catch { ICON_TAGS = {}; }
  return ICON_TAGS;
}
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } };

export function emojiPicker(anchor, onPick, { allowRemove = true, allowUpload = true } = {}) {
  let pop, tab = 'icons';
  let color = lsGet('bloques.iconColor', 'gray'), cat = lsGet('bloques.iconRecent', []).length ? 'Recientes' : 'Destacados', query = '';
  const box = h('div', { class: 'icon-picker' });
  const pick = (v) => {
    pop.close();
    if (v && v.startsWith('i:')) { const name = v.split(':')[1]; lsSet('bloques.iconRecent', [name, ...lsGet('bloques.iconRecent', []).filter((x) => x !== name)].slice(0, 30)); }
    onPick(v);
  };
  const Ic = window.Icons;
  const all = () => Ic.names().sort();
  function listFor() {
    if (query) {
      const q = fold(query);
      const terms = new Set([q]);
      for (const [es, en] of Object.entries(ICON_ES)) if (es === q || (q.length >= 3 && es.startsWith(q))) en.split(' ').forEach((t) => terms.add(t));
      const T = ICON_TAGS || {};
      const scored = [];
      for (const n of all()) {
        const tg = T[n] || '';
        let sc = 0;
        for (const t of terms) { if (n === t) sc = Math.max(sc, 4); else if (n.startsWith(t)) sc = Math.max(sc, 3); else if (n.includes(t)) sc = Math.max(sc, 2); else if (tg.includes(t)) sc = Math.max(sc, 1); }
        if (sc) scored.push([sc, n]);
      }
      return scored.sort((a, b) => b[0] - a[0] || a[1].localeCompare(b[1])).map((x) => x[1]);
    }
    if (cat === 'Destacados') return Ic.PAGE_ICONS;
    if (cat === 'Recientes') return lsGet('bloques.iconRecent', []).filter((n) => Ic.has(n));
    const c = ICON_CATS.find((x) => x[1] === cat);
    const T = ICON_TAGS || {};
    return all().filter((n) => c[2].test(n) || (c[1] !== 'Todos' && c[2].test(T[n] || '')));
  }
  let grid, sentinel, obs, list = [], shown = 0;
  const more = () => {
    const chunk = list.slice(shown, shown + 160); shown += chunk.length;
    const frag = document.createDocumentFragment();
    for (const n of chunk) { const b = h('button', { title: n, onclick: () => pick('i:' + n + ':' + color) }); b.innerHTML = Ic.svg(n, { color, size: '20px' }); frag.append(b); }
    grid.append(frag);
    if (shown >= list.length && sentinel) sentinel.remove();
  };
  const fillGrid = () => {
    list = listFor(); shown = 0; grid.innerHTML = '';
    if (obs) obs.disconnect();
    if (!list.length) { grid.append(h('div', { class: 'faint small', style: { gridColumn: '1 / -1', padding: '14px 4px' } }, query ? 'Sin resultados. Prueba con otra palabra (también en inglés).' : 'Aún no has usado ningún icono.')); return; }
    more();
    if (shown < list.length) {
      sentinel = h('div', { style: { gridColumn: '1 / -1', height: '1px' } }); grid.after(sentinel);
      obs = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) more(); }, { root: grid.parentElement });
      obs.observe(sentinel);
    }
  };
  const draw = () => {
    box.innerHTML = ''; if (obs) obs.disconnect();
    const tabs = h('div', { class: 'tabs', style: { marginBottom: '8px' } },
      h('div', { class: 'tab' + (tab === 'icons' ? ' active' : ''), onclick: () => { tab = 'icons'; draw(); } }, 'Iconos'),
      h('div', { class: 'tab' + (tab === 'emoji' ? ' active' : ''), onclick: () => { tab = 'emoji'; draw(); } }, 'Emoji'));
    box.append(tabs);
    if (tab === 'icons') {
      const search = h('input', { class: 'input', placeholder: 'Buscar entre ' + Ic.names().length + ' iconos… (p. ej. dinero, receta, película)', value: query });
      search.addEventListener('input', debounceLocal(async () => { query = search.value; if (query && !ICON_TAGS) await iconTags(); fillGrid(); label.textContent = query ? list.length + ' resultados' : cat; catsEl.classList.toggle('dim', !!query); }, 120));
      const colors = h('div', { class: 'icon-colors' }, ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'].map((c) => h('button', { class: 'swatch' + (c === color ? ' on' : ''), title: COLOR_NAMES[c], style: { background: `var(--c-${c})` }, onclick: (e) => { color = c; lsSet('bloques.iconColor', c); colors.querySelectorAll('.swatch').forEach((x) => x.classList.toggle('on', x === e.currentTarget)); fillGrid(); } })));
      const catsEl = h('div', { class: 'icon-cats' }, ICON_CATS.map(([ic, name]) => h('button', { class: 'icon-cat' + (cat === name && !query ? ' on' : ''), title: name, onclick: async (e) => { cat = name; query = ''; search.value = ''; catsEl.classList.remove('dim'); catsEl.querySelectorAll('.icon-cat').forEach((x) => x.classList.toggle('on', x === e.currentTarget)); label.textContent = name; if (!ICON_TAGS && !['Destacados', 'Recientes', 'Todos'].includes(name)) await iconTags(); fillGrid(); } }, 'i:' + ic)));
      const label = h('div', { class: 'icon-cat-label' }, cat);
      grid = h('div', { class: 'icon-grid' });
      box.append(search, colors, catsEl, label, h('div', { class: 'icon-scroll' }, grid));
      fillGrid();
      setTimeout(() => { if (!matchMedia('(pointer: coarse)').matches) search.focus(); }, 30);
      if (!['Destacados', 'Recientes', 'Todos'].includes(cat)) iconTags().then(fillGrid);
    } else {
      const grid2 = h('div', { class: 'emoji-grid' });
      EMOJI.forEach((e) => grid2.append(h('button', { onclick: () => pick(e) }, e)));
      const custom = h('input', { class: 'input', placeholder: 'Pega un emoji o una URL de imagen', style: { marginBottom: '6px' } });
      custom.addEventListener('keydown', (e) => { if (e.key === 'Enter' && custom.value.trim()) pick(custom.value.trim()); });
      box.append(custom, grid2);
    }
    box.append(h('div', { class: 'row', style: { justifyContent: 'space-between', marginTop: '8px' } },
      allowUpload ? h('button', { class: 'btn sm', onclick: () => pickFile('image/*', async (f) => { pop.close(); const { upload } = await import('./api.js'); try { const r = await upload(f); onPick(r.url); } catch (e) { errToast(e); } }) }, 'i:upload Subir') : h('span'),
      h('button', { class: 'btn sm', onclick: () => { const l = tab === 'icons' && list.length ? list : Ic.PAGE_ICONS; const cs = ['blue', 'green', 'purple', 'orange', 'pink', 'red', 'yellow', 'brown', 'gray']; pick('i:' + l[Math.floor(Math.random() * l.length)] + ':' + (tab === 'icons' ? color : cs[Math.floor(Math.random() * cs.length)])); } }, 'i:shuffle Aleatorio'),
      allowRemove ? h('button', { class: 'btn sm danger', onclick: () => { pop.close(); onPick(null); } }, 'i:trash Quitar') : null));
  };
  draw();
  pop = popover(anchor, box);
  return pop;
}
function debounceLocal(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
export function pickFile(accept, cb, multiple = false) {
  const inp = h('input', { type: 'file', accept: accept || '', style: { display: 'none' } });
  if (multiple) inp.multiple = true;
  inp.addEventListener('change', () => { if (inp.files.length) multiple ? cb(Array.from(inp.files)) : cb(inp.files[0]); inp.remove(); });
  document.body.append(inp); inp.click();
}
export const COLORS = ['default', 'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];
export const COLOR_NAMES = { default: 'Predeterminado', gray: 'Gris', brown: 'Marrón', orange: 'Naranja', yellow: 'Amarillo', green: 'Verde', blue: 'Azul', purple: 'Morado', pink: 'Rosa', red: 'Rojo' };
export function iconHtml(icon, cls = '') { return window.Icons ? window.Icons.html(icon, { imgClass: cls }) : esc(icon || ''); }
export function avatar(user, cls = '') {
  const name = (user && user.name) || '?';
  return h('span', { class: 'avatar ' + cls, style: { background: (user && user.color) || '#888' }, title: name }, name.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase());
}
export function fmtDate(iso, withTime) {
  if (!iso) return '';
  const d = new Date(/T|:/.test(iso) ? iso : iso + 'T00:00:00');
  if (isNaN(d)) return iso;
  const opts = { day: 'numeric', month: 'short', year: 'numeric' };
  if (withTime || /T\d\d:\d\d/.test(iso)) Object.assign(opts, { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleString('es-ES', opts);
}
export function relTime(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'ahora';
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
  if (s < 86400 * 7) return `hace ${Math.floor(s / 86400)} d`;
  return fmtDate(iso);
}
export const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export function isoDay(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
export function copyText(t) { (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast('Copiado al portapapeles')).catch(() => { const a = h('textarea'); a.value = t; document.body.append(a); a.select(); document.execCommand('copy'); a.remove(); toast('Copiado'); }); }
export function download(url) { const a = h('a', { href: url, download: '' }); document.body.append(a); a.click(); a.remove(); }

// ───────── Fuentes ─────────
const loadedFonts = new Set();
let fontRulesDone = false;
/** Reglas CSS para fragmentos de texto con fuente propia: <span data-font="lora"> */
export function installFontRules() {
  if (fontRulesDone || !window.Fonts) return;
  fontRulesDone = true;
  document.head.append(h('style', { id: 'font-rules' }, window.Fonts.ALL.map((f) => `[data-font="${f.id}"]{font-family:${f.stack}}`).join('\n')));
}
/** Descarga (una sola vez) las hojas de estilo de una fuente del catálogo */
export function ensureFont(id) {
  installFontRules();
  if (!id || loadedFonts.has(id) || !window.Fonts) return;
  loadedFonts.add(id);
  window.Fonts.cssUrls(id).forEach((href) => document.head.append(h('link', { rel: 'stylesheet', href, 'data-font': id })));
}
export function fontStack(id) { const f = id && window.Fonts && window.Fonts.get(id); return f ? f.stack : ''; }
/**
 * Selector de fuente con buscador, categorías y vista previa en la propia fuente.
 * opts.defaultLabel: texto de la opción «sin fuente propia» (null = sin esa opción)
 */
export function fontPicker(anchor, current, onPick, opts = {}) {
  const F = window.Fonts;
  const box = h('div', { class: 'font-picker' });
  const search = h('input', { class: 'input', placeholder: 'Buscar fuente…' });
  const list = h('div', { class: 'font-list' });
  box.append(search, list);
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { ensureFont(e.target.dataset.font); io.unobserve(e.target); } }), { root: list, rootMargin: '120px' }) : null;
  let pop;
  const row = (f) => {
    const el = h('div', { class: 'font-row' + (current === f.id ? ' on' : ''), dataset: { font: f.id }, role: 'option', tabindex: -1 },
      h('span', { class: 'font-sample', style: { fontFamily: f.stack } }, 'Aa'),
      h('span', { class: 'font-meta' }, h('span', { class: 'font-name', style: { fontFamily: f.stack } }, f.name), h('span', { class: 'font-cat' }, { system: 'Sistema', sans: 'Sin serifa', serif: 'Con serifa', mono: 'Monoespaciada', hand: 'Manuscrita' }[f.cat])),
      current === f.id ? h('span', { class: 'font-check' }, 'i:check') : null);
    el.addEventListener('click', () => { pop.close(); ensureFont(f.id); onPick(f.id); });
    if (io && !f.system) io.observe(el); else ensureFont(f.id);
    return el;
  };
  const draw = () => {
    list.innerHTML = '';
    const q = search.value.trim().toLowerCase();
    if (opts.defaultLabel && !q) {
      const d = h('div', { class: 'font-row' + (!current ? ' on' : '') }, h('span', { class: 'font-sample' }, 'Aa'), h('span', { class: 'font-meta' }, h('span', { class: 'font-name' }, opts.defaultLabel), h('span', { class: 'font-cat' }, opts.defaultHint || '')), !current ? h('span', { class: 'font-check' }, 'i:check') : null);
      d.addEventListener('click', () => { pop.close(); onPick(null); });
      list.append(d);
    }
    F.CATEGORIES.forEach(([cat, label]) => {
      const fonts = F.ALL.filter((f) => f.cat === cat && (!q || f.name.toLowerCase().includes(q)));
      if (!fonts.length) return;
      list.append(h('div', { class: 'menu-title' }, label + ' · ' + fonts.length));
      fonts.forEach((f) => list.append(row(f)));
    });
    if (!list.querySelector('.font-row')) list.append(h('div', { class: 'faint small', style: { padding: '10px' } }, 'Ninguna fuente coincide'));
  };
  search.addEventListener('input', draw);
  draw();
  pop = popover(anchor, box, { wide: true, onClose: () => io && io.disconnect() });
  setTimeout(() => { search.focus(); const on = list.querySelector('.font-row.on'); if (on) on.scrollIntoView({ block: 'center' }); }, 30);
  return pop;
}
