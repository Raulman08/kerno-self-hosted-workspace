// Bases de datos: vistas, propiedades, editores de celdas, fórmulas, plantillas, automatizaciones, sprints
import { h, $, $$, esc, strip, debounce, toast, errToast, popover, menu, modal, emojiPicker, pickFile, COLORS, COLOR_NAMES, iconHtml, avatar, fmtDate, copyText, promptBox, confirmBox, todayIso, isoDay, closeAllPops } from './ui.js';
import * as A from './api.js';
import { state, go, setTitle } from './state.js';

const C = () => window.Core;
export const PROP_TYPES = [
  ['text', 'Texto', 'i:text'], ['number', 'Número', 'i:hash'], ['select', 'Selección', 'i:select'], ['multi_select', 'Selección múltiple', 'i:tags'], ['status', 'Estado', 'i:status'],
  ['date', 'Fecha', 'i:calendar'], ['person', 'Persona', 'i:user'], ['files', 'Archivos y multimedia', 'i:paperclip'], ['checkbox', 'Casilla', 'i:check-square'], ['url', 'URL', 'i:link'],
  ['email', 'Correo', 'i:at'], ['phone', 'Teléfono', 'i:phone'], ['formula', 'Fórmula', 'i:formula'], ['relation', 'Relación', 'i:relation'], ['rollup', 'Rollup', 'i:rollup'],
  ['unique_id', 'ID único', 'i:hash'], ['created_time', 'Fecha de creación', 'i:clock'], ['created_by', 'Creado por', 'i:user'], ['last_edited_time', 'Última edición', 'i:clock'],
  ['last_edited_by', 'Editado por', 'i:user'], ['ai', 'IA: autorrelleno', 'i:sparkles'], ['sprint', 'Sprint', 'i:flag'],
];
const TYPE_ICON = Object.fromEntries(PROP_TYPES.map((t) => [t[0], t[2]]));
TYPE_ICON.title = 'i:type';
const VIEW_TYPES = [['table', 'Tabla', 'i:database'], ['board', 'Tablero', 'i:board'], ['timeline', 'Cronograma', 'i:timeline'], ['calendar', 'Calendario', 'i:calendar'], ['gallery', 'Galería', 'i:gallery'], ['list', 'Lista', 'i:list'], ['chart', 'Gráfico', 'i:chart'], ['form', 'Formulario', 'i:form']];
const VIEW_ICON = Object.fromEntries(VIEW_TYPES.map((v) => [v[0], v[2]]));
const NUM_FORMATS = [['number', 'Número'], ['number_with_commas', 'Número con separadores'], ['percent', 'Porcentaje'], ['euro', 'Euro'], ['dollar', 'Dólar'], ['pound', 'Libra'], ['yen', 'Yen'], ['progress', 'Barra de progreso']];
const ROLLUP_FNS = [['show_original', 'Mostrar original'], ['show_unique', 'Mostrar únicos'], ['count_all', 'Contar todo'], ['count_values', 'Contar valores'], ['count_unique', 'Contar únicos'], ['count_empty', 'Contar vacíos'], ['count_not_empty', 'Contar no vacíos'], ['percent_empty', '% vacíos'], ['percent_not_empty', '% no vacíos'], ['sum', 'Suma'], ['average', 'Media'], ['median', 'Mediana'], ['min', 'Mínimo'], ['max', 'Máximo'], ['range', 'Rango'], ['earliest_date', 'Fecha más antigua'], ['latest_date', 'Fecha más reciente'], ['date_range', 'Rango de fechas (días)'], ['checked', 'Marcadas'], ['unchecked', 'Sin marcar'], ['percent_checked', '% marcadas'], ['percent_unchecked', '% sin marcar'], ['percent_done', '% completado (estado)']];
const AGGS = [['', 'Ninguno'], ['count', 'Contar todo'], ['count_values', 'Contar valores'], ['count_unique', 'Contar únicos'], ['count_empty', 'Contar vacíos'], ['percent_empty', '% vacíos'], ['percent_not_empty', '% no vacíos'], ['sum', 'Suma'], ['average', 'Media'], ['median', 'Mediana'], ['min', 'Mín'], ['max', 'Máx'], ['range', 'Rango'], ['checked', 'Marcadas'], ['percent_checked', '% marcadas']];
const SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)', 'var(--s7)', 'var(--s8)'];
const pad = (n) => String(n).padStart(2, '0');

// ───────── Formato y visualización de valores ─────────
export function fmtNumber(v, format) {
  if (v == null || v === '' || isNaN(v)) return '';
  const n = Number(v);
  const loc = (opts) => n.toLocaleString('es-ES', opts);
  switch (format) {
    case 'number_with_commas': return loc({ maximumFractionDigits: 2 });
    case 'percent': return loc({ maximumFractionDigits: 2 }) + ' %';
    case 'euro': return loc({ style: 'currency', currency: 'EUR' });
    case 'dollar': return loc({ style: 'currency', currency: 'USD' });
    case 'pound': return loc({ style: 'currency', currency: 'GBP' });
    case 'yen': return loc({ style: 'currency', currency: 'JPY' });
    default: return String(Math.round(n * 1e6) / 1e6);
  }
}
function optTag(o, status) { return o ? h('span', { class: 'tag o-' + (o.color || 'gray') + (status ? ' status' : '') }, o.name) : null; }
function styledEl(s) {
  if (!s) return null;
  if (s.t === 'err') return h('span', { class: 'cell-err', title: s.v }, 'i:warning ' + s.v);
  if (s.t === 'st') {
    const inner = styledEl(s.v) || h('span');
    const span = h('span', null, inner);
    (s.styles || []).forEach((st) => {
      if (['b', 'i', 'u', 's', 'c'].includes(st)) span.classList.add('fx-' + st);
      else if (/_background$/.test(st)) span.classList.add('tag', 'o-' + st.replace('_background', ''));
      else span.classList.add('c-' + st);
    });
    return span;
  }
  if (s.t === 'l') return h('span', { class: 'wrap-row' }, s.v.map((x) => styledEl(x)).filter(Boolean).map((x, i, arr) => [x, i < arr.length - 1 && x.tagName !== 'A' ? h('span', { class: 'faint' }, ', ') : null]));
  if (s.t === 'p') return h('a', { class: 'rel-chip', onclick: (e) => { e.stopPropagation(); openRow(s.id); } }, s.title || 'Sin título');
  if (s.t === 'u') return h('span', { class: 'person-chip' }, avatar(state.membersById[s.id] || { name: s.name }, 'sm'), s.name);
  if (s.t === 'a') return h('a', { href: s.url, target: '_blank', rel: 'noopener', onclick: (e) => e.stopPropagation() }, s.label);
  if (s.t === 'b') return h('input', { type: 'checkbox', disabled: true, checked: s.v });
  return h('span', null, C().display(s));
}
/** Elemento de visualización de una celda */
export function cellView(prop, row, ctx) {
  const v = prop.type === 'title' ? row.title : (row.props || {})[prop.id];
  const comp = ctx.computed[row.id] && ctx.computed[row.id][prop.id];
  switch (prop.type) {
    case 'title': return h('span', { class: 'ellipsis' }, row.icon ? h('span', { html: iconHtml(row.icon) + ' ' }) : null, v || h('span', { class: 'faint' }, 'Sin título'));
    case 'text': case 'ai': return v ? h('span', { class: 'ellipsis', title: v }, v) : null;
    case 'number': {
      if (v == null || v === '') return null;
      if (prop.format === 'progress') { const pct = Math.max(0, Math.min(100, +v)); return h('span', { class: 'row', style: { width: '100%' } }, h('div', { class: 'progress grow' }, h('div', { style: { width: pct + '%' } })), h('span', { class: 'small' }, pct + '%')); }
      return h('span', null, fmtNumber(v, prop.format));
    }
    case 'select': case 'status': return optTag((prop.options || []).find((o) => o.id === v), prop.type === 'status');
    case 'multi_select': return (v || []).length ? h('span', { class: 'wrap-row' }, (v || []).map((id) => optTag((prop.options || []).find((o) => o.id === id))).filter(Boolean)) : null;
    case 'date': return v && v.start ? h('span', null, fmtDate(v.start) + (v.end ? ' → ' + fmtDate(v.end) : ''), v.reminder ? ' ⏰' : '') : null;
    case 'person': return (v || []).length ? h('span', { class: 'wrap-row' }, v.map((id) => { const u = ctx.users[id] || state.membersById[id] || { name: '?' }; return h('span', { class: 'person-chip' }, avatar(u, 'sm'), u.name); })) : null;
    case 'files': return (v || []).length ? h('span', { class: 'wrap-row' }, v.map((f) => /\.(png|jpe?g|gif|webp|svg)(\?|$)/i.test(f.url) || /^\/uploads\/.*\.(png|jpe?g|gif|webp)/i.test(decodeURIComponent(f.url)) ? h('img', { src: f.url, style: { height: '22px', borderRadius: '3px' } }) : h('a', { href: f.url, target: '_blank', onclick: (e) => e.stopPropagation(), class: 'small' }, 'i:paperclip ' + (f.name || 'archivo')))) : null;
    case 'checkbox': { const cb = h('input', { type: 'checkbox' }); cb.checked = !!v; cb.addEventListener('click', (e) => e.stopPropagation()); cb.addEventListener('change', () => ctx.setProp(row, prop.id, cb.checked)); if (!ctx.canEdit) cb.disabled = true; return cb; }
    case 'url': return v ? h('a', { href: v, target: '_blank', rel: 'noopener', class: 'ellipsis', onclick: (e) => e.stopPropagation() }, v.replace(/^https?:\/\//, '')) : null;
    case 'email': return v ? h('a', { href: 'mailto:' + v, onclick: (e) => e.stopPropagation() }, v) : null;
    case 'phone': return v ? h('a', { href: 'tel:' + v, onclick: (e) => e.stopPropagation() }, v) : null;
    case 'relation': return (v || []).length ? h('span', { class: 'wrap-row' }, v.map((id) => { const t = ctx.relTitles[id]; return h('a', { class: 'rel-chip', onclick: (e) => { e.stopPropagation(); openRow(id); } }, t && t.icon ? h('span', { html: iconHtml(t.icon) }) : 'i:external', (t && t.title) || 'Sin título'); })) : null;
    case 'sprint': { const sp = (ctx.sprints || []).find((s) => s.id === v); return sp ? h('span', { class: 'tag o-' + (sp.status === 'current' ? 'blue' : sp.status === 'past' ? 'gray' : 'purple') }, sp.name + (sp.status === 'current' ? ' · actual' : '')) : null; }
    case 'rollup': case 'formula': {
      if (!comp) return null;
      if ((prop.format === 'percent' || prop.format === 'progress') && comp.t === 'n') { const pct = Math.round(comp.v); return h('span', { class: 'row', style: { width: '100%' } }, h('div', { class: 'progress grow' }, h('div', { style: { width: Math.max(0, Math.min(100, pct)) + '%' } })), h('span', { class: 'small' }, pct + '%')); }
      if (comp.t === 'n' && prop.format) return h('span', null, fmtNumber(comp.v, prop.format));
      return styledEl(comp);
    }
    case 'unique_id': return comp ? h('span', { class: 'mono small' }, C().display(comp)) : null;
    case 'created_time': case 'last_edited_time': return comp ? h('span', { class: 'small muted' }, fmtDate(comp.v, true)) : null;
    case 'created_by': case 'last_edited_by': return comp ? styledEl(comp) : null;
  }
  return null;
}

// ───────── Editores de celda ─────────
function optionPicker(anchor, prop, current, { multi, onChange, ctx }) {
  let sel = multi ? [...(current || [])] : current;
  const box = h('div', { style: { width: '280px' } });
  const inp = h('input', { class: 'input', placeholder: 'Busca o crea una opción…' });
  const list = h('div', { style: { marginTop: '6px' } });
  const chips = h('div', { class: 'wrap-row', style: { marginBottom: '6px' } });
  box.append(chips, inp, list);
  const draw = () => {
    chips.innerHTML = '';
    (multi ? sel : sel ? [sel] : []).forEach((id) => { const o = prop.options.find((x) => x.id === id); if (o) chips.append(h('span', { class: 'tag o-' + o.color }, o.name, h('span', { class: 'x', onclick: () => { sel = multi ? sel.filter((x) => x !== id) : null; onChange(sel); draw(); } }, '×'))); });
    list.innerHTML = '';
    const q = inp.value.trim().toLowerCase();
    const groups = prop.type === 'status' ? C().STATUS_GROUPS : [{ id: null, name: null }];
    groups.forEach((g) => {
      const opts = prop.options.filter((o) => (g.id == null || o.group === g.id) && (!q || o.name.toLowerCase().includes(q)));
      if (g.name && opts.length) list.append(h('div', { class: 'menu-title' }, g.name));
      opts.forEach((o) => {
        const row = h('div', { class: 'menu-item' }, h('span', { class: 'tag o-' + o.color + (prop.type === 'status' ? ' status' : '') }, o.name), h('span', { class: 'grow' }), (multi ? sel.includes(o.id) : sel === o.id) ? h('span', { class: 'mi-right' }, 'i:check') : null,
          ctx.canEdit ? h('button', { class: 'icon-btn', title: 'Editar opción', onclick: (e) => { e.stopPropagation(); editOption(e.currentTarget, prop, o, ctx, draw); } }, 'i:more') : null);
        row.addEventListener('click', () => {
          if (multi) { sel = sel.includes(o.id) ? sel.filter((x) => x !== o.id) : [...sel, o.id]; onChange(sel); draw(); }
          else { sel = sel === o.id ? null : o.id; onChange(sel); pop.close(); }
        });
        list.append(row);
      });
    });
    if (q && !prop.options.some((o) => o.name.toLowerCase() === q) && ctx.canEdit) {
      const row = h('div', { class: 'menu-item' }, 'Crear ', h('span', { class: 'tag o-gray' }, inp.value.trim()));
      row.addEventListener('click', async () => {
        const name = inp.value.trim();
        const newOpt = { name, color: COLORS[1 + (prop.options.length % 9)], group: prop.type === 'status' ? 'todo' : undefined };
        const upd = await A.patch(`/databases/${ctx.dbId}/props/${prop.id}`, { options: [...prop.options, newOpt] }).catch(errToast);
        if (!upd) return;
        prop.options = upd.options; ctx.schema.props[prop.id] = upd;
        const created = upd.options.find((o) => o.name === name);
        inp.value = '';
        if (multi) { sel = [...sel, created.id]; onChange(sel); draw(); } else { onChange(created.id); pop.close(); }
      });
      list.append(row);
    }
  };
  inp.addEventListener('input', draw);
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const first = $('.menu-item', list); if (first) first.click(); } });
  draw();
  const pop = popover(anchor, box);
  setTimeout(() => inp.focus(), 0);
  return pop;
}
function editOption(anchor, prop, o, ctx, redraw) {
  const name = h('input', { class: 'input', value: o.name });
  const save = async (patch) => { Object.assign(o, patch); const upd = await A.patch(`/databases/${ctx.dbId}/props/${prop.id}`, { options: prop.options }).catch(errToast); if (upd) { prop.options = upd.options; ctx.schema.props[prop.id] = upd; } redraw(); ctx.refresh && ctx.refresh(); };
  name.addEventListener('change', () => save({ name: name.value.trim() || o.name }));
  const items = [{ el: h('div', { style: { padding: '4px' } }, name) },
    prop.type === 'status' ? { title: 'Grupo' } : null,
    ...(prop.type === 'status' ? C().STATUS_GROUPS.map((g) => ({ label: g.name, checked: o.group === g.id, onClick: () => save({ group: g.id }) })) : []),
    { title: 'Color' }, ...COLORS.slice(1).map((c) => ({ label: COLOR_NAMES[c], iconHtml: true, icon: `<span class="color-dot bg-${c}"></span>`, checked: o.color === c, onClick: () => save({ color: c }) })),
    { sep: true }, { label: 'Eliminar opción', icon: 'i:trash', danger: true, onClick: async () => { prop.options = prop.options.filter((x) => x.id !== o.id); await save({}); } }];
  menu(anchor, items, { stack: true });
}
function datePicker(anchor, prop, v, onChange) {
  const cur = v || {};
  const withTime = h('input', { type: 'checkbox' }); withTime.checked = /T\d/.test(cur.start || '');
  const hasEnd = h('input', { type: 'checkbox' }); hasEnd.checked = !!cur.end;
  const s = h('input', { class: 'input' }), e2 = h('input', { class: 'input', style: { marginTop: '6px' } });
  const setTypes = () => { s.type = e2.type = withTime.checked ? 'datetime-local' : 'date'; };
  setTypes();
  const norm = (x) => (!x ? '' : withTime.checked ? (x.length === 10 ? x + 'T09:00' : x.slice(0, 16)) : x.slice(0, 10));
  s.value = norm(cur.start); e2.value = norm(cur.end);
  const rem = h('select', { class: 'select', style: { marginTop: '6px' } }, [['', 'Sin recordatorio'], ['at', 'El mismo día / a la hora'], ['15m', '15 minutos antes'], ['1h', '1 hora antes'], ['1d', '1 día antes'], ['2d', '2 días antes'], ['1w', '1 semana antes']].map(([val, l]) => h('option', { value: val, selected: (cur.reminder || '') === val }, l)));
  const emit = () => onChange(s.value ? { start: s.value, end: hasEnd.checked && e2.value ? e2.value : null, reminder: rem.value || null } : null);
  withTime.addEventListener('change', () => { const a = s.value, b = e2.value; setTypes(); s.value = norm(a); e2.value = norm(b); emit(); });
  hasEnd.addEventListener('change', () => { e2.classList.toggle('hidden', !hasEnd.checked); emit(); });
  e2.classList.toggle('hidden', !hasEnd.checked);
  [s, e2, rem].forEach((x) => x.addEventListener('change', emit));
  const quick = h('div', { class: 'wrap-row', style: { marginBottom: '6px' } }, [['Hoy', 0], ['Mañana', 1], ['+1 semana', 7]].map(([l, d]) => h('button', { class: 'btn sm', onclick: () => { const x = new Date(Date.now() + d * 864e5); s.value = norm(isoDay(x)); emit(); } }, l)));
  return popover(anchor, h('div', { style: { width: '280px' } }, quick, s, e2,
    h('label', { class: 'row small', style: { marginTop: '8px' } }, hasEnd, 'Fecha de fin'), h('label', { class: 'row small' }, withTime, 'Incluir hora'), rem,
    h('div', { class: 'row', style: { justifyContent: 'space-between', marginTop: '8px' } }, h('button', { class: 'btn sm danger', onclick: () => { onChange(null); closeAllPops(); } }, 'Borrar'), h('button', { class: 'btn sm primary', onclick: () => { emit(); closeAllPops(); } }, 'Hecho'))));
}
function personPicker(anchor, v, onChange) {
  let sel = [...(v || [])];
  return menu(anchor, state.members.map((m) => ({ label: m.name, sub: m.email, iconHtml: true, icon: `<span class="avatar sm" style="background:${esc(m.color)}">${esc(m.name[0] || '?')}</span>`, checked: sel.includes(m.id), keepOpen: true, onClick: (e) => { sel = sel.includes(m.id) ? sel.filter((x) => x !== m.id) : [...sel, m.id]; onChange(sel); const row = e.currentTarget; const mark = row.querySelector('.mi-right'); if (mark) mark.remove(); else row.append(h('span', { class: 'mi-right' }, 'i:check')); } })), { search: 'Buscar persona…' });
}
async function relationPicker(anchor, prop, v, onChange, ctx) {
  const targetId = prop.relation && prop.relation.database_id;
  if (!targetId) return toast('Relación sin base de datos destino');
  let sel = [...(v || [])];
  const data = await A.get(`/databases/${targetId}/rows`).catch(errToast);
  if (!data) return;
  const box = h('div', { style: { width: '320px' } });
  const inp = h('input', { class: 'input', placeholder: 'Buscar o crear página…' });
  const list = h('div', { style: { marginTop: '6px', maxHeight: '320px', overflow: 'auto' } });
  box.append(inp, list);
  const draw = () => {
    list.innerHTML = '';
    const q = inp.value.toLowerCase();
    const rows = data.rows.filter((r) => !q || (r.title || '').toLowerCase().includes(q)).sort((a, b) => (sel.includes(b.id) ? 1 : 0) - (sel.includes(a.id) ? 1 : 0));
    rows.slice(0, 80).forEach((r) => {
      const row = h('div', { class: 'menu-item' }, h('span', { class: 'mi-ico', html: iconHtml(r.icon || 'i:page') }), h('span', { class: 'grow ellipsis' }, r.title || 'Sin título'), sel.includes(r.id) ? h('span', { class: 'mi-right' }, 'i:check') : null);
      row.addEventListener('click', () => { sel = sel.includes(r.id) ? sel.filter((x) => x !== r.id) : [...sel, r.id]; ctx.relTitles[r.id] = { title: r.title, icon: r.icon }; onChange(sel); draw(); });
      list.append(row);
    });
    if (q) { const row = h('div', { class: 'menu-item' }, 'i:plus Crear «' + inp.value + '»'); row.addEventListener('click', async () => { const p = await A.post('/pages', { database_id: targetId, title: inp.value }).catch(errToast); if (!p) return; data.rows.push({ id: p.id, title: p.title, props: {} }); ctx.relTitles[p.id] = { title: p.title }; sel.push(p.id); inp.value = ''; onChange(sel); draw(); }); list.append(row); }
  };
  inp.addEventListener('input', draw); draw();
  popover(anchor, box); setTimeout(() => inp.focus(), 0);
}
function filesEditor(anchor, v, onChange) {
  const files = [...(v || [])];
  const list = h('div');
  const draw = () => { list.innerHTML = ''; files.forEach((f, i) => list.append(h('div', { class: 'menu-item' }, 'i:paperclip', h('a', { class: 'grow ellipsis', href: f.url, target: '_blank' }, f.name || f.url), h('button', { class: 'icon-btn', onclick: () => { files.splice(i, 1); onChange([...files]); draw(); } }, 'i:close')))); };
  draw();
  const url = h('input', { class: 'input', placeholder: 'o pega un enlace y pulsa Enter' });
  url.addEventListener('keydown', (e) => { if (e.key === 'Enter' && /^https?:/.test(url.value)) { files.push({ name: url.value.split('/').pop(), url: url.value }); url.value = ''; onChange([...files]); draw(); } });
  popover(anchor, h('div', { style: { width: '320px' } }, list, h('button', { class: 'btn', style: { width: '100%', justifyContent: 'center', margin: '6px 0' }, onclick: () => pickFile('', async (fs2) => { for (const f of fs2) { try { const r = await A.upload(f); files.push({ name: r.name, url: r.url }); } catch (e) { errToast(e); } } onChange([...files]); draw(); }, true) }, 'Subir archivos'), url));
}
/** Abre el editor adecuado para una celda */
export function editCell(anchor, prop, row, ctx) {
  if (!ctx.canEdit) return;
  const v = prop.type === 'title' ? row.title : (row.props || {})[prop.id];
  const set = (val) => ctx.setProp(row, prop.id, val);
  switch (prop.type) {
    case 'title': case 'text': case 'number': case 'url': case 'email': case 'phone': case 'ai': {
      const multi = prop.type === 'text' || prop.type === 'ai';
      const inp = multi ? h('textarea', { rows: 3 }) : h('input', { type: prop.type === 'number' ? 'number' : prop.type === 'email' ? 'email' : 'text', step: 'any' });
      inp.value = v == null ? '' : v;
      const r = anchor.getBoundingClientRect();
      const ed = h('div', { class: 'cell-editor', style: { width: Math.max(r.width, 220) + 'px' } }, inp);
      const pop = popover({ left: r.left, right: r.right, top: r.top - 4, bottom: r.top - 4, width: r.width, height: 0 }, ed, { class: 'cell-pop', onClose: () => commit() });
      pop.el.style.padding = '0'; pop.el.style.minWidth = '0'; pop.el.style.overflow = 'visible';
      let done = false;
      const commit = () => { if (done) return; done = true; const nv = inp.value; if (String(nv) !== String(v == null ? '' : v)) { if (prop.type === 'title') ctx.setTitle(row, nv); else set(prop.type === 'number' ? (nv === '' ? null : +nv) : nv); } };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (!multi || !e.shiftKey)) { e.preventDefault(); commit(); pop.close(); } if (e.key === 'Escape') { done = true; pop.close(); } });
      setTimeout(() => { inp.focus(); inp.select && inp.select(); }, 0);
      return;
    }
    case 'select': case 'status': return optionPicker(anchor, prop, v, { multi: false, onChange: set, ctx });
    case 'multi_select': return optionPicker(anchor, prop, v || [], { multi: true, onChange: set, ctx });
    case 'date': return datePicker(anchor, prop, v, set);
    case 'person': return personPicker(anchor, v, set);
    case 'relation': return relationPicker(anchor, prop, v, set, ctx);
    case 'files': return filesEditor(anchor, v, set);
    case 'checkbox': return set(!v);
    case 'sprint': return menu(anchor, [{ label: 'Sin sprint', onClick: () => set(null) }, ...(ctx.sprints || []).map((s) => ({ label: s.name, sub: `${s.start_date.slice(0, 10)} → ${s.end_date.slice(0, 10)} · ${{ current: 'actual', past: 'pasado', future: 'futuro' }[s.status]}`, checked: v === s.id, onClick: () => set(s.id) }))]);
  }
}

// ───────── Contexto de base de datos (datos + operaciones) ─────────
class DbCtx {
  constructor(dbId) { this.dbId = dbId; this.listeners = new Set(); this.unsubs = []; }
  async load() {
    const [info, rows] = await Promise.all([A.get('/databases/' + this.dbId), A.get(`/databases/${this.dbId}/rows`)]);
    this.info = info; this.schema = info.schema; this.views = info.views; this.level = info.level; this.canEdit = ['edit', 'full'].includes(info.level);
    this.sprints = info.sprints; this.templates = info.templates; this.automations = info.automations; this.relDbs = info.relDbs;
    this.rows = rows.rows; this.computed = rows.computed; this.relTitles = rows.relTitles; this.users = rows.users; this.previews = rows.previews || {};
    setTitle(this.dbId, info.database.title, info.database.icon);
  }
  async refreshRows() {
    const r = await A.get(`/databases/${this.dbId}/rows`).catch(() => null);
    if (!r) return;
    Object.assign(this, { rows: r.rows, computed: r.computed, relTitles: r.relTitles, users: r.users, schema: r.schema, previews: r.previews || {} });
    this.emit();
  }
  async refreshAll() { await this.load().catch(errToast); this.emit(); }
  emit() { this.listeners.forEach((f) => f()); }
  refresh() { this.emit(); }
  setProp(row, pid, val) {
    row.props = Object.assign({}, row.props, { [pid]: val });
    this.emit();
    A.patch('/pages/' + row.id, { props: { [pid]: val } }).then(() => this.refreshRowsSoon()).catch((e) => { errToast(e); this.refreshRows(); });
  }
  setTitle(row, title) { row.title = title; this.emit(); setTitle(row.id, title); A.patch('/pages/' + row.id, { title }).then(() => this.refreshRowsSoon()).catch(errToast); }
  refreshRowsSoon() { clearTimeout(this._rt); this._rt = setTimeout(() => this.refreshRows(), 250); }
  async addRow(props = {}, { open = false, title = '', template_id } = {}) {
    try {
      const p = await A.post('/pages', { database_id: this.dbId, props, title, template_id });
      await this.refreshRows();
      if (open) openRow(p.id);
      return p;
    } catch (e) { errToast(e); }
  }
}

// ───────── Render principal de BD ─────────
const ctxCache = new Map();
/**
 * Renderiza una base de datos (página completa o en línea).
 * opts: {inline, linked, viewId, blockId, editor, full}
 */
export async function renderDatabase(container, dbId, opts = {}) {
  container.innerHTML = '<div class="faint small" style="padding:8px 0">Cargando base de datos…</div>';
  const ctx = new DbCtx(dbId);
  try { await ctx.load(); } catch (e) { container.innerHTML = ''; container.append(h('div', { class: 'placeholder-card' }, e.status === 403 || e.status === 401 ? 'i:lock No tienes acceso a esta base de datos' : 'i:warning ' + e.message)); return; }
  const storeKey = 'bq-view-' + (opts.blockId || dbId);
  let viewId = opts.viewId && ctx.views.some((v) => v.id === opts.viewId) ? opts.viewId : null;
  if (!viewId) { try { viewId = localStorage.getItem(storeKey); } catch { /* */ } }
  if (!ctx.views.some((v) => v.id === viewId)) viewId = (opts.linked && opts.viewId) || ctx.views[0].id;
  const state2 = { viewId, search: '', selected: new Set(), collapsed: new Set() };
  A.ws.sub('db:' + dbId);
  const offs = [
    A.bus.on('ws:rows-changed', (m) => { if (m.dbId === dbId || Object.values(ctx.schema.props).some((p) => p.relation && p.relation.database_id === m.dbId)) ctx.refreshRowsSoon(); }),
    A.bus.on('ws:schema-changed', (m) => { if (m.dbId === dbId) ctx.refreshAll(); }),
    A.bus.on('ws:view-changed', (m) => { const i = ctx.views.findIndex((v) => v.id === m.view.id); if (i >= 0 && !ctx._editingView) { ctx.views[i] = m.view; draw(); } }),
  ];
  const observer = new MutationObserver(() => { if (!document.body.contains(container)) { offs.forEach((f) => f()); observer.disconnect(); ctx.listeners.clear(); } });
  observer.observe(document.body, { childList: true, subtree: true });

  const draw = () => {
    const view = ctx.views.find((v) => v.id === state2.viewId) || ctx.views[0];
    state2.viewId = view.id;
    try { localStorage.setItem(storeKey, view.id); } catch { /* */ }
    container.innerHTML = '';
    const root = h('div', { class: 'db' });
    if (opts.inline) {
      const title = h('div', { class: 'db-title', contenteditable: ctx.canEdit ? 'true' : 'false' }, ctx.info.database.title || 'Sin título');
      title.addEventListener('blur', () => { const t = title.textContent.trim(); if (t !== ctx.info.database.title) { ctx.info.database.title = t; setTitle(dbId, t); A.patch('/pages/' + dbId, { title: t }).catch(errToast); } });
      title.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); title.blur(); } });
      root.append(h('div', { class: 'db-head' }, h('span', { html: iconHtml(ctx.info.database.icon || 'i:database') }), title, h('button', { class: 'icon-btn', title: 'Abrir como página completa', onclick: () => go('/p/' + dbId) }, 'i:external')));
    }
    root.append(toolbar(ctx, view, state2, draw, opts));
    const body = h('div', { class: 'db-body' });
    root.append(body);
    container.append(root);
    const rows = visibleRows(ctx, view, state2);
    const renderers = { table: renderTable, board: renderBoard, timeline: renderTimeline, calendar: renderCalendar, gallery: renderGallery, list: renderList, chart: renderChart, form: renderFormBuilder };
    (renderers[view.type] || renderTable)(body, ctx, view, rows, state2, draw);
  };
  ctx.listeners.add(draw);
  draw();
  return ctx;
}
function visibleRows(ctx, view, st) {
  const cfg = view.config || {};
  let rows = ctx.rows.filter((r) => C().matchFilter(r, cfg.filter, ctx.schema, ctx.computed));
  if (st.search) { const q = st.search.toLowerCase(); rows = rows.filter((r) => (r.title || '').toLowerCase().includes(q) || JSON.stringify(r.props).toLowerCase().includes(q)); }
  return C().sortRows(rows, cfg.sorts, ctx.schema, ctx.computed);
}
async function saveView(ctx, view, patch, redraw) {
  Object.assign(view, patch.name ? { name: patch.name } : {}, patch.type ? { type: patch.type } : {});
  if (patch.config) view.config = patch.config;
  redraw && redraw();
  if (!ctx.canEdit) return;
  ctx._editingView = true;
  try { await A.patch('/views/' + view.id, patch); } catch (e) { errToast(e); } finally { setTimeout(() => { ctx._editingView = false; }, 500); }
}
const cfgOf = (view) => (view.config = view.config || {});
function propList(ctx, filterFn) { return ctx.schema.order.map((id) => ctx.schema.props[id]).filter(Boolean).filter(filterFn || (() => true)); }
function propLabel(p) { return h('span', { class: 'row', style: { gap: '6px' } }, h('span', { class: 'prop-type-ico' }, TYPE_ICON[p.type] || '·'), p.name); }

// ───────── Barra de herramientas ─────────
function toolbar(ctx, view, st, draw, opts) {
  const cfg = cfgOf(view);
  const tabs = h('div', { class: 'view-tabs' });
  const shownViews = opts.linked && opts.viewId ? ctx.views.filter((v) => v.id === opts.viewId || (v.config && v.config.linked_from && v.config.linked_from === (opts.editor && opts.editor.page.id))) : ctx.views.filter((v) => !(v.config && v.config.linked_from) || v.id === view.id);
  shownViews.forEach((v) => {
    const t = h('div', { class: 'view-tab' + (v.id === view.id ? ' active' : '') }, h('span', null, VIEW_ICON[v.type]), v.name);
    t.addEventListener('click', () => { if (v.id === view.id && ctx.canEdit) return viewMenu(t, ctx, v, draw, st); st.viewId = v.id; draw(); });
    tabs.append(t);
  });
  if (ctx.canEdit) tabs.append(h('button', { class: 'icon-btn', title: 'Añadir vista', onclick: (e) => addViewMenu(e.currentTarget, ctx, st, draw, opts) }, 'i:plus'));
  const nFilters = (cfg.filter && cfg.filter.rules || []).length, nSorts = (cfg.sorts || []).length;
  const searchInp = h('input', { class: 'input', placeholder: 'Buscar…', style: { width: '150px', padding: '3px 8px', display: st.searchOpen ? '' : 'none' }, value: st.search });
  searchInp.addEventListener('input', debounce(() => { st.search = searchInp.value; draw(); setTimeout(() => { const i = $('.db-tools input', document); }, 0); }, 250));
  const tools = h('div', { class: 'db-tools' },
    h('button', { class: 'btn ghost' + (nFilters ? ' on' : ''), onclick: (e) => filterMenu(e.currentTarget, ctx, view, draw) }, 'Filtrar' + (nFilters ? ' · ' + nFilters : '')),
    h('button', { class: 'btn ghost' + (nSorts ? ' on' : ''), onclick: (e) => sortMenu(e.currentTarget, ctx, view, draw) }, 'Ordenar' + (nSorts ? ' · ' + nSorts : '')),
    ['table', 'list', 'gallery', 'board'].includes(view.type) ? h('button', { class: 'btn ghost' + (cfg.group_by && view.type !== 'board' ? ' on' : ''), onclick: (e) => groupMenu(e.currentTarget, ctx, view, draw) }, view.type === 'board' ? 'Agrupar' : 'Agrupar' + (cfg.group_by ? ' ·' : '')) : null,
    h('button', { class: 'icon-btn', title: 'Buscar', onclick: () => { st.searchOpen = !st.searchOpen; searchInp.style.display = st.searchOpen ? '' : 'none'; if (st.searchOpen) searchInp.focus(); else if (st.search) { st.search = ''; draw(); } } }, 'i:search'), searchInp,
    h('button', { class: 'icon-btn', title: 'Opciones de la base de datos', onclick: (e) => dbMenu(e.currentTarget, ctx, view, draw, opts) }, 'i:more'),
    ctx.canEdit ? newButton(ctx, view) : null);
  const bar = h('div', { class: 'db-bar' }, tabs, tools);
  const wrap = h('div', null, bar);
  if (nFilters || nSorts) {
    const fb = h('div', { class: 'filter-bar' });
    (cfg.sorts || []).forEach((s) => { const p = s.prop === 'title' ? ctx.schema.props.title : ctx.schema.props[s.prop]; if (p) fb.append(h('span', { class: 'filter-chip', onclick: (e) => sortMenu(e.currentTarget, ctx, view, draw) }, (s.dir === 'desc' ? 'i:arrow-down ' : 'i:arrow-up ') + p.name)); });
    (cfg.filter.rules || []).forEach((r) => { const p = r.prop === 'title' ? ctx.schema.props.title : ctx.schema.props[r.prop]; if (p) fb.append(h('span', { class: 'filter-chip', onclick: (e) => filterMenu(e.currentTarget, ctx, view, draw) }, p.name + ': ' + ruleText(r, p))); });
    wrap.append(fb);
  }
  return wrap;
}
function newButton(ctx, view) {
  const main = h('button', { class: 'btn primary sm', onclick: () => newRowFromView(ctx, view, true) }, 'Nuevo');
  const more = h('button', { class: 'btn primary sm', style: { paddingLeft: '4px', paddingRight: '4px', marginLeft: '1px' }, onclick: (e) => templatesMenu(e.currentTarget, ctx, view) }, 'i:chevron-down');
  return h('span', { class: 'row', style: { gap: '0' } }, main, more);
}
/** Propiedades iniciales para que una fila nueva cumpla el filtro de la vista */
function defaultsFromFilter(ctx, view) {
  const props = {};
  ((cfgOf(view).filter || {}).rules || []).forEach((r) => {
    const p = ctx.schema.props[r.prop]; if (!p || cfgOf(view).filter.op === 'or') return;
    if (['is', 'equals'].includes(r.cond) && ['select', 'status'].includes(p.type)) props[p.id] = r.value;
    if (r.cond === 'contains' && ['multi_select', 'person', 'relation'].includes(p.type)) props[p.id] = [r.value];
    if (r.cond === 'is_checked') props[p.id] = true;
    if (r.cond === 'equals' && ['text', 'url', 'email'].includes(p.type)) props[p.id] = r.value;
  });
  return props;
}
function newRowFromView(ctx, view, open, extra = {}) { return ctx.addRow(Object.assign(defaultsFromFilter(ctx, view), extra), { open }); }
function templatesMenu(anchor, ctx, view) {
  menu(anchor, [
    { title: 'Plantillas' },
    ...ctx.templates.map((t) => ({ label: (t.icon ? t.icon + ' ' : '') + t.name, sub: (t.is_default ? 'Predeterminada' : '') + (t.recurrence ? (t.is_default ? ' · ' : '') + 'i:sync ' + { daily: 'diaria', weekly: 'semanal', monthly: 'mensual' }[t.recurrence.freq] : ''), onClick: () => ctx.addRow(defaultsFromFilter(ctx, view), { open: true, template_id: t.id }), right: 'i:settings', })),
    { label: 'Página vacía', icon: 'i:page', onClick: () => ctx.addRow(defaultsFromFilter(ctx, view), { open: true }) },
    { sep: true },
    { label: 'Gestionar plantillas', icon: 'i:settings', onClick: () => templatesModal(ctx) },
  ]);
}
function ruleText(r, p) {
  const CONDS = Object.fromEntries(condsFor(p).map((x) => [x[0], x[1]]));
  let v = r.value;
  if (p.options && v) v = (p.options.find((o) => o.id === v) || {}).name || v;
  if (p.type === 'person' && v) v = (state.membersById[v] || {}).name || v;
  if (r.cond === 'group_is') v = (C().STATUS_GROUPS.find((g) => g.id === r.value) || {}).name;
  return (CONDS[r.cond] || r.cond) + (['is_empty', 'is_not_empty', 'is_checked', 'is_not_checked', 'past_week', 'next_week', 'this_month'].includes(r.cond) ? '' : ' ' + (v == null ? '' : v));
}
function condsFor(p) {
  const empty = [['is_empty', 'está vacío'], ['is_not_empty', 'no está vacío']];
  switch (p.type) {
    case 'number': return [['=', '='], ['!=', '≠'], ['>', '>'], ['<', '<'], ['>=', '≥'], ['<=', '≤'], ...empty];
    case 'select': return [['is', 'es'], ['is_not', 'no es'], ...empty];
    case 'status': return [['is', 'es'], ['is_not', 'no es'], ['group_is', 'grupo es'], ...empty];
    case 'multi_select': case 'person': case 'relation': return [['contains', 'contiene'], ['not_contains', 'no contiene'], ...empty];
    case 'checkbox': return [['is_checked', 'está marcado'], ['is_not_checked', 'no está marcado']];
    case 'date': case 'created_time': case 'last_edited_time': return [['date_is', 'es'], ['before', 'antes de'], ['after', 'después de'], ['on_or_before', 'en o antes de'], ['on_or_after', 'en o después de'], ['past_week', 'semana pasada'], ['next_week', 'próxima semana'], ['this_month', 'este mes'], ...empty];
    default: return [['contains', 'contiene'], ['not_contains', 'no contiene'], ['equals', 'es igual a'], ['not_equals', 'no es igual a'], ['starts_with', 'empieza por'], ['ends_with', 'termina en'], ...empty];
  }
}
function filterMenu(anchor, ctx, view, draw) {
  const cfg = cfgOf(view);
  const filter = cfg.filter ? JSON.parse(JSON.stringify(cfg.filter)) : { op: 'and', rules: [] };
  const box = h('div', { style: { width: '560px', maxWidth: '100%' } });
  const save = debounce(() => saveView(ctx, view, { config: Object.assign({}, cfg, { filter: JSON.parse(JSON.stringify(filter)) }) }, draw), 350);
  const props = [ctx.schema.props.title, ...propList(ctx, (p) => p.id !== 'title' && !['files', 'ai'].includes(p.type))];
  const valueInput = (r, p) => {
    if (['is_empty', 'is_not_empty', 'is_checked', 'is_not_checked', 'past_week', 'next_week', 'this_month'].includes(r.cond)) return h('span');
    if (r.cond === 'group_is') { const s = h('select', { class: 'select' }, C().STATUS_GROUPS.map((g) => h('option', { value: g.id, selected: r.value === g.id }, g.name))); if (!r.value) r.value = 'todo'; s.addEventListener('change', () => { r.value = s.value; save(); }); return s; }
    if (p.options) { const s = h('select', { class: 'select' }, h('option', { value: '' }, '—'), p.options.map((o) => h('option', { value: o.id, selected: r.value === o.id }, o.name))); s.addEventListener('change', () => { r.value = s.value; save(); }); return s; }
    if (p.type === 'person') { const s = h('select', { class: 'select' }, h('option', { value: '' }, '—'), state.members.map((m) => h('option', { value: m.id, selected: r.value === m.id }, m.name))); s.addEventListener('change', () => { r.value = s.value; save(); }); return s; }
    if (['date', 'created_time', 'last_edited_time'].includes(p.type)) {
      const rel = h('select', { class: 'select', style: { width: '110px' } }, [['', 'Fecha exacta'], ['today', 'Hoy'], ['tomorrow', 'Mañana'], ['yesterday', 'Ayer']].map(([v, l]) => h('option', { value: v, selected: r.value === v }, l)));
      const d = h('input', { class: 'input', type: 'date', value: ['today', 'tomorrow', 'yesterday'].includes(r.value) ? '' : r.value || '' });
      d.style.display = ['today', 'tomorrow', 'yesterday'].includes(r.value) ? 'none' : '';
      rel.addEventListener('change', () => { r.value = rel.value || d.value; d.style.display = rel.value ? 'none' : ''; save(); });
      d.addEventListener('change', () => { r.value = d.value; save(); });
      return h('span', { class: 'row' }, rel, d);
    }
    const i = h('input', { class: 'input', value: r.value == null ? '' : r.value, type: p.type === 'number' ? 'number' : 'text', placeholder: 'Valor' });
    i.addEventListener('input', () => { r.value = i.value; save(); });
    return i;
  };
  const drawRules = (target, list, nested) => {
    target.innerHTML = '';
    list.rules.forEach((r, i) => {
      const line = h('div', { class: 'row', style: { marginBottom: '6px', flexWrap: 'wrap' } });
      if (i === 0) line.append(h('span', { class: 'small muted', style: { width: '56px' } }, 'Donde'));
      else if (i === 1) { const opSel = h('select', { class: 'select', style: { width: '56px', padding: '4px' } }, h('option', { value: 'and', selected: list.op !== 'or' }, 'Y'), h('option', { value: 'or', selected: list.op === 'or' }, 'O')); opSel.addEventListener('change', () => { list.op = opSel.value; save(); drawRules(target, list, nested); }); line.append(opSel); }
      else line.append(h('span', { class: 'small muted', style: { width: '56px' } }, list.op === 'or' ? 'O' : 'Y'));
      if (r.rules) {
        const inner = h('div', { style: { flex: '1', border: '1px solid var(--border)', borderRadius: '6px', padding: '6px' } });
        drawRules(inner, r, true);
        line.append(inner, h('button', { class: 'icon-btn', onclick: () => { list.rules.splice(i, 1); save(); drawRules(target, list, nested); } }, 'i:close'));
        target.append(line); return;
      }
      const p = r.prop === 'title' ? ctx.schema.props.title : ctx.schema.props[r.prop];
      const propSel = h('select', { class: 'select', style: { width: '150px' } }, props.map((x) => h('option', { value: x.id, selected: x.id === r.prop }, x.name)));
      propSel.addEventListener('change', () => { r.prop = propSel.value; const np = r.prop === 'title' ? ctx.schema.props.title : ctx.schema.props[r.prop]; r.cond = condsFor(np)[0][0]; r.value = ''; save(); drawRules(target, list, nested); });
      const condSel = h('select', { class: 'select', style: { width: '150px' } }, condsFor(p || { type: 'text' }).map(([v, l]) => h('option', { value: v, selected: v === r.cond }, l)));
      condSel.addEventListener('change', () => { r.cond = condSel.value; save(); drawRules(target, list, nested); });
      line.append(propSel, condSel, h('span', { class: 'grow', style: { minWidth: '120px' } }, valueInput(r, p || { type: 'text' })), h('button', { class: 'icon-btn', onclick: () => { list.rules.splice(i, 1); save(); drawRules(target, list, nested); } }, 'i:close'));
      target.append(line);
    });
    const addRule = h('button', { class: 'btn sm ghost', onclick: () => { const p0 = props[1] || props[0]; list.rules.push({ prop: p0.id, cond: condsFor(p0)[0][0], value: '' }); save(); drawRules(target, list, nested); } }, '+ Añadir filtro');
    target.append(h('div', { class: 'row' }, addRule, !nested ? h('button', { class: 'btn sm ghost', onclick: () => { list.rules.push({ op: 'and', rules: [] }); save(); drawRules(target, list, nested); } }, '+ Grupo de filtros') : null));
  };
  drawRules(box, filter, false);
  if (!filter.rules.length) { const p0 = props[1] || props[0]; filter.rules.push({ prop: p0.id, cond: condsFor(p0)[0][0], value: '' }); drawRules(box, filter, false); }
  popover(anchor, box, { wide: true, align: 'right' });
}
function sortMenu(anchor, ctx, view, draw) {
  const cfg = cfgOf(view);
  const sorts = (cfg.sorts || []).map((s) => Object.assign({}, s));
  const box = h('div', { style: { width: '380px' } });
  const props = [ctx.schema.props.title, ...propList(ctx, (p) => p.id !== 'title')];
  const save = () => saveView(ctx, view, { config: Object.assign({}, cfg, { sorts: sorts.slice() }) }, draw);
  const redraw = () => {
    box.innerHTML = '';
    sorts.forEach((s, i) => {
      const ps = h('select', { class: 'select' }, props.map((p) => h('option', { value: p.id, selected: p.id === s.prop }, p.name)));
      const ds = h('select', { class: 'select', style: { width: '130px' } }, h('option', { value: 'asc', selected: s.dir !== 'desc' }, 'Ascendente'), h('option', { value: 'desc', selected: s.dir === 'desc' }, 'Descendente'));
      ps.addEventListener('change', () => { s.prop = ps.value; save(); }); ds.addEventListener('change', () => { s.dir = ds.value; save(); });
      box.append(h('div', { class: 'row', style: { marginBottom: '6px' } }, ps, ds, h('button', { class: 'icon-btn', onclick: () => { sorts.splice(i, 1); save(); redraw(); } }, 'i:close')));
    });
    box.append(h('button', { class: 'btn sm ghost', onclick: () => { sorts.push({ prop: 'title', dir: 'asc' }); save(); redraw(); } }, '+ Añadir orden'));
  };
  redraw();
  popover(anchor, box, { align: 'right' });
}
function groupMenu(anchor, ctx, view, draw) {
  const cfg = cfgOf(view);
  const props = propList(ctx, (p) => ['select', 'multi_select', 'status', 'checkbox', 'person', 'date', 'created_time', 'text', 'sprint', 'relation', 'created_by'].includes(p.type));
  menu(anchor, [{ title: 'Agrupar por' }, view.type !== 'board' ? { label: 'Ninguno', checked: !cfg.group_by, onClick: () => saveView(ctx, view, { config: Object.assign({}, cfg, { group_by: null }) }, draw) } : null,
    ...props.map((p) => ({ label: p.name, icon: TYPE_ICON[p.type], checked: cfg.group_by === p.id, onClick: () => saveView(ctx, view, { config: Object.assign({}, cfg, { group_by: p.id }) }, draw) })),
    { sep: true }, { label: 'Ocultar grupos vacíos', checked: !!cfg.hide_empty_groups, onClick: () => saveView(ctx, view, { config: Object.assign({}, cfg, { hide_empty_groups: !cfg.hide_empty_groups }) }, draw) }]);
}
function viewMenu(anchor, ctx, view, draw, st) {
  const cfg = cfgOf(view);
  const items = [
    { el: (() => { const i = h('input', { class: 'input', value: view.name }); i.addEventListener('change', () => saveView(ctx, view, { name: i.value || view.name }, draw)); return h('div', { style: { padding: '4px' } }, i); })() },
    { label: 'Tipo de vista', icon: VIEW_ICON[view.type], right: VIEW_TYPES.find((v) => v[0] === view.type)[1], children: () => VIEW_TYPES.map(([t, l, i]) => ({ label: l, icon: i, checked: view.type === t, onClick: () => saveView(ctx, view, { type: t, config: Object.assign({}, cfg, defaultCfg(ctx, t, cfg)) }, draw) })) },
    { label: 'Propiedades visibles', icon: 'i:eye', onClick: () => propsVisibility(anchor, ctx, view, draw) },
    ...viewSpecificItems(ctx, view, draw),
    { label: 'Compartir vista (solo lectura)', icon: 'i:globe', onClick: () => shareView(ctx, view) },
    { label: 'Duplicar vista', icon: 'i:copy', onClick: async () => { const v = await A.post(`/databases/${ctx.dbId}/views`, { name: view.name + ' (copia)', type: view.type, config: cfg }).catch(errToast); if (v) { ctx.views.push(v); st.viewId = v.id; draw(); } } },
    { label: 'Eliminar vista', icon: 'i:trash', danger: true, onClick: async () => { if (ctx.views.length <= 1) return toast('Debe quedar al menos una vista', 'err'); if (!await confirmBox('¿Eliminar la vista «' + view.name + '»?', { danger: true, ok: 'Eliminar' })) return; await A.del('/views/' + view.id).catch(errToast); ctx.views = ctx.views.filter((v) => v.id !== view.id); st.viewId = ctx.views[0].id; draw(); } },
  ];
  menu(anchor, items);
}
function viewSpecificItems(ctx, view, draw) {
  const cfg = cfgOf(view);
  const set = (k, v) => saveView(ctx, view, { config: Object.assign({}, cfg, { [k]: v }) }, draw);
  const dateProps = propList(ctx, (p) => ['date', 'created_time', 'last_edited_time'].includes(p.type));
  const out = [];
  if (view.type === 'table') {
    out.push({ label: 'Ajustar texto', checked: !!cfg.wrap, onClick: () => set('wrap', !cfg.wrap) });
    if (propList(ctx, (p) => p.type === 'relation' && p.is_parent).length || propList(ctx, (p) => p.type === 'relation' && p.relation && p.relation.database_id === ctx.dbId).length) out.push({ label: 'Mostrar sub-elementos anidados', checked: !!cfg.subitems, onClick: () => set('subitems', !cfg.subitems) });
  }
  if (view.type === 'board' || view.type === 'gallery') {
    const cur = cardCoverMode(view);
    out.push({ title: 'Diseño de tarjetas' });
    out.push({ label: 'Vista previa de tarjeta', icon: 'i:image', right: cur === 'none' ? 'Ninguna' : cur === 'cover' ? 'Portada' : cur === 'content' ? 'Contenido' : ((ctx.schema.props[cur] || {}).name || ''), children: () => [{ label: 'Ninguna', checked: cur === 'none', onClick: () => set('card_cover', 'none') }, { label: 'Portada de la página', checked: cur === 'cover', onClick: () => set('card_cover', 'cover') }, { label: 'Contenido de la página', checked: cur === 'content', onClick: () => set('card_cover', 'content') }, ...propList(ctx, (p) => p.type === 'files').map((p) => ({ label: p.name, checked: cur === p.id, onClick: () => set('card_cover', p.id) }))] });
    out.push({ label: 'Tamaño de tarjeta', icon: 'i:resize', right: { small: 'Pequeña', medium: 'Mediana', large: 'Grande' }[cfg.card_size || 'medium'], children: () => [['small', 'Pequeña'], ['medium', 'Mediana'], ['large', 'Grande']].map(([k, l]) => ({ label: l, checked: (cfg.card_size || 'medium') === k, onClick: () => set('card_size', k) })) });
    out.push({ label: 'Ajustar imagen (sin recortar)', checked: !!cfg.card_fit, onClick: () => set('card_fit', !cfg.card_fit) });
    out.push({ label: 'Mostrar el título completo y propiedades', checked: !!cfg.wrap_props, onClick: () => set('wrap_props', !cfg.wrap_props) });
    if (view.type === 'board') out.push({ label: 'Colorear columnas', checked: !!cfg.color_columns, onClick: () => set('color_columns', !cfg.color_columns) });
  }
  if (['table', 'board', 'gallery', 'list', 'timeline', 'calendar'].includes(view.type)) {
    if (['board', 'gallery', 'list'].includes(view.type)) out.push({ label: 'Mostrar icono de página', checked: cfg.show_icon !== false, onClick: () => set('show_icon', cfg.show_icon === false) });
    const mode = openMode(view);
    out.push({ label: 'Abrir páginas en', icon: 'i:external', right: { side: 'Vista lateral', center: 'Vista central', full: 'Página completa' }[mode], children: () => [['side', 'Vista lateral', 'A la derecha, sin salir de la base de datos'], ['center', 'Vista central', 'Ventana en el centro'], ['full', 'Página completa', 'Abre la página entera']].map(([k, l, hint]) => ({ label: l, sub: hint, checked: mode === k, onClick: () => set('open_in', k) })) });
  }
  if (view.type === 'board') out.push({ label: 'Agrupar por', icon: 'i:board', children: () => propList(ctx, (p) => ['select', 'multi_select', 'status', 'checkbox', 'person', 'sprint'].includes(p.type)).map((p) => ({ label: p.name, checked: cfg.group_by === p.id, onClick: () => set('group_by', p.id) })) });
  if (view.type === 'calendar' || view.type === 'timeline') {
    out.push({ label: 'Propiedad de fecha', icon: 'i:calendar', children: () => dateProps.map((p) => ({ label: p.name, checked: cfg.date_prop === p.id, onClick: () => set('date_prop', p.id) })) });
    if (view.type === 'calendar') out.push({ label: 'Mostrar como', icon: 'i:calendar', children: () => [['month', 'Mes'], ['week', 'Semana']].map(([k, l]) => ({ label: l, checked: (cfg.mode || 'month') === k, onClick: () => set('mode', k) })) });
    if (view.type === 'timeline') {
      out.push({ label: 'Escala', icon: 'i:arrows-h', children: () => [['hour', 'Horas'], ['day', 'Días'], ['week', 'Semanas'], ['month', 'Meses'], ['quarter', 'Trimestres'], ['year', 'Años']].map(([k, l]) => ({ label: l, checked: (cfg.scale || 'week') === k, onClick: () => set('scale', k) })) });
      out.push({ label: 'Mostrar dependencias', checked: cfg.deps !== false, onClick: () => set('deps', cfg.deps === false) });
      const colorBy = propList(ctx, (p) => ['select', 'status'].includes(p.type));
      if (colorBy.length) out.push({ label: 'Color de barras por', icon: 'i:palette', children: () => [{ label: 'Ninguno', onClick: () => set('color_by', null) }, ...colorBy.map((p) => ({ label: p.name, checked: cfg.color_by === p.id, onClick: () => set('color_by', p.id) }))] });
    }
  }
  if (view.type === 'chart') out.push({ label: 'Configurar gráfico', icon: 'i:chart', onClick: () => chartConfig(ctx, view, draw) });
  return out;
}
function defaultCfg(ctx, type, cfg) {
  const first = (types) => (propList(ctx, (p) => types.includes(p.type))[0] || {}).id;
  if (type === 'board' && !cfg.group_by) return { group_by: first(['status', 'select', 'multi_select', 'checkbox', 'person']) || null };
  if ((type === 'calendar' || type === 'timeline') && !cfg.date_prop) return { date_prop: first(['date', 'created_time']) || null };
  if (type === 'chart' && !cfg.x) return { chart: 'bar', x: first(['status', 'select', 'multi_select', 'checkbox', 'person', 'date']) || 'title', agg: 'count' };
  if (type === 'form' && !cfg.fields) return { fields: ctx.schema.order.filter((id) => !['formula', 'rollup', 'created_time', 'created_by', 'last_edited_time', 'last_edited_by', 'unique_id', 'relation', 'ai'].includes(ctx.schema.props[id].type)), title: ctx.info.database.title };
  return {};
}
function addViewMenu(anchor, ctx, st, draw, opts) {
  menu(anchor, VIEW_TYPES.map(([t, l, i]) => ({ label: l, icon: i, onClick: async () => {
    const cfg = Object.assign({ visible: ctx.schema.order.slice(0, 6) }, defaultCfg(ctx, t, {}));
    if (opts.linked && opts.editor) cfg.linked_from = opts.editor.page.id;
    const v = await A.post(`/databases/${ctx.dbId}/views`, { name: l, type: t, config: cfg }).catch(errToast);
    if (v) { ctx.views.push(v); st.viewId = v.id; draw(); }
  } })));
}
function propsVisibility(anchor, ctx, view, draw) {
  const cfg = cfgOf(view);
  const visible = new Set(cfg.visible && cfg.visible.length ? cfg.visible : ctx.schema.order);
  visible.add('title');
  const box = h('div', { style: { width: '300px' } });
  const save = () => saveView(ctx, view, { config: Object.assign({}, cfg, { visible: ctx.schema.order.filter((id) => visible.has(id)) }) }, draw);
  const redraw = () => {
    box.innerHTML = '';
    box.append(h('div', { class: 'row', style: { justifyContent: 'space-between' } }, h('span', { class: 'menu-title' }, 'Propiedades'), h('button', { class: 'btn sm ghost', onclick: () => { ctx.schema.order.forEach((x) => visible.add(x)); save(); redraw(); } }, 'Mostrar todas')));
    ctx.schema.order.forEach((id, idx) => {
      const p = ctx.schema.props[id]; if (!p) return;
      const cb = h('input', { type: 'checkbox', checked: visible.has(id), disabled: id === 'title' && view.type === 'table' });
      cb.addEventListener('change', () => { if (cb.checked) visible.add(id); else visible.delete(id); save(); });
      const row = h('div', { class: 'menu-item', draggable: ctx.canEdit ? 'true' : 'false' }, h('span', { class: 'faint', style: { cursor: 'grab' } }, 'i:grip'), propLabel(p), h('span', { class: 'grow' }), cb);
      row.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', String(idx)));
      row.addEventListener('dragover', (e) => e.preventDefault());
      row.addEventListener('drop', async (e) => { e.preventDefault(); const from = +e.dataTransfer.getData('text/plain'); const order = ctx.schema.order.slice(); const [m] = order.splice(from, 1); order.splice(idx, 0, m); ctx.schema.order = order; redraw(); await A.patch(`/databases/${ctx.dbId}/schema`, { order }).catch(errToast); save(); });
      box.append(row);
    });
  };
  redraw();
  popover(anchor, box, { align: 'right' });
}
function dbMenu(anchor, ctx, view, draw, opts) {
  const items = [
    ctx.canEdit ? { label: 'Propiedades', icon: 'i:menu', onClick: () => propsVisibility(anchor, ctx, view, draw) } : null,
    ctx.canEdit ? { label: 'Nueva propiedad', icon: 'i:plus', onClick: () => addPropMenu(anchor, ctx) } : null,
    ctx.canEdit ? { label: 'Plantillas', icon: 'i:clipboard', onClick: () => templatesModal(ctx) } : null,
    ctx.canEdit ? { label: 'Automatizaciones', icon: 'i:zap', onClick: () => automationsModal(ctx) } : null,
    ctx.canEdit ? { label: 'Sprints', icon: 'i:flag', onClick: () => sprintsModal(ctx, draw) } : null,
    ctx.canEdit ? { label: 'Formulario', icon: 'i:pen', onClick: async () => { let f = ctx.views.find((v) => v.type === 'form'); if (!f) { f = await A.post(`/databases/${ctx.dbId}/views`, { name: 'Formulario', type: 'form', config: defaultCfg(ctx, 'form', {}) }); ctx.views.push(f); } draw(); } } : null,
    { label: 'Importar CSV en esta BD', icon: 'i:upload', onClick: () => importCsvInto(ctx) },
    { label: 'Exportar CSV', icon: 'i:download', onClick: () => { location.href = `/api/pages/${ctx.dbId}/export?format=csv`; } },
    ctx.canEdit ? { label: 'Importar calendario (ICS / Google)', icon: 'i:calendar', onClick: () => icsImport(ctx) } : null,
    { label: 'Copiar enlace', icon: 'i:link', onClick: () => copyText(location.origin + '/p/' + ctx.dbId) },
    !opts.full ? { label: 'Abrir como página', icon: 'i:external', onClick: () => go('/p/' + ctx.dbId) } : null,
  ];
  menu(anchor, items, { align: 'right' });
}
async function importCsvInto(ctx) {
  pickFile('.csv,text/csv', async (f) => {
    const text = await f.text();
    const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
    const parse = (l) => { const out = []; let cur = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (q) { if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; } else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; };
    const head = parse(lines[0]);
    const byName = {}; Object.values(ctx.schema.props).forEach((p) => { byName[p.name.toLowerCase()] = p; });
    let n = 0;
    for (const l of lines.slice(1)) {
      const cells = parse(l); const props = {}; let title = '';
      head.forEach((hname, i) => {
        const p = byName[hname.toLowerCase()]; const v = cells[i]; if (!p || v == null || v === '') return;
        if (p.type === 'title') title = v;
        else if (p.type === 'number') props[p.id] = parseFloat(v.replace(',', '.'));
        else if (p.type === 'checkbox') props[p.id] = /^(true|sí|si|yes|x|1)$/i.test(v);
        else if (p.type === 'date') props[p.id] = { start: v.slice(0, 10) };
        else if (['select', 'status'].includes(p.type)) props[p.id] = v;
        else if (p.type === 'multi_select') props[p.id] = v.split(',').map((s) => s.trim());
        else if (['text', 'url', 'email', 'phone'].includes(p.type)) props[p.id] = v;
      });
      await A.post('/pages', { database_id: ctx.dbId, title, props }).catch(() => null); n++;
    }
    toast(n + ' filas importadas (las opciones nuevas de selección deben existir en la propiedad)'); ctx.refreshRows();
  });
}
async function icsImport(ctx) {
  const url = h('input', { class: 'input', placeholder: 'URL .ics o webcal:// (p. ej. dirección secreta iCal de Google Calendar)' });
  const dateProps = propList(ctx, (p) => p.type === 'date');
  if (!dateProps.length) return toast('Añade primero una propiedad de fecha', 'err');
  const sel = h('select', { class: 'select' }, dateProps.map((p) => h('option', { value: p.id }, p.name)));
  const file = h('input', { type: 'file', accept: '.ics,text/calendar' });
  modal('Importar calendario', h('div', null, h('p', { class: 'small muted' }, 'Importa eventos de Google Calendar, Outlook o Apple. En Google Calendar: Configuración → tu calendario → «Dirección secreta en formato iCal».'), h('label', { class: 'field' }, h('span', null, 'URL'), url), h('label', { class: 'field' }, h('span', null, 'o archivo .ics'), file), h('label', { class: 'field' }, h('span', null, 'Guardar fecha en'), sel)), { actions: [{ label: 'Cancelar' }, { label: 'Importar', primary: true, onClick: async () => {
    const text = file.files[0] ? await file.files[0].text() : null;
    const r = await A.post('/calendar/import-ics', { database_id: ctx.dbId, url: text ? null : url.value, text, date_prop: sel.value }).catch((e) => { errToast(e); return null; });
    if (r) { toast(`${r.created} eventos importados de ${r.found}`); ctx.refreshRows(); }
  } }] });
}
async function shareView(ctx, view) {
  const body = h('div');
  const drawB = () => {
    body.innerHTML = '';
    if (view.share_token) {
      const url = location.origin + (view.type === 'form' ? '/form/' : '/v/') + view.share_token;
      body.append(h('p', { class: 'small muted' }, view.type === 'form' ? 'Cualquiera con el enlace puede responder (si el formulario es público) o los miembros con acceso.' : 'Cualquiera con el enlace verá esta vista en solo lectura, con sus filtros y propiedades visibles. No da acceso al resto de la base de datos.'),
        h('div', { class: 'row' }, h('input', { class: 'input', value: url, readonly: true }), h('button', { class: 'btn', onclick: () => copyText(url) }, 'Copiar')),
        h('div', { class: 'row', style: { marginTop: '10px' } }, h('a', { class: 'btn', href: url, target: '_blank' }, 'Abrir'), h('button', { class: 'btn danger', onclick: async () => { const v = await A.post(`/views/${view.id}/share`, { on: false }).catch(errToast); if (v) { view.share_token = null; drawB(); } } }, 'Dejar de compartir')));
    } else body.append(h('p', { class: 'small muted' }, 'Genera un enlace público de solo lectura para esta vista filtrada.'), h('button', { class: 'btn primary', onclick: async () => { const v = await A.post(`/views/${view.id}/share`, { on: true }).catch(errToast); if (v) { view.share_token = v.share_token; drawB(); } } }, 'Crear enlace'));
  };
  drawB();
  modal('Compartir vista «' + view.name + '»', body, { actions: [{ label: 'Cerrar' }] });
}

// ───────── Cabecera de columna / propiedades ─────────
export function addPropMenu(anchor, ctx, after) {
  menu(anchor, PROP_TYPES.map(([t, l, i]) => ({ label: l, icon: i, onClick: () => createProp(ctx, t, l, anchor) })), { search: 'Tipo de propiedad…' });
}
async function createProp(ctx, type, label, anchor) {
  if (type === 'relation') return relationSetup(ctx);
  if (type === 'rollup') { const rel = propList(ctx, (p) => p.type === 'relation'); if (!rel.length) return toast('Crea primero una propiedad de relación', 'err'); }
  const p = await A.post(`/databases/${ctx.dbId}/props`, { name: label, type }).catch(errToast);
  if (!p) return;
  ctx.schema.props[p.id] = p; ctx.schema.order.push(p.id);
  ctx.views.forEach((v) => { if (v.config && v.config.visible && !v.config.visible.includes(p.id)) { v.config.visible.push(p.id); A.patch('/views/' + v.id, { config: v.config }).catch(() => {}); } });
  await ctx.refreshAll();
  if (['formula', 'rollup', 'ai'].includes(type)) propSettings(ctx, ctx.schema.props[p.id]);
}
function relationSetup(ctx) {
  const dbs = state.tree.filter((p) => p.is_database);
  const sel = h('select', { class: 'select' }, dbs.map((d) => h('option', { value: d.id, selected: d.id === ctx.dbId }, (d.id === ctx.dbId ? '(Esta BD) ' : '') + (d.title || 'Sin título'))));
  const name = h('input', { class: 'input', value: 'Relación' });
  const two = h('input', { type: 'checkbox', checked: true });
  const mirror = h('input', { class: 'input', value: ctx.info.database.title || 'Relacionado' });
  const parent = h('input', { type: 'checkbox' });
  const blocking = h('input', { type: 'checkbox' });
  const upd = () => { const self = sel.value === ctx.dbId; two.disabled = self; parent.disabled = blocking.disabled = !self; };
  sel.addEventListener('change', upd); upd();
  modal('Nueva relación', h('div', null,
    h('label', { class: 'field' }, h('span', null, 'Relacionar con'), sel), h('label', { class: 'field' }, h('span', null, 'Nombre'), name),
    h('label', { class: 'row small', style: { margin: '8px 0' } }, two, 'Bidireccional (crea la propiedad espejo en la otra BD)'), h('label', { class: 'field' }, h('span', null, 'Nombre en la otra BD'), mirror),
    h('div', { class: 'menu-title' }, 'Relación con la misma BD'),
    h('label', { class: 'row small' }, parent, 'Usar como «elemento padre» (sub-elementos)'), h('label', { class: 'row small' }, blocking, 'Usar como dependencia «bloqueado por» (cronograma)')),
  { actions: [{ label: 'Cancelar' }, { label: 'Crear', primary: true, onClick: async () => {
    const p = await A.post(`/databases/${ctx.dbId}/props`, { name: name.value || 'Relación', type: 'relation', relation: { database_id: sel.value }, two_way: two.checked && sel.value !== ctx.dbId, mirror_name: mirror.value, is_parent: parent.checked && sel.value === ctx.dbId, is_blocking: blocking.checked && sel.value === ctx.dbId }).catch(errToast);
    if (p) { ctx.views.forEach((v) => { if (v.config && v.config.visible) { v.config.visible.push(p.id); A.patch('/views/' + v.id, { config: v.config }).catch(() => {}); } }); ctx.refreshAll(); }
  } }] });
}
export function propHeaderMenu(anchor, ctx, prop, view, draw) {
  const cfg = view ? cfgOf(view) : {};
  const items = [
    { el: (() => { const i = h('input', { class: 'input', value: prop.name, disabled: !ctx.canEdit }); i.addEventListener('change', async () => { const p = await A.patch(`/databases/${ctx.dbId}/props/${prop.id}`, { name: i.value || prop.name }).catch(errToast); if (p) { ctx.schema.props[prop.id] = p; draw(); } }); return h('div', { style: { padding: '4px' } }, i); })() },
    ctx.canEdit && prop.type !== 'title' ? { label: 'Tipo', icon: TYPE_ICON[prop.type], right: (PROP_TYPES.find((t) => t[0] === prop.type) || [])[1], children: () => PROP_TYPES.filter(([t]) => !['relation'].includes(t)).map(([t, l, i]) => ({ label: l, icon: i, checked: prop.type === t, onClick: async () => { if (!await confirmBox(`¿Cambiar «${prop.name}» a ${l}? Se intentará convertir los valores existentes.`)) return; await A.patch(`/databases/${ctx.dbId}/props/${prop.id}`, { type: t }).catch(errToast); ctx.refreshAll(); } })) } : null,
    ctx.canEdit && ['select', 'multi_select', 'status', 'number', 'formula', 'rollup', 'relation', 'ai', 'unique_id', 'date'].includes(prop.type) ? { label: 'Editar propiedad', icon: 'i:settings', onClick: () => propSettings(ctx, prop) } : null,
    ctx.canEdit && prop.type === 'ai' ? { label: 'Rellenar con IA ahora', icon: 'i:sparkles', onClick: () => runAutofill(ctx, prop) } : null,
    view ? { label: 'Orden ascendente', icon: 'i:arrow-up', onClick: () => saveView(ctx, view, { config: Object.assign({}, cfg, { sorts: [{ prop: prop.id, dir: 'asc' }] }) }, draw) } : null,
    view ? { label: 'Orden descendente', icon: 'i:arrow-down', onClick: () => saveView(ctx, view, { config: Object.assign({}, cfg, { sorts: [{ prop: prop.id, dir: 'desc' }] }) }, draw) } : null,
    view ? { label: 'Filtrar', icon: 'i:filter', onClick: () => { const f = cfg.filter || { op: 'and', rules: [] }; f.rules.push({ prop: prop.id, cond: condsFor(prop)[0][0], value: '' }); saveView(ctx, view, { config: Object.assign({}, cfg, { filter: f }) }, draw); setTimeout(() => { const b = $$('.db-tools .btn')[0]; b && filterMenu(b, ctx, view, draw); }, 50); } } : null,
    view && prop.type !== 'title' ? { label: 'Ocultar en esta vista', icon: 'i:eye', onClick: () => { const vis = (cfg.visible && cfg.visible.length ? cfg.visible : ctx.schema.order).filter((x) => x !== prop.id); saveView(ctx, view, { config: Object.assign({}, cfg, { visible: vis }) }, draw); } } : null,
    ctx.canEdit && prop.type !== 'title' ? { label: 'Duplicar propiedad', icon: 'i:copy', onClick: async () => { const copy = Object.assign({}, prop, { id: undefined, name: prop.name + ' (copia)' }); if (copy.type === 'relation') return toast('Duplica relaciones creando una nueva'); await A.post(`/databases/${ctx.dbId}/props`, copy).catch(errToast); ctx.refreshAll(); } } : null,
    ctx.canEdit && prop.type !== 'title' ? { label: 'Eliminar propiedad', icon: 'i:trash', danger: true, onClick: async () => { if (!await confirmBox(`¿Eliminar la propiedad «${prop.name}» y sus valores?`, { danger: true, ok: 'Eliminar' })) return; await A.del(`/databases/${ctx.dbId}/props/${prop.id}`).catch(errToast); ctx.refreshAll(); } } : null,
  ];
  menu(anchor, items);
}
async function runAutofill(ctx, prop, rowIds) {
  toast('Rellenando con IA…');
  try {
    const r = await A.post(`/databases/${ctx.dbId}/props/${prop.id}/autofill`, rowIds ? { row_ids: rowIds } : {});
    toast(`IA: ${r.done}/${r.total} filas${r.provider === 'local' ? ' (modo local)' : ''}${r.errors.length ? ' · errores: ' + r.errors.length : ''}`);
    ctx.refreshRows();
  } catch (e) { errToast(e); }
}
const FN_HELP = ['prop("Nombre")', 'if(c, a, b)', 'ifs(c1, a, c2, b, otro)', 'let(x, valor, expr)', 'lets(a, 1, b, 2, a + b)', 'map(lista, current)', 'filter(lista, current > 1)', 'find', 'some', 'every', 'count', 'sum', 'mean', 'median', 'min', 'max', 'round(n, 2)', 'abs', 'floor', 'ceil', 'sqrt', 'pow', 'concat', 'join(lista, ", ")', 'length', 'contains', 'test(t, "regex")', 'replace', 'replaceAll', 'lower', 'upper', 'slice', 'split', 'format', 'toNumber', 'empty', 'now()', 'today()', 'dateAdd(f, 1, "days")', 'dateSubtract', 'dateBetween(a, b, "days")', 'dateStart', 'dateEnd', 'formatDate(f, "D MMM YYYY")', 'year', 'month', 'week', 'day', 'parseDate', 'first', 'last', 'at', 'sort', 'reverse', 'unique', 'flat', 'includes', 'style(t, "b", "red")', 'link(texto, url)', 'name', 'email', 'id()'];
export function propSettings(ctx, prop) {
  const p = JSON.parse(JSON.stringify(prop));
  const body = h('div');
  const name = h('input', { class: 'input', value: p.name }); name.addEventListener('input', () => { p.name = name.value; });
  body.append(h('label', { class: 'field' }, h('span', null, 'Nombre'), name));
  if (p.type === 'number' || p.type === 'formula' || p.type === 'rollup') {
    const f = h('select', { class: 'select' }, h('option', { value: '' }, 'Automático'), NUM_FORMATS.map(([k, l]) => h('option', { value: k, selected: p.format === k }, l)));
    f.addEventListener('change', () => { p.format = f.value || null; });
    body.append(h('label', { class: 'field' }, h('span', null, 'Formato numérico'), f));
  }
  if (p.type === 'unique_id') { const px = h('input', { class: 'input', value: p.prefix || '', placeholder: 'p. ej. TAR' }); px.addEventListener('input', () => { p.prefix = px.value.toUpperCase(); }); body.append(h('label', { class: 'field' }, h('span', null, 'Prefijo'), px)); }
  if (['select', 'multi_select', 'status'].includes(p.type)) {
    const list = h('div');
    const drawOpts = () => {
      list.innerHTML = '';
      p.options.forEach((o, i) => {
        const n = h('input', { class: 'input', value: o.name }); n.addEventListener('input', () => { o.name = n.value; });
        const col = h('select', { class: 'select', style: { width: '120px' } }, COLORS.slice(1).map((c) => h('option', { value: c, selected: o.color === c }, COLOR_NAMES[c]))); col.addEventListener('change', () => { o.color = col.value; drawOpts(); });
        const grp = p.type === 'status' ? h('select', { class: 'select', style: { width: '130px' } }, C().STATUS_GROUPS.map((g) => h('option', { value: g.id, selected: o.group === g.id }, g.name))) : null;
        if (grp) grp.addEventListener('change', () => { o.group = grp.value; });
        list.append(h('div', { class: 'row', style: { marginBottom: '4px' } }, h('span', { class: 'tag o-' + o.color }, ' '), n, col, grp, h('button', { class: 'icon-btn', onclick: () => { p.options.splice(i, 1); drawOpts(); } }, 'i:close')));
      });
      list.append(h('button', { class: 'btn sm', onclick: () => { p.options.push({ name: 'Opción ' + (p.options.length + 1), color: COLORS[1 + (p.options.length % 9)], group: 'todo' }); drawOpts(); } }, '+ Añadir opción'));
    };
    drawOpts(); body.append(h('div', { class: 'menu-title' }, 'Opciones'), list);
  }
  if (p.type === 'relation') {
    const target = state.tree.find((x) => x.id === p.relation.database_id);
    body.append(h('p', { class: 'small muted' }, 'Relacionada con: ', h('b', null, target ? target.title : 'BD'), p.relation.synced_prop ? ' · bidireccional' : ' · unidireccional'));
    const par = h('input', { type: 'checkbox', checked: !!p.is_parent }); par.addEventListener('change', () => { p.is_parent = par.checked; });
    const blk = h('input', { type: 'checkbox', checked: !!p.is_blocking }); blk.addEventListener('change', () => { p.is_blocking = blk.checked; });
    if (p.relation.database_id === ctx.dbId) body.append(h('label', { class: 'row small' }, par, 'Elemento padre (sub-elementos)'), h('label', { class: 'row small' }, blk, 'Dependencia «bloqueado por»'));
  }
  if (p.type === 'rollup') {
    p.rollup = p.rollup || {};
    const rels = propList(ctx, (x) => x.type === 'relation');
    const relSel = h('select', { class: 'select' }, h('option', { value: '' }, '—'), rels.map((r) => h('option', { value: r.id, selected: p.rollup.relation_prop === r.id }, r.name)));
    const tgtSel = h('select', { class: 'select' });
    const fnSel = h('select', { class: 'select' }, ROLLUP_FNS.map(([k, l]) => h('option', { value: k, selected: (p.rollup.fn || 'show_original') === k }, l)));
    const fillTargets = async () => {
      tgtSel.innerHTML = '';
      const rel = ctx.schema.props[relSel.value];
      if (!rel) return;
      const info = rel.relation.database_id === ctx.dbId ? ctx.info : await A.get('/databases/' + rel.relation.database_id).catch(() => null);
      if (!info) return;
      info.schema.order.forEach((id) => { const tp = info.schema.props[id]; if (tp) tgtSel.append(h('option', { value: id, selected: p.rollup.target_prop === id }, tp.name + ' (' + ((PROP_TYPES.find((t) => t[0] === tp.type) || [0, 'Título'])[1]) + ')')); });
      p.rollup.target_prop = tgtSel.value;
    };
    relSel.addEventListener('change', () => { p.rollup.relation_prop = relSel.value; fillTargets(); });
    tgtSel.addEventListener('change', () => { p.rollup.target_prop = tgtSel.value; });
    fnSel.addEventListener('change', () => { p.rollup.fn = fnSel.value; });
    fillTargets();
    body.append(h('label', { class: 'field' }, h('span', null, 'Relación'), relSel), h('label', { class: 'field' }, h('span', null, 'Propiedad'), tgtSel), h('label', { class: 'field' }, h('span', null, 'Calcular'), fnSel));
  }
  if (p.type === 'formula') {
    p.formula = p.formula || { expression: '' };
    const ta = h('textarea', { class: 'input', spellcheck: 'false', placeholder: 'if(prop("Estado") == "Completado", "✅", "⏳")' }); ta.value = p.formula.expression;
    const prev = h('div', { class: 'formula-preview' }, '—');
    const preview = debounce(async () => { p.formula.expression = ta.value; const r = await A.post(`/databases/${ctx.dbId}/formula-preview`, { expression: ta.value }).catch(() => null); prev.innerHTML = ''; if (r) prev.append(h('span', { class: 'small faint' }, 'Vista previa con «' + (r.row.title || 'Sin título') + '»: '), styledEl(r.result) || h('span', { class: 'faint' }, 'vacío')); }, 300);
    ta.addEventListener('input', preview); preview();
    const propsList = h('div', { class: 'wrap-row', style: { margin: '6px 0' } }, propList(ctx, (x) => x.id !== p.id).map((x) => h('button', { class: 'btn sm', onclick: () => { ta.setRangeText(`prop("${x.name}")`, ta.selectionStart, ta.selectionEnd, 'end'); ta.focus(); preview(); } }, x.name)));
    const fns = h('div', { class: 'fn-list' }, FN_HELP.map((f) => h('code', { onclick: () => { ta.setRangeText(f.includes('(') ? f : f + '()', ta.selectionStart, ta.selectionEnd, 'end'); ta.focus(); preview(); } }, f)));
    body.append(h('div', { class: 'formula-editor' }, h('div', { class: 'menu-title' }, 'Expresión'), ta, prev, h('div', { class: 'menu-title' }, 'Propiedades'), propsList, h('div', { class: 'menu-title' }, 'Funciones (también como métodos: prop("X").length())'), fns));
  }
  if (p.type === 'ai') {
    p.ai = p.ai || { mode: 'summary', instruction: '' };
    const mode = h('select', { class: 'select' }, [['summary', 'Resumen del contenido'], ['extract', 'Extraer información'], ['classify', 'Clasificar (usa las opciones)'], ['custom', 'Instrucción personalizada']].map(([k, l]) => h('option', { value: k, selected: p.ai.mode === k }, l)));
    const ins = h('textarea', { class: 'input', rows: 3, placeholder: 'p. ej. «Extrae el email del cliente» o «¿Qué sentimiento transmite? Responde positivo/neutro/negativo»' }); ins.value = p.ai.instruction || '';
    mode.addEventListener('change', () => { p.ai.mode = mode.value; }); ins.addEventListener('input', () => { p.ai.instruction = ins.value; });
    body.append(h('label', { class: 'field' }, h('span', null, 'Qué debe hacer la IA'), mode), h('label', { class: 'field' }, h('span', null, 'Instrucción'), ins), h('p', { class: 'small muted' }, 'Proveedor actual: ' + state.ai.provider + (state.ai.provider === 'local' ? ' (heurísticas sin LLM)' : '')));
  }
  if (p.type === 'date') { const fmt = h('select', { class: 'select' }, [['', 'Predeterminado'], ['relative', 'Relativo']].map(([k, l]) => h('option', { value: k, selected: (p.date_format || '') === k }, l))); fmt.addEventListener('change', () => { p.date_format = fmt.value; }); body.append(h('label', { class: 'field' }, h('span', null, 'Formato'), fmt)); }
  modal('Propiedad: ' + prop.name, body, { size: p.type === 'formula' ? 'lg' : '', actions: [{ label: 'Cancelar' }, p.type === 'ai' ? { label: 'Guardar y rellenar', onClick: async () => { await save(); runAutofill(ctx, p); } } : null, { label: 'Guardar', primary: true, onClick: () => save() }].filter(Boolean) });
  async function save() {
    const patch = { name: p.name };
    ['options', 'format', 'rollup', 'formula', 'prefix', 'ai', 'is_parent', 'is_blocking', 'date_format'].forEach((k) => { if (p[k] !== undefined) patch[k] = p[k]; });
    const r = await A.patch(`/databases/${ctx.dbId}/props/${prop.id}`, patch).catch((e) => { errToast(e); return null; });
    if (r) await ctx.refreshAll();
  }
}

// ───────── Tabla ─────────
function renderTable(body, ctx, view, rows, st, draw) {
  const cfg = cfgOf(view);
  const visible = (cfg.visible && cfg.visible.length ? cfg.visible : ctx.schema.order).filter((id) => ctx.schema.props[id]);
  if (!visible.includes('title')) visible.unshift('title');
  const cols = visible.map((id) => ctx.schema.props[id]);
  const groups = cfg.group_by && ctx.schema.props[cfg.group_by] ? C().groupRows(rows, cfg.group_by, ctx.schema, ctx.computed, ctx.users) : [{ key: '__all', rows }];
  const parentProp = cfg.subitems ? propList(ctx, (p) => p.type === 'relation' && p.relation && p.relation.database_id === ctx.dbId && p.is_parent)[0] : null;
  const wrap = h('div', { class: 'dbtable-wrap' });
  groups.forEach((g) => {
    if (cfg.hide_empty_groups && !g.rows.length) return;
    if (g.key !== '__all') {
      const collapsed = st.collapsed.has(g.key);
      wrap.append(h('div', { class: 'group-head', onclick: () => { collapsed ? st.collapsed.delete(g.key) : st.collapsed.add(g.key); draw(); } }, h('span', { class: 'faint' }, collapsed ? 'i:chevron-right' : 'i:chevron-down'), g.color && g.color !== 'default' ? h('span', { class: 'tag o-' + g.color }, g.label) : h('b', null, g.label), h('span', { class: 'count' }, g.rows.length)));
      if (collapsed) return;
    }
    const table = h('table', { class: 'dbt' });
    const colgroup = h('colgroup', null, h('col', { style: { width: '32px' } }), cols.map((p) => h('col', { style: { width: ((cfg.widths || {})[p.id] || (p.type === 'title' ? 280 : 180)) + 'px' } })), h('col', { style: { width: '40px' } }));
    table.append(colgroup);
    const thead = h('thead'); const hr = h('tr');
    const allCb = h('input', { type: 'checkbox' }); allCb.addEventListener('change', () => { g.rows.forEach((r) => allCb.checked ? st.selected.add(r.id) : st.selected.delete(r.id)); draw(); });
    hr.append(h('th', { class: 'row-check' }, ctx.canEdit ? allCb : null));
    cols.forEach((p, ci) => {
      const th = h('th', null, h('div', { class: 'th-in' }, h('span', { class: 'prop-type-ico' }, TYPE_ICON[p.type] || '·'), h('span', { class: 'th-name' }, p.name)));
      th.firstChild.addEventListener('click', () => propHeaderMenu(th, ctx, p, view, draw));
      if (ctx.canEdit) {
        const rz = h('div', { class: 'col-resize' });
        rz.addEventListener('mousedown', (e) => {
          e.preventDefault(); e.stopPropagation();
          const colEl = colgroup.children[ci + 1]; const startX = e.clientX, startW = parseInt(colEl.style.width, 10);
          const mv = (ev) => { colEl.style.width = Math.max(60, startW + ev.clientX - startX) + 'px'; };
          const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); const widths = Object.assign({}, cfg.widths, { [p.id]: parseInt(colEl.style.width, 10) }); saveView(ctx, view, { config: Object.assign({}, cfg, { widths }) }); };
          addEventListener('mousemove', mv); addEventListener('mouseup', up);
        });
        th.append(rz);
        th.draggable = true;
        th.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-col', p.id); });
        th.addEventListener('dragover', (e) => { if (Array.from(e.dataTransfer.types).includes('text/x-col')) e.preventDefault(); });
        th.addEventListener('drop', (e) => { const from = e.dataTransfer.getData('text/x-col'); if (!from || from === p.id) return; e.preventDefault(); const vis = visible.slice(); vis.splice(vis.indexOf(from), 1); vis.splice(vis.indexOf(p.id), 0, from); saveView(ctx, view, { config: Object.assign({}, cfg, { visible: vis }) }, draw); });
      }
      hr.append(th);
    });
    hr.append(h('th', { class: 'add-col', title: 'Añadir propiedad', onclick: (e) => ctx.canEdit && addPropMenu(e.currentTarget, ctx) }, ctx.canEdit ? '+' : ''));
    thead.append(hr); table.append(thead);
    const tbody = h('tbody');
    const byParent = new Map();
    let topRows = g.rows;
    if (parentProp) {
      const ids = new Set(g.rows.map((r) => r.id));
      g.rows.forEach((r) => { const par = ((r.props || {})[parentProp.id] || [])[0]; if (par && ids.has(par)) { if (!byParent.has(par)) byParent.set(par, []); byParent.get(par).push(r); } });
      topRows = g.rows.filter((r) => { const par = ((r.props || {})[parentProp.id] || [])[0]; return !(par && ids.has(par)); });
    }
    const addRowEl = (r, depth) => {
      const tr = h('tr', { dataset: { id: r.id } });
      const cb = h('input', { type: 'checkbox', checked: st.selected.has(r.id) }); cb.addEventListener('change', () => { cb.checked ? st.selected.add(r.id) : st.selected.delete(r.id); draw(); });
      tr.append(h('td', { class: 'row-check' }, ctx.canEdit ? cb : null));
      cols.forEach((p) => {
        const content = cellView(p, r, ctx);
        const cell = h('div', { class: 'cell' + (cfg.wrap ? ' wrap' : ' nowrap') + (p.type === 'number' || ((p.type === 'formula' || p.type === 'rollup') && ctx.computed[r.id] && ctx.computed[r.id][p.id] && ctx.computed[r.id][p.id].t === 'n') ? ' num' : '') });
        if (p.type === 'title') {
          const kids = byParent.get(r.id) || [];
          const tw = parentProp ? h('span', { class: 'subitem-tw' + (st.collapsed.has('sub:' + r.id) ? '' : ' open'), style: { visibility: kids.length ? 'visible' : 'hidden', marginLeft: depth * 18 + 'px' }, onclick: (e) => { e.stopPropagation(); st.collapsed.has('sub:' + r.id) ? st.collapsed.delete('sub:' + r.id) : st.collapsed.add('sub:' + r.id); draw(); } }, 'i:chevron-right') : null;
          cell.classList.add('title-cell');
          cell.append(tw || '', content || '', h('button', { class: 'btn sm open-btn', onclick: (e) => { e.stopPropagation(); openIn(view, r.id); } }, 'ABRIR'));
        } else if (content) cell.append(content);
        const td = h('td', null, cell);
        if (!['formula', 'rollup', 'created_time', 'created_by', 'last_edited_by', 'last_edited_time', 'unique_id', 'checkbox'].includes(p.type)) td.addEventListener('click', (e) => { if (e.target.closest('a,button,input')) return; editCell(td, p, r, ctx); });
        if (p.type === 'ai' && ctx.canEdit) td.addEventListener('contextmenu', (e) => { e.preventDefault(); runAutofill(ctx, p, [r.id]); });
        tr.append(td);
      });
      tr.append(h('td'));
      if (ctx.canEdit) {
        tr.draggable = true;
        tr.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-row', r.id); });
        tr.addEventListener('dragover', (e) => { if (Array.from(e.dataTransfer.types).includes('text/x-row') && !(cfg.sorts || []).length) { e.preventDefault(); tr.style.boxShadow = 'inset 0 2px 0 var(--accent)'; } });
        tr.addEventListener('dragleave', () => { tr.style.boxShadow = ''; });
        tr.addEventListener('drop', async (e) => { tr.style.boxShadow = ''; const id = e.dataTransfer.getData('text/x-row'); if (!id || id === r.id) return; e.preventDefault(); await A.post(`/databases/${ctx.dbId}/rows/${id}/move`, { before_id: r.id }).catch(errToast); ctx.refreshRows(); });
      }
      tbody.append(tr);
      if (parentProp && !st.collapsed.has('sub:' + r.id)) (byParent.get(r.id) || []).forEach((k) => addRowEl(k, depth + 1));
    };
    topRows.forEach((r) => addRowEl(r, 0));
    table.append(tbody);
    // Pie con cálculos
    const tfoot = h('tfoot'); const fr = h('tr'); fr.append(h('td'));
    cols.forEach((p) => {
      const fn = (cfg.aggregations || {})[p.id];
      const val = fn ? C().aggregate(fn, g.rows, p, ctx.computed) : '';
      const label = fn ? (AGGS.find((a) => a[0] === fn) || [0, fn])[1] : 'Calcular';
      const shown = fn && ['sum', 'average', 'median', 'min', 'max', 'range'].includes(fn) && p.type === 'number' && typeof val === 'number' ? fmtNumber(val, p.format) : val;
      const td = h('td', null, h('div', { class: 'calc' + (fn ? ' set' : '') }, label, fn ? h('b', null, String(shown)) : null));
      td.addEventListener('click', () => menu(td, AGGS.filter(([k]) => !['sum', 'average', 'median', 'min', 'max', 'range'].includes(k) || ['number', 'formula', 'rollup'].includes(p.type)).filter(([k]) => !['checked', 'percent_checked'].includes(k) || p.type === 'checkbox').map(([k, l]) => ({ label: l, checked: (fn || '') === k, onClick: () => saveView(ctx, view, { config: Object.assign({}, cfg, { aggregations: Object.assign({}, cfg.aggregations, { [p.id]: k || undefined }) }) }, draw) }))));
      fr.append(td);
    });
    fr.append(h('td')); tfoot.append(fr); table.append(tfoot);
    wrap.append(table);
    if (ctx.canEdit) wrap.append(h('div', { class: 'new-row', onclick: async () => { const extra = {}; if (g.key !== '__all' && g.key !== '__none') { const gp = ctx.schema.props[cfg.group_by]; if (gp.type === 'checkbox') extra[gp.id] = g.key === 'true'; else if (['multi_select', 'person', 'relation'].includes(gp.type)) extra[gp.id] = [g.key]; else extra[gp.id] = g.key; } const p = await newRowFromView(ctx, view, false, extra); if (p) setTimeout(() => { const td = $(`tr[data-id="${p.id}"] td:nth-child(2)`, body); if (td) editCell(td, ctx.schema.props.title, ctx.rows.find((x) => x.id === p.id) || { id: p.id, title: '', props: {} }, ctx); }, 350); } }, '+ Nueva'));
  });
  if (!rows.length && !ctx.canEdit) wrap.append(h('div', { class: 'faint small', style: { padding: '10px' } }, 'Sin resultados'));
  body.append(wrap);
  if (st.selected.size && ctx.canEdit) body.append(bulkBar(ctx, st, draw));
}
function bulkBar(ctx, st, draw) {
  const ids = [...st.selected];
  const editable = propList(ctx, (p) => ['select', 'status', 'multi_select', 'checkbox', 'person', 'date', 'number', 'text', 'sprint'].includes(p.type));
  return h('div', { class: 'bulk-bar' }, h('b', null, ids.length + ' seleccionadas'),
    h('button', { class: 'btn sm', onclick: (e) => menu(e.currentTarget, editable.map((p) => ({ label: p.name, icon: TYPE_ICON[p.type], onClick: () => {
      const fake = { id: '__bulk', title: '', props: {} };
      const fctx = Object.assign(Object.create(ctx), { setProp: async (_r, pid, val) => { await A.post(`/databases/${ctx.dbId}/rows/bulk`, { ids, props: { [pid]: val } }).catch(errToast); ctx.refreshRows(); } });
      editCell(e.target.closest('.bulk-bar'), p, fake, fctx);
    } }))) }, 'Editar propiedad'),
    h('button', { class: 'btn sm', onclick: async () => { await A.post(`/databases/${ctx.dbId}/rows/bulk`, { ids, action: 'duplicate' }).catch(errToast); st.selected.clear(); ctx.refreshRows(); } }, 'Duplicar'),
    h('button', { class: 'btn sm danger', onclick: async () => { if (!await confirmBox(`¿Mover ${ids.length} páginas a la papelera?`, { danger: true, ok: 'Eliminar' })) return; await A.post(`/databases/${ctx.dbId}/rows/bulk`, { ids, action: 'delete' }).catch(errToast); st.selected.clear(); ctx.refreshRows(); } }, 'Eliminar'),
    h('button', { class: 'icon-btn', onclick: () => { st.selected.clear(); draw(); } }, 'i:close'));
}

// ───────── Tablero ─────────
function cardProps(ctx, view, r, exclude) {
  const cfg = cfgOf(view);
  const vis = (cfg.visible || []).filter((id) => id !== 'title' && id !== exclude && ctx.schema.props[id]);
  return h('div', { class: 'card-props' }, vis.map((id) => { const el = cellView(ctx.schema.props[id], r, ctx); return el ? h('div', { class: 'row', style: { gap: '4px', flexWrap: 'wrap' } }, el) : null; }));
}
/** Vista previa de tarjeta: 'none' | 'cover' | 'content' | id de una propiedad de archivos. Galería: portada por defecto (como Notion) */
function cardCoverMode(view) {
  const c = cfgOf(view).card_cover;
  if (c == null) return view.type === 'gallery' ? 'cover' : 'none';
  return c;
}
function coverFor(ctx, view, r) {
  const mode = cardCoverMode(view);
  if (mode === 'none') return null;
  if (mode === 'cover') return r.cover || (view.type === 'gallery' && ctx.previews && ctx.previews[r.id] && ctx.previews[r.id].image) || null;
  if (mode === 'content') return (ctx.previews && ctx.previews[r.id] && ctx.previews[r.id].image) || null;
  const f = ((r.props || {})[mode] || []).find((x) => /\.(png|jpe?g|gif|webp|svg|avif)/i.test(decodeURIComponent(x.url || ''))); return f ? f.url : null;
}
/** Zona superior de la tarjeta: imagen, texto del contenido o icono */
function coverEl(ctx, view, r, gallery) {
  const cfg = cfgOf(view);
  const mode = cardCoverMode(view);
  const img = coverFor(ctx, view, r);
  if (img) return h('div', { class: 'card-cover' + (cfg.card_fit ? ' fit' : ''), style: { backgroundImage: /^(linear|radial)-gradient/.test(img) ? img : `url("${String(img).replace(/"/g, '%22')}")`, backgroundPosition: img === r.cover && r.cover_pos != null ? `center ${r.cover_pos}%` : '' } });
  if (mode === 'content' || (gallery && mode === 'cover')) {
    const t = ctx.previews && ctx.previews[r.id] && ctx.previews[r.id].text;
    if (t) return h('div', { class: 'card-cover card-text' }, t);
  }
  if (!gallery || mode === 'none') return null;
  return h('div', { class: 'card-cover card-empty' }, h('span', { html: iconHtml(r.icon || 'i:page') }));
}
const openMode = (view) => cfgOf(view).open_in || (['gallery', 'calendar'].includes(view.type) ? 'center' : 'side');
const openIn = (view, id) => openRow(id, openMode(view));
const titleWithIcon = (view, r) => [cfgOf(view).show_icon !== false && r.icon ? h('span', { class: 'card-icon', html: iconHtml(r.icon) }) : null, r.title || h('span', { class: 'faint' }, 'Sin título')];
function renderBoard(body, ctx, view, rows, st, draw) {
  const cfg = cfgOf(view);
  const gp = ctx.schema.props[cfg.group_by];
  if (!gp) { body.append(h('div', { class: 'placeholder-card', style: { marginTop: '10px' }, onclick: (e) => groupMenu(e.currentTarget, ctx, view, draw) }, 'Elige una propiedad para agrupar las tarjetas (Estado, Selección…)')); return; }
  const groups = C().groupRows(rows, gp.id, ctx.schema, ctx.computed, ctx.users);
  if (gp.type === 'sprint') { groups.length = 0; groups.push({ key: '__none', label: 'Sin sprint', rows: rows.filter((r) => !r.props[gp.id]) }); (ctx.sprints || []).filter((s) => s.status !== 'past').forEach((s) => groups.push({ key: s.id, label: s.name + (s.status === 'current' ? ' (actual)' : ''), rows: rows.filter((r) => r.props[gp.id] === s.id) })); }
  if (gp.type === 'person' && !groups.some((g) => g.key !== '__none')) state.members.forEach((m) => groups.push({ key: m.id, label: m.name, rows: [] }));
  const board = h('div', { class: 'board' });
  groups.forEach((g) => {
    if (cfg.hide_empty_groups && !g.rows.length) return;
    const col = h('div', { class: 'board-col' + (cfg.color_columns && g.color && g.color !== 'default' && g.key !== '__none' ? ' tint-' + g.color : ''), dataset: { key: g.key } });
    col.append(h('div', { class: 'board-col-head' }, g.color && g.color !== 'default' && g.key !== '__none' ? h('span', { class: 'tag o-' + g.color + (gp.type === 'status' ? ' status' : '') }, g.label) : h('b', null, g.label), h('span', { class: 'count' }, g.rows.length)));
    g.rows.forEach((r) => {
      const card = h('div', { class: 'card' + (cfg.wrap_props ? ' wrap' : ''), draggable: ctx.canEdit ? 'true' : 'false', dataset: { id: r.id } }, coverEl(ctx, view, r, false),
        h('div', { class: 'card-title' }, ...titleWithIcon(view, r)), cardProps(ctx, view, r, gp.id));
      card.addEventListener('click', () => openIn(view, r.id));
      card.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-row', r.id); card.classList.add('dragging'); });
      card.addEventListener('dragend', () => card.classList.remove('dragging'));
      col.append(card);
    });
    if (ctx.canEdit) col.append(h('div', { class: 'board-add', onclick: () => newRowFromView(ctx, view, true, groupValue(gp, g.key)) }, '+ Nueva'));
    col.addEventListener('dragover', (e) => { if (Array.from(e.dataTransfer.types).includes('text/x-row')) { e.preventDefault(); col.classList.add('drop'); } });
    col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('drop'); });
    col.addEventListener('drop', async (e) => {
      col.classList.remove('drop'); const id = e.dataTransfer.getData('text/x-row'); if (!id) return; e.preventDefault();
      const r = ctx.rows.find((x) => x.id === id); if (!r) return;
      const after = Array.from(col.querySelectorAll('.card')).find((c) => { const rr = c.getBoundingClientRect(); return e.clientY < rr.top + rr.height / 2; });
      let val = groupValue(gp, g.key)[gp.id];
      if (gp.type === 'multi_select' || gp.type === 'person') { const cur = (r.props[gp.id] || []).filter((x) => !groups.some((gg) => gg.key === x) || x === g.key); val = g.key === '__none' ? [] : Array.from(new Set([...cur, g.key])); }
      ctx.setProp(r, gp.id, val);
      if (after && after.dataset.id !== id && !(cfg.sorts || []).length) A.post(`/databases/${ctx.dbId}/rows/${id}/move`, { before_id: after.dataset.id }).then(() => ctx.refreshRowsSoon()).catch(() => {});
    });
    board.append(col);
  });
  body.append(board);
}
function groupValue(gp, key) {
  if (key === '__none') return { [gp.id]: gp.type === 'checkbox' ? false : ['multi_select', 'person', 'relation'].includes(gp.type) ? [] : null };
  if (gp.type === 'checkbox') return { [gp.id]: key === 'true' };
  if (['multi_select', 'person', 'relation'].includes(gp.type)) return { [gp.id]: [key] };
  return { [gp.id]: key };
}

// ───────── Galería y lista ─────────
function renderGallery(body, ctx, view, rows) {
  const cfg = cfgOf(view);
  const g = h('div', { class: 'gallery ' + (cfg.card_size || 'medium') });
  rows.forEach((r) => {
    const card = h('div', { class: 'card' + (cfg.wrap_props ? ' wrap' : '') }, coverEl(ctx, view, r, true),
      h('div', { class: 'card-body' }, h('div', { class: 'card-title' }, ...titleWithIcon(view, r)), cardProps(ctx, view, r)));
    card.addEventListener('click', () => openIn(view, r.id));
    g.append(card);
  });
  if (ctx.canEdit) g.append(h('div', { class: 'card placeholder-card', style: { minHeight: '120px', justifyContent: 'center' }, onclick: () => newRowFromView(ctx, view, true) }, '+ Nueva'));
  body.append(g);
}
function renderList(body, ctx, view, rows) {
  const cfg = cfgOf(view);
  const list = h('div', { class: 'list-view' });
  rows.forEach((r) => {
    const vis = (cfg.visible || []).filter((id) => id !== 'title' && ctx.schema.props[id]);
    const row = h('div', { class: 'list-row' }, cfg.show_icon === false ? null : h('span', { html: iconHtml(r.icon || 'i:page') }), h('span', { class: 'ellipsis' }, r.title || h('span', { class: 'faint' }, 'Sin título')),
      h('div', { class: 'list-props' }, vis.map((id) => cellView(ctx.schema.props[id], r, ctx)).filter(Boolean)));
    row.addEventListener('click', () => openIn(view, r.id));
    list.append(row);
  });
  if (ctx.canEdit) list.append(h('div', { class: 'new-row', onclick: () => newRowFromView(ctx, view, true) }, '+ Nueva'));
  body.append(list);
}

// ───────── Cronograma (Gantt) ─────────
function renderTimeline(body, ctx, view, rows, st, draw) {
  const cfg = cfgOf(view);
  const dp = ctx.schema.props[cfg.date_prop];
  if (!dp) { body.append(h('div', { class: 'placeholder-card', style: { marginTop: '10px' } }, 'Configura una propiedad de fecha en las opciones de la vista (clic en la pestaña).')); return; }
  const scale = cfg.scale || 'week';
  const UNIT = { hour: 3600e3, day: 864e5, week: 864e5, month: 864e5, quarter: 864e5, year: 864e5 }[scale];
  const PX = { hour: 50, day: 44, week: 22, month: 8, quarter: 3, year: 1.2 }[scale]; // px por unidad
  const getRange = (r) => {
    let s, e;
    if (dp.type === 'date') { const v = r.props[dp.id]; if (!v || !v.start) return null; s = new Date(/T/.test(v.start) ? v.start : v.start + 'T00:00:00'); e = v.end ? new Date(/T/.test(v.end) ? v.end : v.end + 'T00:00:00') : new Date(s); }
    else { const c = ctx.computed[r.id] && ctx.computed[r.id][dp.id]; if (!c) return null; s = new Date(c.v); e = new Date(c.v); }
    if (scale !== 'hour') { s.setHours(0, 0, 0, 0); e.setHours(0, 0, 0, 0); }
    return { s, e };
  };
  const dated = rows.map((r) => ({ r, range: getRange(r) }));
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const all = dated.filter((x) => x.range);
  let min = all.length ? new Date(Math.min(...all.map((x) => x.range.s))) : new Date(today);
  let max = all.length ? new Date(Math.max(...all.map((x) => x.range.e))) : new Date(today);
  const padDays = { hour: 0.5, day: 7, week: 14, month: 45, quarter: 120, year: 365 }[scale];
  min = new Date(Math.min(min, today) - padDays * 864e5); max = new Date(Math.max(max, today) + padDays * 864e5 * 1.5);
  if (scale === 'hour') { min = new Date(today); max = new Date(today.getTime() + 864e5 * 3); }
  min.setHours(scale === 'hour' ? min.getHours() : 0, 0, 0, 0);
  const units = Math.ceil((max - min) / UNIT) + 1;
  const width = units * PX;
  const LEFT = 220;
  const x = (d) => ((d - min) / UNIT) * PX;
  const tl = h('div', { class: 'timeline' });
  const grid = h('div', { class: 'tl-grid', style: { width: LEFT + width + 'px' } });
  // Cabecera
  const head = h('div', { class: 'tl-head' }, h('div', { class: 'tl-left', style: { display: 'flex', alignItems: 'flex-end', padding: '6px 8px', fontSize: '12px', color: 'var(--fg-3)' } }, dp.name));
  const track = h('div', { style: { position: 'relative', width: width + 'px' } });
  const step = { hour: 1, day: 1, week: 7, month: 0, quarter: 0, year: 0 }[scale];
  if (step) {
    for (let i = 0; i < units; i += step) {
      const d = new Date(min.getTime() + i * UNIT);
      const isToday = scale !== 'hour' && isoDay(d) === isoDay(today);
      const label = scale === 'hour' ? pad(d.getHours()) + 'h' : scale === 'day' ? d.getDate() : d.getDate() + ' ' + d.toLocaleString('es-ES', { month: 'short' });
      const top = scale === 'hour' ? (d.getHours() === 0 ? d.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric' }) : '') : scale === 'day' ? (d.getDate() === 1 || i === 0 ? d.toLocaleString('es-ES', { month: 'long', year: 'numeric' }) : '') : (i === 0 || d.getDate() <= 7 ? d.toLocaleString('es-ES', { month: 'long' }) : '');
      track.append(h('div', { class: 'tl-cell' + (isToday ? ' today' : ''), style: { position: 'absolute', left: i * PX + 'px', width: PX * step + 'px', top: 0, bottom: 0 } }, h('div', { class: 'tl-top' }, top), label));
    }
  } else {
    const d = new Date(min); d.setDate(1);
    while (d < max) {
      const next = new Date(d); next.setMonth(next.getMonth() + (scale === 'month' ? 1 : scale === 'quarter' ? 3 : 12));
      const label = scale === 'month' ? d.toLocaleString('es-ES', { month: 'short', year: '2-digit' }) : scale === 'quarter' ? 'T' + (Math.floor(d.getMonth() / 3) + 1) + ' ' + d.getFullYear() : String(d.getFullYear());
      track.append(h('div', { class: 'tl-cell', style: { position: 'absolute', left: Math.max(0, x(d)) + 'px', width: x(next) - x(d) + 'px', top: 0, bottom: 0 } }, h('div', { class: 'tl-top' }), label));
      d.setTime(next.getTime());
    }
  }
  head.append(track); grid.append(head);
  const colorProp = ctx.schema.props[cfg.color_by] || propList(ctx, (p) => p.type === 'status')[0];
  const blockProp = propList(ctx, (p) => p.type === 'relation' && p.is_blocking && p.relation && p.relation.database_id === ctx.dbId)[0];
  const rowEls = {};
  const ROWH = 38;
  dated.forEach(({ r, range }, idx) => {
    const row = h('div', { class: 'tl-row' });
    const left = h('div', { class: 'tl-left' }, h('span', { html: iconHtml(r.icon || 'i:page') }), h('span', { class: 'ellipsis' }, r.title || 'Sin título'));
    left.addEventListener('click', () => openIn(view, r.id));
    const tr2 = h('div', { class: 'tl-track', style: { width: width + 'px' } });
    if (range) {
      const color = colorProp && (colorProp.options || []).find((o) => o.id === r.props[colorProp.id]);
      const blockedBy = blockProp ? (r.props[blockProp.id] || []).map((id) => dated.find((d2) => d2.r.id === id)).filter((d2) => d2 && d2.range) : [];
      const violated = blockedBy.some((d2) => d2.range.e >= range.s);
      const bar = h('div', { class: 'tl-bar' + (color ? ' o-' + color.color : '') + (violated ? ' blocked' : ''), title: (violated ? 'i:warning Empieza antes de que termine una tarea que la bloquea\n' : '') + (r.title || ''), style: { left: x(range.s) + 'px', width: Math.max(PX * (scale === 'hour' ? 1 : 1), x(range.e) - x(range.s) + (scale === 'hour' ? PX : { day: 1, week: 1, month: 1, quarter: 1, year: 1 }[scale] * PX * (scale === 'week' || scale === 'day' ? 1 : 1))) + 'px' } }, h('span', { class: 'h l' }), h('span', { class: 'ellipsis' }, r.title || 'Sin título'), h('span', { class: 'h r' }));
      if (ctx.canEdit && dp.type === 'date') {
        bar.addEventListener('mousedown', (e) => {
          e.preventDefault();
          const mode = e.target.classList.contains('l') ? 'l' : e.target.classList.contains('r') ? 'r' : 'm';
          const startX = e.clientX, l0 = parseFloat(bar.style.left), w0 = parseFloat(bar.style.width);
          let moved = false;
          const mv = (ev) => { const dx = ev.clientX - startX; if (Math.abs(dx) > 3) moved = true; if (mode === 'm') bar.style.left = l0 + dx + 'px'; else if (mode === 'l') { bar.style.left = l0 + dx + 'px'; bar.style.width = Math.max(PX, w0 - dx) + 'px'; } else bar.style.width = Math.max(PX, w0 + dx) + 'px'; };
          const up = (ev) => {
            removeEventListener('mousemove', mv); removeEventListener('mouseup', up);
            if (!moved) return openIn(view, r.id);
            const du = Math.round((ev.clientX - startX) / PX) * UNIT;
            const s2 = new Date(range.s.getTime() + (mode !== 'r' ? du : 0)), e2 = new Date(range.e.getTime() + (mode !== 'l' ? du : 0));
            if (e2 < s2) return draw();
            const v = r.props[dp.id] || {};
            const fmt = (d) => (scale === 'hour' || /T/.test(v.start || '') ? `${isoDay(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}` : isoDay(d));
            ctx.setProp(r, dp.id, { start: fmt(s2), end: v.end || mode !== 'm' ? fmt(e2) : null, reminder: v.reminder || null });
          };
          addEventListener('mousemove', mv); addEventListener('mouseup', up);
        });
      } else bar.addEventListener('click', () => openIn(view, r.id));
      tr2.append(bar);
      rowEls[r.id] = { idx, range };
    } else if (ctx.canEdit && dp.type === 'date') {
      tr2.addEventListener('dblclick', (e) => { const rr = tr2.getBoundingClientRect(); const d = new Date(min.getTime() + Math.floor((e.clientX - rr.left) / PX) * UNIT); ctx.setProp(r, dp.id, { start: isoDay(d), end: null }); });
      tr2.title = 'Doble clic para fijar la fecha';
    }
    row.append(left, tr2); grid.append(row);
  });
  const todayLine = h('div', { class: 'tl-today', style: { left: LEFT + x(scale === 'hour' ? new Date() : today) + 'px' } });
  grid.append(todayLine);
  // Dependencias (flechas)
  if (blockProp && cfg.deps !== false) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'tl-deps'); svg.setAttribute('width', LEFT + width); svg.setAttribute('height', 44 + dated.length * ROWH);
    svg.innerHTML = '<defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="currentColor"/></marker></defs>';
    svg.style.color = 'var(--fg-3)';
    dated.forEach(({ r }) => {
      const to = rowEls[r.id]; if (!to) return;
      (r.props[blockProp.id] || []).forEach((bid) => {
        const from = rowEls[bid]; if (!from) return;
        const x1 = LEFT + x(from.range.e) + PX, y1 = 44 + from.idx * ROWH + ROWH / 2, x2 = LEFT + x(to.range.s), y2 = 44 + to.idx * ROWH + ROWH / 2;
        const mid = Math.max(x1 + 8, Math.min(x2 - 8, (x1 + x2) / 2));
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', `M${x1},${y1} H${mid} V${y2} H${x2 - 2}`); path.setAttribute('fill', 'none'); path.setAttribute('stroke', from.range.e >= to.range.s ? 'var(--danger)' : 'currentColor'); path.setAttribute('stroke-width', '1.5'); path.setAttribute('marker-end', 'url(#arr)');
        svg.append(path);
      });
    });
    grid.append(svg);
  }
  tl.append(grid);
  const bar = h('div', { class: 'row', style: { padding: '8px 0', gap: '6px' } },
    ['hour', 'day', 'week', 'month', 'quarter', 'year'].map((s) => h('button', { class: 'btn sm' + (s === scale ? ' primary' : ''), onclick: () => saveView(ctx, view, { config: Object.assign({}, cfg, { scale: s }) }, draw) }, { hour: 'Horas', day: 'Días', week: 'Semanas', month: 'Meses', quarter: 'Trimestres', year: 'Años' }[s])),
    h('span', { class: 'grow' }), h('button', { class: 'btn sm', onclick: () => { tl.scrollLeft = x(today) - tl.clientWidth / 2 + LEFT; } }, 'Hoy'),
    blockProp ? h('span', { class: 'small faint' }, 'Dependencias: «' + blockProp.name + '»') : (ctx.canEdit ? h('button', { class: 'btn sm ghost', onclick: () => relationSetup(ctx) }, '+ Dependencias') : null));
  body.append(bar, tl);
  setTimeout(() => { tl.scrollLeft = Math.max(0, x(today) - tl.clientWidth / 3); }, 0);
}

// ───────── Calendario ─────────
function renderCalendar(body, ctx, view, rows, st, draw) {
  const cfg = cfgOf(view);
  const dp = ctx.schema.props[cfg.date_prop];
  if (!dp) { body.append(h('div', { class: 'placeholder-card', style: { marginTop: '10px' } }, 'Configura una propiedad de fecha en las opciones de la vista.')); return; }
  st.cursor = st.cursor || new Date();
  const mode = cfg.mode || 'month';
  const cur = new Date(st.cursor);
  const events = [];
  rows.forEach((r) => {
    let s, e, time = false;
    if (dp.type === 'date') { const v = r.props[dp.id]; if (!v || !v.start) return; s = v.start; e = v.end || v.start; time = /T\d/.test(v.start); }
    else { const c = ctx.computed[r.id] && ctx.computed[r.id][dp.id]; if (!c) return; s = e = c.v; }
    events.push({ r, s: s.slice(0, 10), e: e.slice(0, 10), time: time ? s.slice(11, 16) : null, raw: s });
  });
  const head = h('div', { class: 'cal-head' }, h('h3', null, mode === 'month' ? cur.toLocaleString('es-ES', { month: 'long', year: 'numeric' }) : 'Semana del ' + fmtDate(isoDay(startOfWeek(cur)))),
    h('button', { class: 'btn sm', onclick: () => { st.cursor = new Date(); draw(); } }, 'Hoy'),
    h('button', { class: 'icon-btn', onclick: () => { const d = new Date(cur); mode === 'month' ? d.setMonth(d.getMonth() - 1) : d.setDate(d.getDate() - 7); st.cursor = d; draw(); } }, 'i:chevron-left'),
    h('button', { class: 'icon-btn', onclick: () => { const d = new Date(cur); mode === 'month' ? d.setMonth(d.getMonth() + 1) : d.setDate(d.getDate() + 7); st.cursor = d; draw(); } }, 'i:chevron-right'),
    h('span', { class: 'grow' }), h('button', { class: 'btn sm' + (mode === 'month' ? ' primary' : ''), onclick: () => saveView(ctx, view, { config: Object.assign({}, cfg, { mode: 'month' }) }, draw) }, 'Mes'), h('button', { class: 'btn sm' + (mode === 'week' ? ' primary' : ''), onclick: () => saveView(ctx, view, { config: Object.assign({}, cfg, { mode: 'week' }) }, draw) }, 'Semana'));
  const cal = h('div', { class: 'calendar' }, head);
  const moveTo = (r, day, hour) => {
    if (dp.type !== 'date' || !ctx.canEdit) return;
    const v = r.props[dp.id] || {};
    const len = v.end ? (new Date(v.end.slice(0, 10)) - new Date(v.start.slice(0, 10))) / 864e5 : 0;
    const start = hour != null ? `${day}T${pad(hour)}:00` : (/T/.test(v.start || '') ? `${day}T${v.start.slice(11, 16)}` : day);
    const endDay = v.end ? isoDay(new Date(new Date(day + 'T00:00:00').getTime() + len * 864e5)) : null;
    ctx.setProp(r, dp.id, { start, end: endDay ? (/T/.test(v.end) ? `${endDay}T${v.end.slice(11, 16)}` : endDay) : null, reminder: v.reminder || null });
  };
  const evEl = (ev) => { const el = h('div', { class: 'cal-ev', draggable: ctx.canEdit ? 'true' : 'false', title: ev.r.title }, ev.time ? h('span', { class: 't' }, ev.time) : null, ev.r.icon ? h('span', { html: iconHtml(ev.r.icon) + ' ' }) : null, ev.r.title || 'Sin título'); el.addEventListener('click', () => openRow(ev.r.id)); el.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/x-row', ev.r.id)); return el; };
  const dropZone = (el, day, hour) => {
    el.addEventListener('dragover', (e) => { if (Array.from(e.dataTransfer.types).includes('text/x-row')) { e.preventDefault(); el.classList.add('drop'); } });
    el.addEventListener('dragleave', () => el.classList.remove('drop'));
    el.addEventListener('drop', (e) => { el.classList.remove('drop'); const id = e.dataTransfer.getData('text/x-row'); const r = ctx.rows.find((x) => x.id === id); if (r) { e.preventDefault(); moveTo(r, day, hour); } });
  };
  if (mode === 'month') {
    const grid = h('div', { class: 'cal-grid' });
    ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'].forEach((d) => grid.append(h('div', { class: 'cal-dow' }, d)));
    const first = new Date(cur.getFullYear(), cur.getMonth(), 1);
    const start = startOfWeek(first);
    for (let i = 0; i < 42; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const day = isoDay(d);
      const cell = h('div', { class: 'cal-day' + (d.getMonth() !== cur.getMonth() ? ' other' : '') + (day === todayIso() ? ' today' : '') }, h('div', { class: 'dnum' }, h('span', null, d.getDate())));
      if (ctx.canEdit && dp.type === 'date') cell.append(h('button', { class: 'icon-btn add', title: 'Nueva', onclick: () => newRowFromView(ctx, view, true, { [dp.id]: { start: day, end: null } }) }, 'i:plus'));
      events.filter((ev) => ev.s <= day && ev.e >= day).sort((a, b) => (a.time || '').localeCompare(b.time || '')).forEach((ev) => cell.append(evEl(ev)));
      dropZone(cell, day);
      grid.append(cell);
      if (i === 34 && d.getMonth() !== cur.getMonth()) break;
    }
    cal.append(grid);
  } else {
    const ws = startOfWeek(cur);
    const days = Array.from({ length: 7 }, (_, i) => new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() + i));
    const week = h('div', { class: 'cal-week' });
    week.append(h('div', { class: 'cal-dow' }, ''));
    days.forEach((d) => week.append(h('div', { class: 'cal-dow' + (isoDay(d) === todayIso() ? ' c-red' : '') }, d.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric' }))));
    week.append(h('div', { class: 'hour' }, 'todo el día'));
    days.forEach((d) => { const day = isoDay(d); const c = h('div', { class: 'allday' }); events.filter((ev) => !ev.time && ev.s <= day && ev.e >= day).forEach((ev) => c.append(evEl(ev))); dropZone(c, day); week.append(c); });
    for (let hr = 7; hr < 23; hr++) {
      week.append(h('div', { class: 'hour' }, pad(hr) + ':00'));
      days.forEach((d) => {
        const day = isoDay(d);
        const slot = h('div', { class: 'slot' });
        events.filter((ev) => ev.time && ev.s === day && +ev.time.slice(0, 2) === hr).forEach((ev) => { const el = evEl(ev); el.className = 'wk-ev'; el.style.top = (+ev.time.slice(3, 5) / 60) * 44 + 'px'; el.style.height = '40px'; slot.append(el); });
        dropZone(slot, day, hr);
        if (ctx.canEdit && dp.type === 'date') slot.addEventListener('dblclick', () => newRowFromView(ctx, view, true, { [dp.id]: { start: `${day}T${pad(hr)}:00`, end: null } }));
        week.append(slot);
      });
    }
    cal.append(week);
  }
  const undated = rows.filter((r) => !events.some((ev) => ev.r === r));
  if (undated.length && dp.type === 'date') cal.append(h('details', { style: { marginTop: '10px' } }, h('summary', { class: 'small muted' }, `Sin fecha (${undated.length}) — arrástralas al calendario`), h('div', { class: 'wrap-row', style: { marginTop: '6px' } }, undated.map((r) => evEl({ r })))));
  body.append(cal);
}
function startOfWeek(d) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); const wd = (x.getDay() + 6) % 7; x.setDate(x.getDate() - wd); return x; }

// ───────── Gráficos ─────────
function chartData(ctx, view, rows) {
  const cfg = cfgOf(view);
  const xp = ctx.schema.props[cfg.x] || ctx.schema.props.title;
  const yp = cfg.y ? ctx.schema.props[cfg.y] : null;
  const agg = cfg.agg || 'count';
  const groups = xp.type === 'title' ? rows.map((r) => ({ key: r.id, label: r.title || 'Sin título', rows: [r] })) : C().groupRows(rows, xp.id, ctx.schema, ctx.computed, ctx.users);
  const val = (rs) => {
    if (agg === 'count' || !yp) return rs.length;
    const nums = rs.map((r) => { const v = C().cellPlain(r, yp, ctx.computed); return v == null || v === '' ? null : +v; }).filter((v) => v != null && !isNaN(v));
    if (agg === 'sum') return nums.reduce((a, b) => a + b, 0);
    if (agg === 'average') return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
    if (agg === 'min') return nums.length ? Math.min(...nums) : 0;
    if (agg === 'max') return nums.length ? Math.max(...nums) : 0;
    return rs.length;
  };
  let data = groups.filter((g) => !cfg.hide_empty || g.rows.length).map((g) => ({ label: g.label, value: Math.round(val(g.rows) * 100) / 100, color: g.color }));
  if (cfg.sort === 'value') data.sort((a, b) => b.value - a.value);
  if ((xp.type === 'date' || xp.type === 'created_time') && cfg.sort !== 'value') data = groups.slice().sort((a, b) => String(a.key).localeCompare(String(b.key))).map((g) => ({ label: g.label, value: Math.round(val(g.rows) * 100) / 100 }));
  if (data.length > 8 && (cfg.chart === 'donut')) { const top = data.slice().sort((a, b) => b.value - a.value); const rest = top.slice(7); data = top.slice(0, 7).concat([{ label: 'Otros', value: rest.reduce((a, b) => a + b.value, 0), other: true }]); }
  return { data, xp, yp, agg };
}
function renderChart(body, ctx, view, rows, st, draw) {
  const cfg = cfgOf(view);
  const type = cfg.chart || 'bar';
  const { data, xp, yp, agg } = chartData(ctx, view, rows);
  const wrap = h('div', { class: 'chart-wrap' });
  const aggLabel = { count: 'Recuento', sum: 'Suma', average: 'Media', min: 'Mínimo', max: 'Máximo' }[agg] || 'Recuento';
  const title = h('div', { class: 'row', style: { justifyContent: 'space-between' } }, h('div', null, h('b', null, (yp && agg !== 'count' ? aggLabel + ' de ' + yp.name : 'Número de páginas') + ' por ' + xp.name), h('div', { class: 'small faint' }, rows.length + ' páginas')), ctx.canEdit ? h('button', { class: 'btn sm', onclick: () => chartConfig(ctx, view, draw) }, 'Configurar') : null);
  wrap.append(title);
  const tip = h('div', { class: 'chart-tip hidden' }); document.body.append(tip);
  const showTip = (e, d) => { tip.classList.remove('hidden'); tip.innerHTML = `<b>${esc(d.label)}</b><br>${esc(fmtNumber(d.value, yp && yp.format))}`; tip.style.left = e.clientX + 12 + 'px'; tip.style.top = e.clientY - 10 + 'px'; };
  const hideTip = () => tip.classList.add('hidden');
  const obs = new MutationObserver(() => { if (!document.body.contains(wrap)) { tip.remove(); obs.disconnect(); } }); obs.observe(document.body, { childList: true, subtree: true });
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs) => { const x = document.createElementNS(NS, tag); Object.entries(attrs).forEach(([k, v]) => x.setAttribute(k, v)); return x; };
  if (!data.length) { wrap.append(h('div', { class: 'placeholder-card', style: { marginTop: '10px' } }, 'No hay datos para mostrar')); body.append(wrap); return; }
  // Un solo color de serie (identidad = la métrica); la categoría se lee en el eje → sin leyenda salvo donut
  if (type === 'donut') {
    const total = data.reduce((a, b) => a + b.value, 0) || 1;
    const W = 320, R = 120, r0 = 74, cx = 160, cy = 140;
    const svg = el('svg', { viewBox: `0 0 ${W} 280`, role: 'img', 'aria-label': 'Gráfico circular' });
    let a0 = -Math.PI / 2;
    data.forEach((d, i) => {
      const a1 = a0 + (d.value / total) * Math.PI * 2;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p = (a, rr) => `${cx + rr * Math.cos(a)},${cy + rr * Math.sin(a)}`;
      const path = el('path', { d: data.length === 1 ? `M${cx},${cy - R} A${R},${R} 0 1 1 ${cx - 0.01},${cy - R} L${cx - 0.01},${cy - r0} A${r0},${r0} 0 1 0 ${cx},${cy - r0} Z` : `M${p(a0, R)} A${R},${R} 0 ${large} 1 ${p(a1, R)} L${p(a1, r0)} A${r0},${r0} 0 ${large} 0 ${p(a0, r0)} Z`, fill: d.other ? 'var(--fg-3)' : SERIES[i % 8], stroke: 'var(--bg)', 'stroke-width': 2 });
      path.addEventListener('mousemove', (e) => showTip(e, d)); path.addEventListener('mouseleave', hideTip);
      svg.append(path); a0 = a1;
    });
    const t = el('text', { x: cx, y: cy + 6, 'text-anchor': 'middle', style: 'font-size:22px;font-weight:600;fill:var(--fg)' }); t.textContent = fmtNumber(Math.round(total * 100) / 100, yp && yp.format); svg.append(t);
    const box = h('div', { style: { maxWidth: '420px' } }); box.append(svg); wrap.append(box);
    wrap.append(h('div', { class: 'chart-legend' }, data.map((d, i) => h('span', null, h('i', { style: { background: d.other ? 'var(--fg-3)' : SERIES[i % 8] } }), `${d.label} · ${fmtNumber(d.value, yp && yp.format)} (${Math.round((d.value / total) * 100)} %)`))));
  } else {
    const horiz = type === 'hbar';
    const W = 760, H = horiz ? Math.max(160, data.length * 30 + 40) : 300, M = { l: horiz ? 140 : 44, r: 16, t: 14, b: horiz ? 24 : 54 };
    const max = Math.max(...data.map((d) => d.value), 0) || 1;
    const niceMax = (() => { const p = Math.pow(10, Math.floor(Math.log10(max))); return Math.ceil(max / p) * p; })();
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Gráfico' });
    const iw = W - M.l - M.r, ih = H - M.t - M.b;
    for (let i = 0; i <= 4; i++) {
      const v = (niceMax / 4) * i;
      if (horiz) { const xx = M.l + (v / niceMax) * iw; svg.append(el('line', { x1: xx, x2: xx, y1: M.t, y2: M.t + ih, stroke: 'var(--grid)' })); const t = el('text', { x: xx, y: H - 6, 'text-anchor': 'middle' }); t.textContent = fmtNumber(v, yp && yp.format); svg.append(t); }
      else { const yy = M.t + ih - (v / niceMax) * ih; svg.append(el('line', { x1: M.l, x2: M.l + iw, y1: yy, y2: yy, stroke: 'var(--grid)' })); const t = el('text', { x: M.l - 6, y: yy + 4, 'text-anchor': 'end' }); t.textContent = fmtNumber(v, yp && yp.format); svg.append(t); }
    }
    const n = data.length;
    if (type === 'line') {
      const pts = data.map((d, i) => [M.l + (n === 1 ? iw / 2 : (i / (n - 1)) * iw), M.t + ih - (d.value / niceMax) * ih]);
      svg.append(el('path', { d: 'M' + pts.map((p) => p.join(',')).join(' L'), fill: 'none', stroke: SERIES[0], 'stroke-width': 2, 'stroke-linejoin': 'round' }));
      pts.forEach((p, i) => { const c = el('circle', { cx: p[0], cy: p[1], r: 4, fill: SERIES[0], stroke: 'var(--bg)', 'stroke-width': 2 }); const hit = el('circle', { cx: p[0], cy: p[1], r: 14, fill: 'transparent' }); hit.addEventListener('mousemove', (e) => showTip(e, data[i])); hit.addEventListener('mouseleave', hideTip); svg.append(c, hit); });
      data.forEach((d, i) => { if (n > 14 && i % Math.ceil(n / 14)) return; const t = el('text', { x: pts[i][0], y: H - M.b + 18, 'text-anchor': 'middle' }); t.textContent = d.label.length > 12 ? d.label.slice(0, 11) + '…' : d.label; svg.append(t); });
    } else {
      const band = (horiz ? ih : iw) / n, bw = Math.min(48, band * 0.64);
      data.forEach((d, i) => {
        const len = (d.value / niceMax) * (horiz ? iw : ih);
        const rect = horiz ? el('rect', { x: M.l, y: M.t + i * band + (band - bw) / 2, width: Math.max(1, len), height: bw, rx: 3, fill: SERIES[0] }) : el('rect', { x: M.l + i * band + (band - bw) / 2, y: M.t + ih - len, width: bw, height: Math.max(1, len), rx: 3, fill: SERIES[0] });
        const hit = horiz ? el('rect', { x: M.l, y: M.t + i * band, width: iw, height: band, fill: 'transparent' }) : el('rect', { x: M.l + i * band, y: M.t, width: band, height: ih, fill: 'transparent' });
        hit.addEventListener('mousemove', (e) => { rect.setAttribute('opacity', '.8'); showTip(e, d); }); hit.addEventListener('mouseleave', () => { rect.setAttribute('opacity', '1'); hideTip(); });
        svg.append(rect, hit);
        const t = horiz ? el('text', { x: M.l - 8, y: M.t + i * band + band / 2 + 4, 'text-anchor': 'end' }) : el('text', { x: M.l + i * band + band / 2, y: H - M.b + 18, 'text-anchor': 'middle' });
        t.textContent = d.label.length > (horiz ? 18 : 12) ? d.label.slice(0, horiz ? 17 : 11) + '…' : d.label;
        if (!horiz && n > 10) { t.setAttribute('transform', `rotate(-35 ${M.l + i * band + band / 2} ${H - M.b + 18})`); t.setAttribute('text-anchor', 'end'); }
        svg.append(t);
        if (n <= 12) { const vt = horiz ? el('text', { x: M.l + len + 6, y: M.t + i * band + band / 2 + 4 }) : el('text', { x: M.l + i * band + band / 2, y: M.t + ih - len - 6, 'text-anchor': 'middle' }); vt.textContent = fmtNumber(d.value, yp && yp.format); vt.setAttribute('style', 'fill:var(--fg);font-size:11.5px'); svg.append(vt); }
      });
    }
    svg.append(el('line', horiz ? { x1: M.l, x2: M.l, y1: M.t, y2: M.t + ih, stroke: 'var(--border-2)' } : { x1: M.l, x2: M.l + iw, y1: M.t + ih, y2: M.t + ih, stroke: 'var(--border-2)' }));
    wrap.append(svg);
  }
  wrap.append(h('details', { class: 'small', style: { marginTop: '8px' } }, h('summary', { class: 'muted' }, 'Ver como tabla'), h('table', { class: 'list-table' }, h('tr', null, h('th', null, xp.name), h('th', null, yp && agg !== 'count' ? aggLabel + ' de ' + yp.name : 'Recuento')), data.map((d) => h('tr', null, h('td', null, d.label), h('td', null, fmtNumber(d.value, yp && yp.format)))))));
  body.append(wrap);
}
function chartConfig(ctx, view, draw) {
  const cfg = Object.assign({}, cfgOf(view));
  const groupable = propList(ctx, (p) => ['select', 'multi_select', 'status', 'checkbox', 'person', 'date', 'created_time', 'relation', 'text', 'title', 'created_by', 'sprint'].includes(p.type));
  const nums = propList(ctx, (p) => ['number', 'formula', 'rollup'].includes(p.type));
  const type = h('select', { class: 'select' }, [['bar', 'Barras verticales'], ['hbar', 'Barras horizontales'], ['line', 'Líneas'], ['donut', 'Circular (donut)']].map(([k, l]) => h('option', { value: k, selected: (cfg.chart || 'bar') === k }, l)));
  const xs = h('select', { class: 'select' }, groupable.map((p) => h('option', { value: p.id, selected: cfg.x === p.id }, p.name)));
  const agg = h('select', { class: 'select' }, [['count', 'Recuento de páginas'], ['sum', 'Suma'], ['average', 'Media'], ['min', 'Mínimo'], ['max', 'Máximo']].map(([k, l]) => h('option', { value: k, selected: (cfg.agg || 'count') === k }, l)));
  const ys = h('select', { class: 'select' }, h('option', { value: '' }, '—'), nums.map((p) => h('option', { value: p.id, selected: cfg.y === p.id }, p.name)));
  const sort = h('select', { class: 'select' }, h('option', { value: '' }, 'Orden de la propiedad'), h('option', { value: 'value', selected: cfg.sort === 'value' }, 'Por valor (desc.)'));
  const hide = h('input', { type: 'checkbox', checked: !!cfg.hide_empty });
  modal('Configurar gráfico', h('div', null, h('label', { class: 'field' }, h('span', null, 'Tipo'), type), h('label', { class: 'field' }, h('span', null, 'Eje X / categorías'), xs), h('label', { class: 'field' }, h('span', null, 'Valor'), agg), h('label', { class: 'field' }, h('span', null, 'Propiedad numérica'), ys), h('label', { class: 'field' }, h('span', null, 'Ordenar'), sort), h('label', { class: 'row small' }, hide, 'Ocultar grupos vacíos')),
    { actions: [{ label: 'Cancelar' }, { label: 'Aplicar', primary: true, onClick: () => saveView(ctx, view, { config: Object.assign(cfg, { chart: type.value, x: xs.value, agg: agg.value, y: ys.value || null, sort: sort.value || null, hide_empty: hide.checked }) }, draw) }] });
}

// ───────── Formulario (constructor) ─────────
function renderFormBuilder(body, ctx, view, rows, st, draw) {
  const cfg = cfgOf(view);
  const eligible = propList(ctx, (p) => !['formula', 'rollup', 'created_time', 'created_by', 'last_edited_time', 'last_edited_by', 'unique_id', 'relation', 'person', 'files', 'sprint', 'ai'].includes(p.type));
  const fields = (cfg.fields && cfg.fields.length ? cfg.fields : eligible.map((p) => p.id)).filter((id) => ctx.schema.props[id]);
  if (!fields.includes('title')) fields.unshift('title');
  const required = new Set(cfg.required || ['title']);
  const set = (patch) => saveView(ctx, view, { config: Object.assign({}, cfg, patch) }, draw);
  const fb = h('div', { class: 'form-builder' });
  const title = h('input', { class: 'input', value: cfg.title || ctx.info.database.title, style: { fontSize: '22px', fontWeight: '700', border: '0', padding: '4px 0' }, disabled: !ctx.canEdit });
  title.addEventListener('change', () => set({ title: title.value }));
  const desc = h('textarea', { class: 'input', placeholder: 'Descripción del formulario', rows: 2, disabled: !ctx.canEdit }); desc.value = cfg.description || ''; desc.addEventListener('change', () => set({ description: desc.value }));
  fb.append(title, desc);
  fields.forEach((id, i) => {
    const p = ctx.schema.props[id];
    const req = h('input', { type: 'checkbox', checked: required.has(id), disabled: !ctx.canEdit || id === 'title' });
    req.addEventListener('change', () => { req.checked ? required.add(id) : required.delete(id); set({ required: [...required] }); });
    const label = h('input', { class: 'input', value: (cfg.labels || {})[id] || p.name, disabled: !ctx.canEdit, style: { fontWeight: '600', border: '0', padding: '2px 0' } });
    label.addEventListener('change', () => set({ labels: Object.assign({}, cfg.labels, { [id]: label.value }) }));
    fb.append(h('div', { class: 'form-q' }, h('div', { class: 'row' }, h('span', { class: 'prop-type-ico' }, TYPE_ICON[p.type]), label, h('label', { class: 'row small muted' }, req, 'Obligatoria'),
      ctx.canEdit && id !== 'title' ? h('button', { class: 'icon-btn', title: 'Subir', onclick: () => { if (i > 1) { const f = fields.slice(); [f[i - 1], f[i]] = [f[i], f[i - 1]]; set({ fields: f }); } } }, 'i:arrow-up') : null,
      ctx.canEdit && id !== 'title' ? h('button', { class: 'icon-btn', title: 'Quitar', onclick: () => set({ fields: fields.filter((x) => x !== id) }) }, 'i:close') : null),
    h('div', { class: 'small faint', style: { marginTop: '4px' } }, (PROP_TYPES.find((t) => t[0] === p.type) || [0, 'Título'])[1] + (p.options ? ' · ' + p.options.map((o) => o.name).join(', ') : ''))));
  });
  const missing = eligible.filter((p) => !fields.includes(p.id));
  if (ctx.canEdit && missing.length) fb.append(h('button', { class: 'btn', onclick: (e) => menu(e.currentTarget, missing.map((p) => ({ label: p.name, icon: TYPE_ICON[p.type], onClick: () => set({ fields: [...fields, p.id] }) }))) }, '+ Añadir pregunta'));
  const pub = h('input', { type: 'checkbox', checked: !!cfg.public, disabled: !ctx.canEdit });
  pub.addEventListener('change', () => set({ public: pub.checked }));
  const thanks = h('input', { class: 'input', value: cfg.thanks || '', placeholder: 'Mensaje de agradecimiento', disabled: !ctx.canEdit });
  thanks.addEventListener('change', () => set({ thanks: thanks.value }));
  const share = view.share_token ? location.origin + '/form/' + view.share_token : null;
  fb.append(h('div', { class: 'form-q', style: { marginTop: '16px' } }, h('b', null, 'Publicación'),
    h('label', { class: 'row small', style: { margin: '8px 0' } }, pub, 'Público: cualquiera con el enlace puede responder (si no, solo usuarios con acceso)'), thanks,
    share ? h('div', { class: 'row', style: { marginTop: '8px' } }, h('input', { class: 'input', value: share, readonly: true }), h('button', { class: 'btn', onclick: () => copyText(share) }, 'Copiar'), h('a', { class: 'btn', href: share, target: '_blank' }, 'Abrir')) : null,
    ctx.canEdit ? h('button', { class: 'btn ' + (share ? 'danger' : 'primary'), style: { marginTop: '8px' }, onclick: async () => { const v = await A.post(`/views/${view.id}/share`, { on: !share }).catch(errToast); if (v) { view.share_token = v.share_token; draw(); } } }, share ? 'Cerrar formulario' : 'Generar enlace del formulario') : null,
    h('div', { class: 'small faint', style: { marginTop: '8px' } }, `${ctx.rows.length} respuestas guardadas como filas de la base de datos.`)));
  body.append(fb);
}

// ───────── Plantillas, automatizaciones, sprints ─────────
function templatesModal(ctx) {
  const body = h('div');
  const drawT = () => {
    body.innerHTML = '';
    if (!ctx.templates.length) body.append(h('p', { class: 'muted small' }, 'Aún no hay plantillas. Una plantilla define el título, las propiedades por defecto y el contenido de las páginas nuevas. Puede repetirse de forma diaria, semanal o mensual.'));
    ctx.templates.forEach((t) => {
      const rec = t.recurrence;
      body.append(h('div', { class: 'form-q' }, h('div', { class: 'row' }, h('b', { class: 'grow' }, (t.icon ? t.icon + ' ' : '') + t.name), t.is_default ? h('span', { class: 'tag o-blue' }, 'Predeterminada') : null, rec ? h('span', { class: 'tag o-purple' }, 'i:sync ' + { daily: 'Diaria', weekly: 'Semanal', monthly: 'Mensual' }[rec.freq]) : null,
        h('button', { class: 'btn sm', onclick: () => templateEditor(ctx, t, drawT) }, 'Editar'), h('button', { class: 'icon-btn', onclick: async () => { if (!await confirmBox('¿Eliminar plantilla?', { danger: true, ok: 'Eliminar' })) return; await A.del('/templates/' + t.id).catch(errToast); ctx.templates = ctx.templates.filter((x) => x.id !== t.id); drawT(); } }, 'i:trash')),
        rec ? h('div', { class: 'small faint' }, 'Próxima: ' + fmtDate(rec.next_run, true)) : null));
    });
    body.append(h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => templateEditor(ctx, null, drawT) }, '+ Nueva plantilla'),
      h('button', { class: 'btn', onclick: () => state.current && state.current.page && state.current.page.database_id === ctx.dbId ? templateEditor(ctx, { name: 'Desde «' + (state.current.page.title || 'página') + '»', from_page: state.current.page.id }, drawT) : toast('Abre una página de esta BD para usarla como plantilla') }, 'Usar la página abierta como plantilla')));
  };
  drawT();
  modal('Plantillas de «' + ctx.info.database.title + '»', body, { size: 'lg', actions: [{ label: 'Cerrar' }] });
}
function templateEditor(ctx, t, done) {
  const isNew = !t || !t.id;
  const tpl = JSON.parse(JSON.stringify(t || { name: 'Nueva plantilla', title: '', props: {}, blocks: [] }));
  const name = h('input', { class: 'input', value: tpl.name });
  const title = h('input', { class: 'input', value: tpl.title || '', placeholder: 'Título por defecto (admite {{fecha}})' });
  const icon = h('button', { class: 'btn', onclick: () => emojiPicker(icon, (e) => { tpl.icon = e; icon.innerHTML = e ? iconHtml(e) : 'Sin icono'; }) });
  icon.innerHTML = tpl.icon ? iconHtml(tpl.icon) : 'Sin icono';
  const isDef = h('input', { type: 'checkbox', checked: !!tpl.is_default });
  const content = h('textarea', { class: 'input', rows: 7, placeholder: 'Contenido (Markdown)\n## Objetivos\n- [ ] …' });
  content.value = tpl.from_page ? '(Se copiará el contenido de la página abierta)' : (tpl.blocks || []).map(blockToMdLine).join('\n');
  content.disabled = !!tpl.from_page;
  const propsBox = h('div');
  const editable = propList(ctx, (p) => ['select', 'status', 'multi_select', 'checkbox', 'person', 'date', 'number', 'text', 'url'].includes(p.type));
  const drawProps = () => {
    propsBox.innerHTML = '';
    editable.forEach((p) => {
      const cur = tpl.props[p.id];
      let input;
      if (p.options) { input = h('select', { class: 'select' }, h('option', { value: '' }, '—'), p.options.map((o) => h('option', { value: o.id, selected: (Array.isArray(cur) ? cur[0] : cur) === o.id }, o.name))); input.addEventListener('change', () => { tpl.props[p.id] = input.value ? (p.type === 'multi_select' ? [input.value] : input.value) : undefined; }); }
      else if (p.type === 'checkbox') { input = h('input', { type: 'checkbox', checked: !!cur }); input.addEventListener('change', () => { tpl.props[p.id] = input.checked; }); }
      else if (p.type === 'person') { input = h('select', { class: 'select' }, h('option', { value: '' }, '—'), h('option', { value: '@me', selected: cur === '@me' }, 'Quien crea la página'), state.members.map((m) => h('option', { value: m.id, selected: Array.isArray(cur) && cur[0] === m.id }, m.name))); input.addEventListener('change', () => { tpl.props[p.id] = input.value === '@me' ? '@me' : input.value ? [input.value] : undefined; }); }
      else if (p.type === 'date') { input = h('select', { class: 'select' }, h('option', { value: '' }, '—'), h('option', { value: '@today', selected: cur && cur.start === '@today' }, 'Fecha de creación')); input.addEventListener('change', () => { tpl.props[p.id] = input.value ? { start: '@today', end: null } : undefined; }); }
      else { input = h('input', { class: 'input', value: cur == null ? '' : cur }); input.addEventListener('input', () => { tpl.props[p.id] = input.value === '' ? undefined : p.type === 'number' ? +input.value : input.value; }); }
      propsBox.append(h('div', { class: 'row', style: { marginBottom: '4px' } }, h('span', { style: { width: '160px' }, class: 'small' }, p.name), input));
    });
  };
  drawProps();
  const rec = tpl.recurrence || {};
  const freq = h('select', { class: 'select' }, [['', 'No se repite'], ['daily', 'Cada día'], ['weekly', 'Cada semana'], ['monthly', 'Cada mes']].map(([k, l]) => h('option', { value: k, selected: (rec.freq || '') === k }, l)));
  const next = h('input', { class: 'input', type: 'datetime-local', value: rec.next_run ? new Date(rec.next_run).toISOString().slice(0, 16) : new Date(Date.now() + 864e5).toISOString().slice(0, 10) + 'T08:00' });
  modal(isNew ? 'Nueva plantilla' : 'Editar plantilla', h('div', null,
    h('label', { class: 'field' }, h('span', null, 'Nombre de la plantilla'), h('div', { class: 'row' }, icon, name)), h('label', { class: 'field' }, h('span', null, 'Título de la página'), title),
    h('label', { class: 'row small' }, isDef, 'Usar por defecto al crear páginas'),
    h('div', { class: 'menu-title' }, 'Propiedades por defecto'), propsBox,
    h('label', { class: 'field' }, h('span', null, 'Contenido'), content),
    h('div', { class: 'menu-title' }, 'Repetición (crea páginas automáticamente)'), h('div', { class: 'row' }, freq, next)),
  { size: 'lg', actions: [{ label: 'Cancelar' }, { label: 'Guardar', primary: true, onClick: async () => {
    const payload = { name: name.value, title: title.value, icon: tpl.icon || null, props: JSON.parse(JSON.stringify(tpl.props)), is_default: isDef.checked, recurrence: freq.value ? { freq: freq.value, next_run: new Date(next.value).toISOString() } : null };
    if (tpl.from_page) payload.from_page = tpl.from_page;
    else payload.blocks = (await A.post('/convert', { markdown: content.value })).blocks;
    const saved = isNew ? await A.post(`/databases/${ctx.dbId}/templates`, payload).catch(errToast) : await A.patch('/templates/' + tpl.id, payload).catch(errToast);
    if (!saved) return false;
    if (isNew) ctx.templates.push(saved); else Object.assign(ctx.templates.find((x) => x.id === saved.id) || {}, saved);
    if (payload.is_default) ctx.templates.forEach((x) => { if (x.id !== saved.id) x.is_default = false; });
    done && done();
  } }] });
}
function blockToMdLine(b) {
  const t = strip((b.content || {}).text || '');
  const kids = (b.children || []).map((k) => '  ' + blockToMdLine(k)).join('\n');
  const line = { h1: '# ', h2: '## ', h3: '### ', bulleted: '- ', numbered: '1. ', todo: b.content && b.content.checked ? '- [x] ' : '- [ ] ', quote: '> ', toggle: '- ' }[b.type] || '';
  return (b.type === 'divider' ? '---' : b.type === 'code' ? '```\n' + (b.content.code || '') + '\n```' : line + t) + (kids ? '\n' + kids : '');
}
function automationsModal(ctx) {
  const body = h('div');
  const statusOrSelect = propList(ctx, (p) => p.id !== 'title' && !['formula', 'rollup', 'created_time', 'created_by', 'last_edited_time', 'last_edited_by', 'unique_id'].includes(p.type));
  const drawA = () => {
    body.innerHTML = '';
    body.append(h('p', { class: 'small muted' }, 'Reglas «Cuando ocurre X, haz Y». Se ejecutan en el servidor al crear o modificar páginas de esta base de datos.'));
    ctx.automations.forEach((a) => {
      const tg = a.trigger || {};
      const tp = ctx.schema.props[tg.prop];
      const desc = tg.type === 'page_added' ? 'Cuando se añade una página' : `Cuando «${tp ? tp.name : '?'}» cambia${tg.to ? ' a ' + toLabel(tp, tg.to) : ''}`;
      const en = h('input', { type: 'checkbox', checked: a.enabled });
      en.addEventListener('change', async () => { await A.patch('/automations/' + a.id, { enabled: en.checked }).catch(errToast); a.enabled = en.checked; });
      body.append(h('div', { class: 'form-q' }, h('div', { class: 'row' }, en, h('b', { class: 'grow' }, a.name), h('button', { class: 'btn sm', onclick: () => automationEditor(ctx, a, drawA) }, 'Editar'), h('button', { class: 'icon-btn', onclick: async () => { if (!await confirmBox('¿Eliminar automatización?', { danger: true, ok: 'Eliminar' })) return; await A.del('/automations/' + a.id).catch(errToast); ctx.automations = ctx.automations.filter((x) => x.id !== a.id); drawA(); } }, 'i:trash')),
        h('div', { class: 'small muted' }, desc + ' → ' + (a.actions || []).map(actionLabel).join(', ')),
        h('div', { class: 'small faint' }, `Ejecuciones: ${a.run_count}` + (a.last_run ? ' · última ' + fmtDate(a.last_run, true) : '') + (a.last_error ? ' · ⚠ ' + a.last_error : ''))));
    });
    body.append(h('button', { class: 'btn primary', onclick: () => automationEditor(ctx, null, drawA) }, '+ Nueva automatización'));
  };
  const toLabel = (p, v) => { if (!p) return v; if (['todo', 'in_progress', 'done'].includes(v)) return 'grupo «' + C().STATUS_GROUPS.find((g) => g.id === v).name + '»'; if (p.options) return '«' + ((p.options.find((o) => o.id === v) || {}).name || v) + '»'; return '«' + v + '»'; };
  const actionLabel = (x) => ({ set_prop: 'fijar ' + ((ctx.schema.props[x.prop] || {}).name || '?'), notify: 'notificar', slack: 'Slack', webhook: 'webhook', add_page: 'crear página' }[x.type] || x.type);
  void statusOrSelect;
  drawA();
  modal('i:zap Automatizaciones', body, { size: 'lg', actions: [{ label: 'Cerrar' }] });
}
function automationEditor(ctx, a, done) {
  const isNew = !a;
  const au = JSON.parse(JSON.stringify(a || { name: 'Nueva automatización', trigger: { type: 'prop_changed' }, actions: [{ type: 'notify', user_id: '@actor', message: '«{{title}}» ha cambiado' }] }));
  const props = propList(ctx, (p) => p.id !== 'title' && !['formula', 'rollup', 'created_time', 'created_by', 'last_edited_time', 'last_edited_by', 'unique_id'].includes(p.type));
  const body = h('div');
  const draw2 = () => {
    body.innerHTML = '';
    const name = h('input', { class: 'input', value: au.name }); name.addEventListener('input', () => { au.name = name.value; });
    body.append(h('label', { class: 'field' }, h('span', null, 'Nombre'), name));
    const tt = h('select', { class: 'select' }, h('option', { value: 'page_added', selected: au.trigger.type === 'page_added' }, 'Se añade una página'), h('option', { value: 'prop_changed', selected: au.trigger.type === 'prop_changed' }, 'Cambia una propiedad'));
    tt.addEventListener('change', () => { au.trigger = { type: tt.value }; draw2(); });
    const trigRow = h('div', { class: 'row' }, h('b', { style: { width: '70px' } }, 'Cuando'), tt);
    if (au.trigger.type === 'prop_changed') {
      const ps = h('select', { class: 'select' }, h('option', { value: '' }, 'Propiedad…'), props.map((p) => h('option', { value: p.id, selected: au.trigger.prop === p.id }, p.name)));
      ps.addEventListener('change', () => { au.trigger.prop = ps.value; au.trigger.to = null; draw2(); });
      trigRow.append(ps);
      const p = ctx.schema.props[au.trigger.prop];
      if (p) {
        let to;
        if (p.type === 'status') to = h('select', { class: 'select' }, h('option', { value: '' }, 'a cualquier valor'), C().STATUS_GROUPS.map((g) => h('option', { value: g.id, selected: au.trigger.to === g.id }, 'grupo ' + g.name)), p.options.map((o) => h('option', { value: o.id, selected: au.trigger.to === o.id }, o.name)));
        else if (p.options) to = h('select', { class: 'select' }, h('option', { value: '' }, 'a cualquier valor'), p.options.map((o) => h('option', { value: o.id, selected: au.trigger.to === o.id }, o.name)));
        else if (p.type === 'checkbox') to = h('select', { class: 'select' }, h('option', { value: '' }, 'cualquier cambio'), h('option', { value: 'true', selected: au.trigger.to === 'true' || au.trigger.to === true }, 'a marcado'), h('option', { value: 'false', selected: au.trigger.to === 'false' || au.trigger.to === false }, 'a desmarcado'));
        if (to) { to.addEventListener('change', () => { au.trigger.to = to.value || null; }); trigRow.append(to); }
      }
    }
    body.append(trigRow, h('div', { class: 'menu-title', style: { marginTop: '12px' } }, 'Haz'));
    au.actions.forEach((act, i) => {
      const box = h('div', { class: 'form-q' });
      const ts = h('select', { class: 'select' }, [['set_prop', 'Fijar propiedad'], ['notify', 'Notificar en la plataforma'], ['slack', 'Enviar a Slack'], ['webhook', 'Llamar a un webhook (n8n, Zapier, Make…)'], ['add_page', 'Crear página en otra BD']].map(([k, l]) => h('option', { value: k, selected: act.type === k }, l)));
      ts.addEventListener('change', () => { au.actions[i] = { type: ts.value }; draw2(); });
      box.append(h('div', { class: 'row' }, ts, h('button', { class: 'icon-btn', onclick: () => { au.actions.splice(i, 1); draw2(); } }, 'i:close')));
      if (act.type === 'set_prop') {
        const ps = h('select', { class: 'select', style: { marginTop: '6px' } }, h('option', { value: '' }, 'Propiedad…'), props.map((p) => h('option', { value: p.id, selected: act.prop === p.id }, p.name)));
        ps.addEventListener('change', () => { act.prop = ps.value; act.value = null; draw2(); });
        box.append(ps);
        const p = ctx.schema.props[act.prop];
        if (p) {
          let v;
          if (p.type === 'date') v = h('select', { class: 'select' }, [['@today', 'Hoy'], ['@now', 'Ahora (con hora)'], ['@clear', 'Vaciar']].map(([k, l]) => h('option', { value: k, selected: act.value === k }, l)));
          else if (p.type === 'person') v = h('select', { class: 'select' }, h('option', { value: '@actor', selected: act.value === '@actor' }, 'Quien hizo el cambio'), state.members.map((m) => h('option', { value: JSON.stringify([m.id]), selected: JSON.stringify(act.value) === JSON.stringify([m.id]) }, m.name)));
          else if (p.options) v = h('select', { class: 'select' }, p.options.map((o) => h('option', { value: p.type === 'multi_select' ? JSON.stringify([o.id]) : o.id, selected: (p.type === 'multi_select' ? JSON.stringify(act.value) : act.value) === (p.type === 'multi_select' ? JSON.stringify([o.id]) : o.id) }, o.name)));
          else if (p.type === 'checkbox') v = h('select', { class: 'select' }, h('option', { value: 'true' }, 'Marcar'), h('option', { value: 'false', selected: act.value === false }, 'Desmarcar'));
          else v = h('input', { class: 'input', value: act.value == null ? '' : act.value });
          const read = () => { const x = v.value; act.value = p.type === 'checkbox' ? x === 'true' : x.startsWith('[') ? JSON.parse(x) : p.type === 'number' ? +x : x; };
          v.addEventListener('change', read); v.addEventListener('input', read); read();
          box.append(h('div', { style: { marginTop: '6px' } }, v));
        }
      }
      if (act.type === 'notify') {
        const people = propList(ctx, (p) => p.type === 'person');
        const us = h('select', { class: 'select', style: { marginTop: '6px' } }, h('option', { value: '@actor', selected: act.user_id === '@actor' }, 'A quien hizo el cambio'), people.map((p) => h('option', { value: 'prop:' + p.id, selected: act.user_id === 'prop:' + p.id }, 'A las personas en «' + p.name + '»')), state.members.map((m) => h('option', { value: m.id, selected: act.user_id === m.id }, m.name)));
        us.addEventListener('change', () => { act.user_id = us.value; }); if (!act.user_id) act.user_id = us.value;
        const msg = h('input', { class: 'input', style: { marginTop: '6px' }, value: act.message || '', placeholder: 'Mensaje: {{title}}, {{user}}, {{prop:Nombre}}, {{url}}' }); msg.addEventListener('input', () => { act.message = msg.value; });
        box.append(us, msg);
      }
      if (act.type === 'slack' || act.type === 'webhook') {
        const u = h('input', { class: 'input', style: { marginTop: '6px' }, value: act.webhook_url || act.url || '', placeholder: act.type === 'slack' ? 'https://hooks.slack.com/services/…' : 'https://tu-n8n/webhook/…' });
        u.addEventListener('input', () => { if (act.type === 'slack') act.webhook_url = u.value; else act.url = u.value; });
        box.append(u);
        if (act.type === 'slack') { const msg = h('input', { class: 'input', style: { marginTop: '6px' }, value: act.message || '', placeholder: '«{{title}}» actualizado por {{user}}: {{url}}' }); msg.addEventListener('input', () => { act.message = msg.value; }); box.append(msg); }
        else box.append(h('div', { class: 'small faint', style: { marginTop: '4px' } }, 'Se envía un POST JSON con la página, sus propiedades y los cambios.'));
      }
      if (act.type === 'add_page') {
        const dbs = state.tree.filter((p) => p.is_database);
        const ds = h('select', { class: 'select', style: { marginTop: '6px' } }, h('option', { value: '' }, 'Base de datos…'), dbs.map((d) => h('option', { value: d.id, selected: act.database_id === d.id }, d.title || 'Sin título')));
        ds.addEventListener('change', () => { act.database_id = ds.value; });
        const t = h('input', { class: 'input', style: { marginTop: '6px' }, value: act.title || '', placeholder: 'Título: {{title}}' }); t.addEventListener('input', () => { act.title = t.value; });
        box.append(ds, t);
      }
      body.append(box);
    });
    body.append(h('button', { class: 'btn', onclick: () => { au.actions.push({ type: 'set_prop' }); draw2(); } }, '+ Añadir acción'));
  };
  draw2();
  modal(isNew ? 'Nueva automatización' : 'Editar automatización', body, { size: 'lg', actions: [{ label: 'Cancelar' }, { label: 'Guardar', primary: true, onClick: async () => {
    if (au.trigger.type === 'prop_changed' && !au.trigger.prop) { toast('Elige la propiedad del disparador', 'err'); return false; }
    const saved = isNew ? await A.post(`/databases/${ctx.dbId}/automations`, au).catch(errToast) : await A.patch('/automations/' + au.id, au).catch(errToast);
    if (!saved) return false;
    if (isNew) ctx.automations.push(saved); else Object.assign(ctx.automations.find((x) => x.id === saved.id), saved);
    done();
  } }] });
}
function sprintsModal(ctx, redraw) {
  const body = h('div');
  const drawS = () => {
    body.innerHTML = '';
    body.append(h('p', { class: 'small muted' }, 'Ciclos de trabajo. Al completar el sprint actual, las tareas no completadas (según la propiedad de Estado o Casilla) pasan automáticamente al siguiente.'));
    const tbl = h('table', { class: 'list-table' }, h('tr', null, h('th', null, 'Sprint'), h('th', null, 'Fechas'), h('th', null, 'Estado'), h('th', null, 'Tareas'), h('th')));
    const sp = Object.values(ctx.schema.props).find((p) => p.type === 'sprint');
    ctx.sprints.forEach((s) => {
      const count = sp ? ctx.rows.filter((r) => r.props[sp.id] === s.id).length : 0;
      tbl.append(h('tr', null, h('td', null, s.name), h('td', { class: 'small' }, s.start_date.slice(0, 10) + ' → ' + s.end_date.slice(0, 10)), h('td', null, h('span', { class: 'tag o-' + (s.status === 'current' ? 'blue' : s.status === 'past' ? 'gray' : 'purple') }, { current: 'Actual', past: 'Pasado', future: 'Futuro' }[s.status])), h('td', null, count),
        h('td', null, s.status === 'current' ? h('button', { class: 'btn sm primary', onclick: async () => { if (!await confirmBox(`¿Completar «${s.name}»? Las tareas pendientes pasarán al siguiente sprint.`)) return; const r = await A.post(`/sprints/${s.id}/complete`).catch(errToast); if (r) { toast(`${r.moved} tareas transferidas a «${r.next.name}»`); await ctx.refreshAll(); drawS(); } } }, 'Completar sprint') : null)));
    });
    body.append(tbl);
    const len = h('input', { class: 'input', type: 'number', value: 14, style: { width: '80px' } });
    body.append(h('div', { class: 'row', style: { marginTop: '12px' } }, h('button', { class: 'btn', onclick: async () => { const s = await A.post(`/databases/${ctx.dbId}/sprints`, { length_days: +len.value || 14 }).catch(errToast); if (s) { await ctx.refreshAll(); drawS(); } } }, '+ Nuevo sprint'), 'de', len, 'días',
      h('span', { class: 'grow' }), h('button', { class: 'btn', onclick: async () => { const cur = ctx.sprints.find((s) => s.status === 'current'); const spp = Object.values(ctx.schema.props).find((p) => p.type === 'sprint'); if (!cur || !spp) return toast('Crea un sprint primero', 'err'); const v = await A.post(`/databases/${ctx.dbId}/views`, { name: 'Sprint actual', type: 'board', config: { group_by: (Object.values(ctx.schema.props).find((p) => p.type === 'status') || {}).id, filter: { op: 'and', rules: [{ prop: spp.id, cond: 'is', value: cur.id }] }, visible: [] } }).catch(errToast); if (v) { ctx.views.push(v); redraw(); toast('Vista «Sprint actual» creada'); } } }, 'Crear vista de tablero del sprint actual')));
  };
  drawS();
  modal('i:flag Sprints', body, { size: 'lg', actions: [{ label: 'Cerrar' }] });
}

// ───────── Propiedades en la página de una fila ─────────
export function renderRowProps(container, data, onChange) {
  const schema = data.database.schema;
  const row = { id: data.page.id, title: data.page.title, props: data.page.props || {} };
  const canEdit = ['edit', 'full'].includes(data.level);
  const ctx = { dbId: data.database.id, schema, computed: { [row.id]: data.computed || {} }, relTitles: data.relTitles || {}, users: state.membersById, canEdit, sprints: [],
    setProp: (r, pid, val) => { row.props[pid] = val; data.page.props = row.props; draw(); A.patch('/pages/' + row.id, { props: { [pid]: val } }).then(() => onChange && onChange()).catch(errToast); },
    setTitle: () => {}, refresh: () => draw(), info: { database: data.database } };
  if (Object.values(schema.props).some((p) => p.type === 'sprint')) A.get('/databases/' + data.database.id).then((i) => { ctx.sprints = i.sprints; draw(); }).catch(() => {});
  const hidden = new Set(JSON.parse(localStorage.getItem('bq-hidden-props-' + data.database.id) || '[]'));
  let showAll = false;
  const draw = () => {
    container.innerHTML = '';
    const panel = h('div', { class: 'props-panel' });
    let hiddenCount = 0;
    schema.order.forEach((pid) => {
      const p = schema.props[pid]; if (!p || p.type === 'title') return;
      const v = row.props[pid];
      const empty = v == null || v === '' || (Array.isArray(v) && !v.length);
      if (!showAll && (hidden.has(pid) || (empty && hidden.has('__empty')) )) { hiddenCount++; return; }
      const val = h('div', { class: 'prop-val' });
      const content = cellView(p, row, ctx);
      if (content) val.append(content); else val.append(h('span', { class: 'empty' }, ['formula', 'rollup', 'created_time', 'created_by', 'last_edited_by', 'last_edited_time', 'unique_id'].includes(p.type) ? '—' : 'Vacío'));
      if (canEdit && !['formula', 'rollup', 'created_time', 'created_by', 'last_edited_by', 'last_edited_time', 'unique_id', 'checkbox'].includes(p.type)) val.addEventListener('click', (e) => { if (e.target.closest('a,input')) return; editCell(val, p, row, ctx); });
      const nameEl = h('div', { class: 'prop-name' }, h('span', { class: 'prop-type-ico' }, TYPE_ICON[p.type]), h('span', { class: 'ellipsis' }, p.name));
      nameEl.addEventListener('click', () => menu(nameEl, [
        canEdit ? { label: 'Editar propiedad', icon: 'i:settings', onClick: () => propSettings(Object.assign(ctx, { refreshAll: async () => { const d = await A.get('/pages/' + row.id); Object.assign(data, d); renderRowProps(container, data, onChange); } }), p) } : null,
        p.type === 'ai' && canEdit ? { label: 'Rellenar con IA', icon: 'i:sparkles', onClick: async () => { await A.post(`/databases/${ctx.dbId}/props/${p.id}/autofill`, { row_ids: [row.id] }).catch(errToast); onChange && onChange(true); } } : null,
        { label: hidden.has(pid) ? 'Mostrar siempre' : 'Ocultar en las páginas', icon: 'i:eye', onClick: () => { hidden.has(pid) ? hidden.delete(pid) : hidden.add(pid); localStorage.setItem('bq-hidden-props-' + data.database.id, JSON.stringify([...hidden])); draw(); } },
      ]));
      panel.append(h('div', { class: 'prop-line' }, nameEl, val));
    });
    const foot = h('div', { class: 'row', style: { marginTop: '4px' } });
    if (hiddenCount || showAll) foot.append(h('button', { class: 'btn sm ghost', onclick: () => { showAll = !showAll; draw(); } }, showAll ? 'Ocultar propiedades' : `${hiddenCount} propiedades ocultas`));
    if (canEdit) foot.append(h('button', { class: 'btn sm ghost', onclick: (e) => addPropMenu(e.currentTarget, Object.assign(ctx, { views: [], refreshAll: async () => { const d = await A.get('/pages/' + row.id); Object.assign(data, d); renderRowProps(container, data, onChange); } })) }, '+ Añadir propiedad'));
    foot.append(h('button', { class: 'btn sm ghost', onclick: () => { hidden.has('__empty') ? hidden.delete('__empty') : hidden.add('__empty'); localStorage.setItem('bq-hidden-props-' + data.database.id, JSON.stringify([...hidden])); draw(); } }, hidden.has('__empty') ? 'Mostrar vacías' : 'Ocultar vacías'));
    panel.append(foot);
    container.append(panel);
  };
  draw();
}

/** Abre una fila (página de BD) en el panel lateral */
export function openRow(id, mode = 'side') { if (mode !== 'full' && state.openPeek) state.openPeek(id, mode); else go('/p/' + id); }
