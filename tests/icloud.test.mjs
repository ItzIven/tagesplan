// iCloud-Abgleich: Termine auflösen (ics.js) und CalDAV lesen (caldav.js, gegen einen nachgebauten Server)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { expandIcs } from '../supabase/functions/_shared/ics.js';
import { createClient, escapeXml, parseXml } from '../supabase/functions/_shared/caldav.js';
import * as C from '../supabase/functions/_shared/core.js';

const cal = (...events) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.flatMap((e) => ['BEGIN:VEVENT', 'UID:u', ...e, 'END:VEVENT']), 'END:VCALENDAR', ''].join('\r\n');
const B = ';TZID=Europe/Berlin:';
const obj = (ics, from = '2026-01-01', to = '2027-12-31', me) => expandIcs(ics, from, to, me).filter((e) => !e.skip).map((e) => C.calEventToObj(e, 'c'));
const when = (o) => `${o.date} ${o.start}-${o.endDate ? o.endDate + ' ' : ''}${o.end}`;

test('Einzeltermin, Ort und Sonderzeichen', () => {
  const [o] = obj(cal([`DTSTART${B}20260701T090000`, `DTEND${B}20260701T103000`, 'SUMMARY:Zahnarzt\\, Dr. Müller', 'LOCATION:Güstrow', 'DESCRIPTION:Karte\\nmitnehmen']));
  assert.equal(when(o), '2026-07-01 09:00-10:30');
  assert.equal(o.title, 'Zahnarzt, Dr. Müller');
  assert.equal(o.description, 'Ort: Güstrow\nKarte\nmitnehmen');
});
test('Ganztägig, mehrtägig, ohne Ende', () => {
  assert.equal(obj(cal(['DTSTART;VALUE=DATE:20261220', 'DTEND;VALUE=DATE:20261223']))[0].endDate, '2026-12-22');
  assert.equal(obj(cal(['DTSTART;VALUE=DATE:20261220']))[0].endDate, null);
  assert.equal(when(obj(cal([`DTSTART${B}20260701T090000`]))[0]), '2026-07-01 09:00-09:00');
  assert.equal(when(obj(cal([`DTSTART${B}20260701T090000`, 'DURATION:PT45M']))[0]), '2026-07-01 09:00-09:45');
});
test('Serie behält über die Zeitumstellung die Uhrzeit', () => {
  const l = obj(cal([`DTSTART${B}20260320T180000`, `DTEND${B}20260320T193000`, 'RRULE:FREQ=WEEKLY;COUNT=3']));
  assert.deepEqual(l.map(when), ['2026-03-20 18:00-19:30', '2026-03-27 18:00-19:30', '2026-04-03 18:00-19:30']);
  assert.equal(new Set(l.map((o) => o.eventId)).size, 3);
});
test('Ausgelassene und doppelte Stunde', () => {
  assert.equal(expandIcs(cal([`DTSTART${B}20260329T023000`]), '2026-01-01', '2027-01-01')[0].start.dateTime, '2026-03-29T01:30:00.000Z');
  assert.equal(expandIcs(cal([`DTSTART${B}20261025T023000`]), '2026-01-01', '2027-01-01')[0].start.dateTime, '2026-10-25T00:30:00.000Z');
});
test('Ausnahmen: gelöscht, verschoben, abgesagt; UNTIL in UTC zählt mit', () => {
  const l = obj(cal(
    [`DTSTART${B}20260601T080000`, `DTEND${B}20260601T090000`, 'RRULE:FREQ=DAILY;UNTIL=20260605T060000Z', `EXDATE${B}20260602T080000`, 'SUMMARY:M'],
    [`RECURRENCE-ID${B}20260603T080000`, `DTSTART${B}20260603T140000`, `DTEND${B}20260603T150000`, 'SUMMARY:Neu'],
    [`RECURRENCE-ID${B}20260604T080000`, `DTSTART${B}20260604T080000`, 'STATUS:CANCELLED'],
  )).sort((a, b) => (a.date < b.date ? -1 : 1));
  assert.deepEqual(l.map((o) => `${when(o)} ${o.title}`), ['2026-06-01 08:00-09:00 M', '2026-06-03 14:00-15:00 Neu', '2026-06-05 08:00-09:00 M']);
});
test('Verschobenes Vorkommen behält seine ID', () => {
  const m = [`DTSTART${B}20260601T080000`, 'RRULE:FREQ=DAILY;COUNT=2'];
  const a = expandIcs(cal(m), '2026-06-02', '2026-06-03')[0].id;
  assert.equal(expandIcs(cal(m, [`RECURRENCE-ID${B}20260602T080000`, `DTSTART${B}20260610T100000`]), '2026-06-10', '2026-06-11')[0].id, a);
});
test('EXDATE in anderer Schreibweise (UTC bzw. nur Datum)', () => {
  const base = [`DTSTART${B}20260601T080000`, 'RRULE:FREQ=DAILY;COUNT=3'];
  assert.equal(obj(cal([...base, 'EXDATE:20260602T060000Z'])).length, 2);
  assert.equal(obj(cal([...base, 'EXDATE;VALUE=DATE:20260602'])).length, 2);
});
test('Einladung zu einem einzelnen Serientermin ohne Hauptserie', () => {
  assert.equal(obj(cal([`RECURRENCE-ID${B}20260602T080000`, `DTSTART${B}20260602T080000`])).length, 1);
});
test('Abgelehnte Einladung wird übersprungen, fremde Ablehnung nicht', () => {
  const ics = cal([`DTSTART${B}20260602T080000`, 'ATTENDEE;PARTSTAT=DECLINED:mailto:Ich@example.com']);
  assert.equal(obj(ics, undefined, undefined, ['ich@example.com']).length, 0);
  assert.equal(obj(ics, undefined, undefined, ['du@example.com']).length, 1);
});
test('Unbekannter Zonenname nutzt die Regeln aus der Datei; Flug über Zeitzonen', () => {
  const tz = ['BEGIN:VTIMEZONE', 'TZID:Eigene Zone', 'BEGIN:STANDARD', 'DTSTART:16010101T000000', 'TZOFFSETFROM:+0500', 'TZOFFSETTO:+0500', 'END:STANDARD', 'END:VTIMEZONE'].join('\r\n');
  const ics = cal(['DTSTART;TZID=Eigene Zone:20260701T120000', 'DTEND;TZID=Eigene Zone:20260701T130000']).replace('VERSION:2.0', `VERSION:2.0\r\n${tz}`);
  assert.equal(when(obj(ics)[0]), '2026-07-01 09:00-10:00');
  assert.equal(when(obj(cal([`DTSTART${B}20260701T100000`, 'DTEND;TZID=America/New_York:20260701T130000']))[0]), '2026-07-01 10:00-19:00');
});
test('Kaputte und unsinnige Dateien werfen', () => {
  for (const bad of ['', '<html>', cal(['SUMMARY:x']), cal(['DTSTART:20200101T000000Z', 'RRULE:FREQ=SECONDLY'])]) assert.throws(() => expandIcs(bad, '2026-01-01', '2027-01-01'));
});

// ───────── CalDAV ─────────
const ics1 = cal([`DTSTART${B}20260701T090000`, 'SUMMARY:A & <B>']);
const ms = (body) => `<?xml version="1.0"?><multistatus xmlns="DAV:">${body}</multistatus>`;
const resp = (href, props) => `<response><href>${href}</href><propstat><prop>${props}</prop><status>HTTP/1.1 200 OK</status></propstat></response>`;
async function withServer(over, fn) {
  const log = [];
  const srv = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; }).on('end', () => {
      log.push({ method: req.method, url: req.url, auth: req.headers.authorization, body });
      const send = (s, t, h = {}) => { res.writeHead(s, h); res.end(t); };
      const custom = over(req, body, send, log);
      if (custom) return;
      if (req.url === '/') return send(207, ms(resp('/', '<current-user-principal><href>/1/principal/</href></current-user-principal>')));
      if (req.url === '/1/principal/') return send(207, ms(resp('/1/principal/', '<C:calendar-home-set xmlns:C="urn:ietf:params:xml:ns:caldav"><href>/1/calendars/</href></C:calendar-home-set><calendar-user-address-set><href>mailto:ich@example.com</href></calendar-user-address-set>')));
      if (req.url === '/1/calendars/') {
        const comp = (n) => `<supported-calendar-component-set><comp name="${n}"/></supported-calendar-component-set>`;
        return send(207, ms(resp('/1/calendars/', '<resourcetype><collection/></resourcetype>')
          + resp('/1/calendars/a/', `<displayname>Privat &amp; mehr</displayname><resourcetype><collection/><calendar/></resourcetype><getctag>t1</getctag>${comp('VEVENT')}`)
          + resp('/1/calendars/r/', `<displayname>Erinnerungen</displayname><resourcetype><calendar/></resourcetype>${comp('VTODO')}`)
          + resp('/1/calendars/s/', '<displayname>Ferien</displayname><resourcetype><calendar/><subscribed/></resourcetype>')));
      }
      if (req.method === 'REPORT') return send(207, ms(resp('/1/calendars/a/1.ics', `<calendar-data>${escapeXml(ics1)}</calendar-data>`)));
      return send(404, '');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try { return await fn(createClient({ user: 'ich@example.com', password: 'päss', base, wait: 1 }), log); } finally { srv.closeAllConnections(); srv.close(); }
}
const T0 = Date.UTC(2026, 5, 1), T1 = Date.UTC(2027, 6, 1);

test('Kalender finden: nur Termin-Kalender, keine Erinnerungen und Abos', () => withServer(() => false, async (c) => {
  const { list, me } = await c.calendars();
  assert.deepEqual(list.map((x) => [x.name, x.ctag]), [['Privat & mehr', 't1']]);
  assert.deepEqual(me, ['ich@example.com', 'mailto:ich@example.com']);
}));
test('Langer Zeitraum wird lückenlos gestückelt, nur Lesezugriffe', () => withServer(() => false, async (c, log) => {
  const { list } = await c.calendars();
  const files = await c.resources(list[0], T0, T1);
  assert.equal(expandIcs(files.get('/1/calendars/a/1.ics'), '2026-06-01', '2027-07-01')[0].summary, 'A & <B>');
  const ranges = log.filter((l) => l.method === 'REPORT').map((l) => /start="(\w+)" end="(\w+)"/.exec(l.body).slice(1));
  assert.equal(ranges.length, 3);
  assert.equal(ranges[0][0], '20260601T000000Z'); assert.equal(ranges.at(-1)[1], '20270701T000000Z');
  for (let i = 1; i < ranges.length; i++) assert.equal(ranges[i][0], ranges[i - 1][1]);
  assert.deepEqual([...new Set(log.map((l) => l.method))].sort(), ['PROPFIND', 'REPORT']);
}));
test('Abgelehnte Anmeldung: ein Versuch, klare Meldung ohne Passwort', () => withServer((q, b, send) => (send(401, ''), true), async (c, log) => {
  await assert.rejects(c.calendars(), (e) => e.auth && /ICLOUD_APP_PASSWORD/.test(e.message) && !/päss/.test(e.message));
  assert.equal(log.length, 1);
}));
test('Serverfehler wird wiederholt, abgeschnittene Antwort verworfen', async () => {
  await withServer((q, b, send, log) => log.length < 3 && (send(503, ''), true), async (c, log) => { assert.equal((await c.calendars()).list.length, 1); assert.equal(log[2].url, '/'); });
  await withServer((q, b, send) => q.method === 'REPORT' && (send(207, ms(resp('/x', '')).slice(0, -20)), true), async (c) => {
    const { list } = await c.calendars();
    await assert.rejects(c.resources(list[0], T0, T1), /unvollständig/);
  });
});
test('Gekürzte Antwort (507) wird in kleineren Zeiträumen geholt', () => withServer((q, b, send) => {
  if (q.method !== 'REPORT') return false;
  const [s, e] = /start="(\d{8})\w+" end="(\d{8})/.exec(b).slice(1).map((d) => Date.parse(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`));
  if (e - s <= 50 * 86400000) return false;
  send(207, ms('<response><href>/1/calendars/a/</href><status>HTTP/1.1 507 Insufficient Storage</status></response>')); return true;
}, async (c) => { assert.equal((await c.resources((await c.calendars()).list[0], T0, T1)).size, 1); }));
test('Zugangsdaten gehen nie an fremde Adressen', async () => {
  let leaked = 0;
  const evil = createServer((q, r) => { leaked++; r.end(); }); await new Promise((r) => evil.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${evil.address().port}/`;
  try {
    await withServer((q, b, send) => (send(302, '', { location: url }), true), (c) => assert.rejects(c.calendars(), /fremde Adresse/));
    await withServer((q, b, send) => q.url === '/' && (send(207, ms(resp('/', `<current-user-principal><href>${url}</href></current-user-principal>`))), true), (c) => assert.rejects(c.calendars(), /fremde Adresse/));
    assert.equal(leaked, 0);
  } finally { evil.close(); }
});
test('XML: Entities, CDATA, verschachtelt', () => {
  const x = parseXml('<a:b xmlns:a="x"><c>1 &#38; &#x32;</c><d><![CDATA[<z>]]></d><e/></a:b>');
  assert.deepEqual(x.kids.map((k) => k.text), ['1 & 2', '<z>', '']);
  for (const bad of ['', '<a>', '<a></b>', '<a/><b/>', '<a><b</a>']) assert.throws(() => parseXml(bad));
});
