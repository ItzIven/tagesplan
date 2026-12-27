// Tests für web/js/core.js – ausführen mit: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../web/js/core.js';

test('Ostern (Gauß)', () => {
  const known = { 2008: '2008-03-23', 2019: '2019-04-21', 2024: '2024-03-31', 2025: '2025-04-20', 2026: '2026-04-05', 2027: '2027-03-28', 2038: '2038-04-25', 1981: '1981-04-19', 1954: '1954-04-18' };
  for (const [y, d] of Object.entries(known)) assert.equal(C.easterSunday(+y), d, y);
});

test('Feiertage MV 2026', () => {
  const free = C.holidaysOfYear(2026).filter((h) => h.states.includes('MV')).map((h) => h.date + ' ' + h.name);
  assert.deepEqual(free, [
    '2026-01-01 Neujahr', '2026-03-08 Internationaler Frauentag', '2026-04-03 Karfreitag', '2026-04-06 Ostermontag',
    '2026-05-01 Tag der Arbeit', '2026-05-14 Christi Himmelfahrt', '2026-05-25 Pfingstmontag',
    '2026-10-03 Tag der Deutschen Einheit', '2026-10-31 Reformationstag', '2026-12-25 1. Weihnachtstag', '2026-12-26 2. Weihnachtstag']);
  assert.equal(C.holidaysOn('2026-06-04')[0].kind, 'other'); // Fronleichnam
  assert.equal(C.holidaysOn('2026-12-24')[0].kind, 'none');
  assert.equal(C.holidaysOn('2026-11-18')[0].name, 'Buß- und Bettag');
  assert.equal(C.holidaysOn('2026-03-08')[0].kind, 'free');
});

test('Zeitzone Berlin inkl. Umstellung', () => {
  assert.equal(C.berlinISO('2026-03-29', '01:30'), '2026-03-29T01:30:00+01:00');
  assert.equal(C.berlinISO('2026-03-29', '03:30'), '2026-03-29T03:30:00+02:00');
  assert.equal(C.berlinISO('2026-10-25', '12:00'), '2026-10-25T12:00:00+01:00');
  assert.deepEqual(C.isoToBerlin('2026-07-01T06:00:00Z'), { date: '2026-07-01', time: '08:00', minutes: 480 });
  assert.deepEqual(C.isoToBerlin('2026-12-31T23:30:00Z'), { date: '2027-01-01', time: '00:30', minutes: 30 });
});

const row = (id, data, extra = {}) => ({ id, data, google: null, deleted: false, ...extra });

test('Wiederholungen', () => {
  const rows = [
    row('a', { kind: 'block', title: 'Arbeit', cat: 'arbeit', date: '2026-12-01', start: '06:45', end: '15:30', repeat: { freq: 'weekly', weekdays: [1, 2, 3, 4, 5], skipHolidays: true, until: '2026-12-31' } }),
    row('m', { kind: 'task', title: 'Miete', cat: 'privat', date: '2026-01-31', repeat: { freq: 'monthly' } }),
    row('y', { kind: 'block', title: 'Geburtstag', cat: 'privat', date: '2024-02-29', allDay: true, repeat: { freq: 'yearly' } }),
  ];
  const d = (s) => C.buildDay(rows, s);
  assert.equal(d('2026-12-15').blocks.length, 1);
  assert.equal(d('2026-12-19').blocks.length, 0); // Samstag
  assert.equal(d('2026-12-25').blocks.length, 0); // Feiertag ausgesetzt
  assert.equal(d('2027-01-04').blocks.length, 0); // nach Enddatum
  assert.equal(d('2026-03-31').looseTasks.length, 1);
  assert.equal(d('2026-02-28').looseTasks.length, 0); // kein 31.
  assert.equal(d('2028-02-29').allDayBlocks.length, 1);
  assert.equal(d('2027-02-28').allDayBlocks.length, 0);
});

test('Ausnahmen: nur dieser Termin, verschoben, gelöscht', () => {
  const rows = [row('a', { kind: 'block', title: 'Sport', cat: 'privat', date: '2026-12-01', start: '18:00', end: '19:00', repeat: { freq: 'daily' },
    exceptions: { '2026-12-10': { deleted: true }, '2026-12-11': { date: '2026-12-12', start: '10:00', end: '11:00' }, '2026-12-13': { title: 'Laufen' } } })];
  assert.equal(C.buildDay(rows, '2026-12-10').blocks.length, 0);
  assert.equal(C.buildDay(rows, '2026-12-11').blocks.length, 0);
  const d12 = C.buildDay(rows, '2026-12-12').blocks.map((b) => b.start).sort();
  assert.deepEqual(d12, ['10:00', '18:00']);
  assert.equal(C.buildDay(rows, '2026-12-13').blocks[0].title, 'Laufen');
});

test('Aufgaben in Blöcken', () => {
  const rows = [
    row('w', { kind: 'block', title: 'Arbeit', cat: 'arbeit', date: '2026-12-15', start: '06:45', end: '15:30' }),
    row('w2', { kind: 'block', title: 'Meeting', cat: 'arbeit', date: '2026-12-15', start: '10:00', end: '11:00' }),
    row('s', { kind: 'block', title: 'Sport', cat: 'privat', date: '2026-12-15', start: '17:00', end: '18:00' }),
    row('t1', { kind: 'task', title: 'Mails', cat: 'arbeit', date: '2026-12-15' }),
    row('t2', { kind: 'task', title: 'Folien', cat: 'arbeit', date: '2026-12-15', start: '10:30' }),
    row('t3', { kind: 'task', title: 'Einkaufen', cat: 'privat', date: '2026-12-15', start: '20:00' }),
    row('t4', { kind: 'task', title: 'Wäsche', cat: 'privat', date: '2026-12-15' }),
  ];
  const d = C.buildDay(rows, '2026-12-15');
  const by = Object.fromEntries(d.blocks.map((b) => [b.id, b.tasks.map((t) => t.id)]));
  assert.deepEqual(by, { w: ['t1'], w2: ['t2'], s: ['t4'] });
  assert.deepEqual(d.looseTasks.map((t) => t.id), ['t3']);
  assert.equal(d.overlaps.length, 1);
  assert.ok(d.blocks.find((b) => b.id === 'w').overlap);
  const f = C.buildDay(rows, '2026-12-15', { filter: 'privat' });
  assert.deepEqual(f.blocks.map((b) => b.id), ['s']);
});

test('Über Mitternacht und mehrtägig', () => {
  const rows = [row('n', { kind: 'block', title: 'Nachtschicht', cat: 'arbeit', date: '2026-12-15', start: '22:00', end: '06:00' })];
  assert.equal(C.buildDay(rows, '2026-12-15').blocks[0].endMin, 1440);
  assert.equal(C.buildDay(rows, '2026-12-16').blocks[0].endMin, 360);
  const g = { id: 'g', data: {}, deleted: false, google: C.googleEventToObj({ id: 'e', summary: 'Urlaub', start: { date: '2026-12-20' }, end: { date: '2026-12-23' } }, 'c') };
  assert.equal(g.google.endDate, '2026-12-22');
  assert.equal(C.buildDay([g], '2026-12-22').allDayBlocks.length, 1);
  assert.equal(C.buildDay([g], '2026-12-23').allDayBlocks.length, 0);
  const t = { id: 'g2', data: {}, deleted: false, google: C.googleEventToObj({ id: 'e2', summary: 'Party', start: { dateTime: '2026-12-31T21:00:00+01:00' }, end: { dateTime: '2027-01-01T02:00:00+01:00' } }, 'c') };
  assert.equal(C.buildDay([t], '2027-01-01').blocks[0].endMin, 120);
  const m = C.googleEventToObj({ id: 'e3', summary: 'Abend', start: { dateTime: '2026-07-01T20:00:00+02:00' }, end: { dateTime: '2026-07-02T00:00:00+02:00' } }, 'c');
  assert.equal(m.end, '24:00'); assert.equal(m.endDate, null);
});

test('Abhaken', () => {
  const r = row('t', { kind: 'task', title: 'X', cat: 'privat', date: '2026-12-01', repeat: { freq: 'daily' } });
  r.data = C.applyDone(r, 't', '2026-12-05', true);
  assert.equal(C.buildDay([r], '2026-12-05').looseTasks[0].done, true);
  assert.equal(C.buildDay([r], '2026-12-06').looseTasks[0].done, false);
  const s = row('s', { kind: 'task', title: 'Y', cat: 'privat', date: '2026-12-01' });
  s.data = C.applyDone(s, 's', '2026-12-01', true);
  assert.equal(s.data.done, true);
});

test('Kategorie raten und Doppelte', () => {
  assert.equal(C.guessCategory('Termin beim Notar'), 'arbeit');
  assert.equal(C.guessCategory('Team-Meeting'), 'arbeit');
  assert.equal(C.guessCategory('Abendessen mit Anna'), 'privat');
  assert.equal(C.guessCategory('Bankett'), 'privat');
  assert.equal(C.guessCategory('Termin bei der Bank'), 'arbeit');
  assert.equal(C.guessCategory('Teammeeting'), 'arbeit');
  assert.equal(C.guessCategory('Homeoffice'), 'arbeit');
  const own = [row('o', { kind: 'block', title: 'Zahnarzt', cat: 'privat', date: '2026-12-16', start: '09:00', end: '10:00' })];
  const g = (s, e, t = 'Zahnarzt Dr. Müller') => ({ title: t, date: '2026-12-16', start: s, end: e, allDay: false });
  assert.equal(C.detectDuplicate(g('09:00', '10:00'), own).match, 'same');
  const o = C.detectDuplicate(g('09:30', '10:30'), own);
  assert.equal(o.match, 'overlap');
  assert.match(o.dup.text, /Doppelt\? „Zahnarzt Dr\. Müller“ \(Google Kalender, 09:30–10:30\) – im Tagesplan steht „Zahnarzt“ \(09:00–10:00\)/);
  assert.equal(C.detectDuplicate(g('11:00', '12:00'), own).match, null);
  assert.equal(C.detectDuplicate(g('09:00', '10:00', 'Friseur'), own).match, null);
});

test('Tag für den Connector', () => {
  const rows = [
    row('w', { kind: 'block', title: 'Arbeit', cat: 'arbeit', date: '2026-07-01', start: '08:00', end: '16:00', note: 'geheim' }),
    row('n', { kind: 'block', title: 'Nacht', cat: 'privat', date: '2026-07-01', start: '22:00', end: '02:00' }),
    row('t', { kind: 'task', title: 'Mails', cat: 'arbeit', date: '2026-06-01', repeat: { freq: 'daily' }, exceptions: { '2026-06-30': { date: '2026-07-01' } } }),
  ];
  const d = C.publicDay(rows, '2026-07-01');
  assert.equal(d.blocks[0].start, '2026-07-01T08:00:00+02:00');
  assert.equal(d.blocks[1].end, '2026-07-02T02:00:00+02:00');
  assert.ok(!JSON.stringify(d).includes('geheim'));
  // verschobener und regulärer Termin am selben Tag haben verschiedene IDs
  assert.deepEqual(d.blocks[0].tasks.map((t) => t.id).sort(), ['t', 't@2026-06-30']);
  assert.equal(C.findTask(rows, '2026-07-01', 't@2026-06-30').occDate, '2026-06-30');
  assert.deepEqual(C.publicDay([], '2026-07-02').blocks, []);
});

test('Google-Termin ohne Dauer bleibt ohne Dauer', () => {
  const g = { id: 'g', data: {}, deleted: false, google: C.googleEventToObj({ id: 'e', summary: 'Punkt', start: { dateTime: '2026-07-01T10:00:00+02:00' }, end: { dateTime: '2026-07-01T10:00:00+02:00' } }, 'c') };
  assert.equal(C.buildDay([g], '2026-07-01').blocks[0].endMin, 600);
  assert.equal(C.buildDay([g], '2026-07-02').blocks.length, 0);
});

test('Zusammenführen gleichzeitiger Änderungen', () => {
  const base = { title: 'A', note: 'n', doneDates: { '2026-12-01': true }, exceptions: { x: { title: 'q' } } };
  const local = { title: 'B', doneDates: { '2026-12-01': true, '2026-12-02': true }, exceptions: { x: { title: 'q' } } }; // Notiz gelöscht
  const remote = { note: 'n', title: 'A', cat: 'arbeit', doneDates: { '2026-12-03': true }, exceptions: { x: { title: 'q' }, y: { deleted: true } } };
  assert.deepEqual(C.mergeData(base, local, remote), { title: 'B', cat: 'arbeit', doneDates: { '2026-12-02': true, '2026-12-03': true }, exceptions: { x: { title: 'q' }, y: { deleted: true } } });
  assert.equal(C.mergeData({ title: 'A' }, { title: 'L' }, { title: 'R' }).title, 'L');
  assert.equal(C.stateOf([{ id: '_settings', data: { state: 'BY' } }]), 'BY');
  assert.equal(C.stateOf([]), 'MV');
});
