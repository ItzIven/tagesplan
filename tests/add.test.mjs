import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../web/js/core.js';
import * as P from '../web/js/plus.js';
const T = '2026-12-30';
const row = (id, data, google) => ({ id, data, google: google || null, deleted: false });
const ical = (id, g, data = {}) => row(id, data, { calendarId: '/a/', calendarName: 'X', title: 'T', description: '', endDate: null, allDay: false, start: '10:00', end: '11:00', ...g });

test('add_entry: gültige Eingaben', () => {
  assert.deepEqual(C.newEntryData({ kind: 'termin', title: ' KaWa:  Notar ', date: T, start: '11:00' }), { kind: 'block', title: 'KaWa: Notar', cat: 'kawa', date: T, allDay: false, start: '11:00', end: '12:00' });
  assert.equal(C.newEntryData({ kind: 'termin', title: 'x', date: T, start: '23:30' }).end, '00:30');
  assert.deepEqual(C.newEntryData({ kind: 'aufgabe', title: 'Mail', date: T, category: 'kawa' }), { kind: 'task', title: 'Mail', cat: 'kawa', date: T, allDay: false });
  assert.equal(C.newEntryData({ kind: 'termin', title: 'Reise', date: T, all_day: true }).allDay, true);
});
test('add_entry: Unklares wird abgelehnt', () => {
  for (const x of [{ title: ' ' }, { date: '2026-02-30' }, { start: '25:00' }, { start: '24:00' }, { start: '9:00' }, { start: null }, { start: '10:00', end: '10:00' }, { all_day: true, start: '10:00' }, { kind: 'aufgabe', start: '10:00', end: '11:00' }])
    assert.throws(() => C.newEntryData({ kind: 'termin', title: 'a', date: T, start: '10:00', ...x }), JSON.stringify(x));
});
test('add_entry: ähnliche Einträge zur selben Zeit', () => {
  const rows = [ical('g', { title: 'Notartermin Musterstraße 1', date: T, start: '11:00', end: '12:00' }), row('t', { kind: 'task', title: 'Miete prüfen', date: T })];
  const f = (o) => C.findSimilar(rows, C.newEntryData({ kind: 'termin', date: T, ...o }))?.id;
  assert.equal(f({ title: 'KaWa: Notartermin Musterstraße', start: '11:00' }), 'g');
  assert.equal(f({ title: 'KaWa: Notartermin Musterstraße', start: '14:00' }), undefined);
  assert.equal(f({ title: 'Zahnarzt', start: '11:00' }), undefined);
  assert.equal(f({ kind: 'aufgabe', title: 'Miete prüfen' }), 't');
});
test('refRowId ist stabil und eindeutig', async () => {
  assert.equal(await C.refRowId('m1'), await C.refRowId('m1'));
  assert.notEqual(await C.refRowId('m1'), await C.refRowId('m2'));
});
test('Countdown', () => {
  const eff = (rows) => C.effectiveAll(rows);
  const cd = (rows) => P.countdowns(eff(rows), T, { state: 'MV' }).map((x) => [x.o.title, x.days, x.o.date]);
  assert.deepEqual(cd([ical('a', { title: 'Ski', date: '2027-01-24', endDate: '2027-01-30', allDay: true }, { pin: true }), ical('b', { title: 'ohne', date: '2027-01-02' }), row('c', { kind: 'block', title: 'Alt', date: '2026-12-01', allDay: true, pin: true })]), [['Ski', 25, '2027-01-24']]);
  assert.deepEqual(cd([ical('a', { title: 'läuft', date: '2026-12-28', endDate: '2027-01-02', allDay: true }, { pin: true })]), [['läuft', 0, '2026-12-28']]);
  const serie = { kind: 'block', title: 'Geb', date: '2020-01-05', allDay: true, pin: true, repeat: { freq: 'yearly', interval: 1 } };
  assert.deepEqual(cd([row('s', serie)]), [['Geb', 6, '2027-01-05']]);
  assert.deepEqual(cd([row('s', { ...serie, exceptions: { '2027-01-05': { date: '2027-01-08' } } })]), [['Geb', 9, '2027-01-08']]);
  assert.deepEqual(cd([row('s', { ...serie, exceptions: { '2027-01-05': { deleted: true } } })]), [['Geb', 371, '2028-01-05']]);
  assert.deepEqual(cd([row('t', { kind: 'task', title: 'fertig', date: '2027-01-05', done: true, pin: true })]), []);
});
test('Überschneidungen: Vergangenes fällt weg, Wiederholtes zählt einmal', () => {
  const rows = [];
  for (const d of [T, '2027-01-06']) rows.push(ical('a' + d, { title: 'A', date: d, start: '10:00', end: '12:00' }), ical('b' + d, { title: 'B', date: d, start: '11:00', end: '13:00' }));
  const effs = C.effectiveAll(rows);
  const early = P.conflicts(effs, T, 600, {}), late = P.conflicts(effs, T, 800, {});
  assert.deepEqual([early.length, early[0].date, early[0].from, early[0].to, early[0].more], [1, T, 660, 720, 1]);
  assert.deepEqual([late.length, late[0].date, late[0].more], [1, '2027-01-06', 0]);
});
