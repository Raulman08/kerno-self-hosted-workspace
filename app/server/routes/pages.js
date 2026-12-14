'use strict';
const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const db = require('../db');
const P = require('../lib/pages');
const rt = require('../lib/realtime');
const autos = require('../lib/automations');
const Core = require('../../shared/core');
const { requirePage, requireMember, visiblePages, levelOf, atLeast } = require('../lib/perms');
const { HttpError, ah, isUuid, stripTags, safeFetch, esc } = require('../lib/util');
const Fonts = require('../../shared/fonts');

const r = express.Router();
const UPLOAD_DIR = process.env.UPLOAD_DIR || '/data/uploads';
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const cid = (req) => req.headers['x-client-id'] || null;
const uid = (req) => (req.user ? req.user.id : null);

function treeChanged(wsId) { rt.emit('ws:' + wsId, { type: 'tree-changed' }); }

// ───────────────── Árbol / navegación ─────────────────
r.get('/workspaces/:ws/tree', ah(async (req, res) => {
  await requireMember(req, req.params.ws);
  const pages = await db.many(`SELECT id, parent_id, database_id, teamspace_id, title, icon, is_database, is_inline, is_private, position, created_by, is_wiki, published
    FROM pages WHERE workspace_id=$1 AND database_id IS NULL AND deleted_at IS NULL ORDER BY position`, [req.params.ws]);
  const visible = await visiblePages(req.user.id, req.params.ws, pages);
  const favs = await db.many('SELECT page_id FROM favorites WHERE user_id=$1 ORDER BY position', [req.user.id]);
  res.json({ pages: visible.map(({ created_by, ...p }) => p), favorites: favs.map((f) => f.page_id) });
}));

r.put('/favorites/:id', ah(async (req, res) => {
  await requirePage(req, req.params.id, 'view');
  if ((req.body || {}).on === false) await db.q('DELETE FROM favorites WHERE user_id=$1 AND page_id=$2', [req.user.id, req.params.id]);
  else await db.q('INSERT INTO favorites (user_id, page_id, position) VALUES ($1,$2,extract(epoch from now())) ON CONFLICT DO NOTHING', [req.user.id, req.params.id]);
  res.json({ ok: true });
}));

// ───────────────── Páginas ─────────────────
async function canCreateIn(req, { workspace_id, parent_id, database_id, teamspace_id }) {
  if (database_id) return (await requirePage(req, database_id, 'edit')).page.workspace_id;
  if (parent_id) return (await requirePage(req, parent_id, 'edit')).page.workspace_id;
  const role = await requireMember(req, workspace_id);
  if (role === 'guest') throw new HttpError(403, 'Los invitados no pueden crear páginas de primer nivel');
  if (teamspace_id) {
    const t = await db.one('SELECT t.workspace_id, t.default_level, tm.level FROM teamspaces t LEFT JOIN teamspace_members tm ON tm.teamspace_id=t.id AND tm.user_id=$2 WHERE t.id=$1', [teamspace_id, req.user.id]);
    if (!t || t.workspace_id !== workspace_id) throw new HttpError(400, 'Teamspace inválido');
    if (!['owner', 'admin'].includes(role) && !atLeast(t.level || t.default_level, 'edit')) throw new HttpError(403, 'Sin permiso de edición en el teamspace');
  }
  return workspace_id;
}

r.post('/pages', ah(async (req, res) => {
  const b = req.body || {};
  const wsId = await canCreateIn(req, b);
  const tpl = b.template_id ? await db.one('SELECT * FROM db_templates WHERE id=$1 AND database_id=$2', [b.template_id, b.database_id]) : null;
  const page = await db.tx(async (c) => {
    const p = await P.createPage(c, {
      workspace_id: wsId, parent_id: b.parent_id || null, teamspace_id: b.parent_id ? null : b.teamspace_id || null, database_id: b.database_id || null,
      title: b.title || '', icon: b.icon || null, cover: b.cover || null, is_database: !!b.is_database, is_inline: !!b.is_inline, is_private: !b.parent_id && !b.database_id && !!b.is_private,
      schema: b.is_database && b.schema ? { props: Object.fromEntries(Object.values(b.schema.props || {}).map((x) => { const n = P.normalizeProp(x); return [n.id, n]; })), order: b.schema.order || [], counter: 0 } : null,
      userId: req.user.id, template: tpl,
    });
    if (b.database_id && b.props) {
      const res2 = await P.setRowProps(c, p.id, b.props, req.user.id);
      p.props = res2.after;
    }
    if (Array.isArray(b.blocks) && b.blocks.length) await P.insertBlockTree(c, p.id, null, b.blocks, req.user.id);
    if (b.after_block_id || b.embed_in_page) {
      // Crear bloque "page"/"database" en la página padre (subpágina en línea)
      await c.q('INSERT INTO blocks (page_id, parent_id, type, content, position, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$6)',
        [b.parent_id, b.block_parent_id || null, b.is_database ? 'database' : 'page', { page_id: p.id }, b.block_position || Date.now() / 1e9, req.user.id]);
    }
    await P.refreshSearch(p.id, c);
    return p;
  });
  if (page.database_id) {
    rt.emit('db:' + page.database_id, { type: 'rows-changed', dbId: page.database_id, rowId: page.id }, cid(req));
    autos.run(page.database_id, { type: 'page_added', rowId: page.id, changed: [], after: page.props }, req.user).catch((e) => console.error(e));
  } else treeChanged(wsId);
  if (b.parent_id) rt.emit('page:' + b.parent_id, { type: 'reload' }, cid(req));
  res.json(page);
}));

r.get('/pages/:id', ah(async (req, res) => {
  if (!isUuid(req.params.id)) throw new HttpError(404, 'Página no encontrada');
  const { level, chain } = await requirePage(req, req.params.id, 'view');
  const page = await P.getPage(req.params.id);
  const blocks = await P.getBlocks(page.id);
  // Bloques sincronizados: cargar contenido de su origen
  const synced = {};
  for (const b of blocks.filter((x) => x.type === 'synced' && x.content.source)) {
    const src = await db.one('SELECT id, page_id FROM blocks WHERE id=$1', [b.content.source]);
    if (!src) { synced[b.content.source] = { missing: true }; continue; }
    const lv = await levelOf(req.user, src.page_id);
    synced[b.content.source] = lv.level ? { page_id: src.page_id, level: lv.level, blocks: await P.blockSubtree(src.id) } : { forbidden: true };
  }
  // Páginas/BDs referenciadas en bloques page/database/linked_view
  const refIds = blocks.filter((x) => ['page', 'database', 'linked_view'].includes(x.type)).map((x) => x.content.page_id || x.content.database_id).filter(isUuid);
  const refs = refIds.length ? await db.many('SELECT id, title, icon, is_database, deleted_at FROM pages WHERE id = ANY($1)', [refIds]) : [];
  const children = await db.many('SELECT id, title, icon, is_database FROM pages WHERE parent_id=$1 AND deleted_at IS NULL ORDER BY position', [page.id]);
  const backlinkRows = await db.many(`SELECT DISTINCT p.id, p.title, p.icon FROM blocks b JOIN pages p ON p.id=b.page_id
     WHERE b.content->>'text' LIKE $1 AND p.deleted_at IS NULL AND p.id <> $2 LIMIT 50`, ['%data-page="' + page.id + '"%', page.id]);
  const backlinks = [];
  for (const bl of backlinkRows) if ((await levelOf(req.user, bl.id)).level) backlinks.push(bl);
  const out = {
    page, level, blocks, synced, refs, children, backlinks,
    breadcrumbs: chain.slice().reverse().map((p) => ({ id: p.id, title: p.title, icon: p.icon, is_database: p.is_database })),
    comments: (await db.one('SELECT count(*)::int AS n FROM comments WHERE page_id=$1 AND NOT resolved', [page.id])).n,
  };
  if (page.database_id) {
    const d = await db.one('SELECT id, title, icon, db_schema FROM pages WHERE id=$1', [page.database_id]);
    const comp = await P.computedDb(page.database_id, page.workspace_id);
    out.database = { id: d.id, title: d.title, icon: d.icon, schema: d.db_schema };
    out.computed = comp.computed[page.id] || {};
    out.relTitles = comp.relTitles;
  }
  if (page.wiki_owner) out.wiki_owner = await db.one('SELECT id, name FROM users WHERE id=$1', [page.wiki_owner]);
  res.json(out);
}));

async function isDescendant(candidateId, ancestorId) {
  const r2 = await db.one(`WITH RECURSIVE up AS (SELECT id, parent_id, 0 d FROM pages WHERE id=$1 UNION ALL SELECT p.id, p.parent_id, up.d+1 FROM pages p JOIN up ON p.id=up.parent_id WHERE up.d < 64)
    SELECT 1 AS hit FROM up WHERE id=$2 LIMIT 1`, [candidateId, ancestorId]);
  return !!r2;
}

r.patch('/pages/:id', ah(async (req, res) => {
  const b = req.body || {};
  const needFull = ['public_access', 'is_private', 'published', 'publish_slug', 'publish_config'].some((k) => k in b);
  const { page } = await requirePage(req, req.params.id, needFull ? 'full' : 'edit');
  const full = await P.getPage(page.id);
  if ('parent_id' in b && b.parent_id) {
    if (b.parent_id === page.id || await isDescendant(b.parent_id, page.id)) throw new HttpError(400, 'No se puede mover una página dentro de sí misma');
    await requirePage(req, b.parent_id, 'edit');
  }
  let rowRes = null;
  const updated = await db.tx(async (c) => {
    await P.maybeSnapshot(page.id, req.user.id, c);
    const sets = [], vals = [page.id];
    const set = (col, v) => { vals.push(v); sets.push(`${col}=$${vals.length}`); };
    if ('title' in b) set('title', String(b.title || '').slice(0, 500));
    if ('icon' in b) set('icon', b.icon ? String(b.icon).slice(0, 300) : null);
    if ('cover' in b) { set('cover', b.cover ? String(b.cover).slice(0, 1000) : null); if (!('cover_pos' in b)) set('cover_pos', null); }
    if ('cover_pos' in b) { const v = b.cover_pos == null ? null : Number(b.cover_pos); if (v != null && !(v >= 0 && v <= 100)) throw new HttpError(400, 'Posición de portada no válida'); set('cover_pos', v == null ? null : Math.round(v * 10) / 10); }
    if ('parent_id' in b) { set('parent_id', b.parent_id || null); if (b.parent_id) set('teamspace_id', null); }
    if ('teamspace_id' in b && !b.parent_id) set('teamspace_id', b.teamspace_id || null);
    if ('position' in b) set('position', +b.position || 0);
    if ('is_private' in b) set('is_private', !!b.is_private);
    if ('is_inline' in b) set('is_inline', !!b.is_inline);
    if ('page_width' in b) { if (b.page_width != null && !['normal', 'wide', 'full'].includes(b.page_width)) throw new HttpError(400, 'Ancho no válido'); set('page_width', b.page_width || null); }
    if ('font' in b) { if (!Fonts.valid(b.font)) throw new HttpError(400, 'Fuente desconocida'); set('font', b.font || null); }
    if ('title_font' in b) { if (!Fonts.valid(b.title_font)) throw new HttpError(400, 'Fuente desconocida'); set('title_font', b.title_font || null); }
    if ('is_wiki' in b) set('is_wiki', !!b.is_wiki);
    if ('wiki_owner' in b) set('wiki_owner', isUuid(b.wiki_owner) ? b.wiki_owner : null);
    if ('verified_until' in b) set('verified_until', b.verified_until || null);
    if ('public_access' in b) set('public_access', ['edit', 'comment', 'view'].includes(b.public_access) ? b.public_access : null);
    if ('published' in b) set('published', !!b.published);
    if ('publish_slug' in b) {
      const slug = b.publish_slug ? require('../lib/util').slugify(b.publish_slug) : null;
      if (slug && await c.one('SELECT 1 FROM pages WHERE publish_slug=$1 AND id<>$2', [slug, page.id])) throw new HttpError(409, 'Esa dirección ya está en uso');
      set('publish_slug', slug);
    }
    if ('publish_config' in b) set('publish_config', b.publish_config || {});
    if (sets.length) { set('updated_by', req.user.id); sets.push('updated_at=now()'); await c.q(`UPDATE pages SET ${sets.join(', ')} WHERE id=$1`, vals); }
    if (b.props && full.database_id) rowRes = await P.setRowProps(c, page.id, b.props, req.user.id, { title: 'title' in b });
    return P.getPage(page.id, c);
  });
  rt.emit('page:' + page.id, { type: 'page', page: updated }, cid(req));
  if (updated.database_id) {
    rt.emit('db:' + updated.database_id, { type: 'rows-changed', dbId: updated.database_id, rowId: page.id }, cid(req));
    if (rowRes && rowRes.changed.length) autos.run(updated.database_id, { type: 'prop_changed', rowId: page.id, changed: rowRes.changed, after: rowRes.after }, req.user).catch((e) => console.error(e));
  } else if (['title', 'icon', 'parent_id', 'teamspace_id', 'position', 'is_private'].some((k) => k in b)) treeChanged(updated.workspace_id);
  res.json(updated);
}));

r.delete('/pages/:id', ah(async (req, res) => {
  const permanent = req.query.permanent === '1';
  const { page } = await requirePage(req, req.params.id, permanent ? 'full' : 'edit');
  if (permanent) await db.q('DELETE FROM pages WHERE id=$1', [page.id]);
  else await db.q('UPDATE pages SET deleted_at=now(), updated_by=$2 WHERE id=$1', [page.id, req.user.id]);
  if (page.database_id) rt.emit('db:' + page.database_id, { type: 'rows-changed', dbId: page.database_id });
  treeChanged(page.workspace_id);
  res.json({ ok: true });
}));
r.post('/pages/:id/restore', ah(async (req, res) => {
  const { page } = await requirePage(req, req.params.id, 'edit');
  await db.q('UPDATE pages SET deleted_at=NULL WHERE id=$1', [page.id]);
  // Si su padre sigue en la papelera, se restaura a la raíz
  await db.q('UPDATE pages p SET parent_id=NULL FROM pages par WHERE p.id=$1 AND par.id=p.parent_id AND par.deleted_at IS NOT NULL', [page.id]);
  if (page.database_id) rt.emit('db:' + page.database_id, { type: 'rows-changed', dbId: page.database_id });
  treeChanged(page.workspace_id);
  res.json({ ok: true });
}));
// Papelera: restaurar o eliminar varios elementos a la vez
r.post('/workspaces/:ws/trash/bulk', ah(async (req, res) => {
  await requireMember(req, req.params.ws);
  const b = req.body || {};
  const ids = Array.isArray(b.ids) ? [...new Set(b.ids.filter(isUuid))].slice(0, 1000) : [];
  if (!['restore', 'delete'].includes(b.action)) throw new HttpError(400, 'Acción no válida');
  const done = [], failed = [];
  for (const id of ids) {
    try {
      const { page } = await requirePage(req, id, b.action === 'delete' ? 'full' : 'edit');
      if (page.workspace_id !== req.params.ws || !page.deleted_at) { failed.push(id); continue; }
      if (b.action === 'delete') await db.q('DELETE FROM pages WHERE id=$1', [page.id]);
      else {
        await db.q('UPDATE pages SET deleted_at=NULL WHERE id=$1', [page.id]);
        await db.q('UPDATE pages p SET parent_id=NULL FROM pages par WHERE p.id=$1 AND par.id=p.parent_id AND par.deleted_at IS NOT NULL AND NOT (par.id = ANY($2))', [page.id, ids]);
      }
      if (page.database_id) rt.emit('db:' + page.database_id, { type: 'rows-changed', dbId: page.database_id });
      done.push(id);
    } catch { failed.push(id); }
  }
  treeChanged(req.params.ws);
  res.json({ done: done.length, failed: failed.length });
}));
r.get('/workspaces/:ws/trash', ah(async (req, res) => {
  await requireMember(req, req.params.ws);
  const rows = await db.many('SELECT id, parent_id, database_id, teamspace_id, title, icon, is_database, is_private, created_by, deleted_at FROM pages WHERE workspace_id=$1 AND deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 300', [req.params.ws]);
  const vis = await visiblePages(req.user.id, req.params.ws, rows.map((x) => Object.assign({}, x, { database_id: null })));
  res.json(vis);
}));
r.post('/pages/:id/duplicate', ah(async (req, res) => {
  const { page } = await requirePage(req, req.params.id, 'view');
  if (page.parent_id) await requirePage(req, page.parent_id, 'edit');
  const copy = await db.tx((c) => P.duplicatePage(c, page.id, req.user.id));
  treeChanged(page.workspace_id);
  if (copy.database_id) rt.emit('db:' + copy.database_id, { type: 'rows-changed', dbId: copy.database_id });
  res.json(copy);
}));

// ───────────────── Bloques ─────────────────
async function positionFor(c, pageId, parentId, afterId, atStart) {
  if (afterId) {
    const a = await c.one('SELECT position FROM blocks WHERE id=$1', [afterId]);
    if (a) {
      const n = await c.one('SELECT MIN(position) AS p FROM blocks WHERE page_id=$1 AND parent_id IS NOT DISTINCT FROM $2 AND position > $3', [pageId, parentId, a.position]);
      return n.p != null ? (a.position + n.p) / 2 : a.position + 1;
    }
  }
  if (atStart) { const m = await c.one('SELECT MIN(position) AS p FROM blocks WHERE page_id=$1 AND parent_id IS NOT DISTINCT FROM $2', [pageId, parentId]); return m.p != null ? m.p - 1 : 1; }
  const m = await c.one('SELECT MAX(position) AS p FROM blocks WHERE page_id=$1 AND parent_id IS NOT DISTINCT FROM $2', [pageId, parentId]);
  return m.p != null ? m.p + 1 : 1;
}
/** Raíz sincronizada (bloque "synced" original) que contiene a un bloque */
async function syncedRoot(blockId) {
  const row = await db.one(`WITH RECURSIVE up AS (SELECT id, parent_id, type, content, 0 d FROM blocks WHERE id=$1 UNION ALL SELECT b.id, b.parent_id, b.type, b.content, up.d+1 FROM blocks b JOIN up ON b.id=up.parent_id WHERE up.d < 50)
    SELECT id FROM up WHERE type='synced' AND (content->>'source') IS NULL LIMIT 1`, [blockId]);
  return row && row.id;
}
async function emitBlock(req, pageId, op, block) {
  const msg = { type: 'block', op, block, pageId };
  rt.emit('page:' + pageId, msg, cid(req));
  const root = await syncedRoot(op === 'delete' ? block.parent_id || block.id : block.id).catch(() => null);
  if (root) rt.emit('synced:' + root, Object.assign({}, msg, { synced: root }), cid(req));
}
const MENTION_RE = /data-user="([0-9a-f-]{36})"/g;
async function notifyMentions(req, pageId, oldText, newText) {
  const before = new Set(Array.from(String(oldText || '').matchAll(MENTION_RE)).map((m) => m[1]));
  const added = new Set(Array.from(String(newText || '').matchAll(MENTION_RE)).map((m) => m[1]).filter((x) => !before.has(x) && x !== req.user.id));
  if (!added.size) return;
  const page = await db.one('SELECT title, workspace_id FROM pages WHERE id=$1', [pageId]);
  for (const u of added) {
    const n = await db.one(`INSERT INTO notifications (user_id, kind, message, page_id) SELECT $1,'mention',$2,$3 WHERE EXISTS (SELECT 1 FROM workspace_members WHERE user_id=$1 AND workspace_id=$4) RETURNING *`,
      [u, `${req.user.name} te ha mencionado en «${page.title || 'Sin título'}»`, pageId, page.workspace_id]);
    if (n) rt.emitUser(u, { type: 'notification', notification: n });
  }
}
async function blockOrThrow(id, c = db) {
  const b = await c.one('SELECT * FROM blocks WHERE id=$1', [id]);
  if (!b) throw new HttpError(404, 'Bloque no encontrado');
  return b;
}
const validType = (t) => { if (!P.BLOCK_TYPES.includes(t)) throw new HttpError(400, 'Tipo de bloque inválido: ' + t); return t; };

async function applyOp(c, req, op, created) {
  const map = (x) => (x && created[x]) || x;
  if (op.op === 'create') {
    const pageId = op.page_id;
    const parentId = map(op.parent_id) || null;
    const type = validType(op.type || 'paragraph');
    const pos = op.position != null ? +op.position : await positionFor(c, pageId, parentId, map(op.after_id), op.at_start);
    const b = await c.one('INSERT INTO blocks (id, page_id, parent_id, type, content, position, created_by, updated_by) VALUES (COALESCE($1, gen_random_uuid()),$2,$3,$4,$5,$6,$7,$7) RETURNING *',
      [isUuid(op.id) ? op.id : null, pageId, parentId, type, P.cleanContent(type, op.content), pos, req.user.id]);
    if (op.tempId) created[op.tempId] = b.id;
    return { op: 'upsert', block: b, pageId };
  }
  const cur = await blockOrThrow(map(op.id), c);
  if (cur.page_id !== op.page_id) await requirePage(req, cur.page_id, 'edit');
  if (op.op === 'delete') { await c.q('DELETE FROM blocks WHERE id=$1', [cur.id]); return { op: 'delete', block: { id: cur.id, parent_id: cur.parent_id }, pageId: cur.page_id }; }
  // update / move
  const type = op.type ? validType(op.type) : cur.type;
  const content = op.content ? P.cleanContent(type, Object.assign({}, op.replace ? {} : cur.content, op.content)) : cur.content;
  let parentId = 'parent_id' in op ? map(op.parent_id) || null : cur.parent_id;
  let pageId = cur.page_id;
  if (op.to_page_id && op.to_page_id !== cur.page_id) { await requirePage(req, op.to_page_id, 'edit'); pageId = op.to_page_id; parentId = map(op.parent_id) || null; }
  if (parentId) {
    // Evitar ciclos (un bloque no puede colgar de sí mismo ni de sus descendientes)
    const cyc = await c.one(`WITH RECURSIVE up AS (SELECT id, parent_id, 0 d FROM blocks WHERE id=$1 UNION ALL SELECT b.id, b.parent_id, up.d+1 FROM blocks b JOIN up ON b.id=up.parent_id WHERE up.d<50) SELECT 1 FROM up WHERE id=$2`, [parentId, cur.id]);
    if (cyc) throw new HttpError(400, 'Movimiento inválido (ciclo)');
  }
  let pos = cur.position;
  if ('after_id' in op || 'at_start' in op || 'position' in op || parentId !== cur.parent_id || pageId !== cur.page_id) {
    pos = op.position != null ? +op.position : await positionFor(c, pageId, parentId, map(op.after_id), op.at_start);
  }
  const b = await c.one('UPDATE blocks SET type=$2, content=$3, parent_id=$4, position=$5, page_id=$6, updated_by=$7, updated_at=now() WHERE id=$1 RETURNING *', [cur.id, type, content, parentId, pos, pageId, req.user.id]);
  if (pageId !== cur.page_id) {
    await c.q(`WITH RECURSIVE t AS (SELECT id FROM blocks WHERE parent_id=$1 UNION ALL SELECT b.id FROM blocks b JOIN t ON b.parent_id=t.id) UPDATE blocks SET page_id=$2 WHERE id IN (SELECT id FROM t)`, [cur.id, pageId]);
  }
  return { op: 'upsert', block: b, pageId, oldText: cur.content.text, movedFrom: pageId !== cur.page_id ? cur.page_id : null };
}

r.post('/blocks', ah(async (req, res) => {
  const b = req.body || {};
  await requirePage(req, b.page_id, 'edit');
  const out = await db.tx(async (c) => { await P.maybeSnapshot(b.page_id, req.user.id, c); return applyOp(c, req, Object.assign({ op: 'create' }, b), {}); });
  await emitBlock(req, out.pageId, 'upsert', out.block);
  P.refreshSearch(out.pageId).catch(() => {});
  res.json(out.block);
}));
r.patch('/blocks/:id', ah(async (req, res) => {
  const cur = await blockOrThrow(req.params.id);
  await requirePage(req, cur.page_id, 'edit');
  const out = await db.tx(async (c) => { await P.maybeSnapshot(cur.page_id, req.user.id, c); return applyOp(c, req, Object.assign({}, req.body, { op: 'update', id: cur.id, page_id: cur.page_id }), {}); });
  await emitBlock(req, out.pageId, 'upsert', out.block);
  if (out.movedFrom) rt.emit('page:' + out.movedFrom, { type: 'reload' });
  if (req.body && req.body.content && 'text' in req.body.content) notifyMentions(req, out.pageId, out.oldText, out.block.content.text).catch(() => {});
  P.refreshSearch(out.pageId).catch(() => {});
  res.json(out.block);
}));
r.delete('/blocks/:id', ah(async (req, res) => {
  const cur = await blockOrThrow(req.params.id);
  await requirePage(req, cur.page_id, 'edit');
  await db.tx(async (c) => { await P.maybeSnapshot(cur.page_id, req.user.id, c); await c.q('DELETE FROM blocks WHERE id=$1', [cur.id]); });
  await emitBlock(req, cur.page_id, 'delete', { id: cur.id, parent_id: cur.parent_id });
  P.refreshSearch(cur.page_id).catch(() => {});
  res.json({ ok: true });
}));
/** Operaciones múltiples atómicas: si una falla, ninguna se aplica (ROLLBACK) */
r.post('/blocks/batch', ah(async (req, res) => {
  const { page_id, ops } = req.body || {};
  if (!Array.isArray(ops) || ops.length > 2000) throw new HttpError(400, 'ops inválido');
  await requirePage(req, page_id, 'edit');
  const created = {};
  const results = await db.tx(async (c) => {
    await P.maybeSnapshot(page_id, req.user.id, c);
    const outs = [];
    for (const op of ops) outs.push(await applyOp(c, req, Object.assign({ page_id }, op), created));
    return outs;
  });
  const pages = new Set(results.map((x) => x.pageId));
  for (const p of pages) rt.emit('page:' + p, { type: 'reload' }, cid(req));
  for (const x of results) if (x.op === 'upsert') { const root = await syncedRoot(x.block.id).catch(() => null); if (root) rt.emit('synced:' + root, { type: 'reload' }, cid(req)); }
  for (const p of pages) P.refreshSearch(p).catch(() => {});
  res.json({ created, blocks: results.filter((x) => x.op === 'upsert').map((x) => x.block) });
}));

/** Botones: ejecuta acciones en el servidor */
r.post('/blocks/:id/run', ah(async (req, res) => {
  const btn = await blockOrThrow(req.params.id);
  if (btn.type !== 'button') throw new HttpError(400, 'No es un botón');
  const { page } = await requirePage(req, btn.page_id, 'edit');
  const result = { inserted: 0, created: [], edited: 0, open_url: null };
  for (const a of btn.content.actions || []) {
    if (a.type === 'insert_blocks') {
      const tree = (a.blocks || []).map((x) => ({ type: x.type, content: { ...x.content, text: String((x.content || {}).text || '').replace(/\{\{fecha\}\}/g, new Date().toLocaleDateString('es-ES')).replace(/\{\{usuario\}\}/g, esc(req.user.name)) } }));
      await db.tx(async (c) => {
        const target = a.where === 'top' ? await positionFor(c, page.id, btn.parent_id, null, true) : await positionFor(c, page.id, btn.parent_id, btn.id);
        const ins = await P.insertBlockTree(c, page.id, btn.parent_id, tree, req.user.id, target);
        // insertBlockTree incrementa la posición +1; reajustar para que quede entre el botón y el siguiente
        if (a.where !== 'top') {
          const next = await c.one('SELECT MIN(position) AS p FROM blocks WHERE page_id=$1 AND parent_id IS NOT DISTINCT FROM $2 AND position > $3 AND NOT (id = ANY($4))', [page.id, btn.parent_id, btn.position, ins.map((x) => x.id)]);
          const top = ins.filter((x) => x.parent_id === btn.parent_id);
          const hi = next.p != null ? next.p : btn.position + top.length + 1;
          for (let i = 0; i < top.length; i++) await c.q('UPDATE blocks SET position=$2 WHERE id=$1', [top[i].id, btn.position + ((hi - btn.position) * (i + 1)) / (top.length + 1)]);
        }
        result.inserted += ins.length;
      });
    } else if (a.type === 'add_page') {
      const { page: dbp } = await requirePage(req, a.database_id, 'edit');
      const props = Object.fromEntries(Object.entries(a.props || {}).map(([k, v]) => [k, v === '@me' ? [req.user.id] : v === '@today' ? { start: require('../lib/tz').todayStr() } : v]));
      const p = await db.tx(async (c) => { const np = await P.createPage(c, { workspace_id: dbp.workspace_id, database_id: dbp.id, title: (a.title || '').replace('{{fecha}}', new Date().toLocaleDateString('es-ES')), userId: req.user.id }); await P.setRowProps(c, np.id, props, req.user.id); return np; });
      result.created.push(p.id);
      rt.emit('db:' + dbp.id, { type: 'rows-changed', dbId: dbp.id });
      autos.run(dbp.id, { type: 'page_added', rowId: p.id, changed: [], after: props }, req.user).catch(() => {});
    } else if (a.type === 'edit_pages') {
      const { page: dbp } = await requirePage(req, a.database_id, 'edit');
      const comp = await P.computedDb(dbp.id, dbp.workspace_id);
      const targets = comp.rows.filter((row) => Core.matchFilter(row, a.filter, comp.schema, comp.computed));
      const props = Object.fromEntries(Object.entries(a.props || {}).map(([k, v]) => [k, v === '@me' ? [req.user.id] : v === '@today' ? { start: require('../lib/tz').todayStr() } : v]));
      const changes = await db.tx(async (c) => { const out = []; for (const t of targets) out.push(await P.setRowProps(c, t.id, props, req.user.id)); return out; });
      result.edited += targets.length;
      rt.emit('db:' + dbp.id, { type: 'rows-changed', dbId: dbp.id });
      for (const ch of changes) if (ch.changed.length) autos.run(dbp.id, { type: 'prop_changed', rowId: ch.row.id, changed: ch.changed, after: ch.after }, req.user).catch(() => {});
    } else if (a.type === 'open_url') result.open_url = a.url;
  }
  rt.emit('page:' + page.id, { type: 'reload' });
  res.json(result);
}));

// ───────────────── Comentarios ─────────────────
r.get('/pages/:id/comments', ah(async (req, res) => {
  await requirePage(req, req.params.id, 'view');
  res.json(await db.many('SELECT c.*, u.name AS user_name, u.color AS user_color FROM comments c LEFT JOIN users u ON u.id=c.user_id WHERE c.page_id=$1 ORDER BY c.created_at', [req.params.id]));
}));
r.post('/comments', ah(async (req, res) => {
  const { page_id, block_id, parent_id, body } = req.body || {};
  if (!String(body || '').trim()) throw new HttpError(400, 'Comentario vacío');
  const { page } = await requirePage(req, page_id, 'comment');
  const c = await db.one('INSERT INTO comments (page_id, block_id, parent_id, user_id, body) VALUES ($1,$2,$3,$4,$5) RETURNING *', [page_id, block_id || null, parent_id || null, req.user.id, String(body).slice(0, 10000)]);
  rt.emit('page:' + page_id, { type: 'comments' });
  // Notificar a participantes del hilo y al creador de la página
  const notify = new Set();
  const full = await db.one('SELECT created_by, title FROM pages WHERE id=$1', [page.id]);
  if (full.created_by) notify.add(full.created_by);
  if (parent_id) (await db.many('SELECT DISTINCT user_id FROM comments WHERE id=$1 OR parent_id=$1', [parent_id])).forEach((x) => x.user_id && notify.add(x.user_id));
  notify.delete(req.user.id);
  for (const u of notify) {
    const n = await db.one("INSERT INTO notifications (user_id, kind, message, page_id) VALUES ($1,'comment',$2,$3) RETURNING *", [u, `${req.user.name} comentó en «${full.title || 'Sin título'}»: ${String(body).slice(0, 80)}`, page.id]);
    rt.emitUser(u, { type: 'notification', notification: n });
  }
  res.json(c);
}));
r.patch('/comments/:id', ah(async (req, res) => {
  const c = await db.one('SELECT * FROM comments WHERE id=$1', [req.params.id]);
  if (!c) throw new HttpError(404, 'Comentario no encontrado');
  await requirePage(req, c.page_id, 'comment');
  const b = req.body || {};
  if ('body' in b && c.user_id !== req.user.id) throw new HttpError(403, 'Solo el autor puede editar el comentario');
  const out = await db.one('UPDATE comments SET body=COALESCE($2,body), resolved=COALESCE($3,resolved), edited_at=CASE WHEN $2 IS NULL THEN edited_at ELSE now() END WHERE id=$1 RETURNING *', [c.id, b.body != null ? String(b.body).slice(0, 10000) : null, typeof b.resolved === 'boolean' ? b.resolved : null]);
  rt.emit('page:' + c.page_id, { type: 'comments' });
  res.json(out);
}));
r.delete('/comments/:id', ah(async (req, res) => {
  const c = await db.one('SELECT * FROM comments WHERE id=$1', [req.params.id]);
  if (!c) throw new HttpError(404, 'Comentario no encontrado');
  const { level } = await requirePage(req, c.page_id, 'comment');
  if (c.user_id !== req.user.id && level !== 'full') throw new HttpError(403, 'No puedes borrar este comentario');
  await db.q('DELETE FROM comments WHERE id=$1', [c.id]);
  rt.emit('page:' + c.page_id, { type: 'comments' });
  res.json({ ok: true });
}));

// ───────────────── Permisos ─────────────────
r.get('/pages/:id/permissions', ah(async (req, res) => {
  const { page, chain, level } = await requirePage(req, req.params.id, 'view');
  const explicit = await db.many('SELECT pp.page_id, pp.user_id, pp.level, u.name, u.email FROM page_permissions pp JOIN users u ON u.id=pp.user_id WHERE pp.page_id = ANY($1)', [chain.map((x) => x.id)]);
  const full = await db.one('SELECT public_access, is_private, teamspace_id, published, publish_slug FROM pages WHERE id=$1', [page.id]);
  res.json({ level, page: full, explicit: explicit.map((e) => Object.assign(e, { inherited: e.page_id !== page.id, from: (chain.find((x) => x.id === e.page_id) || {}).title })) });
}));
r.put('/pages/:id/permissions', ah(async (req, res) => {
  const { page } = await requirePage(req, req.params.id, 'full');
  const { user_id, level } = req.body || {};
  if (!await db.one('SELECT 1 FROM workspace_members WHERE workspace_id=$1 AND user_id=$2', [page.workspace_id, user_id])) throw new HttpError(400, 'El usuario debe ser miembro o invitado del workspace');
  if (!level) await db.q('DELETE FROM page_permissions WHERE page_id=$1 AND user_id=$2', [page.id, user_id]);
  else if (['full', 'edit', 'comment', 'view'].includes(level)) await db.q('INSERT INTO page_permissions (page_id, user_id, level) VALUES ($1,$2,$3) ON CONFLICT (page_id,user_id) DO UPDATE SET level=EXCLUDED.level', [page.id, user_id, level]);
  else throw new HttpError(400, 'Nivel inválido');
  treeChanged(page.workspace_id);
  res.json({ ok: true });
}));

// ───────────────── Versiones ─────────────────
r.get('/pages/:id/versions', ah(async (req, res) => {
  await requirePage(req, req.params.id, 'view');
  res.json(await db.many("SELECT v.id, v.reason, v.created_at, u.name AS user_name, jsonb_array_length(v.snapshot->'blocks') AS blocks FROM page_versions v LEFT JOIN users u ON u.id=v.created_by WHERE v.page_id=$1 ORDER BY v.created_at DESC LIMIT 200", [req.params.id]));
}));
r.post('/pages/:id/versions', ah(async (req, res) => {
  await requirePage(req, req.params.id, 'edit');
  res.json(await P.snapshot(req.params.id, req.user.id, String((req.body || {}).reason || 'manual').slice(0, 80)));
}));
r.get('/versions/:id', ah(async (req, res) => {
  const v = await db.one('SELECT * FROM page_versions WHERE id=$1', [req.params.id]);
  if (!v) throw new HttpError(404, 'Versión no encontrada');
  await requirePage(req, v.page_id, 'view');
  res.json(v);
}));
r.post('/versions/:id/restore', ah(async (req, res) => {
  const v = await db.one('SELECT page_id FROM page_versions WHERE id=$1', [req.params.id]);
  if (!v) throw new HttpError(404, 'Versión no encontrada');
  await requirePage(req, v.page_id, 'edit');
  await P.restoreVersion(req.params.id, req.user.id);
  rt.emit('page:' + v.page_id, { type: 'reload' });
  res.json({ ok: true });
}));

// ───────────────── Búsqueda ─────────────────
r.get('/search', ah(async (req, res) => {
  const ws = req.query.ws, q = String(req.query.q || '').trim();
  await requireMember(req, ws);
  if (!q) {
    const recent = await db.many('SELECT id, parent_id, database_id, teamspace_id, title, icon, is_database, is_private, created_by, updated_at FROM pages WHERE workspace_id=$1 AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 40', [ws]);
    return res.json(await filterVisible(req.user.id, ws, recent, 15));
  }
  const rows = await db.many(`SELECT id, parent_id, database_id, teamspace_id, title, icon, is_database, is_private, created_by, updated_at,
      ts_headline('simple', search_text, plainto_tsquery('simple', $2), 'MaxWords=18, MinWords=6, StartSel=<mark>, StopSel=</mark>') AS snippet,
      ts_rank(to_tsvector('simple', title || ' ' || search_text), plainto_tsquery('simple', $2)) + similarity(title, $2) * 2 AS rank
    FROM pages WHERE workspace_id=$1 AND deleted_at IS NULL AND (to_tsvector('simple', title || ' ' || search_text) @@ plainto_tsquery('simple', $2) OR title ILIKE '%' || $2 || '%' OR similarity(title, $2) > 0.25)
    ORDER BY rank DESC LIMIT 80`, [ws, q]);
  res.json(await filterVisible(req.user.id, ws, rows, 30));
}));
async function filterVisible(userId, ws, rows, limit) {
  const all = await db.many('SELECT id, parent_id, database_id, teamspace_id, is_private, created_by FROM pages WHERE workspace_id=$1', [ws]);
  const vis = new Set((await visiblePages(userId, ws, all)).map((p) => p.id));
  return rows.filter((r2) => vis.has(r2.id)).slice(0, limit).map(({ created_by, rank, ...x }) => x);
}

// ───────────────── Notificaciones y recordatorios ─────────────────
r.get('/notifications', ah(async (req, res) => {
  res.json(await db.many('SELECT n.*, p.title AS page_title FROM notifications n LEFT JOIN pages p ON p.id=n.page_id WHERE n.user_id=$1 ORDER BY n.created_at DESC LIMIT 100', [req.user.id]));
}));
r.post('/notifications/read', ah(async (req, res) => {
  const ids = (req.body || {}).ids;
  if (Array.isArray(ids)) await db.q('UPDATE notifications SET read=true WHERE user_id=$1 AND id = ANY($2)', [req.user.id, ids.filter(isUuid)]);
  else await db.q('UPDATE notifications SET read=true WHERE user_id=$1', [req.user.id]);
  res.json({ ok: true });
}));
r.post('/reminders', ah(async (req, res) => {
  const { page_id, block_id, remind_at, message } = req.body || {};
  await requirePage(req, page_id, 'view');
  const at = new Date(remind_at);
  if (isNaN(at)) throw new HttpError(400, 'Fecha inválida');
  const row = await db.one(`INSERT INTO reminders (user_id, page_id, source, remind_at, message) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (page_id, source, user_id) DO UPDATE SET remind_at=EXCLUDED.remind_at, message=EXCLUDED.message, sent=false RETURNING *`,
  [req.user.id, page_id, 'block:' + (block_id || 'page'), at, String(message || 'Recordatorio').slice(0, 300)]);
  res.json(row);
}));

// ───────────────── Archivos ─────────────────
const upload = multer({
  storage: multer.diskStorage({ destination: UPLOAD_DIR, filename: (req2, file, cb) => cb(null, require('crypto').randomUUID()) }),
  limits: { fileSize: +(process.env.MAX_UPLOAD_MB || 50) * 1024 * 1024 },
});
r.post('/upload', upload.single('file'), ah(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Falta el archivo');
  const name = path.basename(req.file.originalname).replace(/[^\w.\- ()áéíóúñÁÉÍÓÚÑ]/g, '_').slice(0, 120) || 'archivo';
  const row = await db.one('INSERT INTO uploads (id, filename, mime, size, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *', [req.file.filename, name, req.file.mimetype || 'application/octet-stream', req.file.size, req.user.id]);
  res.json({ id: row.id, name, mime: row.mime, size: row.size, url: `/uploads/${row.id}/${encodeURIComponent(name)}` });
}));

// ───────────────── Previsualización de enlaces ─────────────────
function meta(html, names) {
  for (const n of names) {
    const re = new RegExp(`<meta[^>]+(?:property|name)=["']${n}["'][^>]*content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${n}["']`, 'i');
    const m = html.match(re); if (m) return (m[1] || m[2] || '').trim();
  }
  return '';
}
const decode = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
async function unfurl(url) {
  const cached = await db.one("SELECT data FROM link_cache WHERE url=$1 AND fetched_at > now() - interval '1 day'", [url]);
  if (cached) return cached.data;
  const u = new URL(url);
  let data = { url, site: u.hostname.replace(/^www\./, '') };
  const gh = u.hostname === 'github.com' && u.pathname.match(/^\/([^/]+)\/([^/]+)(?:\/(issues|pull)\/(\d+))?/);
  if (gh) {
    const api = gh[3] ? `https://api.github.com/repos/${gh[1]}/${gh[2]}/${gh[3] === 'pull' ? 'pulls' : 'issues'}/${gh[4]}` : `https://api.github.com/repos/${gh[1]}/${gh[2]}`;
    const r2 = await safeFetch(api, { headers: { accept: 'application/vnd.github+json' } }).catch(() => null);
    if (r2 && r2.ok) {
      const j = JSON.parse(r2.text);
      data = gh[3]
        ? Object.assign(data, { kind: 'github_issue', title: `#${j.number} ${j.title}`, description: String(j.body || '').slice(0, 300), status: j.merged_at ? 'merged' : j.state, author: j.user && j.user.login, image: j.user && j.user.avatar_url })
        : Object.assign(data, { kind: 'github_repo', title: j.full_name, description: j.description, stars: j.stargazers_count, language: j.language, image: j.owner && j.owner.avatar_url, updated: j.pushed_at });
    }
  }
  if (!data.title) {
    const r2 = await safeFetch(url, { maxBytes: 600000 });
    const html = r2.text;
    data.title = decode(meta(html, ['og:title', 'twitter:title']) || (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || url).trim().slice(0, 300);
    data.description = decode(meta(html, ['og:description', 'description', 'twitter:description'])).slice(0, 500);
    let img = meta(html, ['og:image', 'twitter:image']);
    if (img) try { img = new URL(img, url).href; } catch { img = ''; }
    data.image = img;
    const icon = (html.match(/<link[^>]+rel=["'][^"']*icon[^"']*["'][^>]*href=["']([^"']+)["']/i) || [])[1];
    try { data.favicon = new URL(icon || '/favicon.ico', url).href; } catch { /* sin favicon */ }
  }
  await db.q('INSERT INTO link_cache (url, data) VALUES ($1,$2) ON CONFLICT (url) DO UPDATE SET data=EXCLUDED.data, fetched_at=now()', [url, data]);
  return data;
}
r.get('/unfurl', ah(async (req, res) => {
  const url = String(req.query.url || '');
  if (!/^https?:\/\//.test(url)) throw new HttpError(400, 'URL inválida');
  try { res.json(await unfurl(url)); } catch (e) { res.json({ url, title: url, error: e.message }); }
}));

module.exports = r;
module.exports.unfurl = unfurl;
module.exports.UPLOAD_DIR = UPLOAD_DIR;
module.exports.stripTags = stripTags;
