'use strict';
/*
 * Zona horaria de Kerno.
 * Kerno guarda las fechas con hora como cadenas «ingenuas» (YYYY-MM-DDTHH:mm, hora de pared sin zona)
 * y las de todo el día como YYYY-MM-DD. Este módulo fija la zona (KERNO_TZ, por defecto Europe/Madrid)
 * y convierte entre hora de pared ↔ instante real usando solo Intl (sin dependencias).
 * Cambio de hora (DST): una hora inexistente (marzo, 02:30) se desplaza a la siguiente válida (03:30);
 * una hora repetida (octubre, 02:30) se interpreta como la primera (horario de verano).
 */
const ZONE = process.env.KERNO_TZ || 'Europe/Madrid';
const fmtCache = new Map();
function dtf(zone) {
  let f = fmtCache.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    fmtCache.set(zone, f);
  }
  return f;
}
const p2 = (n) => String(n).padStart(2, '0');

/** Desplazamiento (minutos, este = positivo) de la zona en el instante utcMs */
function offsetMinutes(utcMs, zone = ZONE) {
  const o = {};
  for (const x of dtf(zone).formatToParts(new Date(Math.floor(utcMs / 1000) * 1000))) o[x.type] = x.value;
  const asUtc = Date.UTC(+o.year, +o.month - 1, +o.day, +o.hour, +o.minute, +o.second);
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60000);
}

const NAIVE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?$/;
const ZONED_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})$/i;
const isAllDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const hasOffset = (s) => typeof s === 'string' && ZONED_RE.test(s);

function parseNaive(s) {
  const m = NAIVE_RE.exec(String(s || ''));
  if (!m) return null;
  return { y: +m[1], mo: +m[2], d: +m[3], h: m[4] ? +m[4] : 0, mi: m[5] ? +m[5] : 0, s: m[6] ? +m[6] : 0, hasTime: !!m[4] };
}

/** Hora de pared de `zone` → instante UTC (ms) */
function naiveToUtcMs(naive, zone = ZONE) {
  const p = parseNaive(naive);
  if (!p) return NaN;
  const guess = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
  const offA = offsetMinutes(guess - 864e5, zone), offB = offsetMinutes(guess + 864e5, zone);
  const valid = [offA, offB].map((o) => guess - o * 60000).filter((t) => utcMsToNaive(t, zone, true) === utcMsToNaive(guess, 'UTC', true));
  // varias válidas (hora repetida) → la primera; ninguna (hora inexistente) → con el desfase previo al salto
  return valid.length ? Math.min(...valid) : guess - offA * 60000;
}
/** Instante UTC (ms) → hora de pared `YYYY-MM-DDTHH:mm` en `zone` */
function utcMsToNaive(ms, zone = ZONE, withSeconds = false) {
  const d = new Date(ms + offsetMinutes(ms, zone) * 60000);
  const base = `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}T${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`;
  return withSeconds ? base + ':' + p2(d.getUTCSeconds()) : base;
}
const fmtOffset = (min) => (min < 0 ? '-' : '+') + p2(Math.floor(Math.abs(min) / 60)) + ':' + p2(Math.abs(min) % 60);

/** Cadena ingenua con hora → ISO con desplazamiento, p. ej. 2026-07-01T10:00:00+02:00 */
function toIso(naive, zone = ZONE) {
  const p = parseNaive(naive);
  if (!p || !p.hasTime) return null;
  const ms = naiveToUtcMs(naive, zone);
  return utcMsToNaive(ms, zone, true) + fmtOffset(offsetMinutes(ms, zone));
}
/** Cualquier cadena con hora (ingenua, Z o con desplazamiento) → ingenua en `zone` (YYYY-MM-DDTHH:mm). Las de solo fecha se devuelven igual. */
function toNaive(str, zone = ZONE) {
  if (str == null || str === '') return null;
  const s = String(str).trim();
  if (isAllDay(s)) return s;
  const m = ZONED_RE.exec(s);
  if (m) {
    const iso = `${m[1]}T${m[2]}:${m[3] || '00'}${m[4].toUpperCase() === 'Z' ? 'Z' : m[4].length === 5 ? m[4].slice(0, 3) + ':' + m[4].slice(3) : m[4]}`;
    const ms = Date.parse(iso);
    return Number.isNaN(ms) ? null : utcMsToNaive(ms, zone);
  }
  const p = parseNaive(s);
  if (!p) return null;
  return p.hasTime ? `${p.y}-${p2(p.mo)}-${p2(p.d)}T${p2(p.h)}:${p2(p.mi)}`.replace(/^(\d{1,3})-/, (a, y) => y.padStart(4, '0') + '-') : `${String(p.y).padStart(4, '0')}-${p2(p.mo)}-${p2(p.d)}`;
}
/** Instante UTC (ms) de cualquier cadena de Kerno (ingenua → zona de Kerno; con Z/offset → tal cual) */
function toUtcMs(str, zone = ZONE) {
  const s = String(str || '').trim();
  if (hasOffset(s)) return Date.parse(s.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  if (isAllDay(s)) return naiveToUtcMs(s + 'T00:00', zone);
  return naiveToUtcMs(s, zone);
}
/** Formato ICS en UTC: 20260701T080000Z */
function toIcsUtc(str, zone = ZONE) {
  const ms = toUtcMs(str, zone);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}
/** Suma n minutos de tiempo real a una cadena ingenua con hora */
function addMinutes(naive, n, zone = ZONE) { return utcMsToNaive(naiveToUtcMs(naive, zone) + n * 60000, zone); }
/** Suma n días a YYYY-MM-DD (calendario, sin DST) */
function addDays(dateStr, n) {
  const p = parseNaive(dateStr);
  const d = new Date(Date.UTC(p.y, p.mo - 1, p.d + n));
  return `${String(d.getUTCFullYear()).padStart(4, '0')}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
}
const nowNaive = (zone = ZONE) => utcMsToNaive(Date.now(), zone);
const todayStr = (zone = ZONE) => nowNaive(zone).slice(0, 10);

module.exports = { ZONE, offsetMinutes, parseNaive, isAllDay, hasOffset, naiveToUtcMs, utcMsToNaive, toIso, toNaive, toUtcMs, toIcsUtc, addMinutes, addDays, nowNaive, todayStr };
