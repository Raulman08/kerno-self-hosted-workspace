'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const G = require('../server/lib/gcal-map');

const PID = '3f2b8c1e-4a5d-4e6f-8a9b-0c1d2e3f4a5b';

// ───────── Kerno → Google ─────────
test('K→G con hora: dateTime con offset y timeZone Madrid', () => {
  const g = G.kernoToGoogle({ title: 'Dentista', start: '2026-12-14T09:00', end: '2026-12-14T10:30' });
  assert.deepEqual(g.start, { dateTime: '2026-12-14T09:00:00+01:00', timeZone: 'Europe/Madrid' });
  assert.deepEqual(g.end, { dateTime: '2026-12-14T10:30:00+01:00', timeZone: 'Europe/Madrid' });
});
test('K→G con hora en verano usa +02:00', () => assert.equal(G.kernoToGoogle({ title: 'x', start: '2026-07-01T10:00', end: '2026-07-01T11:00' }).start.dateTime, '2026-07-01T10:00:00+02:00'));
test('K→G sin end: duración por defecto de 1 h', () => assert.equal(G.kernoToGoogle({ title: 'x', start: '2026-12-14T09:00' }).end.dateTime, '2026-12-14T10:00:00+01:00'));
test('K→G end igual a start: 1 h', () => assert.equal(G.kernoToGoogle({ title: 'x', start: '2026-12-14T09:00', end: '2026-12-14T09:00' }).end.dateTime, '2026-12-14T10:00:00+01:00'));
test('K→G end anterior a start: 1 h', () => assert.equal(G.kernoToGoogle({ title: 'x', start: '2026-12-14T09:00', end: '2026-12-14T08:00' }).end.dateTime, '2026-12-14T10:00:00+01:00'));
test('K→G duración por defecto configurable', () => assert.equal(G.kernoToGoogle({ title: 'x', start: '2026-12-14T09:00' }, { defaultMinutes: 30 }).end.dateTime, '2026-12-14T09:30:00+01:00'));
test('K→G con hora y end solo-fecha: 1 h', () => assert.equal(G.kernoToGoogle({ title: 'x', start: '2026-12-14T09:00', end: '2026-12-15' }).end.dateTime, '2026-12-14T10:00:00+01:00'));
test('K→G cruza medianoche', () => assert.equal(G.kernoToGoogle({ title: 'x', start: '2026-12-14T23:30' }).end.dateTime, '2026-12-15T00:30:00+01:00'));
test('K→G todo el día de un día: end exclusivo = +1', () => {
  const g = G.kernoToGoogle({ title: 'Festivo', start: '2026-12-25' });
  assert.deepEqual(g.start, { date: '2026-12-25' }); assert.deepEqual(g.end, { date: '2026-12-26' });
});
test('K→G todo el día varios días: end inclusivo → exclusivo', () => assert.deepEqual(G.kernoToGoogle({ title: 'Viaje', start: '2026-12-24', end: '2026-12-27' }).end, { date: '2026-12-28' }));
test('K→G todo el día fin de año', () => assert.deepEqual(G.kernoToGoogle({ title: 'x', start: '2026-12-31' }).end, { date: '2027-01-01' }));
test('K→G todo el día con end anterior: un día', () => assert.deepEqual(G.kernoToGoogle({ title: 'x', start: '2026-12-24', end: '2026-12-20' }).end, { date: '2026-12-25' }));
test('K→G todo el día no lleva dateTime', () => assert.equal(G.kernoToGoogle({ title: 'x', start: '2026-12-25' }).start.dateTime, undefined));
test('K→G título, descripción y lugar', () => {
  const g = G.kernoToGoogle({ title: ' Reunión ', description: 'Orden del día', location: 'Sala 2', start: '2026-12-14T09:00' });
  assert.equal(g.summary, 'Reunión'); assert.equal(g.description, 'Orden del día'); assert.equal(g.location, 'Sala 2');
});
test('K→G omite descripción y lugar vacíos', () => { const g = G.kernoToGoogle({ title: 'x', description: '  ', location: '', start: '2026-12-14T09:00' }); assert.equal('description' in g, false); assert.equal('location' in g, false); });
test('K→G título vacío → summary vacío', () => assert.equal(G.kernoToGoogle({ title: null, start: '2026-12-14' }).summary, ''));
test('K→G sin start lanza', () => assert.throws(() => G.kernoToGoogle({ title: 'x' }), RangeError));
test('K→G start inválido lanza', () => assert.throws(() => G.kernoToGoogle({ title: 'x', start: 'mañana a las 5' }), RangeError));
test('K→G añade kerno_id', () => assert.equal(G.kernoToGoogle({ title: 'x', start: '2026-12-14' }, { kernoId: PID }).extendedProperties.private.kerno_id, PID));
test('K→G sin kernoId no añade extendedProperties', () => assert.equal(G.kernoToGoogle({ title: 'x', start: '2026-12-14' }).extendedProperties, undefined));
test('K→G acepta start con Z (importado de ICS) y lo pasa a Madrid', () => assert.equal(G.kernoToGoogle({ title: 'x', start: '2026-07-01T08:00:00Z' }).start.dateTime, '2026-07-01T10:00:00+02:00'));
test('K→G hora inexistente de marzo → 03:30', () => assert.equal(G.kernoToGoogle({ title: 'x', start: '2026-03-29T02:30' }).start.dateTime, '2026-03-29T03:30:00+02:00'));
test('K→G salto de octubre: end tras la hora repetida', () => assert.equal(G.kernoToGoogle({ title: 'x', start: '2026-10-25T02:30', end: '2026-10-25T03:00' }).end.dateTime, '2026-10-25T03:00:00+01:00'));
test('K→G normaliza saltos de línea', () => assert.equal(G.kernoToGoogle({ title: 'x', description: 'a\r\nb', start: '2026-12-14' }).description, 'a\nb'));

// ───────── Google → Kerno ─────────
const gt = (extra) => Object.assign({ id: 'e1', etag: '"1"', updated: '2026-12-14T10:00:00.000Z', status: 'confirmed', summary: 'Cita', start: { dateTime: '2026-12-14T09:00:00+01:00', timeZone: 'Europe/Madrid' }, end: { dateTime: '2026-12-14T10:00:00+01:00', timeZone: 'Europe/Madrid' } }, extra);

test('G→K con hora', () => { const r = G.googleToKerno(gt()); assert.deepEqual(r.event, { title: 'Cita', description: '', location: '', start: '2026-12-14T09:00', end: '2026-12-14T10:00' }); assert.equal(r.readonly, false); assert.equal(r.deleted, false); });
test('G→K conserva id, etag y updated', () => { const r = G.googleToKerno(gt()); assert.equal(r.id, 'e1'); assert.equal(r.etag, '"1"'); assert.equal(r.updated, '2026-12-14T10:00:00.000Z'); });
test('G→K evento en UTC convertido a Madrid', () => assert.equal(G.googleToKerno(gt({ start: { dateTime: '2026-07-01T08:00:00Z' }, end: { dateTime: '2026-07-01T09:00:00Z' } })).event.start, '2026-07-01T10:00'));
test('G→K evento en Nueva York convertido a Madrid', () => { const r = G.googleToKerno(gt({ start: { dateTime: '2026-07-01T09:00:00-04:00', timeZone: 'America/New_York' }, end: { dateTime: '2026-07-01T10:00:00-04:00', timeZone: 'America/New_York' } })); assert.equal(r.event.start, '2026-07-01T15:00'); assert.equal(r.event.end, '2026-07-01T16:00'); });
test('G→K dateTime sin offset usa su timeZone', () => assert.equal(G.googleToKerno(gt({ start: { dateTime: '2026-07-01T09:00:00', timeZone: 'America/New_York' }, end: { dateTime: '2026-07-01T10:00:00', timeZone: 'America/New_York' } })).event.start, '2026-07-01T15:00'));
test('G→K dateTime sin offset ni zona usa la de Kerno', () => assert.equal(G.googleToKerno(gt({ start: { dateTime: '2026-07-01T09:00:00' }, end: { dateTime: '2026-07-01T10:00:00' } })).event.start, '2026-07-01T09:00'));
test('G→K zona inválida cae a la de Kerno', () => assert.equal(G.googleToKerno(gt({ start: { dateTime: '2026-07-01T09:00:00', timeZone: 'Marte/Olimpo' }, end: { dateTime: '2026-07-01T10:00:00', timeZone: 'Marte/Olimpo' } })).event.start, '2026-07-01T09:00'));
test('G→K end sin timeZone hereda la del start', () => assert.equal(G.googleToKerno(gt({ start: { dateTime: '2026-07-01T09:00:00', timeZone: 'America/New_York' }, end: { dateTime: '2026-07-01T10:00:00' } })).event.end, '2026-07-01T16:00'));
test('G→K end igual a start → end null', () => assert.equal(G.googleToKerno(gt({ end: { dateTime: '2026-12-14T09:00:00+01:00' } })).event.end, null));
test('G→K todo el día de un día → end null', () => { const r = G.googleToKerno(gt({ start: { date: '2026-12-25' }, end: { date: '2026-12-26' } })); assert.equal(r.event.start, '2026-12-25'); assert.equal(r.event.end, null); });
test('G→K todo el día varios días: end exclusivo → inclusivo', () => assert.equal(G.googleToKerno(gt({ start: { date: '2026-12-24' }, end: { date: '2026-12-28' } })).event.end, '2026-12-27'));
test('G→K todo el día sin end', () => assert.equal(G.googleToKerno(gt({ start: { date: '2026-12-24' }, end: undefined })).event.end, null));
test('G→K todo el día cruzando año', () => assert.equal(G.googleToKerno(gt({ start: { date: '2026-12-30' }, end: { date: '2027-01-03' } })).event.end, '2027-01-02'));
test('G→K cancelado → deleted sin evento', () => { const r = G.googleToKerno({ id: 'e1', status: 'cancelled' }); assert.equal(r.deleted, true); assert.equal(r.event, null); assert.equal(r.skip, false); });
test('G→K cancelado conserva kerno_id si viene', () => assert.equal(G.googleToKerno({ id: 'e1', status: 'cancelled', extendedProperties: { private: { kerno_id: PID } } }).kernoId, PID));
test('G→K instancia recurrente es de solo lectura', () => { const r = G.googleToKerno(gt({ recurringEventId: 'serie1', originalStartTime: { dateTime: '2026-12-14T09:00:00+01:00' } })); assert.equal(r.readonly, true); assert.equal(r.recurring, true); assert.ok(r.event); });
test('G→K solo originalStartTime también cuenta como recurrente', () => assert.equal(G.googleToKerno(gt({ originalStartTime: { date: '2026-12-14' } })).readonly, true));
test('G→K maestro con recurrence es solo lectura', () => assert.equal(G.googleToKerno(gt({ recurrence: ['RRULE:FREQ=WEEKLY'] })).readonly, true));
test('G→K instancia cancelada de serie', () => { const r = G.googleToKerno({ id: 'e1_20261214', status: 'cancelled', recurringEventId: 'e1' }); assert.equal(r.deleted, true); assert.equal(r.recurring, true); });
test('G→K evento simple no es recurrente', () => { const r = G.googleToKerno(gt()); assert.equal(r.recurring, false); assert.equal(r.readonly, false); });
test('G→K descripción y lugar', () => { const r = G.googleToKerno(gt({ description: 'Notas\r\nlínea 2', location: 'Calle Mayor 1' })); assert.equal(r.event.description, 'Notas\nlínea 2'); assert.equal(r.event.location, 'Calle Mayor 1'); });
test('G→K sin summary → título vacío', () => assert.equal(G.googleToKerno(gt({ summary: undefined })).event.title, ''));
test('G→K cumpleaños se salta', () => { const r = G.googleToKerno(gt({ eventType: 'birthday' })); assert.equal(r.skip, true); assert.equal(r.skipReason, 'tipo_birthday'); });
test('G→K workingLocation se salta', () => assert.equal(G.googleToKerno(gt({ eventType: 'workingLocation' })).skip, true));
test('G→K eventType default se importa', () => assert.equal(G.googleToKerno(gt({ eventType: 'default' })).skip, false));
test('G→K sin fechas se salta', () => assert.equal(G.googleToKerno({ id: 'x', status: 'confirmed' }).skipReason, 'sin_fecha'));
test('G→K sin id se salta', () => assert.equal(G.googleToKerno({ status: 'confirmed' }).skip, true));
test('G→K null se salta', () => assert.equal(G.googleToKerno(null).skip, true));
test('G→K lee kerno_id', () => assert.equal(G.googleToKerno(gt({ extendedProperties: { private: { kerno_id: PID } } })).kernoId, PID));
test('G→K sin kerno_id → null', () => assert.equal(G.googleToKerno(gt()).kernoId, null));

// ───────── Ida y vuelta ─────────
test('ida y vuelta con hora', () => { const ke = { title: 'A', description: 'd', location: 'l', start: '2026-12-14T09:00', end: '2026-12-14T10:30' }; assert.deepEqual(G.googleToKerno(Object.assign({ id: 'x' }, G.kernoToGoogle(ke))).event, ke); });
test('ida y vuelta todo el día varios días', () => { const ke = { title: 'A', description: '', location: '', start: '2026-12-24', end: '2026-12-27' }; assert.deepEqual(G.googleToKerno(Object.assign({ id: 'x' }, G.kernoToGoogle(ke))).event, ke); });
test('ida y vuelta de un día', () => { const ke = { title: 'A', description: '', location: '', start: '2026-12-25', end: null }; assert.deepEqual(G.googleToKerno(Object.assign({ id: 'x' }, G.kernoToGoogle(ke))).event, { ...ke, end: null }); });
test('ida y vuelta sin end: el contenido normalizado coincide', () => { const ke = { title: 'A', start: '2026-12-14T09:00' }; const back = G.googleToKerno(Object.assign({ id: 'x' }, G.kernoToGoogle(ke))).event; assert.equal(G.contentEqual(ke, back), true); });
test('ida y vuelta en la semana del cambio de hora', () => { for (const s of ['2026-03-28T10:00', '2026-03-29T03:00', '2026-10-25T01:30', '2026-10-25T03:30']) { const back = G.googleToKerno(Object.assign({ id: 'x' }, G.kernoToGoogle({ title: 't', start: s }))).event; assert.equal(back.start, s); } });

// ───────── Contenido, eco ─────────
test('contentEqual: iguales', () => assert.equal(G.contentEqual({ title: 'a', start: '2026-12-14T09:00', end: '2026-12-14T10:00' }, { title: 'a', start: '2026-12-14T09:00', end: '2026-12-14T10:00' }), true));
test('contentEqual: end null equivale a +1 h', () => assert.equal(G.contentEqual({ title: 'a', start: '2026-12-14T09:00' }, { title: 'a', start: '2026-12-14T09:00', end: '2026-12-14T10:00' }), true));
test('contentEqual: todo el día end null equivale a end=start', () => assert.equal(G.contentEqual({ title: 'a', start: '2026-12-25' }, { title: 'a', start: '2026-12-25', end: '2026-12-25' }), true));
test('contentEqual: ignora espacios y saltos CRLF', () => assert.equal(G.contentEqual({ title: ' a ', description: 'x\r\ny', start: '2026-12-25' }, { title: 'a', description: 'x\ny', start: '2026-12-25' }), true));
test('contentEqual: distinto título', () => assert.equal(G.contentEqual({ title: 'a', start: '2026-12-25' }, { title: 'b', start: '2026-12-25' }), false));
test('contentEqual: distinta hora', () => assert.equal(G.contentEqual({ title: 'a', start: '2026-12-14T09:00' }, { title: 'a', start: '2026-12-14T09:30' }), false));
test('contentEqual: con hora ≠ todo el día', () => assert.equal(G.contentEqual({ title: 'a', start: '2026-12-14T00:00' }, { title: 'a', start: '2026-12-14' }), false));
test('contentEqual: hora con Z equivale a la ingenua de Madrid', () => assert.equal(G.contentEqual({ title: 'a', start: '2026-07-01T08:00:00Z' }, { title: 'a', start: '2026-07-01T10:00' }), true));
test('contentEqual: segundos ignorados', () => assert.equal(G.contentEqual({ title: 'a', start: '2026-12-14T09:00:00' }, { title: 'a', start: '2026-12-14T09:00' }), true));
test('contentEqual: distinto lugar', () => assert.equal(G.contentEqual({ title: 'a', location: 'x', start: '2026-12-25' }, { title: 'a', location: 'y', start: '2026-12-25' }), false));
test('contentEqual: null → false', () => assert.equal(G.contentEqual(null, { start: '2026-12-25' }), false));
test('isEcho por etag', () => { assert.equal(G.isEcho({ etag: '"5"' }, { etag: '"5"' }), true); assert.equal(G.isEcho({ etag: '"5"' }, { etag: '"6"' }), false); });
test('isEcho sin etag guardado → false', () => { assert.equal(G.isEcho({ etag: null }, { etag: '"6"' }), false); assert.equal(G.isEcho(null, { etag: '"6"' }), false); });

// ───────── Identificadores ─────────
test('kernoIdFor devuelve texto', () => assert.equal(G.kernoIdFor(PID), PID));
test('googleIdFor: hex sin guiones, válido base32hex', () => { const id = G.googleIdFor(PID); assert.equal(id, '3f2b8c1e4a5d4e6f8a9b0c1d2e3f4a5b'); assert.match(id, /^[0-9a-v]{5,1024}$/); });
test('googleIdFor con generación distinta', () => { assert.notEqual(G.googleIdFor(PID, 1), G.googleIdFor(PID)); assert.match(G.googleIdFor(PID, 2), /^[0-9a-v]+$/); });

// ───────── Conflictos ─────────
test('conflicto: gana Kerno si es más reciente', () => assert.equal(G.resolveConflict({ googleUpdated: '2026-12-14T10:00:00Z', kernoUpdated: '2026-12-14T10:05:00Z' }).winner, 'kerno'));
test('conflicto: gana Google si es más reciente', () => assert.equal(G.resolveConflict({ googleUpdated: '2026-12-14T10:05:00Z', kernoUpdated: '2026-12-14T10:00:00Z' }).winner, 'google'));
test('conflicto: empate dentro de la tolerancia → Google', () => { const r = G.resolveConflict({ googleUpdated: '2026-12-14T10:00:00.000Z', kernoUpdated: '2026-12-14T10:00:01.500Z' }); assert.equal(r.winner, 'google'); assert.equal(r.reason, 'empate'); });
test('conflicto: justo fuera de la tolerancia gana Kerno', () => assert.equal(G.resolveConflict({ googleUpdated: '2026-12-14T10:00:00.000Z', kernoUpdated: '2026-12-14T10:00:02.500Z' }).winner, 'kerno'));
test('conflicto: tolerancia personalizada', () => assert.equal(G.resolveConflict({ googleUpdated: '2026-12-14T10:00:00Z', kernoUpdated: '2026-12-14T10:00:30Z', toleranceMs: 60000 }).winner, 'google'));
test('conflicto: acepta Date y números', () => assert.equal(G.resolveConflict({ googleUpdated: new Date('2026-12-14T10:00:00Z'), kernoUpdated: Date.parse('2026-12-14T11:00:00Z') }).winner, 'kerno'));
test('conflicto: sin fecha de Google gana Kerno', () => assert.equal(G.resolveConflict({ googleUpdated: null, kernoUpdated: '2026-12-14T10:00:00Z' }).winner, 'kerno'));
test('conflicto: sin fecha de Kerno gana Google', () => assert.equal(G.resolveConflict({ googleUpdated: '2026-12-14T10:00:00Z', kernoUpdated: undefined }).winner, 'google'));
test('conflicto: sin ninguna fecha gana Google', () => assert.equal(G.resolveConflict({}).winner, 'google'));
test('conflicto: zonas distintas en el timestamp', () => assert.equal(G.resolveConflict({ googleUpdated: '2026-12-14T11:00:00+01:00', kernoUpdated: '2026-12-14T10:30:00Z' }).winner, 'kerno'));

// ───────── Plan de sincronización ─────────
const ev = (o) => Object.assign({ title: 'A', start: '2026-12-14T09:00', end: '2026-12-14T10:00' }, o);
const link = (o) => Object.assign({ etag: '"1"', googleUpdated: '2026-12-14T10:00:00Z', kernoUpdatedSynced: '2026-12-14T10:00:00Z', deleted: false }, o);
const kern = (o) => Object.assign({ id: PID, updatedAt: '2026-12-14T10:00:00Z', deletedAt: null, event: ev() }, o);
const goog = (o) => Object.assign({ id: 'e1', etag: '"1"', updated: '2026-12-14T10:00:00Z', deleted: false, skip: false, readonly: false, kernoId: PID, event: ev() }, o);
const act = (x) => G.planSync(x).action;

test('plan: sin cambios → noop', () => assert.equal(act({ link: link(), kerno: kern(), google: goog() }), 'noop'));
test('plan: eco (etag igual, contenido igual) → noop', () => assert.equal(G.planSync({ link: link(), kerno: kern({ updatedAt: '2026-12-14T10:00:01Z' }), google: goog() }).reason, 'mismo_contenido'));
test('plan: solo cambia Google → update_kerno', () => assert.equal(act({ link: link(), kerno: kern(), google: goog({ etag: '"2"', updated: '2026-12-14T11:00:00Z', event: ev({ title: 'B' }) }) }), 'update_kerno'));
test('plan: solo cambia Kerno → update_google', () => assert.equal(act({ link: link(), kerno: kern({ updatedAt: '2026-12-14T11:00:00Z', event: ev({ title: 'B' }) }), google: goog() }), 'update_google'));
test('plan: conflicto gana Kerno', () => assert.equal(act({ link: link(), kerno: kern({ updatedAt: '2026-12-14T12:00:00Z', event: ev({ title: 'K' }) }), google: goog({ etag: '"2"', updated: '2026-12-14T11:00:00Z', event: ev({ title: 'G' }) }) }), 'update_google'));
test('plan: conflicto gana Google', () => assert.equal(act({ link: link(), kerno: kern({ updatedAt: '2026-12-14T11:00:00Z', event: ev({ title: 'K' }) }), google: goog({ etag: '"2"', updated: '2026-12-14T12:00:00Z', event: ev({ title: 'G' }) }) }), 'update_kerno'));
test('plan: borrado en Google → delete_kerno', () => assert.equal(act({ link: link(), kerno: kern(), google: goog({ deleted: true, event: null }) }), 'delete_kerno'));
test('plan: borrado en Google pero Kerno editado después → recrear en Google', () => assert.equal(act({ link: link(), kerno: kern({ updatedAt: '2026-12-14T12:00:00Z' }), google: goog({ deleted: true, event: null, updated: '2026-12-14T11:00:00Z' }) }), 'create_google'));
test('plan: evento desaparecido de Google (404) sin editar → delete_kerno', () => assert.equal(act({ link: link(), kerno: kern(), google: null }), 'delete_kerno'));
test('plan: borrado en Kerno → delete_google', () => assert.equal(act({ link: link(), kerno: kern({ deletedAt: '2026-12-14T11:00:00Z' }), google: goog() }), 'delete_google'));
test('plan: página borrada de la BD → delete_google', () => assert.equal(act({ link: link(), kerno: null, google: goog() }), 'delete_google'));
test('plan: borrado en Kerno pero Google editado después → create_kerno', () => assert.equal(act({ link: link(), kerno: kern({ deletedAt: '2026-12-14T11:00:00Z' }), google: goog({ etag: '"2"', updated: '2026-12-14T12:00:00Z' }) }), 'create_kerno'));
test('plan: borrado en ambos → noop', () => assert.equal(act({ link: link(), kerno: null, google: goog({ deleted: true, event: null }) }), 'noop'));
test('plan: enlace ya marcado borrado y Google cancelado → noop', () => assert.equal(act({ link: link({ deleted: true }), kerno: null, google: goog({ deleted: true, event: null }) }), 'noop'));
test('plan: sin enlace, solo Kerno → create_google', () => assert.equal(act({ link: null, kerno: kern(), google: null }), 'create_google'));
test('plan: sin enlace, solo Google sin kerno_id → create_kerno', () => assert.equal(act({ link: null, kerno: null, google: goog({ kernoId: null }) }), 'create_kerno'));
test('plan: sin enlace, Google con kerno_id y página borrada → delete_google', () => assert.equal(act({ link: null, kerno: null, google: goog() }), 'delete_google'));
test('plan: sin enlace, existen ambos → relink', () => assert.equal(act({ link: null, kerno: kern(), google: goog() }), 'relink'));
test('plan: sin enlace, Google cancelado nunca visto → noop', () => assert.equal(act({ link: null, kerno: null, google: goog({ deleted: true, event: null }) }), 'noop'));
test('plan: instancia recurrente cambiada en Google → update_kerno', () => assert.equal(act({ link: link(), kerno: kern(), google: goog({ readonly: true, etag: '"2"', event: ev({ title: 'B' }) }) }), 'update_kerno'));
test('plan: instancia recurrente editada en Kerno no se escribe en Google', () => assert.equal(act({ link: link(), kerno: kern({ updatedAt: '2026-12-14T12:00:00Z', event: ev({ title: 'K' }) }), google: goog({ readonly: true }) }), 'noop'));
test('plan: borrar en Kerno una instancia recurrente no toca Google', () => assert.equal(act({ link: link(), kerno: kern({ deletedAt: '2026-12-14T11:00:00Z' }), google: goog({ readonly: true }) }), 'noop'));
test('plan: tipos ignorados → skip', () => assert.equal(act({ link: null, kerno: null, google: { skip: true, skipReason: 'tipo_birthday' } }), 'skip'));
test('plan: contenido distinto sin cambios detectados → noop', () => assert.equal(act({ link: link(), kerno: kern({ event: ev({ title: 'X' }) }), google: goog() }), 'noop'));
test('plan: cambio en Kerno dentro de tolerancia no cuenta', () => assert.equal(act({ link: link(), kerno: kern({ updatedAt: '2026-12-14T10:00:01Z', event: ev({ title: 'X' }) }), google: goog() }), 'noop'));
