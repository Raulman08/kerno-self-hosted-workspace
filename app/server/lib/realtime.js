'use strict';
const { WebSocketServer } = require('ws');
const cookie = require('cookie');
const db = require('../db');
const { verifySession, COOKIE } = require('./auth');
const { levelOf } = require('./perms');

const rooms = new Map();   // room -> Set<ws>
const byUser = new Map();  // userId -> Set<ws>

function join(ws, room) {
  if (!rooms.has(room)) rooms.set(room, new Set());
  rooms.get(room).add(ws);
  ws.rooms.add(room);
}
function leave(ws, room) {
  const s = rooms.get(room);
  if (s) { s.delete(ws); if (!s.size) rooms.delete(room); }
  ws.rooms.delete(room);
}
function send(ws, msg) { if (ws.readyState === 1) ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg)); }

/** Difunde a una sala; exceptClient evita el eco al cliente que originó el cambio */
function emit(room, msg, exceptClient) {
  const s = rooms.get(room);
  if (!s) return;
  const data = JSON.stringify(msg);
  for (const ws of s) if (!exceptClient || ws.clientId !== exceptClient) send(ws, data);
}
function emitUser(userId, msg) {
  const s = byUser.get(userId);
  if (s) for (const ws of s) send(ws, msg);
}
function presence(pageId) {
  const s = rooms.get('page:' + pageId);
  const seen = new Map();
  if (s) for (const ws of s) seen.set(ws.clientId, { clientId: ws.clientId, id: ws.user.id, name: ws.user.name, color: ws.user.color, blockId: ws.cursor && ws.cursor.pageId === pageId ? ws.cursor.blockId : null, offset: ws.cursor ? ws.cursor.offset : null });
  emit('page:' + pageId, { type: 'presence', pageId, users: Array.from(seen.values()) });
}

function attach(server) {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 256 * 1024 });
  wss.on('connection', async (ws, req) => {
    const cookies = cookie.parse(req.headers.cookie || '');
    const uid = verifySession(cookies[COOKIE]);
    if (!uid) return ws.close(4401, 'no auth');
    const user = await db.one('SELECT id, name, color FROM users WHERE id=$1', [uid]);
    if (!user) return ws.close(4401, 'no auth');
    ws.user = user;
    ws.rooms = new Set();
    ws.clientId = new URL(req.url, 'http://x').searchParams.get('client') || Math.random().toString(36).slice(2);
    ws.isAlive = true;
    if (!byUser.has(uid)) byUser.set(uid, new Set());
    byUser.get(uid).add(ws);
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', async (raw) => {
      let m; try { m = JSON.parse(raw); } catch { return; }
      try {
        if (m.type === 'join' && m.pageId) {
          const { level } = await levelOf(user, m.pageId);
          if (!level) return send(ws, { type: 'error', message: 'sin acceso' });
          for (const r of Array.from(ws.rooms)) if (r.startsWith('page:')) { leave(ws, r); presence(r.slice(5)); }
          join(ws, 'page:' + m.pageId);
          ws.cursor = { pageId: m.pageId, blockId: null };
          presence(m.pageId);
        } else if (m.type === 'sub' && m.room && /^(db|synced|ws):[0-9a-f-]{36}$/.test(m.room)) {
          const [kind, id] = m.room.split(':');
          if (kind === 'ws') {
            if (!await db.one('SELECT 1 FROM workspace_members WHERE workspace_id=$1 AND user_id=$2', [id, user.id])) return;
          } else if (kind === 'db') {
            if (!(await levelOf(user, id)).level) return;
          } else {
            const b = await db.one('SELECT page_id FROM blocks WHERE id=$1', [id]);
            if (!b || !(await levelOf(user, b.page_id)).level) return;
          }
          join(ws, m.room);
        } else if (m.type === 'unsub' && m.room) {
          leave(ws, m.room);
        } else if (m.type === 'cursor' && ws.cursor) {
          ws.cursor.blockId = m.blockId || null; ws.cursor.offset = m.offset;
          presence(ws.cursor.pageId);
        } else if (m.type === 'typing' && ws.cursor && m.blockId) {
          // Vista previa en vivo del texto mientras otro usuario escribe (antes de guardar)
          emit('page:' + ws.cursor.pageId, { type: 'typing', blockId: m.blockId, html: String(m.html || '').slice(0, 20000), user: { name: user.name, color: user.color } }, ws.clientId);
        } else if (m.type === 'ping') send(ws, { type: 'pong' });
      } catch (e) { send(ws, { type: 'error', message: e.message }); }
    });
    ws.on('close', () => {
      byUser.get(uid) && byUser.get(uid).delete(ws);
      for (const r of Array.from(ws.rooms)) { leave(ws, r); if (r.startsWith('page:')) presence(r.slice(5)); }
    });
  });
  const iv = setInterval(() => {
    wss.clients.forEach((ws) => { if (!ws.isAlive) return ws.terminate(); ws.isAlive = false; ws.ping(); });
  }, 30000);
  wss.on('close', () => clearInterval(iv));
  return wss;
}

module.exports = { attach, emit, emitUser, presence };
