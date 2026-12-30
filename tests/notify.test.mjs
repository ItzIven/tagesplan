import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../supabase/functions/_shared/core.js';
import { dueNotifications, morningText, pushSettings } from '../supabase/functions/_shared/notify.js';
import { b64u, encrypt, newVapidKeys, sendPush, unb64u, validSubscription, vapidHeader } from '../supabase/functions/_shared/webpush.js';

const D = '2027-01-14', at = (hm, d = D) => C.berlinToDate(d, hm);
const own = (id, data) => ({ id, data, google: null, deleted: false });
const cal = (id, g) => ({ id, data: {}, deleted: false, google: { calendarId: '/a/', calendarName: 'X', title: 'T', endDate: null, allDay: false, start: '10:00', end: '11:00', date: D, ...g } });
const set = (push) => own('_settings', { push });
const notar = own('n', { kind: 'block', title: 'KaWa: Notar', cat: 'kawa', date: D, start: '11:00', end: '12:00', note: 'Markt 1' });
const keys = (rows, t, d) => dueNotifications(rows, at(t, d)).map((x) => x.key);

test('Termin: 30 Minuten vorher, nie zu früh oder viel zu spät', () => {
  assert.deepEqual(['10:25', '10:30', '10:44', '10:45', '11:00'].map((t) => keys([notar], t).length), [0, 1, 1, 0, 0]);
  const [m] = dueNotifications([notar], at('10:30'));
  assert.deepEqual([m.title, m.body, m.date], ['KaWa: Notar', 'In 30 Minuten, 11:00–12:00 · KaWa\nMarkt 1', D]);
  assert.match(dueNotifications([notar], at('10:35'))[0].body, /^In 25 Minuten/);
});
test('Verschobener Termin meldet sich neu, derselbe hat denselben Schlüssel', () => {
  const later = own('n', { ...notar.data, start: '12:00', end: '13:00' });
  assert.notEqual(keys([notar], '10:30')[0], keys([later], '11:30')[0]);
  assert.equal(keys([notar], '10:30')[0], keys([notar], '10:35')[0]);
});
test('iCloud-Termine nur auf Wunsch', () => {
  assert.equal(keys([cal('g', {})], '09:30').length, 0);
  assert.equal(keys([cal('g', {}), set({ scope: 'alle' })], '09:30').length, 1);
});
test('Vorlauf über Mitternacht, Serien, Ausnahmen, Aus', () => {
  const frueh = own('f', { kind: 'block', title: 'Zug', cat: 'privat', date: '2027-01-15', start: '00:15', end: '01:00' });
  assert.equal(keys([frueh], '23:45').length, 1);
  const serie = own('s', { kind: 'block', title: 'Kurs', cat: 'arbeit', date: '2027-01-07', start: '09:00', end: '10:00', repeat: { freq: 'weekly', interval: 1, weekdays: [4] } });
  assert.equal(keys([serie], '08:30').length, 1);
  assert.equal(keys([own('s', { ...serie.data, exceptions: { [D]: { deleted: true } } })], '08:30').length, 0);
  assert.equal(keys([notar, set({ lead: -1 })], '10:30').length, 0);
  assert.equal(keys([own('n', { ...notar.data, start: '22:00', end: '02:00' })], '00:00', '2027-01-15').length, 0);
});
test('Aufgabe mit Uhrzeit meldet sich zu ihrer Zeit, erledigte nicht', () => {
  const t = own('t', { kind: 'task', title: 'Anrufen', cat: 'kawa', date: D, start: '14:00' });
  assert.deepEqual(['13:55', '14:00', '14:20'].map((x) => keys([t], x).length), [0, 1, 0]);
  assert.equal(keys([own('t', { ...t.data, done: true })], '14:00').length, 0);
});
test('Morgenüberblick', () => {
  const rows = [notar, cal('g', { title: 'Ski', allDay: true, start: null, end: null }), own('t', { kind: 'task', title: 'Anrufen', cat: 'kawa', date: D }), own('l', { kind: 'task', title: 'Alt', cat: 'kawa', date: '2027-01-10' }), own('p', { kind: 'block', title: 'Klausur', cat: 'arbeit', date: '2027-01-20', allDay: true, pin: true })];
  assert.deepEqual(morningText(rows, D), { title: 'Donnerstag, 14. Januar', body: 'Ski\n11:00 KaWa: Notar\nAufgabe: Anrufen\n1 Aufgabe liegen geblieben\nNoch 6 Tage: Klausur' });
  assert.equal(morningText([], D), null);
  assert.deepEqual(['06:55', '07:00', '07:55', '08:00'].map((x) => keys(rows, x).filter((k) => k[0] === 'm').length), [0, 1, 1, 0]);
  assert.equal(keys([...rows, set({ morning: '' })], '07:00').length, 0);
  assert.equal(keys([...rows, set({ morning: '06:00' })], '06:05').length, 1);
});
test('Sommerzeit: 7 Uhr bleibt 7 Uhr', () => {
  const r = [own('x', { kind: 'block', title: 'A', cat: 'privat', date: '2027-03-28', start: '15:00', end: '16:00' })];
  assert.equal(dueNotifications(r, new Date('2027-03-28T05:00:00Z')).length, 1);
  assert.equal(dueNotifications(r, new Date('2027-03-28T06:01:00Z')).length, 0);
});
test('Kaputte Einstellungen fallen auf den Standard zurück', () => {
  assert.deepEqual(pushSettings([set({ morning: '99:99', lead: 'x', scope: 5 })]), { morning: '07:00', lead: 30, scope: 'eigene' });
});

async function phone() {
  const k = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  return { k, sub: { endpoint: 'https://web.push.apple.com/abc', p256dh: b64u(await crypto.subtle.exportKey('raw', k.publicKey)), auth: b64u(crypto.getRandomValues(new Uint8Array(16))) } };
}
test('Nur echte Push-Dienste', async () => {
  const { sub } = await phone();
  assert.ok(validSubscription(sub));
  for (const endpoint of ['http://web.push.apple.com/x', 'https://evil.example/x', 'https://web.push.apple.com.evil.example/x', 'https://127.0.0.1/', 'https://user@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', '', null]) assert.equal(validSubscription({ ...sub, endpoint }), false, String(endpoint));
  assert.equal(validSubscription({ ...sub, auth: 'kurz' }), false);
});
test('VAPID-Ausweis ist gültig signiert', async () => {
  const keys = await newVapidKeys(), h = await vapidHeader('https://web.push.apple.com/abc', keys, 'https://example.org/');
  const [, t, k] = /^vapid t=(.+), k=(.+)$/.exec(h), [a, b, c] = t.split('.');
  assert.equal(k, keys.publicKey);
  const pub = await crypto.subtle.importKey('raw', unb64u(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, unb64u(c), new TextEncoder().encode(`${a}.${b}`)));
  const p = JSON.parse(new TextDecoder().decode(unb64u(b)));
  assert.equal(p.aud, 'https://web.push.apple.com'); assert.ok(p.exp - Date.now() / 1000 < 86400);
});
test('Antworten der Push-Dienste', async () => {
  const { sub } = await phone(), keys = await newVapidKeys(), log = console.error; console.error = () => {};
  const go = (status) => sendPush(sub, { title: 'x' }, keys, 'https://example.org/', { fetchFn: async () => new Response(status === 201 ? null : 'nein', { status }) });
  assert.deepEqual([await go(201), await go(410), await go(404), await go(500), await go(403)], ['ok', 'weg', 'weg', 'fehler', 'fehler']);
  assert.equal(await sendPush(sub, { title: 'x' }, keys, 's', { fetchFn: async () => { throw new Error(); } }), 'fehler');
  console.error = log;
  await assert.rejects(encrypt('x'.repeat(4000), sub));
});
