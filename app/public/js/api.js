// Capa de comunicación: REST + cola offline + WebSocket en tiempo real
export const clientId = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));
const QKEY = 'bloques-offline-queue';
const listeners = new Map();
export const bus = {
  on(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, new Set()); listeners.get(ev).add(fn); return () => listeners.get(ev).delete(fn); },
  emit(ev, data) { (listeners.get(ev) || []).forEach((fn) => { try { fn(data); } catch (e) { console.error(e); } }); },
};

export class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }

function readQueue() { try { return JSON.parse(localStorage.getItem(QKEY) || '[]'); } catch { return []; } }
function writeQueue(q) { try { localStorage.setItem(QKEY, JSON.stringify(q)); } catch { /* almacenamiento no disponible */ } bus.emit('queue', q.length); }
export const queueLength = () => readQueue().length;

// Las escrituras de bloques se envían en serie: así una edición nunca adelanta a la creación de su bloque
let blockChain = Promise.resolve();
export function api(method, url, body, opts = {}) {
  if (method !== 'GET' && /^\/blocks(\/|$)/.test(url) && !opts.unordered) {
    const run = blockChain.then(() => rawApi(method, url, body, opts));
    blockChain = run.catch(() => {});
    return run;
  }
  return rawApi(method, url, body, opts);
}
async function rawApi(method, url, body, opts = {}) {
  const isForm = body instanceof FormData;
  const init = { method, headers: { 'x-client-id': clientId }, credentials: 'same-origin' };
  if (body !== undefined) { init.body = isForm ? body : JSON.stringify(body); if (!isForm) init.headers['content-type'] = 'application/json'; }
  let res;
  try {
    res = await fetch('/api' + url, init);
  } catch (e) {
    // Sin conexión: las escrituras se encolan y se reintentan al volver la red
    if (method !== 'GET' && !isForm && !opts.noQueue) {
      const q = readQueue(); q.push({ method, url, body, at: Date.now() }); writeQueue(q);
      bus.emit('offline', true);
      return { __queued: true };
    }
    bus.emit('offline', true);
    throw new ApiError(0, 'Sin conexión con el servidor');
  }
  if (res.headers.get('x-offline-cache')) bus.emit('offline', true);
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json().catch(() => ({})) : await res.text();
  if (!res.ok) {
    if (res.status === 401 && !opts.allow401) bus.emit('unauthorized');
    throw new ApiError(res.status, (data && data.error) || res.statusText);
  }
  return data;
}
export const get = (u, o) => api('GET', u, undefined, o);
export const post = (u, b, o) => api('POST', u, b === undefined ? {} : b, o);
export const patch = (u, b, o) => api('PATCH', u, b, o);
export const put = (u, b, o) => api('PUT', u, b, o);
export const del = (u, o) => api('DELETE', u, undefined, o);

let flushing = false;
export async function flushQueue() {
  if (flushing) return;
  const q = readQueue();
  if (!q.length) return;
  flushing = true;
  try {
    while (q.length) {
      const item = q[0];
      try { await api(item.method, item.url, item.body, { noQueue: true }); }
      catch (e) { if (e.status === 0) break; console.warn('Descartado cambio offline', item, e.message); }
      q.shift(); writeQueue(q);
    }
    if (!q.length) { bus.emit('offline', false); bus.emit('synced'); }
  } finally { flushing = false; }
}
window.addEventListener('online', () => { flushQueue(); ws.connect(); });

// ───────── WebSocket ─────────
export const ws = {
  sock: null, rooms: new Set(), page: null, retry: 0, timer: null,
  connect() {
    if (this.sock && (this.sock.readyState === 0 || this.sock.readyState === 1)) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const s = new WebSocket(`${proto}://${location.host}/ws?client=${clientId}`);
    this.sock = s;
    s.onopen = () => {
      this.retry = 0; bus.emit('ws', true);
      this.rooms.forEach((r) => this.send({ type: 'sub', room: r }));
      if (this.page) this.send({ type: 'join', pageId: this.page });
      flushQueue();
    };
    s.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } bus.emit('ws:' + m.type, m); };
    s.onclose = (e) => {
      bus.emit('ws', false);
      if (e.code === 4401) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.connect(), Math.min(15000, 800 * 2 ** this.retry++));
    };
  },
  send(m) { if (this.sock && this.sock.readyState === 1) this.sock.send(JSON.stringify(m)); },
  sub(room) { if (!this.rooms.has(room)) { this.rooms.add(room); this.send({ type: 'sub', room }); } },
  unsub(room) { this.rooms.delete(room); this.send({ type: 'unsub', room }); },
  join(pageId) { this.page = pageId; this.send({ type: 'join', pageId }); },
  cursor(blockId, offset) { this.send({ type: 'cursor', blockId, offset }); },
  typing(blockId, html) { this.send({ type: 'typing', blockId, html }); },
};
setInterval(() => ws.send({ type: 'ping' }), 25000);

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16); });
}
export async function upload(file) {
  const fd = new FormData(); fd.append('file', file);
  return api('POST', '/upload', fd);
}
