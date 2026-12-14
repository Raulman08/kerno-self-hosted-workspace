'use strict';
/* Automatizaciones de BD: "Cuando ocurre X, haz Y" */
const db = require('../db');
const rt = require('./realtime');
const P = require('./pages');
const { safeFetch } = require('./util');

const BASE_URL = process.env.PUBLIC_URL || '';

function render(tpl, row, schema, user) {
  return String(tpl || '').replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, key) => {
    if (key === 'title') return row.title || 'Sin título';
    if (key === 'url') return BASE_URL + '/p/' + row.id;
    if (key === 'user') return user ? user.name : 'Sistema';
    if (key === 'date') return new Date().toLocaleDateString('es-ES');
    if (key.startsWith('prop:')) {
      const p = Object.values(schema.props).find((x) => x.name === key.slice(5));
      if (!p) return '';
      const v = (row.props || {})[p.id];
      if (p.options) return [].concat(v || []).map((id) => (p.options.find((o) => o.id === id) || {}).name).filter(Boolean).join(', ');
      if (v && v.start) return v.start;
      return v == null ? '' : String(v);
    }
    return '';
  });
}

function triggerMatches(trig, ev, schema) {
  if (trig.type === 'page_added') return ev.type === 'page_added';
  if (trig.type === 'prop_changed') {
    if (ev.type !== 'prop_changed' || !ev.changed.includes(trig.prop)) return false;
    if (trig.to == null || trig.to === '') return true;
    const v = ev.after[trig.prop];
    const p = schema.props[trig.prop];
    if (p && p.type === 'checkbox') return !!v === (trig.to === true || trig.to === 'true');
    if (p && p.type === 'status' && ['todo', 'in_progress', 'done'].includes(trig.to)) {
      const o = (p.options || []).find((x) => x.id === v); return !!o && o.group === trig.to;
    }
    return Array.isArray(v) ? v.includes(trig.to) : String(v) === String(trig.to);
  }
  return false;
}

function resolveValue(val, prop, user) {
  if (val === '@now') return { start: require('./tz').nowNaive(), end: null };
  if (val === '@today') return { start: require('./tz').todayStr(), end: null };
  if (val === '@me' || val === '@actor') return user ? [user.id] : [];
  if (val === '@clear') return null;
  if (prop && prop.type === 'date' && typeof val === 'string') return { start: val, end: null };
  return val;
}

/** ev: {type, rowId, changed, after}. depth evita bucles entre automatizaciones */
async function run(dbId, ev, user, depth = 0) {
  if (depth > 2) return;
  const autos = await db.many('SELECT * FROM automations WHERE database_id=$1 AND enabled', [dbId]);
  if (!autos.length) return;
  const dbp = await db.one('SELECT workspace_id, db_schema FROM pages WHERE id=$1', [dbId]);
  const schema = dbp.db_schema;
  for (const a of autos) {
    if (!triggerMatches(a.trigger || {}, ev, schema)) continue;
    let error = null;
    try {
      const row = await db.one('SELECT id, title, props FROM pages WHERE id=$1', [ev.rowId]);
      if (!row) continue;
      for (const act of a.actions || []) {
        if (act.type === 'set_prop') {
          const prop = schema.props[act.prop];
          const res = await db.tx((c) => P.setRowProps(c, row.id, { [act.prop]: resolveValue(act.value, prop, user) }, user ? user.id : null));
          rt.emit('db:' + dbId, { type: 'rows-changed', dbId, rowId: row.id });
          if (res.changed.length) await run(dbId, { type: 'prop_changed', rowId: row.id, changed: res.changed, after: res.after }, user, depth + 1);
          Object.assign(row.props, res.after);
        } else if (act.type === 'notify') {
          let targets = [];
          if (act.user_id && act.user_id.startsWith('prop:')) targets = [].concat((row.props || {})[act.user_id.slice(5)] || []);
          else if (act.user_id === '@actor' && user) targets = [user.id];
          else if (act.user_id) targets = [act.user_id];
          const msg = render(act.message || 'Automatización «{{title}}»', row, schema, user);
          for (const uid of targets) {
            const n = await db.one('INSERT INTO notifications (user_id, kind, message, page_id) SELECT $1,$2,$3,$4 WHERE EXISTS (SELECT 1 FROM workspace_members WHERE user_id=$1 AND workspace_id=$5) RETURNING *', [uid, 'automation', msg, row.id, dbp.workspace_id]);
            if (n) rt.emitUser(uid, { type: 'notification', notification: n });
          }
        } else if (act.type === 'slack' || act.type === 'webhook') {
          const url = act.type === 'slack' ? act.webhook_url : act.url;
          if (!url) throw new Error('Falta la URL del webhook');
          const body = act.type === 'slack'
            ? { text: render(act.message || '«{{title}}» actualizado por {{user}}: {{url}}', row, schema, user) }
            : { event: ev.type, automation: a.name, database_id: dbId, page: { id: row.id, title: row.title, props: row.props, url: BASE_URL + '/p/' + row.id }, changed: ev.changed || [] };
          const r = await safeFetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), timeout: 8000 });
          if (!r.ok) throw new Error('Webhook respondió ' + r.status);
        } else if (act.type === 'add_page') {
          const target = await db.one('SELECT id, workspace_id FROM pages WHERE id=$1 AND is_database', [act.database_id]);
          if (!target || target.workspace_id !== dbp.workspace_id) throw new Error('BD destino inválida');
          const np = await db.tx((c) => P.createPage(c, { workspace_id: target.workspace_id, database_id: target.id, title: render(act.title || '{{title}}', row, schema, user), userId: user ? user.id : null }));
          rt.emit('db:' + target.id, { type: 'rows-changed', dbId: target.id, rowId: np.id });
        }
      }
    } catch (e) { error = e.message; console.error('[auto]', a.name, e.message); }
    await db.q('UPDATE automations SET run_count=run_count+1, last_run=now(), last_error=$2 WHERE id=$1', [a.id, error]);
  }
}

module.exports = { run, render };
