'use strict';
/* Cliente de correo integrado (IMAP + SMTP). Cada usuario conecta su propia cuenta desde la web (Correo → Conectar).
   Compatibilidad: si un usuario no tiene cuenta propia y su email coincide con MAIL_OWNER, se usa la de .env */
const express = require('express');
const crypto = require('crypto');
const dns = require('dns').promises;
const db = require('../db');
const AI = require('../lib/ai');
const P = require('../lib/pages');
const rt = require('../lib/realtime');
const { requirePage, requireMember } = require('../lib/perms');
const { HttpError, ah, esc, cleanRich, isPrivateIp } = require('../lib/util');

const r = express.Router();
const DEFAULT_LABELS = (process.env.MAIL_AI_LABELS || 'Trabajo,Personal,Facturas,Newsletters,Notificaciones').split(',').map((s) => s.trim()).filter(Boolean);
// Cifrado de las contraseñas de correo con una clave derivada de SESSION_SECRET
const KEY = crypto.createHash('sha256').update('bloques-mail:' + (process.env.SESSION_SECRET || '')).digest();
const encrypt = (txt) => { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', KEY, iv); const enc = Buffer.concat([c.update(String(txt), 'utf8'), c.final()]); return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join('.'); };
const decrypt = (s) => { const [iv, tag, enc] = String(s).split('.').map((b) => Buffer.from(b, 'base64')); const d = crypto.createDecipheriv('aes-256-gcm', KEY, iv); d.setAuthTag(tag); return Buffer.concat([d.update(enc), d.final()]).toString('utf8'); };
const envCfg = () => ({
  imapHost: process.env.MAIL_IMAP_HOST, imapPort: +(process.env.MAIL_IMAP_PORT || 993),
  smtpHost: process.env.MAIL_SMTP_HOST, smtpPort: +(process.env.MAIL_SMTP_PORT || 465),
  user: process.env.MAIL_USER, pass: process.env.MAIL_PASSWORD, email: process.env.MAIL_USER, owner: (process.env.MAIL_OWNER || '').toLowerCase(), labels: DEFAULT_LABELS, source: 'env',
});
/** Configuración de correo del usuario (su cuenta propia o, por compatibilidad, la de .env si es MAIL_OWNER) */
async function userCfg(user) {
  const a = await db.one('SELECT * FROM mail_accounts WHERE user_id=$1', [user.id]);
  if (a) {
    let pass = null; try { pass = decrypt(a.password_enc); } catch { /* clave cambiada: hay que volver a conectarla */ }
    return { imapHost: a.imap_host, imapPort: a.imap_port, smtpHost: a.smtp_host, smtpPort: a.smtp_port, user: a.username, pass, email: a.email, labels: a.labels && a.labels.length ? a.labels : DEFAULT_LABELS, source: 'user', broken: !pass };
  }
  const e = envCfg();
  if (e.imapHost && e.user && e.pass && e.owner && user.email.toLowerCase() === e.owner) return e;
  return null;
}
async function requireMailUser(req) {
  const c = await userCfg(req.user);
  if (!c) throw new HttpError(409, 'Todavía no has conectado tu cuenta de correo: Correo → Conectar cuenta');
  if (c.broken) throw new HttpError(409, 'Vuelve a introducir la contraseña de tu cuenta de correo (Correo → Cuenta)');
  return c;
}
const imapClient = (c) => { const { ImapFlow } = require('imapflow'); return new ImapFlow({ host: c.imapHost, port: c.imapPort, secure: c.imapPort === 993, auth: { user: c.user, pass: c.pass }, logger: false, socketTimeout: 60000 }); };
const smtpClient = (c) => require('nodemailer').createTransport({ host: c.smtpHost, port: c.smtpPort, secure: c.smtpPort === 465, requireTLS: c.smtpPort === 587, auth: { user: c.user, pass: c.pass } });
/** No se permite conectar a servidores de la red interna (seguridad) */
async function publicHost(host) {
  if (!/^[a-z0-9.-]+$/i.test(host || '')) throw new HttpError(400, 'Servidor no válido: ' + host);
  if (process.env.MAIL_ALLOW_PRIVATE === 'true') return; // solo para el entorno de pruebas
  const addrs = await dns.lookup(host, { all: true }).catch(() => { throw new HttpError(400, 'No se encuentra el servidor ' + host); });
  if (addrs.some((x) => isPrivateIp(x.address))) throw new HttpError(400, 'Servidor no permitido (red interna): ' + host);
}

r.get('/mail/status', ah(async (req, res) => {
  const c = await userCfg(req.user);
  res.json({ enabled: !!c && !c.broken, allowed: !!c && !c.broken, broken: !!(c && c.broken), account: c ? c.email : null, source: c ? c.source : null, labels: c ? c.labels : DEFAULT_LABELS, ai: AI.provider() });
}));
// Cuenta de correo propia (sin devolver la contraseña)
r.get('/mail/account', ah(async (req, res) => {
  const a = await db.one('SELECT email, imap_host, imap_port, smtp_host, smtp_port, username, labels, updated_at FROM mail_accounts WHERE user_id=$1', [req.user.id]);
  res.json({ account: a || null });
}));
r.put('/mail/account', ah(async (req, res) => {
  const b = req.body || {};
  const prev = await db.one('SELECT * FROM mail_accounts WHERE user_id=$1', [req.user.id]);
  const email = String(b.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Correo no válido');
  const imapHost = String(b.imap_host || '').trim().toLowerCase(), smtpHost = String(b.smtp_host || '').trim().toLowerCase();
  const imapPort = +b.imap_port || 993, smtpPort = +b.smtp_port || 465;
  const username = String(b.username || email).trim();
  let pass = b.password ? String(b.password) : null;
  if (!pass && prev) { try { pass = decrypt(prev.password_enc); } catch { pass = null; } }
  if (!pass) throw new HttpError(400, 'Escribe la contraseña (o la contraseña de aplicación) de tu correo');
  if (!imapHost) throw new HttpError(400, 'Falta el servidor IMAP');
  await publicHost(imapHost); if (smtpHost) await publicHost(smtpHost);
  const c = { imapHost, imapPort, smtpHost, smtpPort, user: username, pass };
  // Probar la conexión antes de guardar
  const imap = imapClient(c);
  try { await imap.connect(); } catch (e) { throw new HttpError(400, 'No se pudo entrar en el correo (IMAP): ' + (e.authenticationFailed || /auth/i.test(e.message) ? 'usuario o contraseña incorrectos. Con Gmail, iCloud o Yahoo hace falta una «contraseña de aplicación».' : e.message)); } finally { await imap.logout().catch(() => {}); }
  if (smtpHost) { try { await smtpClient(c).verify(); } catch (e) { throw new HttpError(400, 'Se conectó para leer, pero no para enviar (SMTP): ' + e.message); } }
  const labels = Array.isArray(b.labels) ? b.labels.map((x) => String(x).trim().slice(0, 40)).filter(Boolean).slice(0, 20) : prev ? prev.labels : null;
  // Si cambia de buzón, se borran los mensajes sincronizados del anterior
  if (prev && (prev.email !== email || prev.imap_host !== imapHost || prev.username !== username)) await db.q('DELETE FROM mail_messages WHERE user_id=$1', [req.user.id]);
  await db.q(`INSERT INTO mail_accounts (user_id, email, imap_host, imap_port, smtp_host, smtp_port, username, password_enc, labels, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now())
    ON CONFLICT (user_id) DO UPDATE SET email=$2, imap_host=$3, imap_port=$4, smtp_host=$5, smtp_port=$6, username=$7, password_enc=$8, labels=$9, updated_at=now()`, [req.user.id, email, imapHost, imapPort, smtpHost || null, smtpPort, username, encrypt(pass), labels]);
  res.json({ ok: true });
}));
r.delete('/mail/account', ah(async (req, res) => {
  await db.q('DELETE FROM mail_accounts WHERE user_id=$1', [req.user.id]);
  if ((req.body || {}).purge !== false) await db.q('DELETE FROM mail_messages WHERE user_id=$1', [req.user.id]);
  res.json({ ok: true });
}));

async function applyRules(userId, msg) {
  const rules = await db.many('SELECT * FROM mail_rules WHERE user_id=$1', [userId]);
  const labels = new Set(msg.labels || []);
  for (const rule of rules) {
    const hay = rule.match_field === 'from' ? msg.from_addr : rule.match_field === 'subject' ? msg.subject : `${msg.from_addr} ${msg.subject} ${msg.body_text}`;
    if (String(hay || '').toLowerCase().includes(rule.pattern.toLowerCase())) labels.add(rule.label);
  }
  return [...labels];
}

r.post('/mail/sync', ah(async (req, res) => {
  const c = await requireMailUser(req);
  const { simpleParser } = require('mailparser');
  const ws = (req.body || {}).workspace_id;
  await requireMember(req, ws);
  const limit = Math.min(500, +(process.env.MAIL_SYNC_LIMIT || 100));
  const imap = imapClient(c);
  let added = 0;
  await imap.connect();
  try {
    const lock = await imap.getMailboxLock('INBOX');
    try {
      const total = imap.mailbox.exists;
      if (total > 0) {
        const from = Math.max(1, total - limit + 1);
        for await (const m of imap.fetch(`${from}:*`, { uid: true, source: true, flags: true })) {
          if (await db.one("SELECT 1 FROM mail_messages WHERE user_id=$1 AND folder='INBOX' AND uid=$2", [req.user.id, String(m.uid)])) continue;
          const parsed = await simpleParser(m.source);
          const msg = {
            from_addr: parsed.from ? parsed.from.text : '', to_addr: parsed.to ? parsed.to.text : '', subject: parsed.subject || '(sin asunto)', date: parsed.date || new Date(),
            body_text: (parsed.text || '').slice(0, 100000), body_html: parsed.html ? cleanRich(String(parsed.html).replace(/<(p|div|br|tr|li|h\d)[^>]*>/gi, '<br>')).slice(0, 200000) : null, labels: [],
          };
          msg.labels = await applyRules(req.user.id, msg);
          if (!msg.labels.length && AI.provider() !== 'local') {
            const l = await AI.autofill('classify', 'Clasifica este correo', `De: ${msg.from_addr}\nAsunto: ${msg.subject}\n\n${msg.body_text.slice(0, 2000)}`, c.labels).catch(() => '');
            if (c.labels.includes(String(l).trim())) msg.labels.push(String(l).trim());
          }
          await db.q(`INSERT INTO mail_messages (workspace_id, user_id, folder, uid, message_id, from_addr, to_addr, subject, date, body_text, body_html, labels, seen)
            VALUES ($1,$2,'INBOX',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING`,
          [ws, req.user.id, String(m.uid), parsed.messageId || null, msg.from_addr, msg.to_addr, msg.subject, msg.date, msg.body_text, msg.body_html, msg.labels, m.flags ? m.flags.has('\\Seen') : false]);
          added++;
        }
      }
    } finally { lock.release(); }
  } finally { await imap.logout().catch(() => {}); }
  res.json({ added });
}));

r.get('/mail', ah(async (req, res) => {
  await requireMailUser(req);
  const { label, q } = req.query;
  res.json(await db.many(`SELECT id, from_addr, to_addr, subject, date, labels, seen, linked_page, left(body_text, 200) AS preview FROM mail_messages
    WHERE user_id=$1 AND ($2::text IS NULL OR $2 = ANY(labels)) AND ($3::text IS NULL OR subject ILIKE '%'||$3||'%' OR from_addr ILIKE '%'||$3||'%' OR body_text ILIKE '%'||$3||'%')
    ORDER BY date DESC NULLS LAST LIMIT 300`, [req.user.id, label || null, q || null]));
}));
r.get('/mail/rules', ah(async (req, res) => { await requireMailUser(req); res.json(await db.many('SELECT * FROM mail_rules WHERE user_id=$1', [req.user.id])); }));
r.post('/mail/rules', ah(async (req, res) => {
  await requireMailUser(req);
  const { match_field = 'any', pattern, label } = req.body || {};
  if (!pattern || !label) throw new HttpError(400, 'Patrón y etiqueta requeridos');
  res.json(await db.one('INSERT INTO mail_rules (user_id, match_field, pattern, label) VALUES ($1,$2,$3,$4) RETURNING *', [req.user.id, ['any', 'from', 'subject'].includes(match_field) ? match_field : 'any', String(pattern).slice(0, 200), String(label).slice(0, 60)]));
}));
r.delete('/mail/rules/:id', ah(async (req, res) => { await requireMailUser(req); await db.q('DELETE FROM mail_rules WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]); res.json({ ok: true }); }));
r.get('/mail/:id', ah(async (req, res) => {
  await requireMailUser(req);
  const m = await db.one('UPDATE mail_messages SET seen=true WHERE id=$1 AND user_id=$2 RETURNING *', [req.params.id, req.user.id]);
  if (!m) throw new HttpError(404, 'Mensaje no encontrado');
  res.json(m);
}));
r.patch('/mail/:id', ah(async (req, res) => {
  await requireMailUser(req);
  const { labels, seen } = req.body || {};
  res.json(await db.one('UPDATE mail_messages SET labels=COALESCE($3,labels), seen=COALESCE($4,seen) WHERE id=$1 AND user_id=$2 RETURNING id, labels, seen', [req.params.id, req.user.id, Array.isArray(labels) ? labels.map(String).slice(0, 20) : null, typeof seen === 'boolean' ? seen : null]));
}));
/** Convertir un correo en página / fila de BD (vinculación con flujos de trabajo) */
r.post('/mail/:id/to-page', ah(async (req, res) => {
  await requireMailUser(req);
  const m = await db.one('SELECT * FROM mail_messages WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
  if (!m) throw new HttpError(404, 'Mensaje no encontrado');
  const { database_id, parent_id } = req.body || {};
  const target = database_id ? await requirePage(req, database_id, 'edit') : parent_id ? await requirePage(req, parent_id, 'edit') : null;
  const wsId = target ? target.page.workspace_id : m.workspace_id;
  const page = await db.tx(async (c) => {
    const p = await P.createPage(c, { workspace_id: wsId, database_id: database_id || null, parent_id: !database_id ? parent_id || null : null, title: m.subject, icon: 'i:mail:blue', userId: req.user.id });
    const html = m.body_html || esc(m.body_text || '').replace(/\n/g, '<br>');
    await P.insertBlockTree(c, p.id, null, [
      { type: 'callout', content: { icon: 'i:mail:blue', color: 'blue', text: `<b>De:</b> ${esc(m.from_addr)}<br><b>Para:</b> ${esc(m.to_addr)}<br><b>Fecha:</b> ${esc(new Date(m.date).toLocaleString('es-ES'))}` } },
      ...html.split(/<br\s*\/?>\s*<br\s*\/?>/i).filter((x) => x.replace(/<br>|\s/g, '')).slice(0, 300).map((t) => ({ type: 'paragraph', content: { text: t } })),
    ], req.user.id);
    await P.refreshSearch(p.id, c);
    await c.q('UPDATE mail_messages SET linked_page=$2 WHERE id=$1', [m.id, p.id]);
    return p;
  });
  if (database_id) rt.emit('db:' + database_id, { type: 'rows-changed', dbId: database_id });
  rt.emit('ws:' + wsId, { type: 'tree-changed' });
  res.json(page);
}));
r.post('/mail/send', ah(async (req, res) => {
  const c = await requireMailUser(req);
  if (!c.smtpHost) throw new HttpError(409, 'Tu cuenta no tiene servidor de envío (SMTP): añádelo en Correo → Cuenta');
  const { to, subject, text, in_reply_to } = req.body || {};
  if (!/@/.test(to || '')) throw new HttpError(400, 'Destinatario inválido');
  const info = await smtpClient(c).sendMail({ from: c.email || c.user, to, subject: String(subject || ''), text: String(text || ''), inReplyTo: in_reply_to || undefined });
  res.json({ ok: true, id: info.messageId });
}));

module.exports = r;
