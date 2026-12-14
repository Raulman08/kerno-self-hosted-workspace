'use strict';
/*
 * Mapeo puro Kerno ↔ Google Calendar (sin red, sin base de datos).
 *
 * Evento de Kerno (KE):  { title, description, location, start, end }
 *   - con hora: start/end ingenuos 'YYYY-MM-DDTHH:mm' en la zona de Kerno (Europe/Madrid); end puede ser null (= 1 h)
 *   - todo el día: start/end 'YYYY-MM-DD', end INCLUSIVO (último día) y puede ser null (= un solo día)
 * Evento de Google (GE): recurso de la API v3 (start/end con dateTime+timeZone o date; end de «date» EXCLUSIVO).
 */
const TZ = require('./tz');

const DEFAULT_MINUTES = 60;
const TOLERANCE_MS = 2000;
const text = (s) => String(s == null ? '' : s).replace(/\r\n?/g, '\n').trim();

// ───────── Identificadores y anti-eco ─────────
/** Valor de extendedProperties.private.kerno_id (el id de la página de Kerno) */
const kernoIdFor = (pageId) => String(pageId);
/** kerno_id de un evento de Google, o null */
const kernoIdOf = (ge) => (ge && ge.extendedProperties && ge.extendedProperties.private && ge.extendedProperties.private.kerno_id) || null;
/**
 * Id determinista del evento en Google (base32hex: 0-9 a-v, 5-1024 car.) para que crear sea idempotente (un reintento da 409).
 * gen>0 añade sufijo para recrear un evento cuyo id ya se borró (Google no deja reutilizar ids borrados).
 */
const googleIdFor = (pageId, gen = 0) => String(pageId).toLowerCase().replace(/[^0-9a-f]/g, '') + (gen > 0 ? 'g' + gen : '');

// ───────── Kerno → Google ─────────
function kernoToGoogle(ke, opts = {}) {
  const zone = opts.zone || TZ.ZONE;
  const mins = opts.defaultMinutes || DEFAULT_MINUTES;
  if (!ke || !ke.start) throw new RangeError('El evento de Kerno no tiene fecha de inicio');
  const out = { summary: text(ke.title) };
  const desc = text(ke.description), loc = text(ke.location);
  if (desc) out.description = desc;
  if (loc) out.location = loc;
  if (TZ.isAllDay(String(ke.start).trim())) {
    const s = String(ke.start).trim();
    let e = ke.end ? String(ke.end).trim().slice(0, 10) : s;
    if (!TZ.parseNaive(e) || e < s) e = s;
    out.start = { date: s };
    out.end = { date: TZ.addDays(e, 1) };
  } else {
    const s = TZ.toNaive(ke.start, zone);
    if (!s) throw new RangeError('Fecha de inicio inválida: ' + ke.start);
    let e = ke.end && !TZ.isAllDay(String(ke.end).trim()) ? TZ.toNaive(ke.end, zone) : null;
    if (!e || TZ.naiveToUtcMs(e, zone) <= TZ.naiveToUtcMs(s, zone)) e = TZ.addMinutes(s, mins, zone);
    out.start = { dateTime: TZ.toIso(s, zone), timeZone: zone };
    out.end = { dateTime: TZ.toIso(e, zone), timeZone: zone };
  }
  if (opts.kernoId) out.extendedProperties = { private: { kerno_id: kernoIdFor(opts.kernoId) } };
  return out;
}

// ───────── Google → Kerno ─────────
function gTimeToNaive(t, zone) {
  if (!t || !t.dateTime) return null;
  if (TZ.hasOffset(t.dateTime)) return TZ.toNaive(t.dateTime, zone);
  // Sin desplazamiento: se interpreta en t.timeZone (si no es válida, en la zona de Kerno)
  let src = t.timeZone || zone;
  try { TZ.offsetMinutes(0, src); } catch (_) { src = zone; }
  const p = TZ.parseNaive(t.dateTime);
  if (!p || !p.hasTime) return null;
  return TZ.utcMsToNaive(TZ.naiveToUtcMs(t.dateTime, src), zone);
}

const SKIP_TYPES = new Set(['birthday', 'fromGmail', 'workingLocation', 'outOfOffice', 'focusTime']);

/**
 * Normaliza un evento de Google para Kerno.
 * Devuelve { id, etag, updated, kernoId, deleted, skip, skipReason, readonly, recurring, event }
 *  - deleted: status 'cancelled' (event = null)
 *  - readonly: instancia/maestro de serie recurrente (v1: solo lectura, nunca se escribe en Google)
 *  - skip: tipos que Kerno no modela (cumpleaños, ubicación de trabajo…) o sin fechas utilizables
 */
function googleToKerno(ge, opts = {}) {
  const zone = opts.zone || TZ.ZONE;
  const base = { id: ge && ge.id || null, etag: ge && ge.etag || null, updated: ge && ge.updated || null, kernoId: kernoIdOf(ge), deleted: false, skip: false, skipReason: null, readonly: false, recurring: false, event: null };
  if (!ge || !ge.id) return Object.assign(base, { skip: true, skipReason: 'sin_id' });
  if (ge.status === 'cancelled') return Object.assign(base, { deleted: true, recurring: !!ge.recurringEventId });
  base.recurring = !!(ge.recurringEventId || ge.originalStartTime || (ge.recurrence && ge.recurrence.length));
  base.readonly = base.recurring;
  if (ge.eventType && ge.eventType !== 'default' && SKIP_TYPES.has(ge.eventType)) return Object.assign(base, { skip: true, skipReason: 'tipo_' + ge.eventType });
  const s = ge.start || {}, e = ge.end || {};
  let start, end = null;
  if (s.date) {
    start = s.date.slice(0, 10);
    if (e.date) { const last = TZ.addDays(e.date.slice(0, 10), -1); end = last > start ? last : null; }
  } else if (s.dateTime) {
    start = gTimeToNaive(s, zone);
    if (!start) return Object.assign(base, { skip: true, skipReason: 'fecha_invalida' });
    const en = gTimeToNaive(Object.assign({ timeZone: s.timeZone }, e), zone);
    end = en && TZ.naiveToUtcMs(en, zone) > TZ.naiveToUtcMs(start, zone) ? en : null;
  } else return Object.assign(base, { skip: true, skipReason: 'sin_fecha' });
  base.event = { title: text(ge.summary), description: text(ge.description), location: text(ge.location), start, end };
  return base;
}

// ───────── Comparación de contenido (anti-eco / sin cambios) ─────────
/** Forma canónica de un evento de Kerno para comparar (rellena end por defecto, quita segundos y espacios) */
function normalizeEvent(ke, opts = {}) {
  const zone = opts.zone || TZ.ZONE;
  if (!ke || !ke.start) return null;
  const allDay = TZ.isAllDay(String(ke.start).trim());
  const start = allDay ? String(ke.start).trim() : TZ.toNaive(ke.start, zone);
  let end;
  if (allDay) { end = ke.end ? String(ke.end).trim().slice(0, 10) : start; if (end < start) end = start; }
  else {
    end = ke.end && !TZ.isAllDay(String(ke.end).trim()) ? TZ.toNaive(ke.end, zone) : null;
    if (!end || TZ.naiveToUtcMs(end, zone) <= TZ.naiveToUtcMs(start, zone)) end = TZ.addMinutes(start, opts.defaultMinutes || DEFAULT_MINUTES, zone);
  }
  return { title: text(ke.title), description: text(ke.description), location: text(ke.location), start, end, allDay };
}
function contentEqual(a, b, opts) {
  const x = normalizeEvent(a, opts), y = normalizeEvent(b, opts);
  if (!x || !y) return false;
  return x.title === y.title && x.description === y.description && x.location === y.location && x.start === y.start && x.end === y.end && x.allDay === y.allDay;
}
/** Eco: el etag recibido es el que guardamos al escribir nosotros (nadie lo ha tocado después) */
const isEcho = (link, ge) => !!(link && ge && link.etag && ge.etag && link.etag === ge.etag);

// ───────── Conflictos ─────────
const toMs = (v) => { if (v == null || v === '') return NaN; const n = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(v); return n; };
/** Gana el último cambio; con diferencia ≤ tolerancia (empate) gana Google (evita bucles de reenvío). */
function resolveConflict({ googleUpdated, kernoUpdated, toleranceMs = TOLERANCE_MS } = {}) {
  const g = toMs(googleUpdated), k = toMs(kernoUpdated);
  if (Number.isNaN(g) && Number.isNaN(k)) return { winner: 'google', reason: 'sin_fechas' };
  if (Number.isNaN(g)) return { winner: 'kerno', reason: 'sin_fecha_google' };
  if (Number.isNaN(k)) return { winner: 'google', reason: 'sin_fecha_kerno' };
  if (Math.abs(g - k) <= toleranceMs) return { winner: 'google', reason: 'empate' };
  return k > g ? { winner: 'kerno', reason: 'kerno_mas_reciente' } : { winner: 'google', reason: 'google_mas_reciente' };
}

// ───────── Plan de sincronización de un par (enlace, kerno, google) ─────────
/**
 * link:   null | { etag, googleUpdated, kernoUpdatedSynced, deleted }
 * kerno:  null | { id, updatedAt, deletedAt, event }       (null o deletedAt = borrado)
 * google: null | resultado de googleToKerno() (null = no existe)
 * Devuelve { action, reason, winner? }; action ∈ noop | skip | relink | create_google | create_kerno |
 *   update_google | update_kerno | delete_google | delete_kerno
 */
function planSync({ link = null, kerno = null, google = null, toleranceMs = TOLERANCE_MS, zone } = {}) {
  const o = { zone };
  if (google && google.skip) return { action: 'skip', reason: google.skipReason };
  const kernoGone = !kerno || !!kerno.deletedAt;
  const googleGone = !google || google.deleted;
  const later = (a, b) => toMs(a) - toMs(b) > toleranceMs;

  if (!link) {
    if (googleGone) return kernoGone ? { action: 'noop', reason: 'nada' } : { action: 'create_google', reason: 'kerno_nuevo' };
    if (kernoGone) return google.kernoId && !google.readonly ? { action: 'delete_google', reason: 'pagina_borrada' } : { action: 'create_kerno', reason: 'google_nuevo' };
    return { action: 'relink', reason: 'existen_ambos' };
  }
  if (link.deleted) {
    if (googleGone) return { action: 'noop', reason: 'ya_borrado' };
    if (google.readonly) return { action: 'noop', reason: 'solo_lectura' };
    return kernoGone ? { action: 'delete_google', reason: 'reintento_borrado' } : { action: 'noop', reason: 'enlace_borrado' };
  }
  if (kernoGone && googleGone) return { action: 'noop', reason: 'borrado_en_ambos' };
  if (kernoGone) {
    if (google.readonly) return { action: 'noop', reason: 'solo_lectura' };
    const gChanged = !!google.etag && google.etag !== link.etag;
    if (gChanged && kerno && kerno.deletedAt && later(google.updated, kerno.deletedAt)) return { action: 'create_kerno', reason: 'google_editado_tras_borrar' };
    return { action: 'delete_google', reason: 'borrado_en_kerno' };
  }
  const kChanged = later(kerno.updatedAt, link.kernoUpdatedSynced);
  if (googleGone) {
    if (kChanged && (!google || later(kerno.updatedAt, google.updated))) return { action: 'create_google', reason: 'kerno_editado_tras_borrar' };
    return { action: 'delete_kerno', reason: 'borrado_en_google' };
  }
  if (contentEqual(kerno.event, google.event, o)) return { action: 'noop', reason: 'mismo_contenido' };
  const gChanged = !!google.etag && google.etag !== link.etag;
  if (google.readonly) return gChanged ? { action: 'update_kerno', reason: 'google_cambio_solo_lectura' } : { action: 'noop', reason: 'solo_lectura' };
  if (gChanged && !kChanged) return { action: 'update_kerno', reason: 'cambio_en_google' };
  if (kChanged && !gChanged) return { action: 'update_google', reason: 'cambio_en_kerno' };
  if (gChanged && kChanged) {
    const r = resolveConflict({ googleUpdated: google.updated, kernoUpdated: kerno.updatedAt, toleranceMs });
    return { action: r.winner === 'kerno' ? 'update_google' : 'update_kerno', reason: 'conflicto_' + r.reason, winner: r.winner };
  }
  return { action: 'noop', reason: 'sin_cambios' };
}

module.exports = { DEFAULT_MINUTES, TOLERANCE_MS, kernoIdFor, kernoIdOf, googleIdFor, kernoToGoogle, googleToKerno, normalizeEvent, contentEqual, isEcho, resolveConflict, planSync };
