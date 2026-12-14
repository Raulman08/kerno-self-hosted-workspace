'use strict';
const crypto = require('crypto');
const db = require('../db');
const { HttpError, sha256 } = require('./util');

const SECRET = process.env.SESSION_SECRET;
if (!SECRET || SECRET.length < 32) { console.error('SESSION_SECRET ausente o demasiado corto'); process.exit(1); }
const COOKIE = 'bsid';
const MAX_AGE = 30 * 24 * 3600 * 1000;

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return 'scrypt$' + salt.toString('hex') + '$' + key.toString('hex');
}
function verifyPassword(pw, stored) {
  const [alg, salt, key] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const k = crypto.scryptSync(pw, Buffer.from(salt, 'hex'), 64, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(k, Buffer.from(key, 'hex'));
}
const b64u = (b) => Buffer.from(b).toString('base64url');
function signSession(userId) {
  const payload = b64u(JSON.stringify({ u: userId, exp: Date.now() + MAX_AGE }));
  const sig = b64u(crypto.createHmac('sha256', SECRET).update(payload).digest());
  return payload + '.' + sig;
}
function verifySession(tok) {
  if (!tok || typeof tok !== 'string' || !tok.includes('.')) return null;
  const [payload, sig] = tok.split('.');
  const exp = b64u(crypto.createHmac('sha256', SECRET).update(payload).digest());
  if (sig.length !== exp.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp))) return null;
  try { const d = JSON.parse(Buffer.from(payload, 'base64url').toString()); return d.exp > Date.now() ? d.u : null; } catch { return null; }
}
const cookieOpts = () => ({ httpOnly: true, sameSite: 'lax', maxAge: MAX_AGE, secure: process.env.COOKIE_SECURE === 'true' });
// Cuentas recordadas en este navegador (como en Google): lista de sesiones firmadas en una cookie httpOnly
const ACCOUNTS = 'baccts';
const MAX_ACCOUNTS = 5;
function rememberedTokens(req) {
  try { const v = JSON.parse((req.cookies && req.cookies[ACCOUNTS]) || '[]'); return Array.isArray(v) ? v.filter((t) => typeof t === 'string').slice(0, MAX_ACCOUNTS) : []; } catch { return []; }
}
/** [{uid, tok}] válidos y sin repetir */
function remembered(req) {
  const seen = new Set(), out = [];
  for (const tok of rememberedTokens(req)) { const uid = verifySession(tok); if (uid && !seen.has(uid)) { seen.add(uid); out.push({ uid, tok }); } }
  return out;
}
function writeRemembered(res, list) {
  if (!list.length) return res.clearCookie(ACCOUNTS);
  res.cookie(ACCOUNTS, JSON.stringify(list.slice(0, MAX_ACCOUNTS).map((x) => x.tok)), cookieOpts());
}
/** Inicia sesión como userId y la añade (la primera) a las cuentas recordadas */
function setCookie(res, userId, req) {
  const tok = signSession(userId);
  res.cookie(COOKIE, tok, cookieOpts());
  if (req) {
    // La sesión que estaba abierta también queda recordada (para poder volver a ella)
    const cur = req.cookies && req.cookies[COOKIE]; const curUid = verifySession(cur);
    const prev = curUid && curUid !== userId ? [{ uid: curUid, tok: cur }] : [];
    writeRemembered(res, [{ uid: userId, tok }, ...prev, ...remembered(req).filter((x) => x.uid !== userId && x.uid !== curUid)]);
  }
}

async function userFromRequest(req) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) {
    const tok = h.slice(7).trim();
    const row = await db.one('UPDATE api_tokens SET last_used = now() WHERE token_hash = $1 RETURNING user_id', [sha256(tok)]);
    if (!row) return null;
    req.viaToken = true;
    return db.one('SELECT id, email, name, color FROM users WHERE id = $1', [row.user_id]);
  }
  const uid = verifySession(req.cookies && req.cookies[COOKIE]);
  if (!uid) return null;
  return db.one('SELECT id, email, name, color FROM users WHERE id = $1', [uid]);
}

// Sesión deslizante: si la cookie tiene más de un día, se vuelve a emitir con otros 30 días
// (también las cuentas recordadas). Así solo caduca tras 30 días sin entrar.
const RENEW_AFTER = 24 * 3600 * 1000;
function tokExp(tok) { try { return JSON.parse(Buffer.from(String(tok).split('.')[0], 'base64url').toString()).exp || 0; } catch { return 0; } }
function renewSession(req, res) {
  const cur = req.cookies && req.cookies[COOKIE];
  if (!cur || req.viaToken || !req.user || tokExp(cur) - Date.now() > MAX_AGE - RENEW_AFTER) return;
  const tok = signSession(req.user.id);
  res.cookie(COOKIE, tok, cookieOpts());
  const list = remembered(req).map((x) => ({ uid: x.uid, tok: x.uid === req.user.id ? tok : signSession(x.uid) }));
  if (!list.some((x) => x.uid === req.user.id)) list.unshift({ uid: req.user.id, tok });
  writeRemembered(res, list);
}
async function attachUser(req, res, next) {
  try { req.user = await userFromRequest(req); renewSession(req, res); next(); } catch (e) { next(e); }
}
function requireAuth(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'No autenticado'));
  next();
}
const newApiToken = () => 'blq_' + crypto.randomBytes(24).toString('base64url');

module.exports = { remembered, writeRemembered, hashPassword, verifyPassword, signSession, verifySession, setCookie, attachUser, requireAuth, newApiToken, COOKIE };
