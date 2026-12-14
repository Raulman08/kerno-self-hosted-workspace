'use strict';
/*
 * Permisos granulares:
 *  - Rol de workspace: owner/admin => acceso completo a todo.
 *  - Permiso explícito en la página o en el ancestro más cercano (incluida la BD de una fila).
 *  - Página privada: solo su creador (y permisos explícitos).
 *  - Teamspace: nivel de miembro, o nivel por defecto del teamspace, o sin acceso.
 *  - Resto de páginas del workspace: nivel por defecto del workspace (settings.default_level, "full" si no se define).
 *  - Invitados (guest): solo lo compartido explícitamente.
 */
const db = require('../db');
const { HttpError } = require('./util');

const RANK = { view: 1, comment: 2, edit: 3, full: 4 };
const atLeast = (lvl, min) => !!lvl && RANK[lvl] >= RANK[min];

async function accessCtx(userId, wsId) {
  const [mem, perms, tsm, ts, ws] = await Promise.all([
    db.one('SELECT role FROM workspace_members WHERE workspace_id=$1 AND user_id=$2', [wsId, userId]),
    db.many('SELECT pp.page_id, pp.level FROM page_permissions pp JOIN pages p ON p.id = pp.page_id WHERE pp.user_id=$1 AND p.workspace_id=$2', [userId, wsId]),
    db.many('SELECT tm.teamspace_id, tm.level FROM teamspace_members tm JOIN teamspaces t ON t.id=tm.teamspace_id WHERE tm.user_id=$1 AND t.workspace_id=$2', [userId, wsId]),
    db.many('SELECT id, default_level FROM teamspaces WHERE workspace_id=$1', [wsId]),
    db.one('SELECT settings FROM workspaces WHERE id=$1', [wsId]),
  ]);
  return {
    userId,
    role: mem ? mem.role : null,
    perms: new Map(perms.map((p) => [p.page_id, p.level])),
    tsLevels: new Map(tsm.map((t) => [t.teamspace_id, t.level])),
    tsDefaults: new Map(ts.map((t) => [t.id, t.default_level])),
    wsDefault: (ws && ws.settings && ws.settings.default_level) || 'full',
  };
}

/** chain: [página, padre, …, raíz] */
function levelFromChain(chain, ctx) {
  if (!chain.length) return null;
  if (ctx.role === 'owner' || ctx.role === 'admin') return 'full';
  for (const p of chain) if (ctx.perms.has(p.id)) return ctx.perms.get(p.id);
  if (!ctx.role || ctx.role === 'guest') return null;
  const root = chain[chain.length - 1];
  if (chain.some((p) => p.is_private)) {
    return chain.some((p) => p.is_private && p.created_by === ctx.userId) ? 'full' : null;
  }
  const ts = chain.find((p) => p.teamspace_id);
  if (ts) return ctx.tsLevels.get(ts.teamspace_id) || ctx.tsDefaults.get(ts.teamspace_id) || null;
  if (root.created_by === ctx.userId) return 'full';
  return ctx.wsDefault;
}

/** Cadena de ancestros desde la BD (filas suben por database_id, páginas por parent_id) */
async function chainOf(pageId) {
  return db.many(`
    WITH RECURSIVE up AS (
      SELECT p.*, 0 AS depth FROM pages p WHERE p.id = $1
      UNION ALL
      SELECT p.*, up.depth + 1 FROM pages p JOIN up ON p.id = COALESCE(up.database_id, up.parent_id) WHERE up.depth < 64
    ) SELECT id, workspace_id, teamspace_id, parent_id, database_id, is_private, created_by, public_access, published, deleted_at, title, icon, is_database FROM up ORDER BY depth`, [pageId]);
}

/** Nivel efectivo de un usuario (o anónimo) sobre una página. */
async function levelOf(user, pageId) {
  const chain = await chainOf(pageId);
  if (!chain.length) return { level: null, chain };
  let level = null;
  if (user) level = levelFromChain(chain, await accessCtx(user.id, chain[0].workspace_id));
  if (!level) {
    // Acceso público por enlace (cualquier ancestro)
    const pub = chain.find((p) => p.public_access);
    if (pub) level = pub.public_access;
  }
  return { level, chain };
}

async function requirePage(req, pageId, min = 'view') {
  const { level, chain } = await levelOf(req.user, pageId);
  if (!chain.length) throw new HttpError(404, 'Página no encontrada');
  if (!atLeast(level, min)) throw new HttpError(req.user ? 403 : 401, 'Permiso insuficiente (' + min + ')');
  return { level, page: chain[0], chain };
}

async function requireMember(req, wsId, roles) {
  if (!req.user) throw new HttpError(401, 'No autenticado');
  const m = await db.one('SELECT role FROM workspace_members WHERE workspace_id=$1 AND user_id=$2', [wsId, req.user.id]);
  if (!m) throw new HttpError(403, 'No perteneces a este espacio de trabajo');
  if (roles && !roles.includes(m.role)) throw new HttpError(403, 'Requiere rol: ' + roles.join('/'));
  return m.role;
}

/** Filtra una lista de páginas del workspace (sin filas) según acceso; devuelve [{...page, level}] */
async function visiblePages(userId, wsId, pages) {
  const ctx = await accessCtx(userId, wsId);
  const byId = new Map(pages.map((p) => [p.id, p]));
  const out = [];
  for (const p of pages) {
    const chain = [];
    let cur = p, guard = 0;
    while (cur && guard++ < 64) { chain.push(cur); cur = byId.get(cur.database_id || cur.parent_id); }
    const level = levelFromChain(chain, ctx);
    if (level) out.push(Object.assign({}, p, { level }));
  }
  return out;
}

module.exports = { RANK, atLeast, accessCtx, levelFromChain, chainOf, levelOf, requirePage, requireMember, visiblePages };
