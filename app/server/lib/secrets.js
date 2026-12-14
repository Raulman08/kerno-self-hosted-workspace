'use strict';
/* Cifrado simétrico de secretos guardados en la BD (tokens de Google). AES-256-GCM, formato v1:iv:tag:datos (base64url). */
const crypto = require('crypto');

function key() {
  const raw = process.env.GCAL_TOKEN_KEY || process.env.SESSION_SECRET;
  if (!raw || raw.length < 32) throw new Error('Falta GCAL_TOKEN_KEY o SESSION_SECRET (≥ 32 caracteres) para cifrar tokens');
  return Buffer.from(crypto.hkdfSync('sha256', raw, 'kerno-secrets-v1', 'gcal-tokens', 32));
}
function encrypt(plain) {
  if (plain == null) return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join(':');
}
function decrypt(blob) {
  if (blob == null) return null;
  const [v, iv, tag, ct] = String(blob).split(':');
  if (v !== 'v1' || !iv || !tag || ct == null) throw new Error('Formato de secreto no válido');
  const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}
module.exports = { encrypt, decrypt };
