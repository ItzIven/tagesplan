// Schnelleingabe, Suche und Überblick
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../supabase/functions/_shared/core.js';
import * as P from '../web/js/plus.js';

const TODAY = '2026-12-29'; // Dienstag
const q = (s) => { const r = P.parseQuick(s, TODAY); return `${r.kind}|${r.title}|${r.date}|${r.allDay ? 'ganz' : `${r.start || ''}-${r.end || ''}`}|${r.cat}${r.repeat ? `|${r.repeat.freq}${r.repeat.weekdays}` : ''}`; };
test('Schnelleingabe versteht übliche Schreibweisen', () => {
  const cases = {
    'Training morgen 18 bis 20 Uhr': 'block|Training|2026-12-30|18:00-20:00|sport',
    'Training morgen 18-20 Uhr': 'block|Training|2026-12-30|18:00-20:00|sport',
    'Zahnarzt am 5.1. um 9:30': 'block|Zahnarzt|2027-01-05|09:30-10:30|privat',
    'Zahnarzt am 5.1. um 9.30 Uhr': 'block|Zahnarzt|2027-01-05|09:30-10:30|privat',
    'Meeting Freitag 14:00-15:30': 'block|Meeting|2027-01-01|14:00-15:30|arbeit',
    'Einkaufen': 'task|Einkaufen|2026-12-29|-|privat',
    'Einkaufen übermorgen': 'task|Einkaufen|2026-12-31|-|privat',
    'Aufgabe: Anna anrufen morgen 17 Uhr': 'task|Anna anrufen|2026-12-30|17:00-|privat',
    'Urlaub 24.1.2027 ganztägig': 'block|Urlaub|2027-01-24|ganz|privat',
    'Lernen heute 19 Uhr 90 min': 'block|Lernen|2026-12-29|19:00-20:30|privat',
    'Lernen heute 19 Uhr 1,5 Std': 'block|Lernen|2026-12-29|19:00-20:30|privat',
    'jeden Montag Training 18-21 Uhr': 'block|Training|2027-01-04|18:00-21:00|sport|weekly1',
    'Kino 3. Januar 20 Uhr': 'block|Kino|2027-01-03|20:00-21:00|privat',
    'Party morgen 22 bis 2 Uhr': 'block|Party|2026-12-30|22:00-02:00|privat',
    'Akte lesen #arbeit in 3 Tagen': 'task|Akte lesen|2027-01-01|-|arbeit',
    'täglich Tabletten 8 Uhr': 'block|Tabletten|2026-12-29|08:00-09:00|privat|daily',
    'Essen Mi 19 Uhr': 'block|Essen|2026-12-30|19:00-20:00|privat',
  };
  for (const [k, v] of Object.entries(cases)) assert.equal(q(k), v, k);
});
test('Schnelleingabe lässt Unklares im Titel und stürzt nie ab', () => {
  assert.equal(q('Kapitel 3-5 lesen'), 'task|Kapitel 3-5 lesen|2026-12-29|-|privat');
  assert.equal(q('§ 15 EStG wiederholen'), 'task|§ 15 EStG wiederholen|2026-12-29|-|privat');
  assert.equal(q('Morgenlauf'), 'task|Morgenlauf|2026-12-29|-|privat');
  assert.equal(q('Termin 31.2. 25 Uhr'), 'task|Termin 31.2. 25 Uhr|2026-12-29|-|privat');
  assert.equal(q('so geht das nicht'), 'task|so geht das nicht|2026-12-29|-|privat');
  let seed = 7; const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const w = ['morgen', '18', 'Uhr', 'bis', '-', '24', ':', '5.', '1.', 'am', 'von', 'jeden', 'Montag', '99', '#sport', 'ä', '§', '(', '\\', 'ganztägig', 'min', '30', 'täglich', '0', '.'];
  for (let i = 0; i < 20000; i++) {
    const s = Array.from({ length: rnd(9) }, () => w[rnd(w.length)]).join(rnd(3) ? ' ' : '');
    const r = P.parseQuick(s, TODAY);
    assert.ok(C.isYmd(r.date) && C.CATS.includes(r.cat), s);
    for (const t of [r.start, r.end]) assert.ok(t === null || C.isHm(t), `${s} → ${t}`);
    if (r.kind === 'block' && !r.allDay) assert.ok(r.start && r.end && r.start !== r.end, s);
  }
});
test('Kategorie Sport', () => {
  for (const t of ['Training', 'Auswärts TT?', 'Volleyball', '5. Landespokalturnier Herren', 'Jugendtrainer']) assert.equal(C.guessCategory(t), 'sport', t);
  for (const t of ['Dein PokerStars-Turnier', 'Andrea Geburtstag', 'Oma besuchen']) assert.equal(C.guessCategory(t), 'privat', t);
  assert.equal(C.guessCategory('Trainingsplan Besprechung'), 'arbeit');
});
const row = (id, data) => ({ id, data, google: null, deleted: false });
const block = (id, title, start, end, x = {}) => row(id, { kind: 'block', title, cat: 'privat', date: TODAY, start, end, ...x });
test('Überblick: jetzt, als Nächstes, freie Zeiten, Minuten', () => {
  const d = C.buildDay([block('a', 'A', '08:00', '10:00'), block('b', 'B', '09:00', '11:00'), block('c', 'C', '18:00', '23:30', { cat: 'sport' })], TODAY);
  assert.deepEqual(P.minutesByCat(d), { arbeit: 0, kawa: 0, sport: 330, privat: 180 });
  assert.deepEqual(P.freeSlots(d), [[660, 1080]]);
  assert.equal(P.nowAndNext(d, 570).current.title, 'B'); assert.equal(P.nowAndNext(d, 570).next.title, 'C');
  assert.equal(P.nowAndNext(d, 700).current, null); assert.equal(P.nowAndNext(d, 1420).next, null);
  assert.deepEqual(P.freeSlots(C.buildDay([], TODAY)), [[480, 1320]]);
});
test('Suche: Umlaute, Serien einmal mit nächstem Termin, Kommendes zuerst', () => {
  const effs = C.effectiveAll([block('1', 'Müll', '08:00', '09:00', { date: '2026-12-01' }), block('2', 'Müllabfuhr', '08:00', '09:00', { date: '2027-01-05' }),
    block('3', 'Müllkurs', '10:00', '11:00', { date: '2026-01-01', repeat: { freq: 'weekly', interval: 1, weekdays: [4] }, exceptions: { '2026-12-31': { deleted: true } } })]);
  assert.deepEqual(P.searchEntries(effs, 'mull', TODAY).map((h) => `${h.e.title} ${h.date}`), ['Müllabfuhr 2027-01-05', 'Müllkurs 2027-01-07', 'Müll 2026-12-01']);
  assert.equal(P.searchEntries(effs, '  ', TODAY).length, 0);
});
test('Liegengebliebene Aufgaben', () => {
  const t = (id, date, x = {}) => row(id, { kind: 'task', title: id, date, ...x });
  assert.deepEqual(P.overdueTasks(C.effectiveAll([t('alt', '2026-12-20'), t('fertig', '2026-12-20', { done: true }), t('uralt', '2025-01-01'), t('heute', TODAY), t('serie', '2026-12-01', { repeat: { freq: 'daily' } })]), TODAY).map((x) => x.id), ['alt']);
});
test('KaWa: im Titel, über den Kalendernamen, eigene Wahl geht vor', () => {
  assert.equal(C.guessCategory('KaWa: Notartermin'), 'kawa'); assert.equal(C.guessCategory('Treffen GbR'), 'kawa'); assert.equal(C.guessCategory('Kawasaki abholen'), 'privat');
  const g = (title, calendarName, data = {}) => ({ id: title, data, deleted: false, google: { calendarId: 'k', calendarName, eventId: title, title, date: TODAY, allDay: true } });
  const cat = (r, calCats = {}) => C.effectiveEntries(r, { calCats })[0].cat;
  assert.equal(cat(g('Besichtigung', 'KaWa')), 'kawa');
  assert.equal(cat(g('KaWa Bankgespräch', 'Privat'), { k: 'privat' }), 'kawa');
  assert.equal(cat(g('Besichtigung', 'Privat'), { k: 'privat' }), 'privat');
  assert.equal(cat(g('KaWa Feier', 'KaWa', { cat: 'privat' })), 'privat');
  assert.equal(P.parseQuick('Besichtigung morgen 15 Uhr #kawa', TODAY).cat, 'kawa');
});
