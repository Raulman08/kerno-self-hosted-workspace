'use strict';
const crypto = require('crypto');
const sanitizeHtml = require('sanitize-html');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const rid = (n = 8) => crypto.randomBytes(n).toString('hex');
const shortId = () => crypto.randomBytes(4).toString('hex');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const isUuid = (s) => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

// HTML enriquecido permitido dentro del texto de un bloque
const RICH = {
  allowedTags: ['b', 'strong', 'i', 'em', 'u', 's', 'strike', 'code', 'a', 'span', 'br', 'mark', 'sub', 'sup'],
  allowedAttributes: {
    a: ['href', 'target', 'rel'],
    span: ['class', 'data-page', 'data-user', 'data-date', 'data-reminder', 'data-tex', 'data-font', 'style', 'contenteditable'],
    mark: ['class'],
  },
  allowedClasses: { span: ['mention', 'mention-page', 'mention-user', 'mention-date', 'math-inline', /^c-[a-z_]+$/, /^bg-[a-z_]+$/], mark: [/^c-[a-z_]+$/, /^bg-[a-z_]+$/] },
  allowedStyles: { span: { color: [/^#[0-9a-f]{3,8}$/i], 'background-color': [/^#[0-9a-f]{3,8}$/i] } },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  transformTags: { a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer', target: '_blank' }) },
};
const cleanRich = (html) => sanitizeHtml(String(html || ''), RICH);
const stripTags = (html) => sanitizeHtml(String(html || ''), { allowedTags: [], allowedAttributes: {} }).replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function slugify(s) {
  return String(s || 'pagina').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'pagina';
}

// Peticiones salientes con límite de tamaño/tiempo y bloqueo de redes privadas (SSRF)
const dns = require('dns').promises;
const net = require('net');
function isPrivateIp(ip) {
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    if (l.startsWith('::ffff:')) return isPrivateIp(l.slice(7));
    return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80');
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}
async function safeFetch(url, opts = {}) {
  const u = new URL(url);
  if (!['http:', 'https:'].includes(u.protocol)) throw new HttpError(400, 'Solo URLs http(s)');
  if (!opts.allowPrivate) {
    const addrs = await dns.lookup(u.hostname, { all: true });
    if (addrs.some((a) => isPrivateIp(a.address))) throw new HttpError(400, 'Destino no permitido (red privada)');
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), opts.timeout || 8000);
  try {
    const res = await fetch(url, { method: opts.method || 'GET', headers: Object.assign({ 'user-agent': 'KernoBot/1.0 (+self-hosted)' }, opts.headers || {}), body: opts.body, signal: ctrl.signal, redirect: 'follow' });
    if (opts.raw) return res;
    const buf = Buffer.from(await res.arrayBuffer());
    const max = opts.maxBytes || 2 * 1024 * 1024;
    return { status: res.status, ok: res.ok, headers: res.headers, text: buf.subarray(0, max).toString('utf8') };
  } finally { clearTimeout(t); }
}

module.exports = { HttpError, ah, rid, shortId, sha256, isUuid, cleanRich, stripTags, esc, slugify, safeFetch, isPrivateIp };
