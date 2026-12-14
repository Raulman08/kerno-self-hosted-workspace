// Kerno — aplicación principal
import { h, ico, ensureFont, fontStack, fontPicker, $, $$, esc, strip, debounce, toast, errToast, popover, menu, modal, emojiPicker, pickFile, iconHtml, avatar, fmtDate, relTime, copyText, promptBox, confirmBox, todayIso, isoDay, closeAllPops, download, pushUndo, isMouseSelecting } from './ui.js';
import * as A from './api.js';
import { state, go, setTitle, titleOf } from './state.js';
import { PageEditor } from './editor.js';
import { renderDatabase, renderRowProps } from './database.js';

const app = document.getElementById('app');
const LS = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } } };
const expanded = new Set(LS.get('bq-expanded', []));
const saveExpanded = () => LS.set('bq-expanded', [...expanded].slice(-800));
let shell = null, unread = 0;

// Tema
const theme = LS.get('bq-theme', 'auto');
if (theme !== 'auto') document.documentElement.dataset.theme = theme;

// ───────── Arranque ─────────
async function boot() {
  A.bus.on('unauthorized', () => { if (state.me) location.reload(); });
  let st;
  try { st = await A.get('/auth/status', { allow401: true }); } catch (e) { app.innerHTML = ''; app.append(h('div', { class: 'boot' }, 'No se puede conectar con el servidor. ', h('button', { class: 'btn', onclick: () => location.reload() }, 'Reintentar'))); return; }
  const accounts = ((await A.get('/auth/accounts', { allow401: true }).catch(() => null)) || {}).accounts || [];
  let chosen = false; try { chosen = sessionStorage.getItem('bq-chosen') === '1'; } catch { /* */ }
  // Varias cuentas recordadas: al entrar se elige con cuál (una vez por visita)
  if ((!st.user && accounts.length) || (st.user && accounts.length >= 2 && !chosen)) return accountChooser(st, accounts);
  if (!st.user) return authScreen(st);
  markChosen();
  state.accounts = accounts;
  await loadSession();
  renderShell();
  A.ws.connect();
  route();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  watchBuild();
}
async function loadSession() {
  const me = await A.get('/me');
  state.me = me.user; state.workspaces = me.workspaces;
  applyPrefs(state.me.prefs);
  const saved = LS.get('bq-ws', null);
  state.ws = me.workspaces.find((w) => w.id === saved) || me.workspaces[0];
  if (!state.ws) { const w = await A.post('/workspaces', { name: 'Mi espacio' }); state.workspaces = [Object.assign(w, { role: 'owner' })]; state.ws = state.workspaces[0]; }
  LS.set('bq-ws', state.ws.id);
  await Promise.all([loadMembers(), loadTree(), loadTeamspaces(), A.get('/ai/status').then((a) => { state.ai = a; }).catch(() => {}), loadUnread()]);
  A.ws.sub('ws:' + state.ws.id);
}
async function loadMembers() { state.members = await A.get(`/workspaces/${state.ws.id}/members`); state.membersById = Object.fromEntries(state.members.map((m) => [m.id, m])); }
async function loadTree() { const t = await A.get(`/workspaces/${state.ws.id}/tree`); state.tree = t.pages; state.favorites = t.favorites; t.pages.forEach((p) => setTitle(p.id, p.title, p.icon)); }
async function loadTeamspaces() { state.teamspaces = await A.get(`/workspaces/${state.ws.id}/teamspaces`).catch(() => []); }
async function loadUnread() { const n = await A.get('/notifications').catch(() => []); unread = n.filter((x) => !x.read).length; }

const markChosen = () => { try { sessionStorage.setItem('bq-chosen', '1'); } catch { /* */ } };
/** Antes de cambiar de cuenta: no puede haber cambios pendientes de enviar, y se vacía la caché de datos de la cuenta anterior */
async function leaveAccount() {
  if (A.queueLength && A.queueLength() > 0) { toast('Hay cambios sin sincronizar (sin conexión). Espera a que se envíen antes de cambiar de cuenta.', 'err'); return false; }
  try { const keys = await caches.keys(); await Promise.all(keys.filter((k) => k.endsWith('-api')).map((k) => caches.delete(k))); } catch { /* sin caché */ }
  try { localStorage.removeItem('bq-ws'); } catch { /* */ }
  return true;
}
async function switchAccount(id) {
  if (!await leaveAccount()) return;
  try { await A.post('/auth/switch', { user_id: id }); markChosen(); location.href = '/'; } catch (e) { errToast(e); }
}
async function logoutCurrent(all) {
  if (!await leaveAccount()) return;
  const r = await A.post('/auth/logout', all ? { all: true } : {}).catch(() => null);
  try { sessionStorage.removeItem('bq-chosen'); } catch { /* */ }
  location.href = '/';
  return r;
}
/** Pantalla «Elige una cuenta» */
function accountChooser(st, accounts) {
  app.innerHTML = '';
  const card = h('div', { class: 'auth-card' });
  const draw = () => {
    card.innerHTML = '';
    const list = h('div', { class: 'acct-list' }, accounts.map((a) => {
      const row = h('div', { class: 'acct-row', tabindex: '0', role: 'button' },
        h('span', { class: 'avatar acct-avatar', style: { background: a.color || '#888' } }, (a.name || a.email || '?').split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase()),
        h('span', { class: 'acct-text' }, h('b', { class: 'ellipsis' }, a.name || a.email), h('span', { class: 'small muted ellipsis' }, a.email)),
        a.active ? h('span', { class: 'tag o-green' }, 'Abierta') : null,
        h('button', { class: 'icon-btn acct-forget', title: 'Quitar esta cuenta de este dispositivo', onclick: async (e) => {
          e.stopPropagation();
          if (!await confirmBox(`¿Quitar «${a.email}» de este dispositivo? Tendrás que volver a iniciar sesión para usarla aquí.`, { ok: 'Quitar' })) return;
          await A.post('/auth/forget', { user_id: a.id }).catch(errToast);
          accounts = accounts.filter((x) => x.id !== a.id);
          if (a.active) st.user = null;
          if (!accounts.length) return authScreen(st); draw();
        } }, 'i:close'));
      const pick = async () => {
        row.classList.add('busy');
        if (a.active) { markChosen(); location.href = location.pathname === '/' ? '/' : location.href; return; }
        await switchAccount(a.id); row.classList.remove('busy');
      };
      row.addEventListener('click', pick);
      row.addEventListener('keydown', (e) => { if (e.key === 'Enter') pick(); });
      return row;
    }));
    card.append(h('img', { class: 'logo', src: '/icons/icon.svg', alt: '' }), h('h1', null, 'Elige una cuenta'), h('p', { class: 'muted' }, 'Cuentas con la sesión abierta en este dispositivo.'), list,
      h('button', { class: 'btn acct-add', onclick: () => authScreen(st, { adding: true, accounts }) }, 'i:plus Iniciar sesión con otra cuenta'));
  };
  draw();
  app.append(h('div', { class: 'auth' }, card));
}

function authScreen(st, opts = {}) {
  app.innerHTML = '';
  let mode = st.needsSetup ? 'register' : 'login';
  const card = h('div', { class: 'auth-card' });
  const draw = () => {
    card.innerHTML = '';
    const err = h('div', { class: 'err' });
    const email = h('input', { class: 'input', type: 'email', autocomplete: 'email', required: true });
    const pass = h('input', { class: 'input', type: 'password', autocomplete: mode === 'login' ? 'current-password' : 'new-password', required: true, minlength: 8 });
    const name = h('input', { class: 'input', autocomplete: 'name' });
    const form = h('form', null,
      mode === 'register' ? h('label', { class: 'field' }, h('span', null, 'Nombre'), name) : null,
      h('label', { class: 'field' }, h('span', null, 'Email'), email), h('label', { class: 'field' }, h('span', null, 'Contraseña' + (mode === 'register' ? ' (mín. 8 caracteres)' : '')), pass),
      h('button', { class: 'btn primary', type: 'submit' }, mode === 'login' ? 'Entrar' : 'Crear cuenta'), err);
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); err.textContent = '';
      try { if (opts.adding && !await leaveAccount()) return; await A.post(mode === 'login' ? '/auth/login' : '/auth/register', { email: email.value, password: pass.value, name: name.value }, { allow401: true }); markChosen(); location.href = '/'; } catch (x) { err.textContent = x.message; }
    });
    const swap = (to) => (e) => { e.preventDefault(); mode = to; draw(); };
    const link = mode === 'register'
      ? h('p', { class: 'switch-link' }, '¿Ya tienes cuenta? ', h('a', { href: '#', onclick: swap('login') }, 'Inicia sesión'))
      : st.signup
        ? h('p', { class: 'switch-link' }, '¿No tienes cuenta? ', h('a', { href: '#', onclick: swap('register') }, st.needsSetup ? 'Crea la cuenta de administración' : 'Regístrate'))
        : h('p', { class: 'switch-link' }, '¿No tienes cuenta? El registro está cerrado: pide una invitación al administrador.');
    const title = mode === 'login' ? 'Inicia sesión' : st.needsSetup ? 'Configura Kerno' : 'Crea tu cuenta';
    const sub = mode === 'login' ? 'Entra en tu espacio de trabajo.' : st.needsSetup ? 'Crea la cuenta de administración. Empezarás con un espacio vacío y una pequeña guía de primeros pasos.' : 'Crea tu cuenta para empezar.';
    const back = opts.accounts && opts.accounts.length ? h('p', { class: 'switch-link' }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); accountChooser(st, opts.accounts); } }, '← Volver a mis cuentas')) : st.user ? h('p', { class: 'switch-link' }, h('a', { href: '/', onclick: (e) => { e.preventDefault(); markChosen(); location.href = '/'; } }, '← Volver a ' + (st.user.name || st.user.email))) : null;
    card.append(h('img', { class: 'logo', src: '/icons/icon.svg', alt: '' }), h('h1', null, opts.adding && mode === 'login' ? 'Añadir otra cuenta' : title), h('p', { class: 'muted' }, opts.adding && mode === 'login' ? 'Inicia sesión con otra cuenta. La actual seguirá disponible para cambiar entre ellas.' : sub), form, link, back);
    setTimeout(() => (mode === 'register' ? name : email).focus(), 0);
  };
  draw();
  app.append(h('div', { class: 'auth' }, card));
}

// ───────── Apariencia: fuente de la app y tamaño del texto ─────────
const WIDTHS = { normal: ['Normal', 'Columna centrada, cómoda para leer'], wide: ['Ancha', 'Más espacio a los lados'], full: ['Completa', 'Ocupa todo el ancho de la ventana'] };
const TEXT_SIZES = { s: ['Pequeño', 0.9], m: ['Normal', 1], l: ['Grande', 1.12], xl: ['Muy grande', 1.25] };
function applyPrefs(prefs) {
  prefs = prefs || {};
  const root = document.documentElement;
  if (prefs.font) { ensureFont(prefs.font); root.style.setProperty('--app-font', fontStack(prefs.font)); } else root.style.removeProperty('--app-font');
  root.style.setProperty('--text-scale', String((TEXT_SIZES[prefs.text_size] || TEXT_SIZES.m)[1]));
}
async function savePrefs(patch) {
  const r = await A.patch('/me', { prefs: patch }).catch(errToast);
  if (r) { state.me.prefs = r.user.prefs; applyPrefs(state.me.prefs); }
  return r;
}

// ───────── Actualizaciones: si el servidor tiene una versión nueva, recargar ─────────
function watchBuild() {
  const mine = (document.querySelector('meta[name="bloques-build"]') || {}).content;
  if (!mine) return;
  let warned = false;
  const check = async () => {
    try {
      const r = await fetch('/api/auth/status', { cache: 'no-store', credentials: 'same-origin' });
      const st = await r.json();
      if (!st.build || st.build === mine) return;
      const typing = document.activeElement && (document.activeElement.isContentEditable || /INPUT|TEXTAREA/.test(document.activeElement.tagName));
      if (!typing || document.hidden) { location.reload(); return; }
      if (!warned) { warned = true; toast('Hay una versión nueva de Kerno: se aplicará al recargar la página'); }
    } catch { /* sin conexión */ }
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  setInterval(check, 5 * 60 * 1000);
}

// ───────── Shell ─────────
function renderShell() {
  app.innerHTML = '';
  const sidebar = h('aside', { class: 'sidebar' });
  const main = h('main', { class: 'main' });
  const sh = h('div', { class: 'shell' + (LS.get('bq-side', true) && innerWidth > 860 ? '' : ' side-closed') }, sidebar, h('div', { class: 'side-backdrop', onclick: () => toggleSide(false) }), main);
  app.append(sh);
  shell = { root: sh, sidebar, main };
  renderSidebar();
  A.bus.on('ws:tree-changed', debounce(async () => { await loadTree(); renderSidebar(); }, 300));
  A.bus.on('ws:notification', (m) => { unread++; renderSidebar(); toast('i:bell ' + m.notification.message); if (window.Notification && Notification.permission === 'granted' && document.hidden) new Notification('Kerno', { body: m.notification.message }); });
  A.bus.on('offline', (on) => { const b = $('.offline-banner'); if (on && !b) shell.main.prepend(h('div', { class: 'offline-banner' }, 'Sin conexión: los cambios se guardan localmente y se sincronizarán al volver la red (' + A.queueLength() + ' pendientes).')); if (!on && b) b.remove(); });
  A.bus.on('synced', () => toast('Cambios sin conexión sincronizados'));
  document.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'k' && !e.target.closest('.rt')) { e.preventDefault(); openSearch(); }
    if (mod && e.key.toLowerCase() === 'p' && e.shiftKey) { e.preventDefault(); openSearch(); }
    if (mod && e.key === '\\') { e.preventDefault(); toggleSide(); }
    if (mod && e.altKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newPage(); }
  });
  window.addEventListener('popstate', route);
  state.router = (path) => { closeAllPops(); if (location.pathname + location.hash !== path) history.pushState(null, '', path); route(); };
  state.openPeek = openPeek;
}
function toggleSide(force) {
  const closed = force === undefined ? !shell.root.classList.contains('side-closed') : !force;
  shell.root.classList.toggle('side-closed', closed);
  if (innerWidth > 860) LS.set('bq-side', !closed);
}
function sideItem(icon, label, onclick, extra) { return h('div', { class: 'side-item', onclick }, h('span', { class: 'ico' }, icon), h('span', { class: 'grow ellipsis' }, label), extra || null); }
function renderSidebar() {
  const sb = shell.sidebar;
  const scroll = $('.side-scroll', sb); const top = scroll ? scroll.scrollTop : 0;
  sb.innerHTML = '';
  const wsBtn = h('div', { class: 'ws-switch' }, h('span', { class: 'ws-icon', html: iconHtml(state.ws.icon || 'i:blocks') }), h('span', { class: 'grow ellipsis' }, state.ws.name), h('button', { class: 'icon-btn', title: 'Cerrar barra lateral (Ctrl+\\)', onclick: (e) => { e.stopPropagation(); toggleSide(false); } }, 'i:chevrons-left'));
  wsBtn.addEventListener('click', () => menu(wsBtn, [
    { title: state.me.email },
    ...state.workspaces.map((w) => ({ label: w.name, iconHtml: true, icon: iconHtml(w.icon || 'i:blocks'), checked: w.id === state.ws.id, onClick: async () => { LS.set('bq-ws', w.id); location.href = '/'; } })),
    { label: 'Nuevo espacio de trabajo', icon: 'i:plus', onClick: async () => { const n = await promptBox('Nombre del espacio de trabajo', ''); if (n) { const w = await A.post('/workspaces', { name: n }).catch(errToast); if (w) { LS.set('bq-ws', w.id); location.href = '/'; } } } },
    { sep: true }, { label: 'Ajustes y miembros', icon: 'i:settings', onClick: () => go('/settings') },
    { label: 'Tema', icon: 'i:contrast', children: () => [['auto', 'Automático'], ['light', 'Claro'], ['dark', 'Oscuro']].map(([k, l]) => ({ label: l, checked: LS.get('bq-theme', 'auto') === k, onClick: () => { LS.set('bq-theme', k); if (k === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = k; } })) },
    { sep: true },
    { label: 'Cambiar de cuenta', icon: 'i:users', children: () => [
      ...(state.accounts || []).map((a) => ({ label: (a.name || a.email) + (a.active ? '' : ''), right: a.active ? 'actual' : a.email, checked: a.active, onClick: () => { if (!a.active) switchAccount(a.id); } })),
      { sep: true },
      { label: 'Añadir otra cuenta', icon: 'i:plus', onClick: () => authScreen({ user: state.me, signup: false }, { adding: true }) },
    ] },
    { label: 'Cerrar sesión' + ((state.accounts || []).length > 1 ? ' (esta cuenta)' : ''), icon: 'i:logout', onClick: () => logoutCurrent(false) },
    (state.accounts || []).length > 1 ? { label: 'Cerrar sesión en todas las cuentas', icon: 'i:logout', danger: true, onClick: () => logoutCurrent(true) } : null,
  ].filter(Boolean)));
  sb.append(h('div', { class: 'side-top' }, wsBtn,
    sideItem('i:search', 'Buscar', openSearch, h('span', { class: 'kbd' }, 'Ctrl K')),
    sideItem('i:sparkles', 'Preguntar a la IA', openAsk),
    sideItem('i:home', 'Inicio', () => go('/')),
    sideItem('i:bell', 'Bandeja', () => go('/inbox'), unread ? h('span', { class: 'tag o-red' }, unread) : null),
    sideItem('i:calendar', 'Calendario', () => go('/calendar')),
    sideItem('i:mail', 'Correo', () => go('/mail')),
    sideItem('i:settings', 'Ajustes', () => go('/settings')),
    sideItem('i:plus', 'Nueva página', () => newPage())));
  const sc = h('div', { class: 'side-scroll' });
  const favs = state.favorites.map((id) => state.tree.find((p) => p.id === id)).filter(Boolean);
  if (favs.length) sc.append(section('Favoritos', favs.map((p) => treeNode(p, 0, true))));
  state.teamspaces.forEach((t) => {
    const roots = state.tree.filter((p) => p.teamspace_id === t.id && !p.parent_id);
    sc.append(section(h('span', null, (t.icon || 'i:users') + ' ' + t.name), roots.map((p) => treeNode(p, 0)), () => newPage({ teamspace_id: t.id }), { teamspace_id: t.id }));
  });
  const shared = state.tree.filter((p) => !p.parent_id && !p.teamspace_id && !p.is_private && !(p.is_inline));
  sc.append(section('Espacio de trabajo', shared.map((p) => treeNode(p, 0)), state.ws.role !== 'guest' ? () => newPage() : null, { teamspace_id: null, is_private: false }));
  const priv = state.tree.filter((p) => !p.parent_id && p.is_private);
  sc.append(section('Privado', priv.map((p) => treeNode(p, 0)), state.ws.role !== 'guest' ? () => newPage({ is_private: true }) : null, { is_private: true }));
  // Páginas compartidas conmigo cuyo padre no veo
  const ids = new Set(state.tree.map((p) => p.id));
  const orphans = state.tree.filter((p) => p.parent_id && !ids.has(p.parent_id));
  if (orphans.length) sc.append(section('Compartido conmigo', orphans.map((p) => treeNode(p, 0))));
  sc.append(h('div', { class: 'side-section' }, sideItem('i:inbox', 'Importar (Notion, Trello…)', () => openImport()), sideItem('i:pen', 'Captura rápida', () => go('/clip')), sideItem('i:trash', 'Papelera', () => go('/trash'))));
  sb.append(sc);
  sc.scrollTop = top;
  markActive();
}
function section(title, nodes, onAdd, dropTarget) {
  const head = h('div', { class: 'side-section-title' }, h('span', null, title), onAdd ? h('button', { class: 'icon-btn', title: 'Añadir página', onclick: onAdd }, 'i:plus') : null);
  const s = h('div', { class: 'side-section' }, head, ...nodes);
  if (dropTarget) {
    head.addEventListener('dragover', (e) => { if (dragPage) { e.preventDefault(); head.style.background = 'var(--accent-soft)'; } });
    head.addEventListener('dragleave', () => { head.style.background = ''; });
    head.addEventListener('drop', async (e) => { head.style.background = ''; if (!dragPage) return; e.preventDefault(); await movePage(dragPage, Object.assign({ parent_id: null }, dropTarget)); });
  }
  if (!nodes.length && onAdd) s.append(h('div', { class: 'tree-empty' }, 'Sin páginas'));
  return s;
}
let dragPage = null;
function treeNode(p, depth, flat) {
  const kids = flat ? [] : state.tree.filter((c) => c.parent_id === p.id);
  const open = expanded.has(p.id) && !flat;
  const node = h('div', { class: 'tree-node' });
  const tw = h('span', { class: 'tw' + (open ? ' open' : '') }, 'i:chevron-right');
  tw.addEventListener('click', (e) => { e.stopPropagation(); if (open) expanded.delete(p.id); else expanded.add(p.id); saveExpanded(); renderSidebar(); });
  const row = h('div', { class: 'tree-row', dataset: { id: p.id }, style: { paddingLeft: 4 + depth * 14 + 'px' }, draggable: 'true' }, tw,
    h('span', { class: 'tico', html: iconHtml(p.icon || (p.is_database ? 'i:database' : 'i:page')) }), h('span', { class: 'tt' }, p.title || 'Sin título'),
    h('span', { class: 'tact' }, h('button', { class: 'icon-btn', title: 'Más', onclick: (e) => { e.stopPropagation(); pageMenu(e.currentTarget, p); } }, 'i:more'), !p.is_database ? h('button', { class: 'icon-btn', title: 'Añadir subpágina', onclick: (e) => { e.stopPropagation(); expanded.add(p.id); saveExpanded(); newPage({ parent_id: p.id }); } }, 'i:plus') : null));
  row.addEventListener('click', (e) => { if (row._suppressClick) { row._suppressClick = false; e.preventDefault(); return; } go('/p/' + p.id); if (innerWidth <= 860) toggleSide(false); });
  bindLongPress(row, (pt) => { row._suppressClick = true; row.classList.add('pressed'); pageMenu({ x: pt.x, y: pt.y }, p, () => row.classList.remove('pressed')); });
  row.addEventListener('dragstart', (e) => { dragPage = p.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', location.origin + '/p/' + p.id); });
  row.addEventListener('dragend', () => { dragPage = null; $$('.tree-row').forEach((r) => r.classList.remove('drop-in', 'drop-before', 'drop-after')); });
  row.addEventListener('dragover', (e) => {
    if (!dragPage || dragPage === p.id) return;
    e.preventDefault();
    const r = row.getBoundingClientRect(); const y = e.clientY - r.top;
    row.classList.remove('drop-in', 'drop-before', 'drop-after');
    row.classList.add(y < r.height * 0.25 ? 'drop-before' : y > r.height * 0.75 ? 'drop-after' : p.is_database ? 'drop-after' : 'drop-in');
  });
  row.addEventListener('dragleave', () => row.classList.remove('drop-in', 'drop-before', 'drop-after'));
  row.addEventListener('drop', async (e) => {
    e.preventDefault();
    const zone = row.classList.contains('drop-in') ? 'in' : row.classList.contains('drop-before') ? 'before' : 'after';
    row.classList.remove('drop-in', 'drop-before', 'drop-after');
    const id = dragPage; dragPage = null;
    if (!id || id === p.id) return;
    if (zone === 'in') { expanded.add(p.id); saveExpanded(); return movePage(id, { parent_id: p.id }); }
    const sibs = state.tree.filter((x) => x.parent_id === p.parent_id && x.teamspace_id === p.teamspace_id && x.id !== id).sort((a, b) => a.position - b.position);
    const i = sibs.findIndex((x) => x.id === p.id);
    const pos = zone === 'before' ? (sibs[i - 1] ? (sibs[i - 1].position + p.position) / 2 : p.position - 1) : (sibs[i + 1] ? (sibs[i + 1].position + p.position) / 2 : p.position + 1);
    movePage(id, { parent_id: p.parent_id || null, teamspace_id: p.parent_id ? undefined : p.teamspace_id || null, is_private: p.parent_id ? undefined : p.is_private, position: pos });
  });
  node.append(row);
  if (open) {
    const box = h('div');
    kids.sort((a, b) => a.position - b.position).forEach((k) => box.append(treeNode(k, depth + 1)));
    if (!kids.length) box.append(h('div', { class: 'tree-empty', style: { paddingLeft: 30 + depth * 14 + 'px' } }, p.is_database ? 'Las filas se ven dentro de la BD' : 'Sin subpáginas'));
    node.append(box);
  }
  if (!kids.length) tw.style.opacity = p.is_database ? '.35' : '.6';
  return node;
}
async function movePage(id, patch) {
  Object.keys(patch).forEach((k) => patch[k] === undefined && delete patch[k]);
  try { await A.patch('/pages/' + id, patch); await loadTree(); renderSidebar(); } catch (e) { errToast(e); }
}
function markActive() { const m = location.pathname.match(/^\/p\/([0-9a-f-]{36})/); $$('.tree-row', shell.sidebar).forEach((r) => r.classList.toggle('active', !!m && r.dataset.id === m[1])); }
/**
 * Mantener pulsado (táctil o ratón, ~0,5 s) o clic derecho → callback({x, y}).
 * Cancela si el dedo/ratón se mueve (para no interferir con el desplazamiento ni con arrastrar).
 */
let lpGuardUntil = 0;
// Tras soltar una pulsación larga táctil, el navegador emite mousedown/click «de compatibilidad»: se ignoran
['mousedown', 'click'].forEach((t) => document.addEventListener(t, (e) => { if (Date.now() < lpGuardUntil && !e.target.closest('.pop')) { e.stopImmediatePropagation(); e.preventDefault(); } }, true));
function bindLongPress(el, cb, delay = 480) {
  let timer = null, start = null, fired = false, firedAt = 0, firedTouch = false;
  const cancel = () => { clearTimeout(timer); timer = null; el.classList.remove('pressing'); if (el._dragOff) { el.draggable = true; el._dragOff = false; } };
  el.addEventListener('pointerdown', (e) => {
    // Cualquier pulsación nueva (también el botón derecho) olvida la pulsación larga anterior
    fired = false; el._suppressClick = false;
    if (e.button !== 0 || e.target.closest('button')) return;
    start = { x: e.clientX, y: e.clientY };
    // En pantallas táctiles el arrastre nativo competiría con la pulsación larga
    if (e.pointerType !== 'mouse' && el.draggable) { el.draggable = false; el._dragOff = true; }
    el.style.setProperty('--lp-ms', delay + 'ms');
    el.style.setProperty('--lp-x', (e.clientX - el.getBoundingClientRect().left) + 'px');
    el.classList.remove('lp-done'); el.classList.add('pressing');
    timer = setTimeout(() => {
      timer = null; fired = true; firedAt = Date.now(); firedTouch = e.pointerType !== 'mouse'; el.classList.remove('pressing');
      void el.offsetWidth; el.classList.add('lp-done');
      setTimeout(() => el.classList.remove('lp-done'), 420);
      if (navigator.vibrate) navigator.vibrate(12);
      cb(start);
    }, delay);
  });
  el.addEventListener('pointermove', (e) => { if (timer && start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) cancel(); });
  ['pointerup', 'pointercancel', 'pointerleave', 'dragstart'].forEach((ev) => el.addEventListener(ev, (e) => {
    if (timer) cancel(); else if (el._dragOff) { el.draggable = true; el._dragOff = false; }
    if (ev === 'pointerup' && fired && e.pointerType !== 'mouse') lpGuardUntil = Date.now() + 450;
  }));
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    // Al mantener el dedo, el móvil también lanza «contextmenu»: ese ya lo ha resuelto la pulsación larga
    if (fired && firedTouch && Date.now() - firedAt < 1500) return;
    cancel(); fired = false; el._suppressClick = false; cb({ x: e.clientX, y: e.clientY });
  });
}
function pageMenu(anchor, p, onClose) {
  const fav = state.favorites.includes(p.id);
  menu(anchor, [
    { label: fav ? 'Quitar de favoritos' : 'Añadir a favoritos', icon: fav ? 'i:star-fill' : 'i:star', onClick: () => toggleFav(p.id) },
    { label: 'Renombrar', icon: 'i:edit', onClick: async () => { const t = await promptBox('Renombrar', p.title || ''); if (t != null) { await A.patch('/pages/' + p.id, { title: t }).catch(errToast); await loadTree(); renderSidebar(); } } },
    { label: 'Duplicar', icon: 'i:copy', onClick: async () => { const c = await A.post(`/pages/${p.id}/duplicate`).catch(errToast); if (c) { await loadTree(); renderSidebar(); go('/p/' + c.id); } } },
    { label: 'Copiar enlace', icon: 'i:link', onClick: () => copyText(location.origin + '/p/' + p.id) },
    { label: 'Mover a', icon: 'i:corner-right', children: () => [{ label: 'Espacio de trabajo', onClick: () => movePage(p.id, { parent_id: null, teamspace_id: null, is_private: false }) }, { label: 'Privado', onClick: () => movePage(p.id, { parent_id: null, teamspace_id: null, is_private: true }) }, ...state.teamspaces.map((t) => ({ label: (t.icon || 'i:users') + ' ' + t.name, onClick: () => movePage(p.id, { parent_id: null, teamspace_id: t.id, is_private: false }) }))] },
    { label: 'Abrir en pestaña nueva', icon: 'i:external', onClick: () => window.open('/p/' + p.id, '_blank') },
    { sep: true },
    { label: 'Mover a la papelera', icon: 'i:trash', danger: true, onClick: async () => { await A.del('/pages/' + p.id).catch(errToast); await loadTree(); renderSidebar(); if (location.pathname.includes(p.id)) go('/'); } },
  ], { onClose });
}
async function toggleFav(id) {
  const on = !state.favorites.includes(id);
  await A.put('/favorites/' + id, { on }).catch(errToast);
  state.favorites = on ? [...state.favorites, id] : state.favorites.filter((x) => x !== id);
  renderSidebar();
  const b = $('.fav-btn'); if (b) { b.innerHTML = ''; b.append(ico(on ? 'star-fill' : 'star')); }
}
async function newPage(opts = {}) {
  try {
    const p = await A.post('/pages', Object.assign({ workspace_id: state.ws.id, title: '' }, opts));
    await loadTree(); renderSidebar(); go('/p/' + p.id);
    setTimeout(() => { const t = $('.page-title'); t && t.focus(); }, 300);
  } catch (e) { errToast(e); }
}

// ───────── Enrutado ─────────
async function route() {
  if (state.current && state.current.destroy) state.current.destroy();
  state.current = null;
  closePeek();
  const path = location.pathname;
  markActive();
  const m = path.match(/^\/p\/([0-9a-f-]{36})/);
  if (m) return openPage(m[1]);
  shell.main.innerHTML = '';
  const top = topbar([{ title: { '/': 'Inicio', '/inbox': 'Bandeja', '/calendar': 'Calendario', '/mail': 'Correo', '/settings': 'Ajustes', '/trash': 'Papelera', '/clip': 'Captura rápida' }[path] || 'Kerno' }]);
  const content = h('div', { class: 'content' });
  shell.main.append(top, content);
  document.title = 'Kerno';
  if (path === '/inbox') return renderInbox(content);
  if (path === '/calendar') return renderCalendarApp(content);
  if (path === '/mail') return renderMail(content);
  if (path === '/settings') return renderSettings(content);
  if (path === '/trash') return renderTrash(content);
  if (path === '/clip') return renderClip(content);
  return renderHome(content);
}
function topbar(crumbs, right) {
  const bar = h('div', { class: 'topbar' }, h('button', { class: 'icon-btn', title: 'Barra lateral', onclick: () => toggleSide() }, 'i:menu'));
  const cr = h('div', { class: 'crumbs' });
  crumbs.forEach((c, i) => { if (i) cr.append(h('span', { class: 'crumb-sep' }, '/')); cr.append(h('span', { class: 'crumb', onclick: () => c.id && go('/p/' + c.id), html: (c.icon ? iconHtml(c.icon) + ' ' : '') + esc(c.title || 'Sin título') })); });
  bar.append(cr);
  if (right) bar.append(right);
  return bar;
}

// ───────── Página ─────────
async function openPage(id, container, opts = {}) {
  const host = container || shell.main;
  host.innerHTML = '';
  host.append(h('div', { class: 'boot', style: { height: '50vh' } }, 'Cargando…'));
  let data;
  try { data = await A.get('/pages/' + id); }
  catch (e) { host.innerHTML = ''; host.append(topbar([{ title: 'Error' }]), h('div', { class: 'app-page' }, h('h1', null, e.status === 404 ? 'Página no encontrada' : e.status === 403 ? 'Sin acceso' : 'Error'), h('p', { class: 'muted' }, e.message), h('button', { class: 'btn', onclick: () => go('/') }, 'Volver al inicio'))); return; }
  if (!container) { A.ws.join(id); document.title = (data.page.title || 'Sin título') + ' · Kerno'; }
  const view = new PageView(host, data, Object.assign({ peek: !!container }, opts));
  if (!container) state.pageView = view;
  if (!container) state.current = view;
  return view;
}
class PageView {
  constructor(host, data, opts) {
    this.host = host; this.data = data; this.opts = opts; this.panel = null;
    this.render();
  }
  get page() { return this.data.page; }
  destroy() { this.editor && this.editor.destroy(); this.offs && this.offs.forEach((f) => f()); if (this._ro) this._ro.disconnect(); }
  render() {
    const d = this.data, p = d.page;
    const canEdit = ['edit', 'full'].includes(d.level);
    this.host.innerHTML = '';
    const presence = h('div', { class: 'presence' });
    const fav = state.favorites.includes(p.id);
    const right = h('div', { class: 'row', style: { gap: '2px' } }, presence,
      d.level !== 'full' ? h('span', { class: 'small faint', style: { marginRight: '6px' } }, { view: 'Solo lectura', comment: 'Puede comentar', edit: 'Puede editar' }[d.level]) : null,
      h('button', { class: 'btn ghost sm', onclick: () => this.share() }, 'Compartir'),
      h('button', { class: 'icon-btn', title: 'Ancho de la página', onclick: (e) => this.widthMenu(e.currentTarget) }, 'i:arrows-h'),
      h('button', { class: 'icon-btn', title: 'Comentarios', onclick: () => this.togglePanel('comments') }, 'i:comment'),
      h('button', { class: 'icon-btn', title: 'Historial de versiones', onclick: () => this.togglePanel('history') }, 'i:clock'),
      h('button', { class: 'icon-btn fav-btn', title: 'Favorito', onclick: () => toggleFav(p.id) }, fav ? 'i:star-fill' : 'i:star'),
      h('button', { class: 'icon-btn', title: 'Más', onclick: (e) => this.moreMenu(e.currentTarget) }, 'i:more'));
    if (this.opts.peek) {
      this.host.append(h('div', { class: 'peek-bar' }, h('button', { class: 'icon-btn', title: 'Cerrar', onclick: closePeek }, 'i:close'), h('button', { class: 'btn sm ghost', onclick: () => go('/p/' + p.id) }, 'i:external Abrir como página'), h('span', { class: 'grow' }), right));
    } else this.host.append(topbar(d.breadcrumbs, right));
    const row = h('div', { class: 'content-row' });
    const col = h('div', { class: 'scroll-col' });
    const content = h('div', { class: 'content' }, row);
    row.append(col);
    this.host.append(content);
    this.row = row;
    const width = this.pageWidth();
    if (p.cover) {
      const isImg = !/^(linear|radial)-gradient/.test(p.cover);
      const cover = h('div', { class: 'cover', style: { backgroundImage: isImg ? `url("${p.cover.replace(/"/g, '%22')}")` : p.cover, backgroundPosition: `center ${p.cover_pos == null ? 50 : p.cover_pos}%` } });
      if (canEdit) cover.append(h('div', { class: 'cover-actions' }, h('button', { class: 'btn sm', onclick: (e) => this.coverMenu(e.currentTarget) }, 'Cambiar portada'), isImg ? h('button', { class: 'btn sm', onclick: () => this.repositionCover(cover) }, 'Reposicionar') : null, h('button', { class: 'btn sm', onclick: () => this.patch({ cover: null }) }, 'Quitar')));
      col.append(cover);
    }
    const pageEl = h('div', { class: 'page' + (width === 'full' ? ' full-width' : width === 'wide' ? ' wide-width' : '') + (p.cover ? ' has-cover' : '') });
    if (window.ResizeObserver) { let lastW = 0, raf = 0; const ro = new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { const w = col.clientWidth; if (w && w !== lastW) { lastW = w; pageEl.style.setProperty('--avail', w + 'px'); } }); }); ro.observe(col); if (this._ro) this._ro.disconnect(); this._ro = ro; }
    if (p.font) { ensureFont(p.font); pageEl.style.setProperty('--page-font', fontStack(p.font)); }
    col.append(pageEl);
    // Cabecera
    const head = h('div', { class: 'page-head' });
    if (p.icon) { const ic = h('div', { class: 'page-icon', html: iconHtml(p.icon) }); if (canEdit) ic.addEventListener('click', () => emojiPicker(ic, (e) => this.patch({ icon: e }))); head.append(ic); }
    if (canEdit) head.append(h('div', { class: 'page-head-actions' },
      !p.icon ? h('button', { class: 'btn sm ghost', onclick: (e) => emojiPicker(e.currentTarget, (x) => this.patch({ icon: x })) }, 'i:smile Añadir icono') : null,
      !p.cover ? h('button', { class: 'btn sm ghost', onclick: (e) => this.coverMenu(e.currentTarget) }, 'i:image Añadir portada') : null,
      h('button', { class: 'btn sm ghost', onclick: () => this.togglePanel('comments') }, 'i:comment Comentar'),
      !p.is_wiki && !p.database_id ? h('button', { class: 'btn sm ghost', onclick: () => this.wikiSettings() }, 'i:badge-check Convertir en wiki') : null,
      h('button', { class: 'btn sm ghost', onclick: (e) => this.fontMenu(e.currentTarget) }, 'i:type Fuente')));
    const title = h('div', { class: 'page-title', 'data-ph': 'Sin título', spellcheck: 'true' }); title.textContent = p.title || '';
    if (p.title_font) { ensureFont(p.title_font); title.style.fontFamily = fontStack(p.title_font); }
    this.titleEl = title;
    if (canEdit) {
      title.contentEditable = 'true';
      const save = debounce(() => { const t = title.textContent.trim(); if (t === (this.page.title || '')) return; this.page.title = t; setTitle(p.id, t); document.title = (t || 'Sin título') + ' · Kerno'; A.patch('/pages/' + p.id, { title: t }).catch(errToast); this.refreshTreeSoon(); }, 500);
      title.addEventListener('input', save);
      title.addEventListener('keydown', (e) => {
        const toBody = (slash) => { save.flush(); if (!this.editor) return; const first = this.editor.children(null)[0]; if (first && first.type === 'paragraph' && !strip(first.content.text || '')) { this.editor.focusBlock(first.id, 0); if (slash) setTimeout(() => document.execCommand('insertText', false, '/'), 0); } else this.editor.createBlock({ parent_id: null, before: first ? first.id : null, type: 'paragraph', slash }); };
        if (e.key === 'ArrowDown' && !e.shiftKey) { const s2 = getSelection(); if (s2.isCollapsed && s2.anchorOffset >= (s2.anchorNode && s2.anchorNode.nodeType === 3 ? s2.anchorNode.length : 0)) { e.preventDefault(); return toBody(false); } }
        if (e.key === '/' && !title.textContent.trim()) { e.preventDefault(); return toBody(true); }
        if (e.key === 'Enter') { e.preventDefault(); save.flush(); if (this.editor) { const first = this.editor.children(null)[0]; if (first && ['paragraph'].includes(first.type) && !strip(first.content.text || '')) this.editor.focusBlock(first.id, 0); else this.editor.createBlock({ parent_id: null, before: first ? first.id : null, type: 'paragraph' }); } }
      });
      title.addEventListener('paste', (e) => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\n/g, ' ')); });
    }
    head.append(title);
    if (canEdit && !p.title && !d.blocks.length && !this.opts.peek) setTimeout(() => { if (document.body.contains(title)) { title.focus(); } }, 0);
    if (p.is_wiki) {
      const expired = p.verified_until && new Date(p.verified_until) < new Date();
      const owner = d.wiki_owner;
      head.append(h('div', { class: 'wiki-badge' + (expired || !p.verified_until ? ' expired' : ''), onclick: () => this.wikiSettings() }, expired ? 'i:warning Verificación caducada' : p.verified_until ? 'i:badge-check Verificada hasta ' + fmtDate(p.verified_until) : 'i:circle-dashed Wiki sin verificar', owner ? ' · Propietario: ' + owner.name : ''));
    }
    if (d.backlinks && d.backlinks.length) head.append(h('div', { class: 'backlinks' }, `↙ ${d.backlinks.length} ${d.backlinks.length === 1 ? 'enlace' : 'enlaces'} entrantes: `, d.backlinks.map((b) => h('a', { onclick: () => go('/p/' + b.id) }, (b.icon && !/^(http|\/)/.test(b.icon) ? b.icon + ' ' : '') + (b.title || 'Sin título')))));
    pageEl.append(head);
    if (d.database) { const pr = h('div'); renderRowProps(pr, d, (reload) => { if (reload) this.reload(); }); pageEl.append(pr); }
    if (p.is_database) {
      const dbBox = h('div');
      pageEl.append(dbBox);
      renderDatabase(dbBox, p.id, { full: true });
    }
    const blocksEl = h('div');
    pageEl.append(blocksEl);
    if (!p.is_database || d.blocks.length) {
      this.editor = new PageEditor(blocksEl, d, {
        onComments: (blockId, quote) => this.togglePanel('comments', { blockId, quote }),
        onPresence: (users) => { presence.innerHTML = ''; const seen = new Set(); users.forEach((u) => { if (seen.has(u.id)) return; seen.add(u.id); const a = avatar(u); a.title = u.name + (u.id === state.me.id ? ' (tú)' : ''); presence.append(a); }); },
        onReload: (nd) => { this.data = nd; },
      });
      if (!p.is_database && !d.blocks.length && canEdit && !d.database) pageEl.append(this.emptyStarters());
    }
    if (d.children && d.children.length && !p.is_database) {
      const referenced = new Set(d.blocks.filter((b) => b.type === 'page' || b.type === 'database').map((b) => b.content.page_id));
      const unlinked = d.children.filter((c) => !referenced.has(c.id));
      if (unlinked.length) pageEl.append(h('div', { class: 'subpage-list' }, h('div', { class: 'menu-title' }, 'Subpáginas'), unlinked.map((c) => h('div', { class: 'page-link-block', onclick: () => go('/p/' + c.id) }, h('span', { html: iconHtml(c.icon || (c.is_database ? 'i:database' : 'i:page')) }), c.title || 'Sin título'))));
    }
    this.loadComments();
    // Seleccionar texto del título → barra con las opciones de fuente (el título es texto plano: se aplica entero)
    const onTitleSel = debounce(() => {
      if (!canEdit || !document.body.contains(title) || isMouseSelecting()) return;
      const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed || !title.contains(sel.anchorNode)) return;
      if (document.querySelector('.pop:not(.title-pop)')) return;
      const range = sel.getRangeAt(0).cloneRange(); const r = range.getBoundingClientRect(); if (!r.width) return;
      const touch = matchMedia('(pointer: coarse)').matches;
      const bar = h('div', { class: 'inline-toolbar' },
        h('button', { class: 'tb-font', onclick: (e) => fontPicker(e.currentTarget, this.page.title_font || null, (f) => this.patchFont('title_font', f), { defaultLabel: 'La de la página', defaultHint: 'Quita la fuente propia del título' }) }, 'Aa', h('span', { style: { fontFamily: 'var(--sans)', fontWeight: '400', marginLeft: '6px' } }, 'Fuente del título')),
        h('button', { onclick: (e) => fontPicker(e.currentTarget, this.page.font || null, (f) => this.patchFont('font', f), { defaultLabel: 'Predeterminada', defaultHint: 'La fuente de la app' }) }, 'i:type Fuente de toda la página'));
      this._titleBar = popover(() => { const rr = range.getBoundingClientRect(); return { left: rr.left, right: rr.right, top: rr.top, bottom: rr.bottom + (touch ? 10 : 0), width: rr.width, height: rr.height }; }, bar, { above: !touch, keepOn: title, dock: touch, class: 'toolbar-pop title-pop' + (touch ? ' docked' : '') });
    }, 400);
    document.addEventListener('selectionchange', onTitleSel);
    document.addEventListener('bq:selectend', onTitleSel);
    // Se cierra en cuanto deja de haber texto seleccionado en el título
    const onTitleCollapse = () => { const bar = this._titleBar; if (!bar || bar.closed || document.querySelector('.pop:not(.title-pop)')) return; const s2 = getSelection(); if (!s2.rangeCount || s2.isCollapsed) bar.close(); };
    document.addEventListener('selectionchange', onTitleCollapse);
    this.offs = [() => document.removeEventListener('selectionchange', onTitleSel), () => document.removeEventListener('bq:selectend', onTitleSel), () => document.removeEventListener('selectionchange', onTitleCollapse), A.bus.on('ws:comments', () => this.loadComments()), A.bus.on('ws:page', (m) => { if (m.page.id === p.id && document.activeElement !== title) { const changed = m.page.title !== this.page.title || m.page.icon !== this.page.icon || m.page.cover !== this.page.cover; Object.assign(this.data.page, m.page); if (changed) { this.editor && this.editor.destroy(); this.render(); } } })];
    if (location.hash.startsWith('#b-')) setTimeout(() => { const el = document.getElementById(location.hash.slice(1)); if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('selected'); setTimeout(() => el.classList.remove('selected'), 2000); } }, 300);
  }
  refreshTreeSoon() { clearTimeout(this._tt); this._tt = setTimeout(async () => { await loadTree(); renderSidebar(); }, 800); }
  emptyStarters() {
    const box = h('div', { style: { marginTop: '20px' } }, h('div', { class: 'small faint', style: { marginBottom: '6px' } }, 'Empieza con'));
    const mk = (icon, label, fn) => h('div', { class: 'menu-item', onclick: fn }, h('span', { class: 'mi-ico' }, icon), label);
    box.append(
      mk('i:page', 'Página vacía', () => { box.remove(); this.editor.createBlock({ type: 'paragraph' }); }),
      mk('i:database', 'Tabla (base de datos)', async () => { box.remove(); const b = await this.editor.createBlock({ type: 'paragraph', focus: false }); this.editor.insertDatabase(b, 'table'); }),
      mk('i:board', 'Tablero Kanban', async () => { box.remove(); const b = await this.editor.createBlock({ type: 'paragraph', focus: false }); this.editor.insertDatabase(b, 'board'); }),
      mk('i:sparkles', 'Escribir con IA', async () => { box.remove(); const b = await this.editor.createBlock({ type: 'paragraph', focus: false }); this.editor.aiWrite(b); }),
      mk('i:inbox', 'Importar aquí', () => openImport(this.page.id)));
    return box;
  }
  /** Ancho: el elegido para la página (o, sin permiso de edición, el de este dispositivo) → el predeterminado del usuario */
  pageWidth() {
    const p = this.page;
    const local = LS.get('bq-width-' + p.id, null) || (LS.get('bq-full-' + p.id, null) ? 'full' : null);
    const canEdit = ['edit', 'full'].includes(this.data.level);
    return (canEdit ? p.page_width || local : local || p.page_width) || (p.is_database ? 'full' : (state.me.prefs || {}).page_width || 'wide');
  }
  widthItems() {
    const cur = this.pageWidth();
    return Object.entries(WIDTHS).map(([k, [label, hint]]) => ({ label, sub: hint, checked: cur === k, onClick: () => this.setWidth(k) }));
  }
  widthMenu(anchor) { menu(anchor, [{ title: 'Ancho de la página' }, ...this.widthItems(), { sep: true }, { el: h('div', { class: 'small faint', style: { padding: '4px 9px', maxWidth: '260px', whiteSpace: 'normal' } }, 'El ancho por defecto de las páginas nuevas se elige en Ajustes → Apariencia.') }]); }
  async setWidth(w) {
    const p = this.page;
    try { localStorage.removeItem('bq-full-' + p.id); } catch { /* */ }
    if (['edit', 'full'].includes(this.data.level)) { LS.set('bq-width-' + p.id, null); await this.patch({ page_width: w }); }
    else { LS.set('bq-width-' + p.id, w); this.editor && this.editor.destroy(); this.render(); }
  }
  /** Cambia la fuente de la página o del título y lo apunta para poder deshacerlo con Ctrl+Z */
  patchFont(key, value) {
    const id = this.page.id, prev = this.page[key] || null;
    if ((value || null) === prev) return;
    const apply = async (v) => {
      const view = state.pageView;
      if (view && view.page && view.page.id === id && document.body.contains(view.host)) await view.patch({ [key]: v });
      else await A.patch('/pages/' + id, { [key]: v });
    };
    this.patch({ [key]: value });
    pushUndo({ label: key === 'font' ? 'fuente de la página' : 'fuente del título', undo: () => apply(prev), redo: () => apply(value) });
  }
  async patch(obj) {
    try { const np = await A.patch('/pages/' + this.page.id, obj); Object.assign(this.data.page, np); this.editor && this.editor.destroy(); this.render(); if ('icon' in obj || 'title' in obj) { setTitle(np.id, np.title, np.icon); this.refreshTreeSoon(); } } catch (e) { errToast(e); }
  }
  async reload() { const d = await A.get('/pages/' + this.page.id).catch(errToast); if (d) { this.data = d; this.editor && this.editor.destroy(); this.render(); } }
  /** Arrastrar la imagen de portada arriba/abajo para elegir qué parte se ve */
  repositionCover(cover) {
    const p = this.page;
    let pos = p.cover_pos == null ? 50 : p.cover_pos, start = pos, range = 0;
    const img = new Image();
    img.onload = () => { const w = cover.clientWidth, hh = cover.clientHeight; const scaled = Math.max(w / img.naturalWidth, hh / img.naturalHeight) * img.naturalHeight; range = Math.max(0, scaled - hh); if (!range) hint.textContent = 'Esta imagen ya se ve entera: no hay nada que mover'; };
    img.src = p.cover;
    const hint = h('div', { class: 'cover-hint' }, 'Arrastra la imagen para colocarla');
    const done = (save) => {
      cover.classList.remove('repositioning'); bar.remove(); hint.remove();
      cover.removeEventListener('pointerdown', down);
      if (save && pos !== (p.cover_pos == null ? 50 : p.cover_pos)) this.patch({ cover_pos: Math.round(pos * 10) / 10 });
      else cover.style.backgroundPosition = `center ${p.cover_pos == null ? 50 : p.cover_pos}%`;
    };
    const bar = h('div', { class: 'cover-actions cover-reposition-bar' }, h('button', { class: 'btn sm primary', onclick: (e) => { e.stopPropagation(); done(true); } }, 'Guardar posición'), h('button', { class: 'btn sm', onclick: (e) => { e.stopPropagation(); done(false); } }, 'Cancelar'));
    const down = (e) => {
      if (e.target.closest('button')) return;
      e.preventDefault(); cover.setPointerCapture(e.pointerId);
      const y0 = e.clientY; start = pos;
      const move = (ev) => { if (!range) return; pos = Math.min(100, Math.max(0, start - ((ev.clientY - y0) / range) * 100)); cover.style.backgroundPosition = `center ${pos}%`; };
      const up = () => { cover.removeEventListener('pointermove', move); cover.removeEventListener('pointerup', up); cover.removeEventListener('pointercancel', up); };
      cover.addEventListener('pointermove', move); cover.addEventListener('pointerup', up); cover.addEventListener('pointercancel', up);
    };
    cover.classList.add('repositioning');
    cover.append(hint, bar);
    cover.addEventListener('pointerdown', down);
  }
  coverMenu(anchor) {
    const grads = ['linear-gradient(135deg,#2a78d6,#6250d6)', 'linear-gradient(135deg,#1baf7a,#2a78d6)', 'linear-gradient(135deg,#eb6834,#eda100)', 'linear-gradient(135deg,#e87ba4,#6250d6)', 'linear-gradient(135deg,#3a3a38,#787774)', 'linear-gradient(135deg,#fadec9,#fdecc8)',
      'linear-gradient(160deg,#0f2027,#203a43,#2c5364)', 'linear-gradient(135deg,#134e5e,#71b280)', 'linear-gradient(135deg,#ee9ca7,#ffdde1)', 'linear-gradient(135deg,#f7971e,#ffd200)', 'linear-gradient(135deg,#8e2de2,#4a00e0)', 'linear-gradient(135deg,#00b4db,#0083b0)'];
    const solids = ['#e03e3e', '#d9730d', '#dfab01', '#0f7b6c', '#0b6e99', '#6940a5', '#ad1a72', '#64473a', '#9b9a97', '#f1f1ef'];
    let tab = LS.get('bq-cover-tab', 'galeria'), q = '', pageN = 1, loading = false;
    const box = h('div', { class: 'cover-picker' });
    const set = (v) => { pop.close(); this.patch({ cover: v }); };
    const draw = () => {
      box.innerHTML = '';
      box.append(h('div', { class: 'tabs' }, [['galeria', 'Galería'], ['buscar', 'Buscar imágenes'], ['subir', 'Subir'], ['enlace', 'Enlace']].map(([k, l]) => h('div', { class: 'tab' + (tab === k ? ' active' : ''), onclick: () => { tab = k; LS.set('bq-cover-tab', k); draw(); } }, l))));
      if (tab === 'galeria') {
        box.append(h('div', { class: 'menu-title' }, 'Degradados'), h('div', { class: 'cover-swatches' }, grads.map((g) => h('button', { style: { background: g }, onclick: () => set(g) }))),
          h('div', { class: 'menu-title' }, 'Colores'), h('div', { class: 'cover-swatches' }, solids.map((g) => h('button', { style: { background: g }, onclick: () => set(`linear-gradient(${g},${g})`) }))));
      } else if (tab === 'subir') {
        box.append(h('button', { class: 'btn', style: { width: '100%', justifyContent: 'center', marginTop: '10px' }, onclick: () => pickFile('image/*', async (f) => { pop.close(); try { const r = await A.upload(f); this.patch({ cover: r.url }); } catch (e) { errToast(e); } }) }, 'i:upload Subir imagen'), h('div', { class: 'small faint', style: { marginTop: '6px' } }, 'Mejor en horizontal, de al menos 1500 px de ancho.'));
      } else if (tab === 'enlace') {
        const url = h('input', { class: 'input', placeholder: 'Pega el enlace de una imagen…', style: { marginTop: '10px' } });
        url.addEventListener('keydown', (e) => { if (e.key === 'Enter' && url.value.trim()) set(url.value.trim()); });
        box.append(url, h('button', { class: 'btn primary sm', style: { marginTop: '6px' }, onclick: () => url.value.trim() && set(url.value.trim()) }, 'Usar enlace'));
        setTimeout(() => url.focus(), 30);
      } else {
        const inp = h('input', { class: 'input', placeholder: 'Buscar fotos: bosque, montaña, café, espacio…', value: q, style: { marginTop: '10px' } });
        const grid = h('div', { class: 'cover-results' });
        const status = h('div', { class: 'small faint', style: { margin: '6px 2px' } });
        const moreBtn = h('button', { class: 'btn sm', style: { display: 'none', margin: '8px auto 0' } }, 'Más resultados');
        const run = async (append) => {
          if (!q || loading) return; loading = true; status.textContent = 'Buscando…';
          try {
            const r = await A.get('/covers/search?q=' + encodeURIComponent(q) + '&page=' + pageN);
            if (!append) grid.innerHTML = '';
            r.results.forEach((it) => {
              const b = h('button', { class: 'cover-result', title: (it.credit ? it.credit + ' · ' : '') + it.source });
              b.append(h('img', { src: it.thumb, loading: 'lazy', alt: '', onerror: () => b.remove() }), h('span', { class: 'cover-credit' }, it.credit || it.source));
              b.addEventListener('click', async () => { b.classList.add('busy'); try { const s2 = await A.post('/covers/save', { url: it.full, track: it.track }); set(s2.url); } catch (e) { b.classList.remove('busy'); errToast(e); } });
              grid.append(b);
            });
            status.textContent = grid.children.length ? (r.source === 'unsplash' ? 'Fotos de Unsplash' : 'Imágenes libres de Openverse y Wikimedia Commons · si no encuentras algo, prueba en inglés') : 'Sin resultados. Prueba con otra palabra o en inglés.';
            moreBtn.style.display = r.results.length >= 10 ? '' : 'none';
          } catch (e) { status.textContent = 'No se pudo buscar ahora mismo.'; }
          loading = false;
        };
        inp.addEventListener('input', debounce(() => { q = inp.value.trim(); pageN = 1; run(false); }, 450));
        moreBtn.addEventListener('click', () => { pageN++; run(true); });
        box.append(inp, status, h('div', { class: 'cover-scroll' }, grid, moreBtn));
        setTimeout(() => inp.focus(), 30);
        if (q) run(false);
      }
    };
    draw();
    const pop = popover(anchor, box);
  }
  moreMenu(anchor) {
    const p = this.page;
    const canEdit = ['edit', 'full'].includes(this.data.level);
    menu(anchor, [
      { label: 'Ancho de la página', icon: 'i:arrows-h', right: WIDTHS[this.pageWidth()][0], children: () => this.widthItems() },
      canEdit ? { label: 'Fuente', icon: 'i:type', right: p.font && window.Fonts.get(p.font) ? window.Fonts.get(p.font).name : 'Predeterminada', onClick: () => fontPicker(anchor, p.font, (f) => this.patchFont('font', f), { defaultLabel: 'Predeterminada', defaultHint: 'La fuente de la app (Ajustes → Apariencia)' }) } : null,
      { label: 'Copiar enlace', icon: 'i:link', onClick: () => copyText(location.origin + '/p/' + p.id) },
      canEdit ? { label: 'Duplicar', icon: 'i:copy', onClick: async () => { const c = await A.post(`/pages/${p.id}/duplicate`).catch(errToast); if (c) { await loadTree(); renderSidebar(); go('/p/' + c.id); } } } : null,
      canEdit && !p.database_id ? { label: 'Wiki y verificación', icon: 'i:badge-check', onClick: () => this.wikiSettings() } : null,
      { label: 'Publicar en la web', icon: 'i:globe', onClick: () => this.share('publish') },
      { label: 'Exportar', icon: 'i:download', children: () => [
        { label: 'Markdown (.md)', onClick: () => download(`/api/pages/${p.id}/export?format=md`) }, { label: 'HTML', onClick: () => download(`/api/pages/${p.id}/export?format=html`) },
        { label: 'PDF (imprimir)', onClick: () => window.open(`/api/pages/${p.id}/export?format=pdf`, '_blank') },
        p.is_database ? { label: 'CSV', onClick: () => download(`/api/pages/${p.id}/export?format=csv`) } : null,
        { label: 'Árbol completo (.zip Markdown + CSV)', onClick: () => download(`/api/workspaces/${state.ws.id}/export?format=md&root=${p.id}`) },
        { label: 'Árbol completo (.zip HTML)', onClick: () => download(`/api/workspaces/${state.ws.id}/export?format=html&root=${p.id}`) }].filter(Boolean) },
      canEdit ? { label: 'Importar aquí', icon: 'i:inbox', onClick: () => openImport(p.id) } : null,
      canEdit ? { label: 'Guardar versión ahora', icon: 'i:save', onClick: async () => { await A.post(`/pages/${p.id}/versions`, { reason: 'manual' }).catch(errToast); toast('Versión guardada'); } } : null,
      { label: 'Historial de versiones', icon: 'i:clock', onClick: () => this.togglePanel('history') },
      { label: 'Resumir con IA', icon: 'i:sparkles', onClick: () => { const text = $$('.rt', this.host).map((x) => x.textContent).join('\n'); askText('summarize', text); } },
      { sep: true },
      canEdit ? { label: 'Mover a la papelera', icon: 'i:trash', danger: true, onClick: async () => { await A.del('/pages/' + p.id).catch(errToast); await loadTree(); renderSidebar(); go('/'); } } : null,
      { el: h('div', { class: 'small faint', style: { padding: '6px 9px' } }, 'Creada ' + fmtDate(p.created_at, true), h('br'), 'Editada ' + relTime(p.updated_at) + (p.updated_by && state.membersById[p.updated_by] ? ' por ' + state.membersById[p.updated_by].name : '')) },
    ]);
  }
  fontMenu(anchor) {
    const name = (id, def) => (id && window.Fonts.get(id) ? window.Fonts.get(id).name : def);
    menu(anchor, [
      { title: 'Fuente' },
      { label: 'De toda la página', icon: 'i:page', right: name(this.page.font, 'Predeterminada'), onClick: () => fontPicker(anchor, this.page.font || null, (f) => this.patchFont('font', f), { defaultLabel: 'Predeterminada', defaultHint: 'La fuente de la app' }) },
      { label: 'Solo del título', icon: 'i:type', right: name(this.page.title_font, 'La de la página'), onClick: () => fontPicker(anchor, this.page.title_font || null, (f) => this.patchFont('title_font', f), { defaultLabel: 'La de la página', defaultHint: 'Quita la fuente propia del título' }) },
      { sep: true },
      { el: h('div', { class: 'small faint', style: { padding: '4px 9px', maxWidth: '300px', whiteSpace: 'normal' } }, 'Para un trozo de texto: selecciónalo en un párrafo y pulsa Aa en la barra que aparece.') },
    ]);
  }
  wikiSettings() {
    const p = this.page;
    const on = h('input', { type: 'checkbox', checked: p.is_wiki });
    const owner = h('select', { class: 'select' }, h('option', { value: '' }, '—'), state.members.map((m) => h('option', { value: m.id, selected: p.wiki_owner === m.id }, m.name)));
    const until = h('input', { class: 'input', type: 'date', value: p.verified_until ? p.verified_until.slice(0, 10) : '' });
    modal('Wiki y verificación', h('div', null, h('p', { class: 'small muted' }, 'Una wiki tiene un propietario responsable y una fecha de verificación. Cuando caduca, el propietario recibe un aviso para revisarla.'),
      h('label', { class: 'row' }, on, 'Esta página es una wiki oficial'), h('label', { class: 'field' }, h('span', null, 'Propietario'), owner), h('label', { class: 'field' }, h('span', null, 'Verificada hasta'), until),
      h('div', { class: 'wrap-row' }, [30, 90, 180, 365].map((dd) => h('button', { class: 'btn sm', onclick: () => { until.value = isoDay(new Date(Date.now() + dd * 864e5)); if (!owner.value) owner.value = state.me.id; on.checked = true; } }, 'Verificar ' + dd + ' días')))),
    { actions: [{ label: 'Cancelar' }, { label: 'Guardar', primary: true, onClick: () => this.patch({ is_wiki: on.checked, wiki_owner: owner.value || null, verified_until: until.value ? until.value + 'T23:59:59Z' : null }) }] });
  }
  togglePanel(kind, opts = {}) {
    if (this.panel && this.panel.kind === kind && !opts.blockId) { this.panel.el.remove(); this.panel = null; return; }
    if (this.panel) this.panel.el.remove();
    const el = h('div', { class: 'side-panel' });
    this.row.append(el);
    this.panel = { kind, el };
    if (kind === 'comments') this.renderComments(el, opts);
    if (kind === 'history') this.renderHistory(el);
  }
  async loadComments() {
    this.comments = await A.get(`/pages/${this.page.id}/comments`).catch(() => []);
    if (this.editor) this.editor.setComments(this.comments);
    if (this.panel && this.panel.kind === 'comments') this.renderComments(this.panel.el, this.panel.opts || {});
  }
  renderComments(el, opts) {
    this.panel.opts = opts;
    const canComment = ['comment', 'edit', 'full'].includes(this.data.level);
    el.innerHTML = '';
    let showResolved = this.showResolved || false;
    el.append(h('div', { class: 'panel-head' }, 'Comentarios', h('span', { class: 'row' }, h('label', { class: 'small row muted' }, (() => { const c = h('input', { type: 'checkbox', checked: showResolved }); c.addEventListener('change', () => { this.showResolved = c.checked; this.renderComments(el, opts); }); return c; })(), 'Resueltos'), h('button', { class: 'icon-btn', onclick: () => this.togglePanel('comments') }, 'i:close'))));
    const body = h('div', { class: 'panel-body' });
    const list = this.comments || [];
    const roots = list.filter((c) => !c.parent_id && (showResolved || !c.resolved));
    const composer = (parent, blockId, quote) => {
      if (!canComment) return null;
      const ta = h('textarea', { class: 'input', rows: 2, placeholder: parent ? 'Responder…' : blockId ? 'Comentar en el bloque…' : 'Añadir un comentario a la página…' });
      const send = async () => { const body2 = ta.value.trim(); if (!body2) return; await A.post('/comments', { page_id: this.page.id, block_id: blockId || null, parent_id: parent || null, body: quote ? `> ${quote}\n${body2}` : body2 }).catch(errToast); ta.value = ''; this.panel.opts = {}; this.loadComments(); };
      ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(); });
      return h('div', { style: { marginTop: '6px' } }, ta, h('div', { class: 'row', style: { justifyContent: 'flex-end', marginTop: '4px' } }, h('button', { class: 'btn sm primary', onclick: send }, 'Enviar')));
    };
    if (opts.blockId) {
      const b = this.editor && this.editor.all.get(opts.blockId);
      body.append(h('div', { class: 'thread' }, h('div', { class: 'thread-quote' }, opts.quote || strip((b && b.content.text) || '').slice(0, 120) || 'Bloque'), composer(null, opts.blockId, opts.quote)));
    }
    roots.forEach((c) => {
      const replies = list.filter((x) => x.parent_id === c.id);
      const b = c.block_id && this.editor && this.editor.all.get(c.block_id);
      const one = (x) => {
        let text = x.body; let quote = null;
        const qm = text.match(/^> (.*)\n/); if (qm) { quote = qm[1]; text = text.slice(qm[0].length); }
        return h('div', { class: 'comment' }, h('div', { class: 'meta' }, avatar({ name: x.user_name, color: x.user_color }, 'sm'), h('b', null, x.user_name || '—'), h('span', { class: 'faint small' }, relTime(x.created_at) + (x.edited_at ? ' · editado' : '')),
          x.user_id === state.me.id || this.data.level === 'full' ? h('button', { class: 'icon-btn', style: { marginLeft: 'auto' }, onclick: async () => { if (await confirmBox('¿Eliminar comentario?', { danger: true, ok: 'Eliminar' })) { await A.del('/comments/' + x.id).catch(errToast); this.loadComments(); } } }, 'i:trash') : null),
        quote ? h('div', { class: 'thread-quote', style: { marginLeft: '28px' } }, quote) : null, h('div', { class: 'body' }, text));
      };
      const th = h('div', { class: 'thread' + (c.resolved ? ' resolved' : '') },
        b ? h('div', { class: 'thread-quote', style: { cursor: 'pointer' }, onclick: () => { const be = this.editor.blockEl(b.id); be && be.scrollIntoView({ block: 'center', behavior: 'smooth' }); } }, strip(b.content.text || '').slice(0, 100) || TYPE_NAME(b.type)) : h('div', { class: 'small faint' }, 'Comentario de página'),
        one(c), ...replies.map(one),
        canComment ? h('div', { class: 'row', style: { justifyContent: 'space-between' } }, h('button', { class: 'btn sm ghost', onclick: async () => { await A.patch('/comments/' + c.id, { resolved: !c.resolved }).catch(errToast); this.loadComments(); } }, c.resolved ? 'Reabrir' : 'i:check Resolver')) : null,
        composer(c.id));
      body.append(th);
    });
    if (!roots.length && !opts.blockId) body.append(h('p', { class: 'faint small' }, 'No hay comentarios abiertos.'));
    if (!opts.blockId) body.append(composer(null, null));
    el.append(body);
  }
  async renderHistory(el) {
    el.innerHTML = '';
    el.append(h('div', { class: 'panel-head' }, 'Historial de versiones', h('button', { class: 'icon-btn', onclick: () => this.togglePanel('history') }, 'i:close')));
    const body = h('div', { class: 'panel-body' });
    el.append(body);
    const versions = await A.get(`/pages/${this.page.id}/versions`).catch(errToast) || [];
    body.append(h('p', { class: 'small muted' }, 'Se guarda una versión automáticamente antes de los cambios (como máximo cada pocos minutos). Retención según VERSION_RETENTION_DAYS (0 = ilimitado).'));
    if (!versions.length) body.append(h('p', { class: 'faint small' }, 'Aún no hay versiones anteriores.'));
    versions.forEach((v) => {
      const item = h('div', { class: 'version-item' }, h('div', null, fmtDate(v.created_at, true)), h('div', { class: 'small faint' }, (v.user_name || '—') + ' · ' + v.reason + ' · ' + v.blocks + ' bloques'));
      item.addEventListener('click', async () => {
        $$('.version-item', body).forEach((x) => x.classList.remove('active')); item.classList.add('active');
        const full = await A.get('/versions/' + v.id).catch(errToast); if (!full) return;
        const prev = h('div', { class: 'page', style: { padding: '20px', maxWidth: 'none' } });
        const tmp = new PageEditor(h('div'), { page: Object.assign({}, this.page, full.snapshot.page), level: 'view', blocks: full.snapshot.blocks.map((b) => Object.assign({ page_id: this.page.id }, b)), synced: {}, refs: [], children: [] });
        prev.append(h('h1', null, full.snapshot.page.title || 'Sin título'), tmp.root);
        modal('Versión del ' + fmtDate(v.created_at, true), prev, { size: 'lg', actions: [{ label: 'Cerrar' }, ['edit', 'full'].includes(this.data.level) ? { label: 'Restaurar esta versión', primary: true, onClick: async () => { await A.post(`/versions/${v.id}/restore`).catch(errToast); toast('Versión restaurada'); this.reload(); } } : null].filter(Boolean) });
      });
      body.append(item);
    });
  }
  async share(tab = 'share') {
    const p = this.page;
    const info = await A.get(`/pages/${p.id}/permissions`).catch(errToast);
    if (!info) return;
    const full = info.level === 'full';
    const body = h('div');
    const tabs = h('div', { class: 'tabs' });
    const pane = h('div');
    const drawTabs = () => { tabs.innerHTML = ''; [['share', 'Compartir'], ['publish', 'Publicar'], ['analytics', 'Analíticas']].forEach(([k, l]) => tabs.append(h('div', { class: 'tab' + (tab === k ? ' active' : ''), onclick: () => { tab = k; drawTabs(); drawPane(); } }, l))); };
    const LEVELS = [['full', 'Acceso completo'], ['edit', 'Puede editar'], ['comment', 'Puede comentar'], ['view', 'Puede ver']];
    const drawPane = async () => {
      pane.innerHTML = '';
      if (tab === 'share') {
        pane.append(h('p', { class: 'small muted' }, info.page.is_private ? 'i:lock Página privada: solo tú y las personas añadidas.' : info.page.teamspace_id ? 'i:users Acceso según el teamspace, más las personas añadidas.' : 'i:building Visible para los miembros del espacio de trabajo según su nivel por defecto.'));
        const userSel = h('select', { class: 'select' }, h('option', { value: '' }, 'Añadir persona…'), state.members.map((m) => h('option', { value: m.id }, m.name + ' (' + m.email + ')' + (m.role === 'guest' ? ' · invitado' : ''))));
        const lvlSel = h('select', { class: 'select', style: { width: '170px' } }, LEVELS.map(([k, l]) => h('option', { value: k, selected: k === 'edit' }, l)));
        if (full) pane.append(h('div', { class: 'row' }, userSel, lvlSel, h('button', { class: 'btn primary', onclick: async () => { if (!userSel.value) return; await A.put(`/pages/${p.id}/permissions`, { user_id: userSel.value, level: lvlSel.value }).catch(errToast); refresh(); } }, 'Invitar')));
        const tbl = h('table', { class: 'list-table', style: { marginTop: '10px' } });
        info.explicit.forEach((e) => {
          const sel = h('select', { class: 'select', disabled: !full || e.inherited }, LEVELS.map(([k, l]) => h('option', { value: k, selected: e.level === k }, l)), h('option', { value: '' }, 'Quitar acceso'));
          sel.addEventListener('change', async () => { await A.put(`/pages/${p.id}/permissions`, { user_id: e.user_id, level: sel.value || null }).catch(errToast); refresh(); });
          tbl.append(h('tr', null, h('td', null, h('b', null, e.name), h('div', { class: 'small faint' }, e.email + (e.inherited ? ' · heredado de «' + (e.from || '') + '»' : ''))), h('td', { style: { width: '180px' } }, sel)));
        });
        if (info.explicit.length) pane.append(tbl);
        const pubSel = h('select', { class: 'select', disabled: !full }, h('option', { value: '' }, 'Desactivado'), h('option', { value: 'view', selected: info.page.public_access === 'view' }, 'Cualquiera con el enlace puede ver'), h('option', { value: 'comment', selected: info.page.public_access === 'comment' }, 'Cualquiera con cuenta y enlace puede comentar'), h('option', { value: 'edit', selected: info.page.public_access === 'edit' }, 'Cualquiera con cuenta y enlace puede editar'));
        pubSel.addEventListener('change', async () => { await A.patch('/pages/' + p.id, { public_access: pubSel.value || null }).catch(errToast); refresh(); });
        pane.append(h('label', { class: 'field', style: { marginTop: '14px' } }, h('span', null, 'Acceso general por enlace'), pubSel),
          h('div', { class: 'row' }, h('input', { class: 'input', value: location.origin + '/p/' + p.id, readonly: true }), h('button', { class: 'btn', onclick: () => copyText(location.origin + '/p/' + p.id) }, 'Copiar enlace')),
          h('p', { class: 'small faint' }, 'Las subpáginas y filas heredan estos permisos. Para compartir solo una vista filtrada de una base de datos usa «Compartir vista» en el menú de la vista.'));
      }
      if (tab === 'publish') {
        const cfg = Object.assign({}, p.publish_config || {});
        const on = h('input', { type: 'checkbox', checked: p.published, disabled: !full });
        const slug = h('input', { class: 'input', value: p.publish_slug || (p.title || 'sitio').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), disabled: !full });
        const siteTitle = h('input', { class: 'input', value: cfg.site_title || '', placeholder: p.title });
        const seoT = h('input', { class: 'input', value: cfg.seo_title || '' }), seoD = h('textarea', { class: 'input', rows: 2 }); seoD.value = cfg.seo_description || '';
        const idx = h('input', { type: 'checkbox', checked: cfg.indexable !== false });
        const subs = h('input', { type: 'checkbox', checked: cfg.include_subpages !== false });
        const domain = h('input', { class: 'input', value: cfg.domain || '', placeholder: 'wiki.midominio.com (apunta su DNS/proxy a este servidor)' });
        const navBox = h('div'); const nav = (cfg.nav || []).slice();
        const drawNav = () => { navBox.innerHTML = ''; nav.forEach((n, i) => { const l = h('input', { class: 'input', value: n.label || '', placeholder: 'Texto' }); const u = h('input', { class: 'input', value: n.page_id ? location.origin + '/p/' + n.page_id : n.url || '', placeholder: 'Enlace o URL de página de Kerno' }); l.addEventListener('input', () => { n.label = l.value; }); u.addEventListener('input', () => { const m = u.value.match(/\/p\/([0-9a-f-]{36})/); if (m) { n.page_id = m[1]; delete n.url; } else { n.url = u.value; delete n.page_id; } }); navBox.append(h('div', { class: 'row', style: { marginBottom: '4px' } }, l, u, h('button', { class: 'icon-btn', onclick: () => { nav.splice(i, 1); drawNav(); } }, 'i:close'))); }); navBox.append(h('button', { class: 'btn sm', onclick: () => { nav.push({ label: '' }); drawNav(); } }, '+ Enlace de navegación')); };
        drawNav();
        const url = p.publish_slug && p.published ? location.origin + '/s/' + p.publish_slug : null;
        pane.append(h('label', { class: 'row' }, on, h('b', null, 'Publicar esta página (y sus subpáginas) en la web')),
          url ? h('div', { class: 'row', style: { margin: '8px 0' } }, h('input', { class: 'input', value: url, readonly: true }), h('button', { class: 'btn', onclick: () => copyText(url) }, 'Copiar'), h('a', { class: 'btn', href: url, target: '_blank' }, 'Ver sitio')) : null,
          h('label', { class: 'field' }, h('span', null, 'Dirección (/s/…)'), slug), h('label', { class: 'field' }, h('span', null, 'Título del sitio (cabecera)'), siteTitle),
          h('div', { class: 'menu-title' }, 'Navegación de cabecera'), navBox,
          h('div', { class: 'menu-title' }, 'SEO'), h('label', { class: 'field' }, h('span', null, 'Título SEO'), seoT), h('label', { class: 'field' }, h('span', null, 'Meta descripción'), seoD),
          h('label', { class: 'row small' }, idx, 'Permitir indexación en buscadores (sitemap en /s/' + (p.publish_slug || '…') + '/sitemap.xml)'), h('label', { class: 'row small' }, subs, 'Incluir subpáginas'),
          h('label', { class: 'field' }, h('span', null, 'Dominio personalizado'), domain),
          full ? h('div', { class: 'modal-actions' }, h('button', { class: 'btn primary', onclick: async () => {
            try { const np = await A.patch('/pages/' + p.id, { published: on.checked, publish_slug: slug.value, publish_config: Object.assign(cfg, { site_title: siteTitle.value, seo_title: seoT.value, seo_description: seoD.value, indexable: idx.checked, include_subpages: subs.checked, domain: domain.value.trim().toLowerCase() || null, nav: nav.filter((n) => n.label) }) }); Object.assign(p, np); toast(np.published ? 'Publicado en /s/' + np.publish_slug : 'Publicación desactivada'); drawPane(); } catch (e) { errToast(e); }
          } }, 'Guardar publicación')) : h('p', { class: 'small faint' }, 'Necesitas acceso completo para publicar.'));
      }
      if (tab === 'analytics') {
        if (!full) { pane.append(h('p', { class: 'faint' }, 'Necesitas acceso completo.')); return; }
        const a = await A.get(`/pages/${p.id}/analytics`).catch(errToast); if (!a) return;
        const max = Math.max(1, ...a.days.map((d) => d.n));
        pane.append(h('div', { class: 'row' }, h('div', null, h('div', { class: 'small muted' }, 'Visitas totales'), h('div', { style: { fontSize: '30px', fontWeight: '700' } }, a.total))),
          h('div', { class: 'menu-title' }, 'Últimos 30 días'),
          a.days.length ? h('div', { style: { display: 'flex', alignItems: 'flex-end', gap: '3px', height: '90px' } }, a.days.map((d) => h('div', { title: d.day + ': ' + d.n, style: { flex: '1', background: 'var(--s1)', borderRadius: '3px 3px 0 0', height: Math.max(3, (d.n / max) * 90) + 'px' } }))) : h('p', { class: 'faint small' }, 'Sin visitas aún.'),
          h('div', { class: 'menu-title' }, 'Páginas más vistas'), h('table', { class: 'list-table' }, a.top.map((t) => h('tr', null, h('td', null, t.path), h('td', null, t.n)))),
          h('div', { class: 'menu-title' }, 'Referencias'), h('table', { class: 'list-table' }, a.refs.map((t) => h('tr', null, h('td', { class: 'ellipsis', style: { maxWidth: '360px' } }, t.ref), h('td', null, t.n)))));
      }
    };
    const refresh = async () => { const i2 = await A.get(`/pages/${p.id}/permissions`).catch(errToast); if (i2) Object.assign(info, i2); drawPane(); };
    body.append(tabs, pane); drawTabs(); drawPane();
    modal('«' + (p.title || 'Sin título') + '»', body, { size: 'lg', actions: [{ label: 'Cerrar' }] });
  }
}
const TYPE_NAME = (t) => ({ paragraph: 'Texto', image: 'Imagen', code: 'Código' }[t] || t);

// ───────── Vista lateral (peek) ─────────
let peekEl = null;
async function openPeek(id, mode = 'side') {
  closePeek();
  peekEl = h('div', { class: 'peek' + (mode === 'center' ? ' center' : '') });
  if (mode === 'center') { const back = h('div', { class: 'peek-backdrop', onclick: () => closePeek() }); document.body.append(back); peekEl._back = back; }
  document.body.append(peekEl);
  const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.pop,.overlay')) closePeek(); };
  document.addEventListener('keydown', onKey);
  peekEl._off = () => document.removeEventListener('keydown', onKey);
  peekEl._view = await openPage(id, peekEl, {});
}
function closePeek() { if (peekEl) { peekEl._off && peekEl._off(); peekEl._view && peekEl._view.destroy(); peekEl._back && peekEl._back.remove(); peekEl.remove(); peekEl = null; } }

// ───────── Búsqueda e IA ─────────
function openSearch() {
  const inp = h('input', { class: 'input', placeholder: 'Buscar en ' + state.ws.name + '…', style: { fontSize: '16px', padding: '10px 12px' } });
  const list = h('div', { class: 'search-results', style: { marginTop: '8px', maxHeight: '60vh', overflow: 'auto' } });
  const m = modal(null, h('div', null, inp, list), { size: 'lg' });
  let items = [];
  const draw = async () => {
    const q = inp.value.trim();
    items = await A.get(`/search?ws=${state.ws.id}&q=${encodeURIComponent(q)}`).catch(() => []);
    list.innerHTML = '';
    list.append(h('div', { class: 'menu-title' }, q ? items.length + ' resultados' : 'Recientes'));
    items.forEach((p, i) => {
      const parent = p.database_id ? titleOf(p.database_id) : p.parent_id ? titleOf(p.parent_id) : null;
      const row = h('div', { class: 'menu-item' + (i === 0 ? ' active' : '') }, h('span', { class: 'mi-ico', html: iconHtml(p.icon || (p.is_database ? 'i:database' : 'i:page')) }), h('div', { class: 'grow' }, h('div', null, p.title || 'Sin título', parent ? h('span', { class: 'faint small' }, '  · ' + parent) : null), p.snippet && q ? h('div', { class: 'small muted', html: p.snippet.replace(/<(?!\/?mark>)[^>]*>/g, '') }) : null), h('span', { class: 'mi-right' }, relTime(p.updated_at)));
      row.addEventListener('click', () => { m.close(); go('/p/' + p.id); });
      list.append(row);
    });
    if (q) list.append(h('div', { class: 'menu-item', onclick: () => { m.close(); openAsk(q); } }, h('span', { class: 'mi-ico' }, 'i:sparkles'), 'Preguntar a la IA: «' + q + '»'));
  };
  inp.addEventListener('input', debounce(draw, 180));
  inp.addEventListener('keydown', (e) => {
    const rows = $$('.menu-item', list); let i = rows.findIndex((r) => r.classList.contains('active'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); rows.forEach((r) => r.classList.remove('active')); i = e.key === 'ArrowDown' ? Math.min(rows.length - 1, i + 1) : Math.max(0, i - 1); rows[i] && (rows[i].classList.add('active'), rows[i].scrollIntoView({ block: 'nearest' })); }
    if (e.key === 'Enter' && rows[i]) rows[i].click();
  });
  draw();
}
function openAsk(initial) {
  const inp = h('textarea', { class: 'input', rows: 2, placeholder: '¿Qué quieres saber de tu espacio de trabajo? p. ej. «¿Qué tareas están bloqueadas en el rediseño web?»' });
  inp.value = typeof initial === 'string' ? initial : '';
  const out = h('div', { style: { marginTop: '12px' } });
  const ask = async () => {
    const q = inp.value.trim(); if (!q) return;
    out.innerHTML = '<p class="muted">Buscando en tus páginas…</p>';
    try {
      const r = await A.post('/ai/ask', { workspace_id: state.ws.id, question: q });
      out.innerHTML = '';
      out.append(h('div', { class: 'ai-answer' }, r.answer), r.sources.length ? h('div', { class: 'ai-sources', style: { marginTop: '10px' } }, h('span', { class: 'small muted' }, 'Fuentes: '), r.sources.map((s, i) => h('a', { onclick: () => { m.close(); go('/p/' + s.id); } }, `[${i + 1}] ${s.title}`))) : null,
        h('p', { class: 'small faint' }, 'Proveedor: ' + r.provider + (r.provider === 'local' ? ' — sin LLM se muestran los fragmentos más relevantes. Configura ANTHROPIC_API_KEY u OLLAMA_URL para respuestas redactadas.' : '') + ' · Busca solo en páginas a las que tienes acceso.'));
    } catch (e) { out.innerHTML = ''; out.append(h('p', { class: 'cell-err' }, e.message)); }
  };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } });
  const m = modal('i:sparkles Preguntar a tu espacio de trabajo', h('div', null, inp, h('div', { class: 'row', style: { justifyContent: 'flex-end', marginTop: '6px' } }, h('button', { class: 'btn primary', onclick: ask }, 'Preguntar')), out), { size: 'lg' });
  if (inp.value) ask();
}
async function askText(action, text) {
  const out = h('div', { class: 'ai-answer' }, 'Pensando…');
  modal('i:sparkles IA', out, { size: 'lg', actions: [{ label: 'Cerrar' }, { label: 'Copiar', onClick: () => copyText(out.textContent) }] });
  try { const r = await A.post('/ai/write', { action, text }); out.textContent = r.text; } catch (e) { out.textContent = e.message; }
}

// ───────── Inicio, bandeja, papelera ─────────
async function renderHome(content) {
  const page = h('div', { class: 'app-page' });
  const hour = new Date().getHours();
  page.append(h('h1', null, (hour < 13 ? 'Buenos días' : hour < 21 ? 'Buenas tardes' : 'Buenas noches') + ', ' + state.me.name.split(' ')[0]));
  const recent = await A.get(`/search?ws=${state.ws.id}&q=`).catch(() => []);
  page.append(h('div', { class: 'menu-title' }, 'Visitado recientemente'), h('div', { class: 'home-grid' }, recent.slice(0, 8).map((p) => h('div', { class: 'home-card', onclick: () => go('/p/' + p.id) }, h('div', { class: 'hc-icon', html: iconHtml(p.icon || (p.is_database ? 'i:database' : 'i:page')) }), h('div', { style: { fontWeight: '600', marginTop: '8px' } }, p.title || 'Sin título'), h('div', { class: 'small faint' }, relTime(p.updated_at))))));
  page.append(h('div', { class: 'menu-title', style: { marginTop: '24px' } }, 'Acciones rápidas'), h('div', { class: 'home-grid' },
    [['i:page', 'Nueva página', () => newPage()], ['i:database', 'Nueva base de datos', async () => { const p = await A.post('/pages', { workspace_id: state.ws.id, title: 'Nueva base de datos', is_database: true }).catch(errToast); if (p) { await loadTree(); renderSidebar(); go('/p/' + p.id); } }], ['i:sparkles', 'Generar BD con IA', async () => { const pr = await promptBox('Describe la base de datos', '', { multiline: true, placeholder: 'p. ej. Base de datos de clientes con email, teléfono, estado y fecha de alta' }); if (pr) { const r = await A.post('/ai/generate-db', { workspace_id: state.ws.id, prompt: pr }).catch(errToast); if (r) { await loadTree(); renderSidebar(); go('/p/' + r.database.id); } } }], ['i:inbox', 'Importar de Notion', () => openImport()], ['i:calendar', 'Calendario', () => go('/calendar')], ['i:search', 'Buscar', openSearch]]
      .map(([i, l, f]) => h('div', { class: 'home-card', onclick: f }, h('div', { class: 'hc-icon' }, i), h('div', { style: { fontWeight: '600', marginTop: '8px' } }, l)))));
  content.append(page);
}
async function renderInbox(content) {
  const page = h('div', { class: 'app-page' }, h('h1', null, 'Bandeja'));
  const list = await A.get('/notifications').catch(errToast) || [];
  page.append(h('div', { class: 'row', style: { marginBottom: '10px' } }, h('button', { class: 'btn sm', onclick: async () => { await A.post('/notifications/read', {}); unread = 0; renderSidebar(); route(); } }, 'Marcar todo como leído'),
    window.Notification && Notification.permission !== 'granted' ? h('button', { class: 'btn sm', onclick: () => Notification.requestPermission() }, 'Activar notificaciones del navegador') : null));
  if (!list.length) page.append(h('p', { class: 'muted' }, 'No tienes notificaciones.'));
  const ICON = { mention: '@', comment: 'i:comment', reminder: 'i:alarm', automation: 'i:zap', wiki_expired: 'i:warning' };
  list.forEach((n) => page.append(h('div', { class: 'menu-item', style: { opacity: n.read ? '.6' : '1', alignItems: 'flex-start' }, onclick: async () => { await A.post('/notifications/read', { ids: [n.id] }).catch(() => {}); if (!n.read) { unread = Math.max(0, unread - 1); renderSidebar(); } if (n.page_id) go('/p/' + n.page_id); } },
    h('span', { class: 'mi-ico' }, ICON[n.kind] || 'i:bell'), h('div', { class: 'grow' }, h('div', null, n.message), h('div', { class: 'small faint' }, relTime(n.created_at) + (n.page_title ? ' · ' + n.page_title : ''))), !n.read ? h('span', { class: 'tag o-blue' }, 'nuevo') : null)));
  content.append(page);
}
async function renderTrash(content) {
  const page = h('div', { class: 'app-page' }, h('h1', null, 'Papelera'), h('p', { class: 'muted small' }, 'Los elementos se eliminan definitivamente a los 30 días.'));
  content.append(page);
  const list = await A.get(`/workspaces/${state.ws.id}/trash`).catch(errToast) || [];
  if (!list.length) { page.append(h('p', { class: 'faint' }, 'La papelera está vacía.')); return; }
  const sel = new Set();
  const refreshAfter = async () => { await loadTree(); renderSidebar(); route(); };
  const bulk = async (action, ids) => {
    if (!ids.length) return;
    if (action === 'delete' && !await confirmBox(ids.length === 1 ? '¿Eliminar definitivamente? No se puede deshacer.' : `¿Eliminar definitivamente ${ids.length} elementos? No se puede deshacer.`, { danger: true, ok: 'Eliminar' })) return;
    try {
      const r = await A.post(`/workspaces/${state.ws.id}/trash/bulk`, { action, ids });
      toast((action === 'delete' ? 'Eliminados: ' : 'Restaurados: ') + r.done + (r.failed ? ` · ${r.failed} sin permiso` : ''));
    } catch (e) { errToast(e); }
    refreshAfter();
  };
  const all = h('input', { type: 'checkbox', title: 'Seleccionar todo' });
  const count = h('span', { class: 'small muted' });
  const btnRestore = h('button', { class: 'btn sm', onclick: () => bulk('restore', [...sel]) }, 'i:history Restaurar');
  const btnDelete = h('button', { class: 'btn sm danger', onclick: () => bulk('delete', [...sel]) }, 'i:trash Eliminar');
  const bar = h('div', { class: 'trash-bar' }, h('label', { class: 'row', style: { gap: '8px', cursor: 'pointer' } }, all, h('span', null, 'Seleccionar todo')), count, h('span', { class: 'grow' }), btnRestore, btnDelete,
    h('button', { class: 'btn sm ghost danger', title: 'Eliminar todo lo que hay en la papelera', onclick: () => bulk('delete', list.map((x) => x.id)) }, 'Vaciar papelera'));
  const boxes = [];
  const upd = () => {
    count.textContent = sel.size ? `${sel.size} seleccionado${sel.size === 1 ? '' : 's'}` : '';
    btnRestore.disabled = btnDelete.disabled = !sel.size;
    all.checked = sel.size === list.length; all.indeterminate = sel.size > 0 && sel.size < list.length;
    boxes.forEach(([cb, tr, id]) => { cb.checked = sel.has(id); tr.classList.toggle('selected', sel.has(id)); });
  };
  all.addEventListener('change', () => { if (all.checked) list.forEach((x) => sel.add(x.id)); else sel.clear(); upd(); });
  const tbl = h('table', { class: 'list-table trash-table' });
  let last = null;
  list.forEach((p, i) => {
    const cb = h('input', { type: 'checkbox' });
    const tr = h('tr', null, h('td', { class: 'trash-check' }, cb), h('td', null, h('span', { html: iconHtml(p.icon || 'i:page') }), ' ', p.title || 'Sin título'), h('td', { class: 'small faint' }, relTime(p.deleted_at)),
      h('td', { style: { textAlign: 'right', whiteSpace: 'nowrap' } }, h('button', { class: 'btn sm', onclick: (e) => { e.stopPropagation(); bulk('restore', [p.id]); } }, 'Restaurar'), ' ', h('button', { class: 'btn sm danger', onclick: (e) => { e.stopPropagation(); bulk('delete', [p.id]); } }, 'Eliminar')));
    // Clic en la fila marca/desmarca; con Mayús se selecciona un rango
    const toggle = (e) => {
      const on = !sel.has(p.id);
      if (e && e.shiftKey && last != null) { const [a, b] = [Math.min(last, i), Math.max(last, i)]; for (let k = a; k <= b; k++) on ? sel.add(list[k].id) : sel.delete(list[k].id); }
      else on ? sel.add(p.id) : sel.delete(p.id);
      last = i; upd();
    };
    cb.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); toggle(e); });
    tr.addEventListener('click', (e) => { if (!e.target.closest('button')) toggle(e); });
    boxes.push([cb, tr, p.id]);
    tbl.append(tr);
  });
  page.append(bar, tbl);
  upd();
}

// ───────── Calendario integrado ─────────
async function renderCalendarApp(content) {
  const page = h('div', { class: 'app-page', style: { maxWidth: '1300px' } });
  content.append(page);
  let cursor = new Date(); let mode = LS.get('bq-calmode', 'week');
  let hidden = new Set(LS.get('bq-cal-hidden', []));
  const draw = async () => {
    const from = mode === 'month' ? new Date(cursor.getFullYear(), cursor.getMonth(), 1 - 7) : weekStart(cursor);
    const to = mode === 'month' ? new Date(cursor.getFullYear(), cursor.getMonth() + 1, 7) : new Date(weekStart(cursor).getTime() + 7 * 864e5);
    const data = await A.get(`/workspaces/${state.ws.id}/calendar?from=${isoDay(from)}&to=${isoDay(to)}`).catch(errToast);
    if (!data) return;
    const events = data.events.filter((e) => !hidden.has(e.db_id));
    page.innerHTML = '';
    const me = await A.get('/me').catch(() => null);
    const ics = me ? location.origin + '/ics/' + me.user.ics_token + '.ics' : '';
    page.append(h('div', { class: 'row', style: { flexWrap: 'wrap', marginBottom: '10px' } }, h('h1', { style: { margin: '0', fontSize: '24px', textTransform: 'capitalize' } }, mode === 'month' ? cursor.toLocaleString('es-ES', { month: 'long', year: 'numeric' }) : 'Semana del ' + fmtDate(isoDay(weekStart(cursor)))),
      h('span', { class: 'grow' }), h('button', { class: 'btn sm', onclick: () => { cursor = new Date(); draw(); } }, 'Hoy'), h('button', { class: 'icon-btn', onclick: () => { mode === 'month' ? cursor.setMonth(cursor.getMonth() - 1) : cursor.setDate(cursor.getDate() - 7); draw(); } }, 'i:chevron-left'), h('button', { class: 'icon-btn', onclick: () => { mode === 'month' ? cursor.setMonth(cursor.getMonth() + 1) : cursor.setDate(cursor.getDate() + 7); draw(); } }, 'i:chevron-right'),
      h('button', { class: 'btn sm' + (mode === 'week' ? ' primary' : ''), onclick: () => { mode = 'week'; LS.set('bq-calmode', mode); draw(); } }, 'Semana'), h('button', { class: 'btn sm' + (mode === 'month' ? ' primary' : ''), onclick: () => { mode = 'month'; LS.set('bq-calmode', mode); draw(); } }, 'Mes'),
      h('button', { class: 'btn sm', onclick: () => modal('Sincronizar con Google Calendar', h('div', null,
        h('p', null, h('b', null, 'Kerno → Google Calendar: '), 'suscríbete a tu feed personal (se actualiza solo, cada pocas horas en Google):'), h('div', { class: 'row' }, h('input', { class: 'input', value: ics, readonly: true }), h('button', { class: 'btn', onclick: () => copyText(ics) }, 'Copiar')),
        h('p', { class: 'small muted' }, 'Google Calendar → Otros calendarios → «Desde URL». Requiere que Google pueda acceder a esta URL (si el servidor solo es accesible por una VPN o red privada, usa Apple/Outlook/Thunderbird en un dispositivo de esa red).'),
        h('p', null, h('b', null, 'Google Calendar → Kerno: '), 'abre una base de datos → ⋯ → «Importar calendario (ICS / Google)» con la dirección secreta iCal de tu calendario. Los eventos ya importados no se duplican.'),
        h('p', { class: 'small faint' }, 'La edición bidireccional en tiempo real con la API de Google requiere credenciales OAuth de Google Cloud, que no están configuradas.')), { actions: [{ label: 'Cerrar' }] }) }, 'i:sync Google Calendar'),
      h('button', { class: 'btn sm primary', onclick: (e) => quickEvent(e.currentTarget, todayIso(), null) }, 'i:plus Nuevo evento')));
    page.append(h('p', { class: 'small faint cal-tip' }, 'Doble clic en un día (o en una hora en la vista semanal) para crear un evento · clic derecho (o mantener pulsado) en un evento para eliminarlo.'));
    page.append(h('div', { class: 'wrap-row', style: { marginBottom: '10px' } }, data.databases.map((d) => { const cb = h('input', { type: 'checkbox', checked: !hidden.has(d.id) }); cb.addEventListener('change', () => { cb.checked ? hidden.delete(d.id) : hidden.add(d.id); LS.set('bq-cal-hidden', [...hidden]); draw(); }); return h('label', { class: 'row small', style: { marginRight: '12px' } }, cb, h('span', { html: iconHtml(d.icon || 'i:database') }), d.title); })));
    const evMenu = (anchor, ev) => menu(anchor, [
      { title: ev.title },
      { label: 'Abrir', icon: 'i:external', onClick: () => openPeek(ev.row_id) },
      { label: 'Cambiar nombre', icon: 'i:pen', onClick: async () => { const t = await promptBox('Nombre del evento', ev.title); if (t != null && t.trim() !== ev.title) { await A.patch('/pages/' + ev.row_id, { title: t.trim() }).catch(errToast); draw(); } } },
      { label: 'Duplicar', icon: 'i:copy', onClick: async () => { await A.post('/pages/' + ev.row_id + '/duplicate').catch(errToast); draw(); } },
      { sep: true },
      { label: 'Eliminar', icon: 'i:trash', danger: true, onClick: async () => { await A.del('/pages/' + ev.row_id).catch(errToast); toast('Evento «' + ev.title + '» movido a la papelera'); draw(); } },
    ]);
    const evEl = (ev) => {
      const el = h('div', { class: 'cal-ev', draggable: 'true', title: ev.title + ' · ' + ev.db_title + ' (clic derecho: opciones)' }, /T\d/.test(ev.start) ? h('span', { class: 't' }, ev.start.slice(11, 16)) : null, ev.title);
      el.addEventListener('click', (e) => { if (el._suppressClick) return; e.stopPropagation(); openPeek(ev.row_id); });
      el.addEventListener('dblclick', (e) => e.stopPropagation());
      el.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); evMenu({ x: e.clientX, y: e.clientY }, ev); });
      bindLongPress(el, (pt) => evMenu(pt, ev));
      el.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/x-ev', JSON.stringify(ev)));
      return el;
    };
    // Crear un evento rápido: nombre, hora y calendario (base de datos con fecha)
    const quickEvent = (anchor, day, hour) => {
      const dbs = data.databases;
      const last = LS.get('bq-cal-db', null) && data.databases.some((d) => d.id === LS.get('bq-cal-db', null)) ? LS.get('bq-cal-db', null) : (data.databases.find((d) => /calendar|agenda|evento/i.test(d.title || '')) || data.databases[0] || {}).id;
      const sel = h('select', { class: 'select' }, dbs.map((d) => h('option', { value: d.id, selected: d.id === last }, (d.title || 'Sin título') + (d.date_props.length > 1 ? '' : ''))), h('option', { value: '__new', selected: !dbs.length }, '+ Nuevo calendario «Calendario»'));
      const title = h('input', { class: 'input', placeholder: 'Nombre del evento', autofocus: true });
      const dateIn = h('input', { class: 'input', type: 'date', value: day });
      const allDay = h('input', { type: 'checkbox', checked: hour == null });
      const t1 = h('input', { class: 'input', type: 'time', value: String(hour == null ? 9 : hour).padStart(2, '0') + ':00' });
      const t2 = h('input', { class: 'input', type: 'time', value: String(hour == null ? 10 : Math.min(23, hour + 1)).padStart(2, '0') + ':00' });
      const times = h('div', { class: 'row', style: { gap: '6px', display: hour == null ? 'none' : 'flex' } }, t1, h('span', { class: 'faint' }, '→'), t2);
      allDay.addEventListener('change', () => { times.style.display = allDay.checked ? 'none' : 'flex'; });
      const err = h('div', { class: 'err' });
      const create = async () => {
        const name = title.value.trim(); if (!name) { title.focus(); return; }
        try {
          let dbId = sel.value, propId;
          if (dbId === '__new') {
            const nd = await A.post('/pages', { workspace_id: state.ws.id, title: 'Calendario', icon: 'i:calendar:red', is_database: true, schema: { props: { title: { id: 'title', name: 'Nombre', type: 'title' }, fecha: { id: 'fecha', name: 'Fecha', type: 'date' } }, order: ['title', 'fecha'] } });
            dbId = nd.id; propId = 'fecha'; await loadTree(); renderSidebar();
          } else propId = dbs.find((d) => d.id === dbId).date_props[0].id;
          LS.set('bq-cal-db', dbId);
          const d0 = dateIn.value || day;
          const v = allDay.checked ? { start: d0, end: null } : { start: d0 + 'T' + t1.value, end: d0 + 'T' + (t2.value > t1.value ? t2.value : t1.value) };
          await A.post('/pages', { database_id: dbId, title: name, props: { [propId]: v } });
          pop.close(); toast('Evento creado'); draw();
        } catch (e) { err.textContent = e.message; }
      };
      title.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); create(); } });
      const box = h('div', { class: 'quick-ev' }, h('div', { class: 'menu-title' }, 'Nuevo evento'), title,
        h('div', { class: 'row', style: { gap: '6px', marginTop: '6px' } }, dateIn, h('label', { class: 'row small', style: { gap: '4px', whiteSpace: 'nowrap' } }, allDay, 'Todo el día')), times,
        h('label', { class: 'small muted', style: { display: 'block', marginTop: '6px' } }, 'Calendario (base de datos)'), sel, err,
        h('div', { class: 'row', style: { justifyContent: 'flex-end', gap: '6px', marginTop: '8px' } }, h('button', { class: 'btn sm', onclick: () => pop.close() }, 'Cancelar'), h('button', { class: 'btn sm primary', onclick: create }, 'Crear')));
      const pop = popover(anchor, box);
      setTimeout(() => title.focus(), 30);
    };
    const drop = (el, day, hour) => {
      el.addEventListener('dblclick', (e) => { if (e.target.closest('.cal-ev, .wk-ev')) return; e.preventDefault(); getSelection().removeAllRanges(); quickEvent({ x: e.clientX, y: e.clientY }, day, hour == null ? null : hour); });
      el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drop'); }); el.addEventListener('dragleave', () => el.classList.remove('drop'));
      el.addEventListener('drop', async (e) => {
        el.classList.remove('drop'); const raw = e.dataTransfer.getData('text/x-ev'); if (!raw) return; e.preventDefault();
        const ev = JSON.parse(raw);
        const len = ev.end ? (new Date(ev.end.slice(0, 10)) - new Date(ev.start.slice(0, 10))) / 864e5 : 0;
        const start = hour != null ? `${day}T${String(hour).padStart(2, '0')}:00` : /T\d/.test(ev.start) ? `${day}T${ev.start.slice(11, 16)}` : day;
        const end = ev.end ? isoDay(new Date(new Date(day + 'T00:00:00').getTime() + len * 864e5)) + (/T\d/.test(ev.end) ? 'T' + ev.end.slice(11, 16) : '') : (hour != null ? `${day}T${String(hour + 1).padStart(2, '0')}:00` : null);
        await A.patch('/pages/' + ev.row_id, { props: { [ev.prop_id]: { start, end } } }).catch(errToast); draw();
      });
    };
    if (mode === 'month') {
      const grid = h('div', { class: 'cal-grid calendar' });
      ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'].forEach((d) => grid.append(h('div', { class: 'cal-dow' }, d)));
      const start = weekStart(new Date(cursor.getFullYear(), cursor.getMonth(), 1));
      for (let i = 0; i < 42; i++) { const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i); const day = isoDay(d); const cell = h('div', { class: 'cal-day' + (d.getMonth() !== cursor.getMonth() ? ' other' : '') + (day === todayIso() ? ' today' : '') }, h('div', { class: 'dnum' }, h('span', null, d.getDate()))); events.filter((e) => e.start.slice(0, 10) <= day && (e.end || e.start).slice(0, 10) >= day).forEach((e) => cell.append(evEl(e))); drop(cell, day); grid.append(cell); }
      page.append(grid);
    } else {
      const ws = weekStart(cursor); const days = Array.from({ length: 7 }, (_, i) => new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() + i));
      const week = h('div', { class: 'cal-week' }); week.append(h('div', { class: 'cal-dow' }));
      days.forEach((d) => week.append(h('div', { class: 'cal-dow' + (isoDay(d) === todayIso() ? ' c-red' : '') }, d.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric' }))));
      week.append(h('div', { class: 'hour' }, 'todo el día'));
      days.forEach((d) => { const day = isoDay(d); const c = h('div', { class: 'allday' }); events.filter((e) => !/T\d/.test(e.start) && e.start.slice(0, 10) <= day && (e.end || e.start).slice(0, 10) >= day).forEach((e) => c.append(evEl(e))); drop(c, day); week.append(c); });
      for (let hr = 6; hr < 24; hr++) {
        week.append(h('div', { class: 'hour' }, String(hr).padStart(2, '0') + ':00'));
        days.forEach((d) => {
          const day = isoDay(d); const slot = h('div', { class: 'slot' });
          events.filter((e) => /T\d/.test(e.start) && e.start.slice(0, 10) === day && +e.start.slice(11, 13) === hr).forEach((e) => {
            const el = evEl(e); el.className = 'wk-ev';
            const mins = e.end && /T\d/.test(e.end) ? Math.max(30, (new Date(e.end) - new Date(e.start)) / 6e4) : 60;
            el.style.top = (+e.start.slice(14, 16) / 60) * 44 + 'px'; el.style.height = Math.min(44 * 18, (mins / 60) * 44 - 2) + 'px'; slot.append(el);
          });
          drop(slot, day, hr); week.append(slot);
        });
      }
      page.append(week);
    }
  };
  draw();
}
function weekStart(d) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }

// ───────── Correo ─────────
const MAIL_PROVIDERS = {
  gmail: { name: 'Gmail', imap: 'imap.gmail.com', imapPort: 993, smtp: 'smtp.gmail.com', smtpPort: 465, help: 'Gmail pide una «contraseña de aplicación»: Cuenta de Google → Seguridad → Verificación en 2 pasos (actívala) → Contraseñas de aplicación → crea una para «Kerno» y pega aquí las 16 letras.', link: 'https://myaccount.google.com/apppasswords' },
  outlook: { name: 'Outlook / Hotmail', imap: 'outlook.office365.com', imapPort: 993, smtp: 'smtp-mail.outlook.com', smtpPort: 587, help: 'Usa tu contraseña o, si tienes verificación en 2 pasos, una contraseña de aplicación (account.microsoft.com → Seguridad). Microsoft está retirando este tipo de acceso en algunas cuentas personales: si no conecta, puede que tu cuenta ya no lo permita.', link: 'https://account.microsoft.com/security' },
  icloud: { name: 'iCloud', imap: 'imap.mail.me.com', imapPort: 993, smtp: 'smtp.mail.me.com', smtpPort: 587, help: 'iCloud pide una contraseña específica para apps: appleid.apple.com → Inicio de sesión y seguridad → Contraseñas específicas para apps. El usuario es tu correo de iCloud.', link: 'https://appleid.apple.com' },
  yahoo: { name: 'Yahoo', imap: 'imap.mail.yahoo.com', imapPort: 993, smtp: 'smtp.mail.yahoo.com', smtpPort: 465, help: 'Yahoo pide una contraseña de aplicación: Información de la cuenta → Seguridad de la cuenta → Generar contraseña de aplicación.', link: 'https://login.yahoo.com/account/security' },
  other: { name: 'Otro (IMAP)', imap: '', imapPort: 993, smtp: '', smtpPort: 465, help: 'Pide a tu proveedor los datos IMAP (para leer) y SMTP (para enviar). Los puertos habituales son 993 (IMAP con SSL) y 465 o 587 (SMTP).' },
};
const guessProvider = (email) => { const d = String(email).split('@')[1] || ''; return /gmail|googlemail/.test(d) ? 'gmail' : /outlook|hotmail|live\.|msn/.test(d) ? 'outlook' : /icloud|me\.com|mac\.com/.test(d) ? 'icloud' : /yahoo|ymail/.test(d) ? 'yahoo' : 'other'; };
function openMailAccount() {
  const box = h('div');
  let close = () => {};
  const m = modal('Cuenta de correo', box, { size: 'lg', onClose: () => {} });
  void m;
  close = () => { const ov = box.closest('.overlay'); if (ov) ov.remove(); };
  mailAccountForm(box, () => { close(); route(); }, { cancel: close });
}
/** Conectar (o editar) la cuenta de correo propia, desde la web */
async function mailAccountForm(container, onDone, opts = {}) {
  const cur = ((await A.get('/mail/account').catch(() => null)) || {}).account;
  container.innerHTML = '';
  let prov = cur ? guessProvider(cur.email) : 'gmail';
  if (cur && MAIL_PROVIDERS[prov].imap && MAIL_PROVIDERS[prov].imap !== cur.imap_host) prov = 'other';
  const email = h('input', { class: 'input', type: 'email', placeholder: 'tu-correo@gmail.com', value: cur ? cur.email : '', autocomplete: 'email' });
  const pass = h('input', { class: 'input', type: 'password', placeholder: cur ? '(sin cambios)' : 'Contraseña de aplicación', autocomplete: 'new-password' });
  const user = h('input', { class: 'input', placeholder: 'Normalmente tu correo', value: cur && cur.username !== cur.email ? cur.username : '' });
  const imap = h('input', { class: 'input', value: cur ? cur.imap_host : '' }), imapPort = h('input', { class: 'input', type: 'number', value: cur ? cur.imap_port : 993, style: { width: '90px' } });
  const smtp = h('input', { class: 'input', value: cur ? cur.smtp_host || '' : '' }), smtpPort = h('input', { class: 'input', type: 'number', value: cur ? cur.smtp_port : 465, style: { width: '90px' } });
  const help = h('div', { class: 'small muted mail-help' });
  const adv = h('details', { class: 'mail-adv' }, h('summary', null, 'Servidores (avanzado)'),
    h('label', { class: 'field' }, h('span', null, 'Usuario (si no es el correo)'), user),
    h('label', { class: 'field' }, h('span', null, 'Servidor IMAP (leer)'), h('div', { class: 'row' }, imap, imapPort)),
    h('label', { class: 'field' }, h('span', null, 'Servidor SMTP (enviar)'), h('div', { class: 'row' }, smtp, smtpPort)));
  const provRow = h('div', { class: 'seg', style: { flexWrap: 'wrap' } });
  const applyProv = (k, fill) => {
    prov = k; const p = MAIL_PROVIDERS[k];
    provRow.querySelectorAll('button').forEach((b) => b.classList.toggle('primary', b.dataset.k === k));
    if (fill) { imap.value = p.imap; imapPort.value = p.imapPort; smtp.value = p.smtp; smtpPort.value = p.smtpPort; }
    help.innerHTML = ''; help.append(p.help, ' ', p.link ? h('a', { href: p.link, target: '_blank', rel: 'noopener' }, 'Abrir ajustes de ' + p.name) : '');
    adv.open = k === 'other';
  };
  Object.entries(MAIL_PROVIDERS).forEach(([k, p]) => provRow.append(h('button', { class: 'btn sm', dataset: { k }, onclick: () => applyProv(k, true) }, p.name)));
  email.addEventListener('change', () => { if (!cur && email.value.includes('@')) applyProv(guessProvider(email.value), true); });
  const err = h('div', { class: 'err' });
  const save = h('button', { class: 'btn primary', onclick: async () => {
    err.textContent = ''; save.disabled = true; save.textContent = 'Probando la conexión…';
    try {
      await A.put('/mail/account', { email: email.value, password: pass.value, username: user.value.trim() || email.value, imap_host: imap.value, imap_port: +imapPort.value, smtp_host: smtp.value, smtp_port: +smtpPort.value });
      toast('Cuenta de correo conectada'); if (onDone) onDone();
    } catch (e) { err.textContent = e.message; save.disabled = false; save.textContent = cur ? 'Guardar' : 'Conectar'; }
  } }, cur ? 'Guardar' : 'Conectar');
  const disconnect = cur ? h('button', { class: 'btn ghost danger', style: { marginLeft: 'auto' }, onclick: async () => {
    if (!await confirmBox('¿Desconectar la cuenta de correo? Se quitan de Kerno los correos sincronizados (en tu buzón no se toca nada).', { danger: true, ok: 'Desconectar' })) return;
    await A.del('/mail/account').catch(errToast); toast('Cuenta desconectada'); if (onDone) onDone();
  } }, 'Desconectar') : null;
  container.append(
    h('label', { class: 'field' }, h('span', null, 'Proveedor'), provRow),
    h('label', { class: 'field' }, h('span', null, 'Tu correo'), email),
    h('label', { class: 'field' }, h('span', null, 'Contraseña'), pass), help, adv,
    h('div', { class: 'row', style: { marginTop: '12px', gap: '8px' } }, save, opts.cancel ? h('button', { class: 'btn', onclick: opts.cancel }, 'Cancelar') : null, disconnect),
    err,
    h('p', { class: 'small faint', style: { marginTop: '14px' } }, 'Cada persona conecta su propio correo: solo tú ves tu bandeja. La contraseña se guarda cifrada en el servidor y solo se usa para leer y enviar tu correo.'));
  applyProv(prov, !cur);
}
async function renderMail(content) {
  const st = await A.get('/mail/status').catch(errToast);
  if (!st) return;
  if (!st.enabled) {
    const box = h('div');
    content.append(h('div', { class: 'app-page', style: { maxWidth: '620px' } }, h('h1', null, 'i:mail Conecta tu correo'),
      h('p', { class: 'muted' }, st.broken ? 'Hay que volver a escribir la contraseña de tu cuenta de correo.' : 'Lee, etiqueta y envía tu correo desde Kerno, y convierte correos en páginas o tareas.'), box));
    mailAccountForm(box, () => route());
    return;
  }
  const layout = h('div', { class: 'mail-layout' });
  content.append(layout);
  let label = null, current = null, q = '';
  const labelsCol = h('div', { class: 'mail-labels', style: { padding: '10px' } });
  const listCol = h('div'); const viewCol = h('div');
  layout.append(labelsCol, listCol, viewCol);
  const drawLabels = () => {
    labelsCol.innerHTML = '';
    labelsCol.append(h('button', { class: 'btn primary', style: { width: '100%', justifyContent: 'center', marginBottom: '6px' }, onclick: compose }, 'Redactar'),
      h('button', { class: 'btn', style: { width: '100%', justifyContent: 'center', marginBottom: '10px' }, onclick: async (e) => { e.target.disabled = true; e.target.textContent = 'Sincronizando…'; const r = await A.post('/mail/sync', { workspace_id: state.ws.id }).catch(errToast); e.target.disabled = false; e.target.textContent = 'i:sync Sincronizar'; if (r) { toast(r.added + ' correos nuevos'); drawList(); } } }, 'i:sync Sincronizar'));
    [null, ...st.labels].forEach((l) => labelsCol.append(h('div', { class: 'side-item' + (label === l ? ' active' : ''), onclick: () => { label = l; drawLabels(); drawList(); } }, h('span', { class: 'ico' }, l ? 'i:tag' : 'i:inbox'), l || 'Bandeja de entrada')));
    labelsCol.append(h('div', { class: 'side-item', onclick: rules }, h('span', { class: 'ico' }, 'i:settings'), 'Reglas de etiquetado'));
    labelsCol.append(h('div', { class: 'side-item', onclick: openMailAccount }, h('span', { class: 'ico' }, 'i:user'), h('span', { class: 'ellipsis' }, st.account || 'Cuenta')));
  };
  const drawList = async () => {
    const msgs = await A.get('/mail?' + new URLSearchParams(Object.assign({}, label ? { label } : {}, q ? { q } : {}))).catch(errToast) || [];
    listCol.innerHTML = '';
    const s = h('input', { class: 'input', placeholder: 'Buscar correo…', value: q, style: { margin: '8px', width: 'calc(100% - 16px)' } });
    s.addEventListener('change', () => { q = s.value; drawList(); });
    listCol.append(s);
    if (!msgs.length) listCol.append(h('p', { class: 'faint small', style: { padding: '12px' } }, 'Sin mensajes. Pulsa «Sincronizar».'));
    msgs.forEach((m) => listCol.append(h('div', { class: 'mail-item' + (m.seen ? '' : ' unread') + (current === m.id ? ' active' : ''), onclick: () => { current = m.id; drawList(); show(m.id); } }, h('div', { class: 'row' }, h('span', { class: 'grow ellipsis small' }, m.from_addr), h('span', { class: 'small faint' }, relTime(m.date))), h('div', { class: 'subj ellipsis' }, m.subject), h('div', { class: 'prev' }, m.preview), m.labels.length ? h('div', { class: 'wrap-row' }, m.labels.map((l) => h('span', { class: 'tag o-blue' }, l))) : null)));
  };
  const show = async (id) => {
    const m = await A.get('/mail/' + id).catch(errToast); if (!m) return;
    viewCol.innerHTML = '';
    const body = h('div', { class: 'mail-body' });
    if (m.body_html) body.append(h('div', { class: 'mail-html', html: m.body_html })); else body.append(h('div', { style: { whiteSpace: 'pre-wrap' } }, m.body_text));
    viewCol.append(h('div', { style: { padding: '16px 26px', borderBottom: '1px solid var(--border)' } }, h('h2', { style: { margin: '0 0 6px' } }, m.subject), h('div', { class: 'small muted' }, 'De: ' + m.from_addr + ' · ' + fmtDate(m.date, true)), h('div', { class: 'small muted' }, 'Para: ' + m.to_addr),
      h('div', { class: 'wrap-row', style: { marginTop: '8px' } }, m.labels.map((l) => h('span', { class: 'tag o-blue' }, l, h('span', { class: 'x', onclick: async () => { await A.patch('/mail/' + m.id, { labels: m.labels.filter((x) => x !== l) }); show(id); drawList(); } }, ' ×'))),
        h('button', { class: 'btn sm', onclick: (e) => menu(e.currentTarget, st.labels.filter((l) => !m.labels.includes(l)).map((l) => ({ label: l, onClick: async () => { await A.patch('/mail/' + m.id, { labels: [...m.labels, l] }); show(id); drawList(); } }))) }, '+ Etiqueta'),
        h('button', { class: 'btn sm', onclick: (e) => menu(e.currentTarget, [{ title: 'Guardar como fila en…' }, ...state.tree.filter((p) => p.is_database).map((d) => ({ label: d.title || 'Sin título', onClick: async () => { const p = await A.post(`/mail/${m.id}/to-page`, { database_id: d.id }).catch(errToast); if (p) { toast('Creado en «' + d.title + '»'); openPeek(p.id); } } })), { sep: true }, { label: 'Como página suelta', onClick: async () => { const p = await A.post(`/mail/${m.id}/to-page`, {}).catch(errToast); if (p) { await loadTree(); renderSidebar(); go('/p/' + p.id); } } }]) }, 'i:arrow-right Convertir en página / tarea'),
        m.linked_page ? h('button', { class: 'btn sm', onclick: () => openPeek(m.linked_page) }, 'i:external Página vinculada') : null,
        h('button', { class: 'btn sm', onclick: () => compose({ to: (m.from_addr.match(/<([^>]+)>/) || [0, m.from_addr])[1], subject: 'Re: ' + m.subject, in_reply_to: m.message_id }) }, 'Responder'))), body);
  };
  const compose = (pre = {}) => {
    const to = h('input', { class: 'input', value: pre.to || '' }), subject = h('input', { class: 'input', value: pre.subject || '' }), text = h('textarea', { class: 'input', rows: 10 });
    modal('Nuevo correo', h('div', null, h('label', { class: 'field' }, h('span', null, 'Para'), to), h('label', { class: 'field' }, h('span', null, 'Asunto'), subject), text, h('button', { class: 'btn sm', style: { marginTop: '6px' }, onclick: async () => { const r = await A.post('/ai/write', { action: 'fix', text: text.value }).catch(errToast); if (r) text.value = r.text; } }, 'i:sparkles Corregir con IA')),
      { size: 'lg', actions: [{ label: 'Cancelar' }, { label: 'Enviar', primary: true, onClick: async () => { const r = await A.post('/mail/send', { to: to.value, subject: subject.value, text: text.value, in_reply_to: pre.in_reply_to }).catch((e) => { errToast(e); return null; }); if (!r) return false; toast('Enviado'); } }] });
  };
  const rules = async () => {
    const list = await A.get('/mail/rules').catch(errToast) || [];
    const body = h('div');
    const draw = () => {
      body.innerHTML = '';
      list.forEach((r) => body.append(h('div', { class: 'row', style: { marginBottom: '4px' } }, h('span', { class: 'grow small' }, `Si ${{ any: 'cualquier campo', from: 'remitente', subject: 'asunto' }[r.match_field]} contiene «${r.pattern}» → ${r.label}`), h('button', { class: 'icon-btn', onclick: async () => { await A.del('/mail/rules/' + r.id); list.splice(list.indexOf(r), 1); draw(); } }, 'i:close'))));
      const f = h('select', { class: 'select', style: { width: '140px' } }, h('option', { value: 'any' }, 'Cualquiera'), h('option', { value: 'from' }, 'Remitente'), h('option', { value: 'subject' }, 'Asunto'));
      const pat = h('input', { class: 'input', placeholder: 'contiene…' }); const lab = h('select', { class: 'select', style: { width: '150px' } }, st.labels.map((l) => h('option', null, l)));
      body.append(h('div', { class: 'row', style: { marginTop: '10px' } }, f, pat, lab, h('button', { class: 'btn', onclick: async () => { if (!pat.value) return; const r = await A.post('/mail/rules', { match_field: f.value, pattern: pat.value, label: lab.value }).catch(errToast); if (r) { list.push(r); draw(); } } }, 'Añadir')));
    };
    draw();
    modal('Reglas de etiquetado automático', body, { size: 'lg', actions: [{ label: 'Cerrar' }] });
  };
  drawLabels(); drawList();
}

// ───────── Ajustes ─────────
async function renderSettings(content) {
  const page = h('div', { class: 'app-page' }, h('h1', null, 'Ajustes'));
  const grid = h('div', { class: 'settings-grid' });
  const nav = h('div', { class: 'settings-nav' }); const pane = h('div');
  grid.append(nav, pane); page.append(grid); content.append(page);
  const admin = ['owner', 'admin'].includes(state.ws.role);
  let tab = LS.get('bq-settings-tab', 'profile');
  const tabs = [['profile', 'i:user Mi cuenta'], ['workspace', 'i:building Espacio de trabajo'], ['members', 'i:users Miembros'], ['teamspaces', 'i:database Teamspaces'], ['api', 'i:key API e integraciones'], ['import', 'i:package Importar / exportar'], ['about', 'ℹ Sistema']];
  const drawNav = () => { nav.innerHTML = ''; tabs.forEach(([k, l]) => nav.append(h('div', { class: 'side-item' + (tab === k ? ' active' : ''), onclick: () => { tab = k; LS.set('bq-settings-tab', k); drawNav(); drawPane(); } }, l))); };
  const drawPane = async () => {
    pane.innerHTML = '';
    if (tab === 'profile') {
      const name = h('input', { class: 'input', value: state.me.name }); const color = h('input', { type: 'color', value: state.me.color || '#2a78d6' });
      const cur = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' }), np = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
      const email = h('input', { class: 'input', type: 'email', autocomplete: 'email', value: state.me.email });
      const curE = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
      const prefs = state.me.prefs || {};
      const fontBtn = h('button', { class: 'btn font-btn', onclick: () => fontPicker(fontBtn, prefs.font || null, async (f) => { const r = await savePrefs({ font: f }); if (r) { toast('Fuente: ' + (f ? window.Fonts.get(f).name : 'predeterminada')); drawPane(); } }, { defaultLabel: 'Predeterminada', defaultHint: 'La de Kerno (la del sistema)' }) },
        h('span', { style: { fontFamily: fontStack(prefs.font) || 'inherit' } }, prefs.font ? window.Fonts.get(prefs.font).name : 'Predeterminada'), 'i:chevron-down');
      const sizeSel = h('div', { class: 'seg' }, Object.entries(TEXT_SIZES).map(([k, [label]]) => h('button', { class: 'btn sm' + ((prefs.text_size || 'm') === k ? ' primary' : ''), onclick: async () => { const r = await savePrefs({ text_size: k }); if (r) drawPane(); } }, label)));
      const themeSel = h('div', { class: 'seg' }, [['auto', 'Automático'], ['light', 'Claro'], ['dark', 'Oscuro']].map(([k, l]) => h('button', { class: 'btn sm' + (LS.get('bq-theme', 'auto') === k ? ' primary' : ''), onclick: () => { LS.set('bq-theme', k); if (k === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = k; drawPane(); } }, l)));
      pane.append(h('h2', null, 'Apariencia'),
        h('label', { class: 'field' }, h('span', null, 'Fuente de la app'), fontBtn),
        h('p', { class: 'small muted', style: { marginTop: '-4px' } }, 'Se usa en toda la interfaz y en las páginas sin fuente propia. Cada página puede tener la suya: menú ⋯ de la página → Fuente.'),
        h('label', { class: 'field' }, h('span', null, 'Tamaño del texto de las páginas'), sizeSel),
        h('label', { class: 'field' }, h('span', null, 'Ancho de las páginas (por defecto)'), h('div', { class: 'seg' }, Object.entries(WIDTHS).map(([k, [label]]) => h('button', { class: 'btn sm' + (((state.me.prefs || {}).page_width || 'wide') === k ? ' primary' : ''), onclick: async (e) => { const r = await savePrefs({ page_width: k }); if (r) { e.currentTarget.parentElement.querySelectorAll('button').forEach((x) => x.classList.toggle('primary', x === e.currentTarget)); toast('Ancho por defecto: ' + label); } } }, label)))),
        h('p', { class: 'small muted', style: { marginTop: '-4px' } }, 'Cada página puede tener el suyo: botón ↔ arriba a la derecha, o menú ⋯ → Ancho de la página.'),
        h('label', { class: 'field' }, h('span', null, 'Tema (en este dispositivo)'), themeSel),
        h('div', { class: 'font-preview', style: { fontFamily: fontStack(prefs.font) || 'inherit' } }, h('div', { class: 'fp-title' }, 'Así se verán tus páginas'), h('div', null, 'El veloz murciélago hindú comía feliz cardillo y kiwi. 0123456789 · ¿Áéíóú ñ?'), h('div', null, h('b', null, 'Negrita'), ' · ', h('i', null, 'cursiva'), ' · ', h('code', null, 'código'))));
      pane.append(h('h2', { style: { marginTop: '24px' } }, 'Mi cuenta'), h('label', { class: 'field' }, h('span', null, 'Nombre'), name), h('label', { class: 'field' }, h('span', null, 'Color (cursor y avatar)'), color),
        h('button', { class: 'btn primary', onclick: async () => { const r = await A.patch('/me', { name: name.value, color: color.value }).catch(errToast); if (r) { Object.assign(state.me, r.user); renderSidebar(); toast('Guardado'); } } }, 'Guardar'),
        h('h2', { style: { marginTop: '24px' } }, 'Correo electrónico'),
        h('p', { class: 'small muted' }, 'Es el que usas para iniciar sesión. Para cambiarlo, confirma tu contraseña actual.'),
        h('label', { class: 'field' }, h('span', null, 'Nuevo correo'), email), h('label', { class: 'field' }, h('span', null, 'Contraseña actual'), curE),
        h('button', { class: 'btn', onclick: async () => {
          const nuevo = email.value.trim();
          if (!nuevo || nuevo.toLowerCase() === state.me.email.toLowerCase()) return toast('Escribe un correo distinto del actual', 'err');
          if (!curE.value) return toast('Escribe tu contraseña actual', 'err');
          if (!await confirmBox(`Tu correo de acceso pasará a ser ${nuevo}. A partir de ahora inicia sesión con él.`, { ok: 'Cambiar correo' })) return;
          const r = await A.patch('/me', { email: nuevo, current_password: curE.value }).catch(errToast);
          if (r) { Object.assign(state.me, r.user); curE.value = ''; email.value = r.user.email; toast('Correo cambiado a ' + r.user.email); await loadMembers(); }
        } }, 'Cambiar correo'),
        h('h2', { style: { marginTop: '24px' } }, 'Cambiar contraseña'), h('label', { class: 'field' }, h('span', null, 'Actual'), cur), h('label', { class: 'field' }, h('span', null, 'Nueva (mín. 8)'), np),
        h('button', { class: 'btn', onclick: async () => { const r = await A.patch('/me', { current_password: cur.value, password: np.value }).catch(errToast); if (r) { toast('Contraseña cambiada'); cur.value = np.value = ''; } } }, 'Cambiar contraseña'));
    }
    if (tab === 'workspace') {
      const name = h('input', { class: 'input', value: state.ws.name, disabled: !admin });
      const icon = h('button', { class: 'btn', disabled: !admin, onclick: () => emojiPicker(icon, (e) => { state.ws.icon = e; icon.innerHTML = iconHtml(e || 'i:blocks'); }) }); icon.innerHTML = iconHtml(state.ws.icon || 'i:blocks');
      const lvl = h('select', { class: 'select', disabled: !admin }, [['full', 'Acceso completo'], ['edit', 'Puede editar'], ['comment', 'Puede comentar'], ['view', 'Puede ver']].map(([k, l]) => h('option', { value: k, selected: ((state.ws.settings || {}).default_level || 'full') === k }, l)));
      pane.append(h('h2', null, 'Espacio de trabajo'), h('label', { class: 'field' }, h('span', null, 'Nombre e icono'), h('div', { class: 'row' }, icon, name)), h('label', { class: 'field' }, h('span', null, 'Nivel por defecto de los miembros en páginas del espacio de trabajo'), lvl),
        admin ? h('button', { class: 'btn primary', onclick: async () => { const r = await A.patch('/workspaces/' + state.ws.id, { name: name.value, icon: state.ws.icon, default_level: lvl.value }).catch(errToast); if (r) { Object.assign(state.ws, r); renderSidebar(); toast('Guardado'); } } }, 'Guardar') : h('p', { class: 'small faint' }, 'Solo propietarios y administradores pueden cambiar esto.'));
    }
    if (tab === 'members') {
      await loadMembers();
      pane.append(h('h2', null, 'Miembros'));
      if (admin) {
        const email = h('input', { class: 'input', placeholder: 'email@ejemplo.com' }); const nm = h('input', { class: 'input', placeholder: 'Nombre (si es nuevo)' });
        const role = h('select', { class: 'select', style: { width: '140px' } }, h('option', { value: 'member' }, 'Miembro'), h('option', { value: 'admin' }, 'Administrador'), h('option', { value: 'guest' }, 'Invitado'));
        pane.append(h('div', { class: 'row' }, email, nm, role, h('button', { class: 'btn primary', onclick: async () => { const r = await A.post(`/workspaces/${state.ws.id}/members`, { email: email.value, name: nm.value, role: role.value }).catch(errToast); if (!r) return; if (r.tempPassword) modal('Usuario creado', h('div', null, h('p', null, 'Comparte estas credenciales de forma segura (se muestran una sola vez):'), h('pre', { class: 'log-box' }, `URL: ${location.origin}\nEmail: ${r.user.email}\nContraseña temporal: ${r.tempPassword}`), h('p', { class: 'small muted' }, 'Podrá cambiarla en Ajustes → Mi cuenta.')), { actions: [{ label: 'Entendido' }] }); else toast('Añadido'); drawPane(); } }, 'Invitar')),
          h('p', { class: 'small muted' }, 'Invitado = solo ve lo que se le comparte explícitamente. Los demás usuarios deben poder llegar a la dirección del servidor (red local, VPN o proxy inverso).'));
      }
      const tbl = h('table', { class: 'list-table' }, h('tr', null, h('th', null, 'Nombre'), h('th', null, 'Email'), h('th', null, 'Rol'), h('th')));
      state.members.forEach((m) => {
        const sel = h('select', { class: 'select', disabled: !admin || m.role === 'owner' }, ['owner', 'admin', 'member', 'guest'].map((r) => h('option', { value: r, selected: m.role === r, disabled: r === 'owner' }, { owner: 'Propietario', admin: 'Administrador', member: 'Miembro', guest: 'Invitado' }[r])));
        sel.addEventListener('change', async () => { await A.patch(`/workspaces/${state.ws.id}/members/${m.id}`, { role: sel.value }).catch(errToast); });
        tbl.append(h('tr', null, h('td', null, h('span', { class: 'row' }, avatar(m, 'sm'), m.name)), h('td', null, h('span', { class: 'row' }, m.email, admin && m.role !== 'owner' && m.id !== state.me.id ? h('button', { class: 'icon-btn', title: 'Corregir correo', onclick: async () => {
          const nuevo = await promptBox('Corregir el correo de ' + m.name, m.email, { placeholder: 'correo@ejemplo.com', ok: 'Guardar' });
          if (!nuevo || nuevo.trim().toLowerCase() === m.email.toLowerCase()) return;
          const r = await A.patch(`/workspaces/${state.ws.id}/members/${m.id}`, { email: nuevo.trim() }).catch(errToast);
          if (r) { toast('Correo actualizado. Avísale de que ahora entra con ' + nuevo.trim()); drawPane(); }
        } }, 'i:edit') : null)), h('td', null, sel), h('td', null, admin && m.role !== 'owner' && m.id !== state.me.id ? h('button', { class: 'btn sm danger', onclick: async () => { if (await confirmBox('¿Quitar a ' + m.name + ' del espacio?', { danger: true, ok: 'Quitar' })) { await A.del(`/workspaces/${state.ws.id}/members/${m.id}`).catch(errToast); drawPane(); } } }, 'Quitar') : null)));
      });
      pane.append(tbl);
    }
    if (tab === 'teamspaces') {
      await loadTeamspaces();
      pane.append(h('h2', null, 'Teamspaces'), h('p', { class: 'small muted' }, 'Espacios de equipo con su propio árbol de páginas y permisos: los miembros tienen el nivel asignado; el resto del workspace tiene el «nivel por defecto» (o ninguno si es cerrado).'));
      if (state.ws.role !== 'guest') { const n = h('input', { class: 'input', placeholder: 'Nombre del teamspace' }); pane.append(h('div', { class: 'row' }, n, h('button', { class: 'btn primary', onclick: async () => { if (!n.value) return; await A.post(`/workspaces/${state.ws.id}/teamspaces`, { name: n.value }).catch(errToast); await loadTeamspaces(); renderSidebar(); drawPane(); } }, 'Crear'))); }
      state.teamspaces.forEach((t) => {
        const box = h('div', { class: 'form-q', style: { marginTop: '10px' } });
        const dl = h('select', { class: 'select', style: { width: '220px' } }, h('option', { value: '' }, 'Cerrado (solo miembros)'), [['full', 'Acceso completo'], ['edit', 'Puede editar'], ['comment', 'Puede comentar'], ['view', 'Puede ver']].map(([k, l]) => h('option', { value: k, selected: t.default_level === k }, 'Resto: ' + l)));
        dl.addEventListener('change', async () => { await A.patch('/teamspaces/' + t.id, { default_level: dl.value || null }).catch(errToast); });
        box.append(h('div', { class: 'row' }, h('b', { class: 'grow' }, (t.icon || 'i:users') + ' ' + t.name), dl, h('button', { class: 'btn sm danger', onclick: async () => { if (await confirmBox('¿Eliminar teamspace? Sus páginas pasarán al espacio de trabajo.', { danger: true, ok: 'Eliminar' })) { await A.del('/teamspaces/' + t.id).catch(errToast); await loadTeamspaces(); await loadTree(); renderSidebar(); drawPane(); } } }, 'Eliminar')));
        (t.members || []).forEach((m) => { const s = h('select', { class: 'select', style: { width: '170px' } }, [['full', 'Acceso completo'], ['edit', 'Puede editar'], ['comment', 'Puede comentar'], ['view', 'Puede ver'], ['', 'Quitar']].map(([k, l]) => h('option', { value: k, selected: m.level === k }, l))); s.addEventListener('change', async () => { await A.put(`/teamspaces/${t.id}/members`, { user_id: m.id, level: s.value || null }).catch(errToast); await loadTeamspaces(); drawPane(); }); box.append(h('div', { class: 'row', style: { marginTop: '4px' } }, h('span', { class: 'grow' }, m.name), s)); });
        const add = h('select', { class: 'select', style: { marginTop: '6px' } }, h('option', { value: '' }, '+ Añadir miembro…'), state.members.filter((m) => !(t.members || []).some((x) => x.id === m.id)).map((m) => h('option', { value: m.id }, m.name)));
        add.addEventListener('change', async () => { if (!add.value) return; await A.put(`/teamspaces/${t.id}/members`, { user_id: add.value, level: 'edit' }).catch(errToast); await loadTeamspaces(); drawPane(); });
        box.append(add); pane.append(box);
      });
    }
    if (tab === 'api') {
      const tokens = await A.get('/tokens').catch(() => []);
      const me = await A.get('/me');
      const bookmarklet = `javascript:(()=>{const s=getSelection().toString();window.open('${location.origin}/clip?url='+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title)+'&text='+encodeURIComponent(s),'bloques','width=520,height=640')})()`;
      pane.append(h('h2', null, 'API REST'), h('p', { class: 'small muted' }, 'Usa un token como cabecera «Authorization: Bearer …» para integrar n8n, Zapier o Make. Todos los endpoints de /api respetan tus permisos.'));
      const tn = h('input', { class: 'input', placeholder: 'Nombre del token (p. ej. n8n)' });
      pane.append(h('div', { class: 'row' }, tn, h('button', { class: 'btn primary', onclick: async () => { const r = await A.post('/tokens', { name: tn.value || 'Integración' }).catch(errToast); if (r) { modal('Token creado', h('div', null, h('p', null, 'Cópialo ahora; no se volverá a mostrar:'), h('div', { class: 'row' }, h('input', { class: 'input mono', value: r.token, readonly: true }), h('button', { class: 'btn', onclick: () => copyText(r.token) }, 'Copiar'))), { actions: [{ label: 'Hecho' }] }); drawPane(); } } }, 'Crear token')));
      pane.append(h('table', { class: 'list-table' }, tokens.map((t) => h('tr', null, h('td', null, t.name), h('td', { class: 'mono small' }, t.prefix + '…'), h('td', { class: 'small faint' }, t.last_used ? 'usado ' + relTime(t.last_used) : 'sin usar'), h('td', null, h('button', { class: 'btn sm danger', onclick: async () => { await A.del('/tokens/' + t.id); drawPane(); } }, 'Revocar'))))));
      pane.append(h('div', { class: 'menu-title' }, 'Ejemplos'), h('pre', { class: 'log-box' },
        `# Listar filas de una base de datos\ncurl -H "Authorization: Bearer TOKEN" ${location.origin}/api/databases/<ID_BD>/rows\n\n# Crear una fila con propiedades\ncurl -X POST -H "Authorization: Bearer TOKEN" -H "content-type: application/json" \\\n  -d '{"database_id":"<ID_BD>","title":"Desde n8n","props":{"<ID_PROP>":"valor"}}' ${location.origin}/api/pages\n\n# Leer una página con sus bloques\ncurl -H "Authorization: Bearer TOKEN" ${location.origin}/api/pages/<ID>\n\n# Añadir un bloque\ncurl -X POST -H "Authorization: Bearer TOKEN" -H "content-type: application/json" \\\n  -d '{"page_id":"<ID>","type":"paragraph","content":{"text":"Hola"}}' ${location.origin}/api/blocks\n\n# Buscar\ncurl -H "Authorization: Bearer TOKEN" "${location.origin}/api/search?ws=${state.ws.id}&q=texto"\n\n# Captura rápida (web clipper)\ncurl -X POST -H "Authorization: Bearer TOKEN" -H "content-type: application/json" \\\n  -d '{"workspace_id":"${state.ws.id}","url":"https://ejemplo.com"}' ${location.origin}/api/clip`),
      h('p', { class: 'small muted' }, 'Desde n8n u otras herramientas usa la URL con la que se accede al servidor. Las automatizaciones de BD pueden llamar a webhooks de n8n.'),
      h('h2', { style: { marginTop: '24px' } }, 'Web Clipper'), h('p', { class: 'small muted' }, 'Arrastra este botón a tu barra de marcadores. En cualquier web, púlsalo para guardar la página (o el texto seleccionado) en Kerno. En móvil, instala Kerno como app (PWA) y usa «Compartir → Kerno».'),
      h('a', { class: 'btn primary', href: bookmarklet, onclick: (e) => { e.preventDefault(); toast('Arrástralo a la barra de marcadores'); } }, 'i:paperclip Guardar en Kerno'),
      h('h2', { style: { marginTop: '24px' } }, 'Calendario (ICS)'), h('div', { class: 'row' }, h('input', { class: 'input', readonly: true, value: location.origin + '/ics/' + me.user.ics_token + '.ics' }), h('button', { class: 'btn', onclick: () => copyText(location.origin + '/ics/' + me.user.ics_token + '.ics') }, 'Copiar')),
      h('h2', { style: { marginTop: '24px' } }, 'IA'), h('p', null, 'Proveedor activo: ', h('b', null, state.ai.provider), state.ai.model ? ' (' + state.ai.model + ')' : ''), h('p', { class: 'small muted' }, 'Configura ANTHROPIC_API_KEY (Claude) u OLLAMA_URL + OLLAMA_MODEL (modelo local) en .env y reinicia con docker compose up -d. Sin proveedor se usa un modo local con heurísticas (resumen extractivo, corrección básica, clasificación por palabras clave, Q&A por búsqueda).'));
    }
    if (tab === 'import') {
      pane.append(h('h2', null, 'Importar'), h('button', { class: 'btn primary', onclick: () => openImport() }, 'i:inbox Importar desde Notion, Trello, Evernote, Asana, Confluence, Google Docs, CSV o Markdown'),
        h('h2', { style: { marginTop: '24px' } }, 'Exportar todo el espacio'), h('p', { class: 'small muted' }, 'ZIP con la estructura de carpetas, páginas como Markdown/HTML, bases de datos como CSV y archivos adjuntos.'),
        h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => download(`/api/workspaces/${state.ws.id}/export?format=md`) }, 'i:download Markdown + CSV (.zip)'), h('button', { class: 'btn', onclick: () => download(`/api/workspaces/${state.ws.id}/export?format=html`) }, 'i:download HTML (.zip)')));
    }
    if (tab === 'about') {
      const hz = await fetch('/healthz').then((r) => r.json()).catch(() => ({}));
      pane.append(h('h2', null, 'Sistema'), h('table', { class: 'list-table' }, h('tr', null, h('td', null, 'Base de datos'), h('td', null, hz.db === 'up' ? 'i:dot:green PostgreSQL conectado' : 'i:dot:red ' + (hz.error || 'desconocido'))), h('tr', null, h('td', null, 'Tiempo real'), h('td', null, A.ws.sock && A.ws.sock.readyState === 1 ? 'i:dot:green WebSocket conectado' : 'i:dot:orange desconectado')), h('tr', null, h('td', null, 'Cambios offline pendientes'), h('td', null, A.queueLength())), h('tr', null, h('td', null, 'IA'), h('td', null, state.ai.provider))),
        h('p', { class: 'small muted' }, 'Instalable como app (PWA) en escritorio y móvil desde el navegador: menú → «Instalar Kerno» / «Añadir a pantalla de inicio». Funciona sin conexión con las páginas ya visitadas; los cambios se sincronizan al reconectar.'),
        h('div', { class: 'menu-title' }, 'Atajos'), h('table', { class: 'list-table' }, [['Ctrl/⌘ K', 'Buscar'], ['/', 'Menú de bloques'], ['@', 'Mencionar persona, página o fecha'], ['Ctrl/⌘ \\', 'Mostrar/ocultar barra lateral'], ['Tab / Mayús Tab', 'Sangrar / desangrar bloque'], ['Ctrl/⌘ D', 'Duplicar bloque'], ['Ctrl/⌘ Enter', 'Marcar tarea / abrir desplegable'], ['Ctrl/⌘ E', 'Código en línea'], ['Ctrl/⌘ K (con texto)', 'Enlace'], ['# , - , [] , 1. , > , ```', 'Atajos Markdown al inicio de línea'], ['Esc', 'Seleccionar bloque']].map(([k, l]) => h('tr', null, h('td', null, h('span', { class: 'kbd' }, k)), h('td', null, l)))));
    }
  };
  drawNav(); drawPane();
}

// ───────── Importación ─────────
function openImport(parentId) {
  const body = h('div');
  let tab = 'notion';
  const tabs = h('div', { class: 'tabs' });
  const pane = h('div');
  const progress = h('div', { class: 'hidden', style: { marginTop: '12px' } });
  const dest = h('select', { class: 'select' }, h('option', { value: '' }, 'Raíz del espacio de trabajo'), state.tree.filter((p) => !p.is_database).map((p) => h('option', { value: p.id, selected: p.id === parentId }, (p.title || 'Sin título'))));
  const track = async (job) => {
    progress.classList.remove('hidden'); progress.innerHTML = '';
    const bar = h('div', { class: 'progress' }, h('div', { style: { width: '30%' } }));
    const log = h('div', { class: 'log-box', style: { marginTop: '8px' } });
    progress.append(bar, log);
    const poll = async () => {
      const j = await A.get('/import/jobs/' + job).catch((e) => (e && /no encontrado|not found/i.test(e.message) ? 'gone' : null));
      if (j === 'gone') { progress.append(h('p', { class: 'cell-err' }, 'i:x-circle Se perdió el seguimiento de la importación (¿se reinició el servidor?). Revisa si las páginas se han creado.')); return; }
      if (!j) return setTimeout(poll, 3000); // fallo puntual de red: seguir consultando
      log.textContent = j.log.join('\n'); log.scrollTop = log.scrollHeight;
      if (j.status === 'running') { bar.firstChild.style.width = Math.min(95, 30 + j.log.length * 2) + '%'; return setTimeout(poll, 1500); }
      bar.firstChild.style.width = '100%';
      if (j.status === 'done') { progress.append(h('p', null, 'i:check-circle Importación completada. ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); closeAllPops(); $$('.overlay').forEach((o) => o.remove()); go('/p/' + j.result.page_id); } }, 'Abrir «' + j.result.title + '»'))); await loadTree(); renderSidebar(); }
      else progress.append(h('p', { class: 'cell-err' }, 'i:x-circle ' + j.error));
    };
    poll();
  };
  const drawTabs = () => { tabs.innerHTML = ''; [['notion', 'Notion'], ['notion-api', 'Notion (API)'], ['other', 'Otros formatos']].forEach(([k, l]) => tabs.append(h('div', { class: 'tab' + (tab === k ? ' active' : ''), onclick: () => { tab = k; drawTabs(); drawPane(); } }, l))); };
  const fileUpload = (accept, label) => h('button', { class: 'btn primary', onclick: () => pickFile(accept, async (f) => {
    const fd = new FormData(); fd.append('file', f); fd.append('workspace_id', state.ws.id); if (dest.value) fd.append('parent_id', dest.value);
    // Subida con barra de progreso (las exportaciones de Notion pueden pesar cientos de MB)
    progress.classList.remove('hidden'); progress.innerHTML = '';
    const bar = h('div', { class: 'progress' }, h('div', { style: { width: '0%' } }));
    const label = h('div', { class: 'small muted', style: { marginTop: '6px' } }, 'Subiendo «' + f.name + '»…');
    progress.append(bar, label);
    const mb = (n) => (n / 1048576).toFixed(n > 1048576 * 10 ? 0 : 1) + ' MB';
    try {
      const r = await new Promise((resolve, reject) => {
        const x = new XMLHttpRequest();
        x.open('POST', '/api/import'); x.setRequestHeader('x-client-id', A.clientId || '');
        x.upload.onprogress = (e) => { if (e.lengthComputable) { bar.firstChild.style.width = Math.round((e.loaded / e.total) * 100) + '%'; label.textContent = `Subiendo «${f.name}»: ${mb(e.loaded)} de ${mb(e.total)}`; } };
        x.upload.onload = () => { label.textContent = 'Subido. Procesando el archivo… (con exportaciones grandes puede tardar unos minutos)'; };
        x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch { /* */ } x.status < 300 ? resolve(j) : reject(new Error(j.error || 'Error ' + x.status)); };
        x.onerror = () => reject(new Error('Se cortó la conexión durante la subida'));
        x.send(fd);
      });
      track(r.job);
    } catch (e) { label.textContent = ''; progress.append(h('p', { class: 'cell-err' }, 'i:x-circle ' + e.message)); }
  }) }, label);
  const drawPane = () => {
    pane.innerHTML = '';
    if (tab === 'notion') pane.append(h('ol', { class: 'small', style: { lineHeight: '1.8' } }, h('li', null, 'En Notion: ', h('b', null, 'Configuración → General → Exportar todo el contenido del espacio de trabajo'), ' (o ⋯ → Exportar en una página concreta).'), h('li', null, 'Formato: ', h('b', null, 'HTML'), ' (recomendado: conserva columnas, portada, iconos, llamadas y tipos de propiedad) o Markdown y CSV. Incluir contenido: todo, ', h('b', null, 'incluir subpáginas'), ' y archivos.'), h('li', null, 'Notion te envía un email con el .zip (puede contener otros .zip dentro: no hace falta descomprimir).'), h('li', null, 'Súbelo aquí. Se conservan jerarquía, columnas, portada e iconos, bases de datos con sus propiedades, filas con contenido, imágenes y enlaces internos.')),
      fileUpload('.zip', 'Subir .zip de Notion'));
    if (tab === 'notion-api') {
      const token = h('input', { class: 'input mono', placeholder: 'ntn_… o secret_…', type: 'password' });
      pane.append(h('ol', { class: 'small', style: { lineHeight: '1.8' } }, h('li', null, 'Ve a ', h('a', { href: 'https://www.notion.so/profile/integrations', target: '_blank', rel: 'noopener' }, 'notion.so/profile/integrations'), ' → Nueva integración interna → copia el «Internal Integration Secret».'), h('li', null, 'En Notion, abre cada página raíz que quieras traer → ⋯ → ', h('b', null, 'Conexiones'), ' → añade tu integración (da acceso a sus subpáginas).'), h('li', null, 'Pega el token aquí. Se importan páginas, bases de datos (con tipos, opciones, estados, relaciones bidireccionales, rollups y fórmulas), filas, bloques y archivos.')),
        h('label', { class: 'field' }, h('span', null, 'Token de integración'), token),
        h('button', { class: 'btn primary', onclick: async () => { try { const r = await A.post('/import/notion-api', { token: token.value.trim(), workspace_id: state.ws.id, parent_id: dest.value || null }); track(r.job); } catch (e) { errToast(e); } } }, 'Importar desde Notion'),
        h('p', { class: 'small faint' }, 'El token solo se usa durante la importación y no se guarda. Personas de Notion se importan como texto.'));
    }
    if (tab === 'other') pane.append(h('table', { class: 'list-table small' }, [['Markdown (.md, .txt)', 'Página con bloques'], ['HTML (.html) — Google Docs (Archivo → Descargar → Página web), Confluence', 'Página'], ['ZIP de HTML (exportación de Confluence)', 'Carpeta con páginas'], ['CSV (.csv) — Asana, Airtable, hojas de cálculo', 'Base de datos con tipos inferidos'], ['Trello (.json: Menú → Imprimir y exportar → JSON)', 'Base de datos tablero con listas, etiquetas y checklists'], ['Evernote (.enex)', 'Carpeta con notas'], ['Asana (.json)', 'Base de datos de tareas']].map(([a, b]) => h('tr', null, h('td', null, a), h('td', { class: 'muted' }, b)))),
      fileUpload('.md,.markdown,.txt,.html,.htm,.csv,.json,.enex,.zip', 'Elegir archivo'));
  };
  body.append(tabs, pane, h('label', { class: 'field', style: { marginTop: '14px' } }, h('span', null, 'Importar dentro de'), dest), progress);
  drawTabs(); drawPane();
  modal('i:inbox Importar', body, { size: 'lg', actions: [{ label: 'Cerrar' }] });
}

// ───────── Captura rápida (web clipper / compartir) ─────────
function renderClip(content) {
  const qs = new URLSearchParams(location.search);
  const sharedText = qs.get('text') || '';
  const urlFromText = (sharedText.match(/https?:\/\/\S+/) || [])[0];
  const url = h('input', { class: 'input', value: qs.get('url') || urlFromText || '', placeholder: 'https://… (opcional)' });
  const title = h('input', { class: 'input', value: qs.get('title') || '' });
  const sel = h('textarea', { class: 'input', rows: 3, placeholder: 'Texto seleccionado (opcional)' }); sel.value = urlFromText ? sharedText.replace(urlFromText, '').trim() : sharedText;
  const note = h('textarea', { class: 'input', rows: 3, placeholder: 'Nota (opcional)' });
  const full = h('input', { type: 'checkbox', checked: true });
  const dest = h('select', { class: 'select' }, h('option', { value: 'root' }, 'i:page Página nueva en el espacio de trabajo'), h('optgroup', { label: 'Base de datos' }, state.tree.filter((p) => p.is_database).map((d) => h('option', { value: 'db:' + d.id, selected: LS.get('bq-clip-dest') === 'db:' + d.id }, 'i:database ' + (d.title || 'Sin título')))), h('optgroup', { label: 'Dentro de página' }, state.tree.filter((p) => !p.is_database).map((d) => h('option', { value: 'pg:' + d.id, selected: LS.get('bq-clip-dest') === 'pg:' + d.id }, 'i:page ' + (d.title || 'Sin título')))));
  const out = h('div');
  const page = h('div', { class: 'app-page', style: { maxWidth: '620px' } }, h('h1', null, 'i:pen Captura rápida'),
    h('label', { class: 'field' }, h('span', null, 'Guardar en'), dest), h('label', { class: 'field' }, h('span', null, 'Enlace'), url), h('label', { class: 'field' }, h('span', null, 'Título'), title),
    h('label', { class: 'field' }, h('span', null, 'Selección'), sel), h('label', { class: 'field' }, h('span', null, 'Nota'), note), h('label', { class: 'row small' }, full, 'Guardar el contenido del artículo (si no hay selección)'),
    h('button', { class: 'btn primary', style: { marginTop: '10px' }, onclick: async (e) => {
      e.target.disabled = true; e.target.textContent = 'Guardando…';
      LS.set('bq-clip-dest', dest.value);
      const [kind, id] = dest.value.split(':');
      try {
        const r = await A.post('/clip', { workspace_id: state.ws.id, url: url.value.trim() || null, title: title.value, selection: sel.value, note: note.value, full_page: full.checked, database_id: kind === 'db' ? id : null, parent_id: kind === 'pg' ? id : null });
        out.innerHTML = ''; out.append(h('p', null, 'i:check-circle Guardado: ', h('a', { href: r.url, onclick: (ev) => { ev.preventDefault(); go(r.url); } }, r.title)));
        if (window.opener) setTimeout(() => window.close(), 1200);
      } catch (err) { errToast(err); }
      e.target.disabled = false; e.target.textContent = 'Guardar';
    } }, 'Guardar'), out);
  content.append(page);
}

boot();
