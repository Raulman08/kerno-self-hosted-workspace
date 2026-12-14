/* Kerno — service worker: caché de la app y lectura sin conexión */
const VERSION = 'bloques-v6';
const SHELL = ['/', '/vendor/katex/katex.min.css', '/vendor/katex/katex.min.js', '/vendor/hljs/highlight.min.js', '/icons/icon.svg', '/manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL).catch(() => {})).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== VERSION + '-api').map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.startsWith('/ws')) return;
  // API: red primero, copia en caché para leer sin conexión
  if (url.pathname.startsWith('/api/')) {
    if (/\/export|\/import\/jobs|\/unfurl/.test(url.pathname)) return;
    e.respondWith(fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION + '-api').then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.open(VERSION + '-api').then((c) => c.match(req)).then((hit) => {
      if (!hit) return new Response(JSON.stringify({ error: 'Sin conexión y sin copia local' }), { status: 503, headers: { 'content-type': 'application/json' } });
      const h = new Headers(hit.headers); h.set('x-offline-cache', '1');
      return hit.blob().then((b) => new Response(b, { status: 200, headers: h }));
    })));
    return;
  }
  if (url.pathname.startsWith('/uploads/')) {
    e.respondWith(caches.open(VERSION + '-api').then((c) => c.match(req).then((hit) => hit || fetch(req).then((res) => { if (res.ok && +(res.headers.get('content-length') || 0) < 5e6) c.put(req, res.clone()); return res; }))));
    return;
  }
  // Navegación SPA
  if (req.mode === 'navigate' && !/^\/(s|form|v|ics)\//.test(url.pathname)) {
    e.respondWith(fetch(req).catch(() => caches.match('/index.html')));
    return;
  }
  // Estáticos: red primero (siempre la versión actual), caché como respaldo sin conexión
  e.respondWith(fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); } return res; }).catch(() => caches.match(req)));
});
