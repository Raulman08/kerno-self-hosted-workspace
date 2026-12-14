'use strict';
const db = require('../db');
const P = require('./pages');
const rt = require('./realtime');
const autos = require('./automations');

let busy = false;

function advance(rc) {
  const d = new Date(rc.next_run);
  const n = rc.interval || 1;
  do {
    if (rc.freq === 'daily') d.setDate(d.getDate() + n);
    else if (rc.freq === 'weekly') d.setDate(d.getDate() + 7 * n);
    else d.setMonth(d.getMonth() + n);
  } while (d.getTime() <= Date.now());
  return Object.assign({}, rc, { next_run: d.toISOString() });
}

async function tick() {
  if (busy) return;
  busy = true;
  try {
    // 1) Recordatorios vencidos → notificaciones
    const due = await db.many('UPDATE reminders SET sent=true WHERE NOT sent AND remind_at <= now() RETURNING *');
    for (const rem of due) {
      const n = await db.one("INSERT INTO notifications (user_id, kind, message, page_id) VALUES ($1,'reminder',$2,$3) RETURNING *", [rem.user_id, rem.message, rem.page_id]);
      rt.emitUser(rem.user_id, { type: 'notification', notification: n });
    }
    // 2) Plantillas recurrentes
    const tpls = await db.many("SELECT t.*, p.workspace_id FROM db_templates t JOIN pages p ON p.id=t.database_id WHERE t.recurrence IS NOT NULL AND (t.recurrence->>'next_run')::timestamptz <= now() AND p.deleted_at IS NULL");
    for (const t of tpls) {
      try {
        const row = await db.tx(async (c) => {
          const np = await P.createPage(c, { workspace_id: t.workspace_id, database_id: t.database_id, userId: t.created_by, template: t });
          await c.q('UPDATE db_templates SET recurrence=$2 WHERE id=$1', [t.id, advance(t.recurrence)]);
          return np;
        });
        rt.emit('db:' + t.database_id, { type: 'rows-changed', dbId: t.database_id, rowId: row.id });
        autos.run(t.database_id, { type: 'page_added', rowId: row.id, changed: [], after: row.props }, null).catch(() => {});
      } catch (e) { console.error('[recurrente]', t.name, e.message); }
    }
    // 3) Wikis cuya verificación ha caducado → aviso al propietario (una vez por caducidad)
    const expired = await db.many(`SELECT p.id, p.title, p.wiki_owner FROM pages p WHERE p.is_wiki AND p.wiki_owner IS NOT NULL AND p.verified_until IS NOT NULL AND p.verified_until < now() AND p.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.page_id=p.id AND n.kind='wiki_expired' AND n.created_at > p.verified_until)`);
    for (const w of expired) {
      const n = await db.one("INSERT INTO notifications (user_id, kind, message, page_id) VALUES ($1,'wiki_expired',$2,$3) RETURNING *", [w.wiki_owner, `La verificación de «${w.title || 'Sin título'}» ha caducado. Revísala y vuelve a verificarla.`, w.id]);
      rt.emitUser(w.wiki_owner, { type: 'notification', notification: n });
    }
  } catch (e) { console.error('[scheduler]', e.message); }
  finally { busy = false; }
}

function start() {
  setInterval(tick, 30000);
  setTimeout(tick, 5000);
  setInterval(() => P.pruneVersions().catch((e) => console.error('[versiones]', e.message)), 3600 * 1000);
  // Papelera: vaciar elementos con más de 30 días
  setInterval(() => db.q("DELETE FROM pages WHERE deleted_at < now() - interval '30 days'").catch(() => {}), 6 * 3600 * 1000);
}

module.exports = { start, tick, advance };
