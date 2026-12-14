'use strict';
const http = require('http');
const path = require('path');
const express = require('express');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const db = require('./db');
const { attachUser, requireAuth } = require('./lib/auth');
const rt = require('./lib/realtime');
const scheduler = require('./lib/scheduler');
const sites = require('./routes/sites');
const { HttpError } = require('./lib/util');

const PORT = +(process.env.PORT || 3000);
const app = express();
app.set('trust proxy', 'loopback, uniquelocal');
app.disable('x-powered-by');
app.use(compression());
app.use(cookieParser());
app.use(express.json({ limit: '5mb' }));
app.use((req, res, next) => {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'strict-origin-when-cross-origin');
  next();
});
app.use(attachUser);

// Protección CSRF básica: las peticiones con cookie que modifican datos deben venir del mismo origen
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.viaToken || !req.cookies.bsid) return next();
  const origin = req.get('origin');
  if (origin && new URL(origin).host !== req.get('host')) return next(new HttpError(403, 'Origen no permitido'));
  next();
});

app.get('/healthz', async (req, res) => {
  try { await db.q('SELECT 1'); res.json({ ok: true, db: 'up', time: new Date().toISOString() }); } catch (e) { res.status(503).json({ ok: false, db: 'down', error: e.message }); }
});

app.use(sites.customDomain);
app.use('/', sites.pub);

const api = express.Router();
api.use(require('./routes/auth'));
api.use(requireAuth);
api.use(require('./routes/pages'));
api.use(require('./routes/databases'));
api.use(require('./routes/io'));
api.use(require('./routes/ai'));
api.use(require('./routes/mail'));
api.use(require('./routes/gcal'));
api.use(sites.api);
app.use('/api', api);
app.use('/api', (req, res) => res.status(404).json({ error: 'Ruta de API no encontrada' }));

// Estáticos: app, núcleo compartido y librerías del cliente desde node_modules
const nm = (p) => path.join(__dirname, '..', 'node_modules', p);
// Código del cliente versionado por despliegue: /b/<build>/js/…, /b/<build>/css/…, /b/<build>/shared/…
// Cada despliegue usa rutas nuevas, así ningún navegador ejecuta JS/CSS antiguo; dentro de un mismo build se cachea sin límite.
const fs = require('fs');
const crypto = require('crypto');
const PUB = path.join(__dirname, '..', 'public'), SHARED = path.join(__dirname, '..', 'shared');
const BUILD = (() => {
  const h = crypto.createHash('sha1');
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).forEach((e) => { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else h.update(e.name).update(fs.readFileSync(f)); });
  walk(PUB); walk(SHARED);
  return h.digest('hex').slice(0, 10);
})();
const INDEX = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8').replace(/(["'])\/(js|css|shared)\//g, `$1/b/${BUILD}/$2/`).replace('<head>', `<head>\n  <meta name="bloques-build" content="${BUILD}">`);
process.env.BLOQUES_BUILD = BUILD;
const immutable = { maxAge: '365d', immutable: true };
app.use('/b/:build/shared', (req, res, next) => (req.params.build === BUILD ? express.static(SHARED, immutable)(req, res, next) : res.redirect(302, '/shared' + req.path)));
app.use('/b/:build', (req, res, next) => (req.params.build === BUILD ? express.static(PUB, immutable)(req, res, next) : res.redirect(302, req.path)));
app.use('/shared', express.static(SHARED, { setHeaders: (res) => res.setHeader('cache-control', 'no-cache') }));
app.use('/vendor/katex', express.static(nm('katex/dist'), { maxAge: '30d' }));
const FontCat = require('../shared/fonts');
app.use('/fonts/:font', (req, res, next) => (FontCat.get(req.params.font) && !FontCat.get(req.params.font).system ? express.static(nm('@fontsource/' + req.params.font), { maxAge: '30d', fallthrough: false })(req, res, next) : res.status(404).end()));
app.use('/vendor/hljs', express.static(nm('@highlightjs/cdn-assets'), { maxAge: '30d' }));
const sendIndex = (req, res) => { res.setHeader('cache-control', 'no-cache, no-store, must-revalidate'); res.type('html').send(INDEX); };
app.get(['/', '/index.html'], sendIndex);
app.use(express.static(PUB, { index: false, setHeaders: (res) => res.setHeader('cache-control', 'no-cache') }));
// SPA: cualquier otra ruta de la app devuelve index.html
app.get(/^\/(?!api\/|uploads\/|s\/|form\/|v\/|ics\/|b\/).*/, sendIndex);

app.use((err, req, res, _next) => {
  const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : err.type === 'entity.too.large' ? 413 : 500);
  if (status >= 500) console.error('[error]', req.method, req.originalUrl, err);
  const msg = err.code === 'LIMIT_FILE_SIZE' ? `El archivo supera el máximo permitido (${req.originalUrl.includes('/import') ? (process.env.MAX_IMPORT_MB || 4096) + ' MB para importar' : (process.env.MAX_UPLOAD_MB || 50) + ' MB por archivo'})` : status >= 500 && !(err instanceof HttpError) ? 'Error interno del servidor' : err.message;
  if (req.originalUrl.startsWith('/api') || (req.get('accept') || '').includes('json')) return res.status(status).json({ error: msg });
  res.status(status).type('html').send(`<!doctype html><meta charset="utf-8"><title>${status}</title><body style="font-family:system-ui;padding:40px"><h1>${status}</h1><p>${String(msg).replace(/</g, '&lt;')}</p><p><a href="/">Volver a Kerno</a></p>`);
});

(async () => {
  await db.migrate();
  const server = http.createServer(app);
  // Subidas grandes (importaciones de cientos de MB por conexiones lentas): por defecto Node corta a los 5 min
  server.requestTimeout = 2 * 3600 * 1000; server.headersTimeout = 120 * 1000;
  rt.attach(server);
  scheduler.start();
  server.listen(PORT, () => console.log(`[bloques] escuchando en :${PORT} · build ${BUILD}`));
  const stop = () => { console.log('[bloques] cerrando…'); server.close(() => db.pool.end().then(() => process.exit(0))); setTimeout(() => process.exit(0), 8000).unref(); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
})().catch((e) => { console.error('[bloques] fallo al arrancar:', e); process.exit(1); });
