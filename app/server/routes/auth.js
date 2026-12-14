'use strict';
const express = require('express');
const db = require('../db');
const A = require('../lib/auth');
const { requireMember } = require('../lib/perms');
const P = require('../lib/pages');
const { HttpError, ah, sha256, rid } = require('../lib/util');

const r = express.Router();
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PALETTE = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];

// Limitador sencillo de intentos de login por IP
const attempts = new Map();
function throttle(req) {
  const k = req.ip, now = Date.now();
  const a = (attempts.get(k) || []).filter((t) => now - t < 15 * 60000);
  if (a.length >= 20) throw new HttpError(429, 'Demasiados intentos, espera unos minutos');
  a.push(now); attempts.set(k, a);
}

/** Espacio vacío con una pequeña guía para aprender los conceptos */
async function seedWorkspace(c, wsId, userId) {
  const T = (text) => ({ type: 'paragraph', content: { text } });
  const H = (n, text) => ({ type: 'h' + n, content: { text } });
  const B = (text, children) => ({ type: 'bulleted', content: { text }, children });
  const todo = (text) => ({ type: 'todo', content: { text, checked: false } });
  const tip = (text, icon = 'i:lightbulb:yellow', color = 'yellow') => ({ type: 'callout', content: { text, icon, color } });
  const root = await P.createPage(c, { workspace_id: wsId, title: 'Primeros pasos', icon: 'i:compass:blue', userId });
  const sub = async (title, icon, blocks) => { const p = await P.createPage(c, { workspace_id: wsId, parent_id: root.id, title, icon, userId }); if (blocks) await P.insertBlockTree(c, p.id, null, blocks, userId); return p; };

  const s1 = await sub('1 · Bloques y edición', 'i:type:gray', [
    T('Cada página está hecha de <b>bloques</b>: un párrafo, un título, una imagen o una tabla son bloques independientes que puedes mover, transformar y anidar.'),
    tip('Escribe <code>/</code> en una línea vacía para ver todos los tipos de bloque, y <code>@</code> para mencionar a una persona, enlazar otra página o poner una fecha con recordatorio.'),
    H(2, 'Tipos de bloque'),
    B('Listas con viñetas, como esta', [B('Pulsa <b>Tab</b> para anidar y <b>Mayús+Tab</b> para sacar')]),
    { type: 'numbered', content: { text: 'Listas numeradas' } },
    todo('Casillas de tarea: márcame'),
    { type: 'toggle', content: { text: 'Desplegables: haz clic en la flecha' }, children: [T('Este texto estaba oculto. Los desplegables sirven para FAQs o notas largas.')] },
    { type: 'quote', content: { text: 'Las citas destacan una frase importante.' } },
    { type: 'divider', content: {} },
    H(2, 'Columnas'),
    { type: 'column_list', content: {}, children: [
      { type: 'column', content: { ratio: 1 }, children: [tip('Arrastra un bloque con el asa <b>⋮⋮</b> y suéltalo junto al borde derecho de otro para crear columnas.', 'i:columns:blue', 'blue')] },
      { type: 'column', content: { ratio: 1 }, children: [T('Puedes ajustar el ancho arrastrando la separación entre columnas.')] },
    ] },
    H(2, 'Código y matemáticas'),
    { type: 'code', content: { language: 'javascript', code: 'function saludar(nombre) {\n  return `Hola, ${nombre}`;\n}' } },
    { type: 'equation', content: { tex: '\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}' } },
    H(2, 'Atajos de escritura'),
    T('Al principio de una línea: <code>#</code> título · <code>-</code> lista · <code>[]</code> tarea · <code>1.</code> numerada · <code>&gt;</code> desplegable · <code>```</code> código.'),
    T('Selecciona texto para darle formato, ponerle color, comentarlo o pedir ayuda a la IA.'),
  ]);

  const s2 = await sub('2 · Bases de datos', 'i:database:purple', [
    T('Una base de datos es una colección de <b>páginas con propiedades</b>. Cada fila es una página completa que puedes abrir y escribir. La misma base de datos se puede ver de muchas formas.'),
  ]);
  const schema = {
    props: {
      title: { id: 'title', name: 'Título', type: 'title' },
      autor: { id: 'autor', name: 'Autor', type: 'text' },
      estado: P.normalizeProp({ id: 'estado', name: 'Estado', type: 'status', options: [{ name: 'Pendiente', group: 'todo', color: 'gray' }, { name: 'Leyendo', group: 'in_progress', color: 'blue' }, { name: 'Leído', group: 'done', color: 'green' }] }),
      nota: { id: 'nota', name: 'Valoración', type: 'number' },
      fecha: { id: 'fecha', name: 'Fecha', type: 'date' },
      estrellas: { id: 'estrellas', name: 'Estrellas', type: 'formula', formula: { expression: 'if(empty(prop("Valoración")), "—", repeat("★", prop("Valoración")))' } },
    },
    order: ['title', 'autor', 'estado', 'nota', 'estrellas', 'fecha'], counter: 0,
  };
  const dbp = await P.createPage(c, { workspace_id: wsId, parent_id: s2.id, title: 'Ejemplo · Lecturas', icon: 'i:book:orange', is_database: true, is_inline: true, schema, userId });
  await c.q('UPDATE views SET config=$2 WHERE database_id=$1', [dbp.id, { visible: schema.order, widths: {}, aggregations: { nota: 'average' } }]);
  await c.q("INSERT INTO views (database_id, name, type, config, position) VALUES ($1,'Tablero','board',$2,2), ($1,'Calendario','calendar',$3,3)", [dbp.id, { group_by: 'estado', visible: ['autor', 'estrellas'] }, { date_prop: 'fecha' }]);
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  const st = schema.props.estado.options;
  for (const [t, a, k, n, f] of [['El nombre del viento', 'Patrick Rothfuss', 2, 5, -10], ['Hábitos atómicos', 'James Clear', 1, 4, -2], ['Sapiens', 'Yuval Noah Harari', 0, null, 6]]) {
    const row = await P.createPage(c, { workspace_id: wsId, database_id: dbp.id, title: t, userId });
    await P.setRowProps(c, row.id, { autor: a, estado: st[k].id, nota: n, fecha: { start: day(f), end: null } }, userId);
  }
  await P.insertBlockTree(c, s2.id, null, [
    { type: 'database', content: { page_id: dbp.id } },
    H(2, 'Prueba esto'),
    todo('Cambia a la pestaña <b>Tablero</b> y arrastra una tarjeta a otra columna'),
    todo('Pulsa <b>Filtrar</b> y muestra solo los libros «Leído»'),
    todo('Pasa el ratón por una fila y pulsa <b>ABRIR</b>: es una página con sus propiedades'),
    todo('Mira la columna <b>Estrellas</b>: es una fórmula calculada a partir de «Valoración»'),
    H(2, 'Conceptos clave'),
    B('<b>Propiedades</b>: texto, número, selección, estado, fecha, persona, archivos, casilla, URL… se añaden con el <b>+</b> de la cabecera.'),
    B('<b>Vistas</b>: tabla, tablero, cronograma, calendario, galería, lista, gráfico y formulario, cada una con sus filtros y orden.'),
    B('<b>Relaciones y rollups</b>: conectan dos bases de datos (p. ej. Proyectos ↔ Tareas) y calculan datos de las filas relacionadas (suma, % completado…).'),
    B('<b>Fórmulas</b>: <code>if</code>, <code>let</code>, <code>map</code>, <code>filter</code>, fechas y estilos; tienen vista previa mientras escribes.'),
    B('<b>Automatizaciones y plantillas</b>: en el menú <b>⋯</b> de la base de datos.'),
  ], userId);

  const s3 = await sub('3 · Colaborar y compartir', 'i:users:green', [
    T('Kerno está pensado para trabajar en equipo y en tiempo real.'),
    B('<b>Compartir</b> (arriba a la derecha): da acceso por persona con cuatro niveles: acceso completo, editar, comentar o ver.'),
    B('<b>Teamspaces</b>: espacios por equipo con sus propias páginas y permisos (Ajustes → Teamspaces).'),
    B('<b>Comentarios</b>: selecciona texto o usa el menú de un bloque para abrir un hilo; se pueden resolver.'),
    B('<b>Historial</b>: el reloj de arriba muestra las versiones anteriores de la página y permite restaurarlas.'),
    B('<b>Publicar</b>: en Compartir → Publicar conviertes una página (y sus subpáginas) en una web pública.'),
    B('<b>Wiki</b>: marca una página como oficial, con propietario y fecha de verificación.'),
    tip('Invita a alguien desde <b>Ajustes → Miembros</b> y abrid la misma página a la vez: veréis los cursores del otro.', 'i:users:green', 'green'),
  ]);

  const s4 = await sub('4 · Atajos y trucos', 'i:zap:orange', [
    { type: 'table_simple', content: { header: true, rows: [['Atajo', 'Acción'], ['Ctrl/⌘ + K', 'Buscar en todo el espacio'], ['/', 'Insertar un bloque'], ['@', 'Mencionar persona, página o fecha'], ['Ctrl/⌘ + D', 'Duplicar bloque'], ['Ctrl/⌘ + \\', 'Mostrar u ocultar la barra lateral'], ['Esc', 'Seleccionar el bloque actual']] } },
    H(2, 'Traer tu contenido'),
    T('En la barra lateral, <b>Importar</b> acepta exportaciones de Notion (ZIP o API), Trello, Evernote, Asana, CSV, Markdown y HTML.'),
    H(2, 'Más'),
    B('<b>Preguntar a la IA</b> busca en tus páginas y responde citando las fuentes.'),
    B('<b>Captura rápida</b> guarda enlaces y notas en cualquier página o base de datos.'),
    B('<b>Calendario</b> reúne todas las fechas de tus bases de datos en un solo sitio.'),
  ]);

  await P.insertBlockTree(c, root.id, null, [
    tip('Tu espacio de trabajo está vacío salvo esta guía. Léela en cinco minutos y bórrala cuando quieras desde el menú <b>⋯</b> → Mover a la papelera.', 'i:compass:blue', 'blue'),
    T('Kerno organiza todo en <b>páginas</b> que se pueden anidar sin límite (fíjate en la barra lateral). Empieza por aquí:'),
    { type: 'page', content: { page_id: s1.id } }, { type: 'page', content: { page_id: s2.id } }, { type: 'page', content: { page_id: s3.id } }, { type: 'page', content: { page_id: s4.id } },
    H(2, 'Para empezar'),
    todo('Crea tu primera página con <b>+ Nueva página</b>'),
    todo('Importa tu contenido de Notion desde <b>Importar</b>'),
    todo('Cambia el icono de una página: pasa el ratón sobre el título y pulsa <b>Añadir icono</b>'),
  ], userId);
  for (const p of [root, s1, s2, s3, s4]) await P.refreshSearch(p.id, c);
}

r.post('/auth/register', ah(async (req, res) => {
  throttle(req);
  const { email, name, password } = req.body || {};
  const count = (await db.one('SELECT count(*)::int AS n FROM users')).n;
  if (count > 0 && process.env.ALLOW_SIGNUP !== 'true') throw new HttpError(403, 'El registro está cerrado; pide una invitación');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email || '')) throw new HttpError(400, 'Email inválido');
  if (!password || password.length < 8) throw new HttpError(400, 'La contraseña debe tener al menos 8 caracteres');
  const user = await db.tx(async (c) => {
    if (await c.one('SELECT 1 FROM users WHERE lower(email)=lower($1)', [email])) throw new HttpError(409, 'Ese email ya está registrado');
    const u = await c.one('INSERT INTO users (email, name, password_hash, color) VALUES (lower($1),$2,$3,$4) RETURNING id, email, name, color', [email, String(name || email.split('@')[0]).slice(0, 80), A.hashPassword(password), PALETTE[count % PALETTE.length]]);
    const ws = await c.one("INSERT INTO workspaces (name) VALUES ($1) RETURNING id", [(u.name || 'Mi') + ' — espacio']);
    await c.q("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1,$2,'owner')", [ws.id, u.id]);
    await seedWorkspace(c, ws.id, u.id);
    return u;
  });
  A.setCookie(res, user.id, req);
  res.json({ user });
}));

r.post('/auth/login', ah(async (req, res) => {
  throttle(req);
  const { email, password } = req.body || {};
  const u = await db.one('SELECT * FROM users WHERE lower(email)=lower($1)', [email || '']);
  if (!u || !A.verifyPassword(String(password || ''), u.password_hash)) throw new HttpError(401, 'Credenciales incorrectas');
  A.setCookie(res, u.id, req);
  res.json({ user: { id: u.id, email: u.email, name: u.name, color: u.color } });
}));
// Cerrar sesión: solo la cuenta actual (las demás siguen recordadas); {all:true} las cierra todas
r.post('/auth/logout', ah(async (req, res) => {
  const all = !!(req.body && req.body.all);
  const rest = all ? [] : A.remembered(req).filter((x) => !req.user || x.uid !== req.user.id);
  res.clearCookie(A.COOKIE);
  A.writeRemembered(res, rest);
  res.json({ ok: true, remaining: rest.length });
}));
// Cuentas recordadas en este navegador (sin exponer las sesiones)
r.get('/auth/accounts', ah(async (req, res) => {
  const list = A.remembered(req);
  if (req.user && !list.some((x) => x.uid === req.user.id)) list.unshift({ uid: req.user.id });
  const users = list.length ? await db.many('SELECT id, email, name, color FROM users WHERE id = ANY($1)', [list.map((x) => x.uid)]) : [];
  const byId = Object.fromEntries(users.map((u) => [u.id, u]));
  res.json({ accounts: list.filter((x) => byId[x.uid]).map((x) => Object.assign({}, byId[x.uid], { active: !!req.user && req.user.id === x.uid })) });
}));
// Cambiar a otra cuenta recordada
r.post('/auth/switch', ah(async (req, res) => {
  const id = String((req.body || {}).user_id || '');
  const hit = A.remembered(req).find((x) => x.uid === id);
  if (!hit) throw new HttpError(401, 'Esa cuenta ya no tiene la sesión abierta: vuelve a iniciar sesión');
  if (!(await db.one('SELECT 1 FROM users WHERE id=$1', [id]))) throw new HttpError(404, 'La cuenta ya no existe');
  A.setCookie(res, id, req);
  res.json({ ok: true });
}));
// Quitar una cuenta de la lista de este navegador
r.post('/auth/forget', ah(async (req, res) => {
  const id = String((req.body || {}).user_id || '');
  const rest = A.remembered(req).filter((x) => x.uid !== id);
  A.writeRemembered(res, rest);
  if (req.user && req.user.id === id) res.clearCookie(A.COOKIE);
  res.json({ ok: true, remaining: rest.length });
}));
r.get('/auth/status', ah(async (req, res) => {
  const n = (await db.one('SELECT count(*)::int AS n FROM users')).n;
  res.json({ user: req.user || null, needsSetup: n === 0, signup: n === 0 || process.env.ALLOW_SIGNUP === 'true', build: process.env.BLOQUES_BUILD || null });
}));

r.use(A.requireAuth);

r.get('/me', ah(async (req, res) => {
  const u = await db.one('SELECT id, email, name, color, ics_token, prefs FROM users WHERE id=$1', [req.user.id]);
  const workspaces = await db.many('SELECT w.id, w.name, w.icon, w.settings, m.role FROM workspaces w JOIN workspace_members m ON m.workspace_id=w.id WHERE m.user_id=$1 ORDER BY m.joined_at', [req.user.id]);
  res.json({ user: u, workspaces });
}));
r.patch('/me', ah(async (req, res) => {
  const { name, color, password, current_password } = req.body || {};
  const email = req.body && req.body.email != null ? String(req.body.email).trim().toLowerCase() : null;
  const emailChange = email != null && email !== String(req.user.email).toLowerCase();
  if (password || emailChange) {
    // Cambiar contraseña o correo exige la contraseña actual (no vale con tener la sesión abierta)
    if (req.viaToken) throw new HttpError(403, 'No se puede cambiar el correo ni la contraseña con un token de API');
    const u = await db.one('SELECT password_hash FROM users WHERE id=$1', [req.user.id]);
    if (!A.verifyPassword(String(current_password || ''), u.password_hash)) throw new HttpError(400, 'La contraseña actual no es correcta');
  }
  if (emailChange) {
    if (!EMAIL_RE.test(email) || email.length > 254) throw new HttpError(400, 'Email inválido');
    if (await db.one('SELECT 1 FROM users WHERE lower(email)=$1 AND id<>$2', [email, req.user.id])) throw new HttpError(409, 'Ese email ya lo usa otra cuenta');
    await db.q('UPDATE users SET email=$2 WHERE id=$1', [req.user.id, email]);
  }
  if (password) {
    if (password.length < 8) throw new HttpError(400, 'Mínimo 8 caracteres');
    await db.q('UPDATE users SET password_hash=$2 WHERE id=$1', [req.user.id, A.hashPassword(password)]);
  }
  let prefs = null;
  if (req.body && req.body.prefs && typeof req.body.prefs === 'object') {
    const Fonts = require('../../shared/fonts');
    const cur = (await db.one('SELECT prefs FROM users WHERE id=$1', [req.user.id])).prefs || {};
    const p = req.body.prefs; prefs = Object.assign({}, cur);
    if ('font' in p) { if (!Fonts.valid(p.font)) throw new HttpError(400, 'Fuente desconocida'); prefs.font = p.font || null; }
    if ('page_width' in p) { if (!['normal', 'wide', 'full'].includes(p.page_width)) throw new HttpError(400, 'Ancho inválido'); prefs.page_width = p.page_width; }
    if ('text_size' in p) { if (!['s', 'm', 'l', 'xl'].includes(p.text_size)) throw new HttpError(400, 'Tamaño inválido'); prefs.text_size = p.text_size; }
  }
  const u = await db.one('UPDATE users SET name=COALESCE($2,name), color=COALESCE($3,color), prefs=COALESCE($4,prefs) WHERE id=$1 RETURNING id, email, name, color, prefs', [req.user.id, name || null, /^#[0-9a-f]{6}$/i.test(color || '') ? color : null, prefs]);
  res.json({ user: u });
}));

// Tokens de API (para integraciones: n8n, Zapier, Make, web clipper)
r.get('/tokens', ah(async (req, res) => res.json(await db.many('SELECT id, name, prefix, last_used, created_at FROM api_tokens WHERE user_id=$1 ORDER BY created_at DESC', [req.user.id]))));
r.post('/tokens', ah(async (req, res) => {
  if (req.viaToken) throw new HttpError(403, 'Un token no puede crear otros tokens');
  const tok = A.newApiToken();
  const row = await db.one('INSERT INTO api_tokens (user_id, name, token_hash, prefix) VALUES ($1,$2,$3,$4) RETURNING id, name, prefix, created_at', [req.user.id, String((req.body || {}).name || 'Integración').slice(0, 80), sha256(tok), tok.slice(0, 10)]);
  res.json(Object.assign(row, { token: tok }));
}));
r.delete('/tokens/:id', ah(async (req, res) => { await db.q('DELETE FROM api_tokens WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]); res.json({ ok: true }); }));

// Workspaces
r.post('/workspaces', ah(async (req, res) => {
  const ws = await db.tx(async (c) => {
    const w = await c.one('INSERT INTO workspaces (name, icon) VALUES ($1,$2) RETURNING *', [String((req.body || {}).name || 'Nuevo espacio').slice(0, 80), (req.body || {}).icon || 'i:blocks:blue']);
    await c.q("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1,$2,'owner')", [w.id, req.user.id]);
    await seedWorkspace(c, w.id, req.user.id);
    return w;
  });
  res.json(ws);
}));
r.patch('/workspaces/:ws', ah(async (req, res) => {
  await requireMember(req, req.params.ws, ['owner', 'admin']);
  const { name, icon, default_level } = req.body || {};
  const ws = await db.one(`UPDATE workspaces SET name=COALESCE($2,name), icon=COALESCE($3,icon),
    settings = CASE WHEN $4::text IS NULL THEN settings ELSE jsonb_set(settings,'{default_level}',to_jsonb($4::text)) END WHERE id=$1 RETURNING *`,
  [req.params.ws, name || null, icon || null, ['full', 'edit', 'comment', 'view'].includes(default_level) ? default_level : null]);
  res.json(ws);
}));
r.get('/workspaces/:ws/members', ah(async (req, res) => {
  await requireMember(req, req.params.ws);
  res.json(await db.many('SELECT u.id, u.email, u.name, u.color, m.role FROM workspace_members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=$1 ORDER BY u.name', [req.params.ws]));
}));
/** Invitar: si el usuario no existe, se crea con contraseña temporal (se devuelve una vez) */
r.post('/workspaces/:ws/members', ah(async (req, res) => {
  await requireMember(req, req.params.ws, ['owner', 'admin']);
  const { email, name, role = 'member' } = req.body || {};
  if (!['admin', 'member', 'guest'].includes(role)) throw new HttpError(400, 'Rol inválido');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email || '')) throw new HttpError(400, 'Email inválido');
  const out = await db.tx(async (c) => {
    let u = await c.one('SELECT id, email, name FROM users WHERE lower(email)=lower($1)', [email]);
    let tempPassword = null;
    if (!u) {
      tempPassword = rid(6);
      const n = (await c.one('SELECT count(*)::int AS n FROM users')).n;
      u = await c.one('INSERT INTO users (email, name, password_hash, color) VALUES (lower($1),$2,$3,$4) RETURNING id, email, name', [email, name || email.split('@')[0], A.hashPassword(tempPassword), PALETTE[n % PALETTE.length]]);
    }
    await c.q('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT (workspace_id, user_id) DO UPDATE SET role=EXCLUDED.role', [req.params.ws, u.id, role]);
    return { user: u, tempPassword };
  });
  res.json(out);
}));
r.patch('/workspaces/:ws/members/:uid', ah(async (req, res) => {
  await requireMember(req, req.params.ws, ['owner', 'admin']);
  const { role } = req.body || {};
  const email = req.body && req.body.email != null ? String(req.body.email).trim().toLowerCase() : null;
  const t = await db.one('SELECT role FROM workspace_members WHERE workspace_id=$1 AND user_id=$2', [req.params.ws, req.params.uid]);
  if (!t) throw new HttpError(404, 'Miembro no encontrado');
  if (t.role === 'owner') throw new HttpError(400, 'No se puede modificar al propietario desde aquí');
  if (role != null) {
    if (!['admin', 'member', 'guest'].includes(role)) throw new HttpError(400, 'Rol inválido');
    await db.q('UPDATE workspace_members SET role=$3 WHERE workspace_id=$1 AND user_id=$2', [req.params.ws, req.params.uid, role]);
  }
  if (email != null) {
    // Corregir el correo de alguien invitado: solo si esa cuenta no pertenece a otros espacios de trabajo
    if (req.params.uid === req.user.id) throw new HttpError(400, 'Tu propio correo se cambia en Ajustes → Mi cuenta');
    if (!EMAIL_RE.test(email) || email.length > 254) throw new HttpError(400, 'Email inválido');
    const others = await db.one('SELECT count(*)::int AS n FROM workspace_members WHERE user_id=$1 AND workspace_id<>$2', [req.params.uid, req.params.ws]);
    if (others.n > 0) throw new HttpError(403, 'Esta persona también está en otros espacios de trabajo: solo ella puede cambiar su correo (Ajustes → Mi cuenta)');
    if (await db.one('SELECT 1 FROM users WHERE lower(email)=$1 AND id<>$2', [email, req.params.uid])) throw new HttpError(409, 'Ese email ya lo usa otra cuenta');
    await db.q('UPDATE users SET email=$2 WHERE id=$1', [req.params.uid, email]);
  }
  res.json({ ok: true });
}));
r.delete('/workspaces/:ws/members/:uid', ah(async (req, res) => {
  await requireMember(req, req.params.ws, ['owner', 'admin']);
  await db.q("DELETE FROM workspace_members WHERE workspace_id=$1 AND user_id=$2 AND role <> 'owner'", [req.params.ws, req.params.uid]);
  res.json({ ok: true });
}));

// Teamspaces
r.get('/workspaces/:ws/teamspaces', ah(async (req, res) => {
  const role = await requireMember(req, req.params.ws);
  const rows = await db.many(`SELECT t.*, tm.level AS my_level, (SELECT json_agg(json_build_object('id',u.id,'name',u.name,'level',x.level)) FROM teamspace_members x JOIN users u ON u.id=x.user_id WHERE x.teamspace_id=t.id) AS members
    FROM teamspaces t LEFT JOIN teamspace_members tm ON tm.teamspace_id=t.id AND tm.user_id=$2 WHERE t.workspace_id=$1 ORDER BY t.created_at`, [req.params.ws, req.user.id]);
  res.json(rows.filter((t) => ['owner', 'admin'].includes(role) || t.my_level || (t.default_level && role !== 'guest')));
}));
r.post('/workspaces/:ws/teamspaces', ah(async (req, res) => {
  await requireMember(req, req.params.ws, ['owner', 'admin', 'member']);
  const { name, icon, default_level = null } = req.body || {};
  const t = await db.tx(async (c) => {
    const t = await c.one('INSERT INTO teamspaces (workspace_id, name, icon, default_level) VALUES ($1,$2,$3,$4) RETURNING *', [req.params.ws, String(name || 'Equipo').slice(0, 80), icon || 'i:users:gray', ['full', 'edit', 'comment', 'view'].includes(default_level) ? default_level : null]);
    await c.q("INSERT INTO teamspace_members (teamspace_id, user_id, level) VALUES ($1,$2,'full')", [t.id, req.user.id]);
    return t;
  });
  res.json(t);
}));
async function requireTsAdmin(req, tsId) {
  const t = await db.one('SELECT * FROM teamspaces WHERE id=$1', [tsId]);
  if (!t) throw new HttpError(404, 'Teamspace no encontrado');
  const role = await requireMember(req, t.workspace_id);
  const m = await db.one('SELECT level FROM teamspace_members WHERE teamspace_id=$1 AND user_id=$2', [tsId, req.user.id]);
  if (!['owner', 'admin'].includes(role) && !(m && m.level === 'full')) throw new HttpError(403, 'Requiere acceso completo al teamspace');
  return t;
}
r.patch('/teamspaces/:id', ah(async (req, res) => {
  await requireTsAdmin(req, req.params.id);
  const { name, icon, default_level } = req.body || {};
  res.json(await db.one('UPDATE teamspaces SET name=COALESCE($2,name), icon=COALESCE($3,icon), default_level=$4 WHERE id=$1 RETURNING *', [req.params.id, name || null, icon || null, ['full', 'edit', 'comment', 'view'].includes(default_level) ? default_level : null]));
}));
r.put('/teamspaces/:id/members', ah(async (req, res) => {
  const t = await requireTsAdmin(req, req.params.id);
  const { user_id, level } = req.body || {};
  if (!await db.one('SELECT 1 FROM workspace_members WHERE workspace_id=$1 AND user_id=$2', [t.workspace_id, user_id])) throw new HttpError(400, 'El usuario no es miembro del workspace');
  if (!level) await db.q('DELETE FROM teamspace_members WHERE teamspace_id=$1 AND user_id=$2', [t.id, user_id]);
  else if (['full', 'edit', 'comment', 'view'].includes(level)) await db.q('INSERT INTO teamspace_members (teamspace_id, user_id, level) VALUES ($1,$2,$3) ON CONFLICT (teamspace_id,user_id) DO UPDATE SET level=EXCLUDED.level', [t.id, user_id, level]);
  res.json({ ok: true });
}));
r.delete('/teamspaces/:id', ah(async (req, res) => {
  await requireTsAdmin(req, req.params.id);
  await db.q('DELETE FROM teamspaces WHERE id=$1', [req.params.id]);
  res.json({ ok: true });
}));

module.exports = r;
module.exports.seedWorkspace = seedWorkspace;
