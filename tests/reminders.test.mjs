// Erinnerungen vom Kurzbefehl und feste Kategorie je Kalender
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../supabase/functions/_shared/core.js';
import { parseDue, parseReminders } from '../supabase/functions/_shared/reminders.js';

test('Datum in den Schreibweisen des Kurzbefehls', () => {
  const at = { date: '2026-12-29', start: '18:05' }, day = { date: '2026-12-29', start: null };
  for (const s of ['2026-12-29T18:05:00+01:00', '2026-12-29T17:05:00Z', '2026-12-29T18:05:00+0100', '2026-12-29 18:05', '29.12.2026, 18:05', '29.12.26, 18:05', '29.12.2026 um 18:05', '29. Dezember 2026 um 18:05', '29. Dez. 2026, 18:05', 'Dienstag, 29. Dezember 2026 um 18:05', '29.12.2026,\u202f18:05 Uhr']) assert.deepEqual(parseDue(s), at, s);
  for (const s of ['2026-12-29', '29.12.2026', '2026-12-29T00:00:00+01:00', '29.12.2026, 00:00']) assert.deepEqual(parseDue(s), day, s);
  assert.equal(parseDue('1. März 2027').date, '2027-03-01');
  for (const s of ['morgen', '31.02.2027', '2027-02-30', '29.13.2026', '29. Foo 2026', '29.12.2026, 25:00', '12/29/26']) assert.equal(parseDue(s), null, s);
});
test('Zeilen lesen: ohne Datum, Trennzeichen im Titel, doppelte, gleichbleibende IDs', async () => {
  const text = '2026-12-29T18:00:00+01:00|Familie|Müll | rausbringen\r\n|Ideen|irgendwann\n2026-12-30|Familie|A\n2026-12-30|Familie|A\n\n';
  const a = await parseReminders(text), b = await parseReminders(text);
  assert.equal(a.undated, 1); assert.equal(a.rows.length, 3);
  assert.equal(a.rows[0].google.title, 'Müll | rausbringen');
  assert.equal(new Set(a.rows.map((r) => r.id)).size, 3);
  assert.deepEqual(a, b);
});
test('Unlesbares wirft, statt still zu fehlen', async () => {
  await assert.rejects(parseReminders('2026-12-30|A|B\nkaputt'), /Zeile 2/);
  await assert.rejects(parseReminders('morgen|A|B'), /nicht erkannt/);
  assert.equal((await parseReminders(' \n')).lines, 0);
});
const cal = (id, extra = {}, data = {}) => ({ id, data, deleted: false, google: { calendarId: 'k', calendarName: 'Dienst', eventId: id, title: 'Abteilung', date: '2027-01-04', allDay: false, start: '08:00', end: '16:00', guessCat: 'privat', ...extra } });
test('Kategorie: Termin vor Kalender vor Titel', () => {
  const set = { id: C.SETTINGS_ID, data: { calCats: { k: 'arbeit' } }, deleted: false, google: null };
  const cats = (rows) => C.buildDay(rows, '2027-01-04').blocks.map((b) => b.cat);
  assert.deepEqual(cats([cal('a')]), ['privat']);
  assert.deepEqual(cats([cal('a'), set]), ['arbeit']);
  assert.deepEqual(cats([cal('a', {}, { cat: 'privat' }), set]), ['privat']);
  assert.deepEqual(C.calendarsOf([cal('a'), cal('b'), cal('c', { calendarId: 'x', gone: true })]).map((x) => x.name), ['Dienst']);
});
test('Erinnerung erscheint als Aufgabe im passenden Block und lässt sich hier nicht abhaken', async () => {
  const { rows } = await parseReminders('2027-01-04 09:00|Büro|Akte holen');
  const r = { ...rows[0], data: {}, deleted: false };
  assert.equal(C.buildDay([cal('a'), r], '2027-01-04').blocks[0].tasks[0].title, 'Akte holen');
  assert.throws(() => C.applyDone(r, r.id, '2027-01-04', true), /Erinnerungen-App/);
  assert.equal(C.buildDay([{ ...r, google: { ...r.google, gone: true } }], '2027-01-04').looseTasks.length, 0);
});
