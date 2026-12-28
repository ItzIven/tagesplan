// iCalendar-Text (eine CalDAV-Datei) → einzelne Termine im Zeitraum, Serien aufgelöst.
// Keine Netz- oder Umgebungszugriffe. ical.js liest das Format und rechnet RRULE; Zeitzonen, Ausnahmen (EXDATE,
// RDATE, RECURRENCE-ID) und Dauer rechnet diese Datei selbst.
import ICAL from './vendor/ical.min.js';

const TZ = 'Europe/Berlin';
const DAY = 86400000;
const MAX_STEPS = 100000; // Schutz vor absurden Serien (z. B. sekündlich)
const pad = (n, l = 2) => String(n).padStart(l, '0');

// ───────── Zeitzonen ─────────
const formats = new Map();
function format(tz) {
  if (!formats.has(tz)) {
    let f = null;
    try { f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }); } catch { /* unbekannte Zone */ }
    formats.set(tz, f);
  }
  return formats.get(tz);
}
/** Ortszeit eines Zeitpunkts, als „UTC-Millisekunden der Uhranzeige“ */
function wallOf(ms, tz) {
  if (tz === 'UTC') return ms;
  const p = {};
  for (const x of format(tz).formatToParts(new Date(ms))) p[x.type] = +x.value;
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}
/** Uhranzeige → Zeitpunkt. Doppelte Stunde: die erste; ausgelassene Stunde: mit dem Abstand vor der Umstellung (RFC 5545) */
function instantOf(wall, tz) {
  if (tz === 'UTC') return wall;
  const off = (ms) => wallOf(ms, tz) - ms;
  const before = off(wall - DAY), after = off(wall + DAY);
  if (off(wall - before) === before) return wall - before;
  if (off(wall - after) === after) return wall - after;
  return wall - before;
}

/** ICAL.Time + TZID → { day } (ganztägig) oder { wall, tz, ms } */
function moment(t, tzid, zones) {
  const wall = Date.UTC(t.year, t.month - 1, t.day, t.isDate ? 0 : t.hour, t.isDate ? 0 : t.minute, t.isDate ? 0 : t.second);
  if (t.isDate) return { day: true, wall, ms: wall };
  if (t.zone === ICAL.Timezone.utcTimezone) return { wall, tz: 'UTC', ms: wall };
  if (tzid && format(tzid)) return { wall, tz: tzid, ms: instantOf(wall, tzid) };
  if (tzid && zones.has(tzid)) { // z. B. Outlook-Namen: Regeln aus der Datei
    const z = zones.get(tzid);
    const at = (w) => { const d = new Date(w); return w - z.utcOffset(new ICAL.Time({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds() })) * 1000; };
    return { wall, tz: tzid, ms: at(wall), at };
  }
  return { wall, tz: TZ, ms: instantOf(wall, TZ) }; // ohne Zeitzone: Ortszeit
}
const shift = (m, wall) => (m.day ? { day: true, wall, ms: wall } : { ...m, wall, ms: m.at ? m.at(wall) : instantOf(wall, m.tz) });

const dayStr = (wall) => { const d = new Date(wall); return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
const keyOf = (m) => (m.day ? dayStr(m.wall).replaceAll('-', '') : new Date(m.ms).toISOString().replace(/[-:]|\.\d+/g, ''));
const stamp = (m) => (m.day ? { date: dayStr(m.wall) } : { dateTime: new Date(m.ms).toISOString() });

const tzidOf = (p) => p.getParameter('tzid') || null;
const values = (comp, name, zones) => comp.getAllProperties(name).flatMap((p) => p.getValues().map((v) => {
  if (v instanceof ICAL.Period) {
    const start = moment(v.start, tzidOf(p), zones);
    const end = v.end ? moment(v.end, tzidOf(p), zones) : shift(start, start.wall + v.duration.toSeconds() * 1000);
    return { ...start, end };
  }
  return moment(v, tzidOf(p), zones);
}));

/** Beginn und Ende einer Komponente; `endFor` überträgt die Dauer auf ein anderes Vorkommen */
function span(comp, zones) {
  const ps = comp.getFirstProperty('dtstart');
  if (!ps) throw new Error('DTSTART fehlt');
  const start = moment(ps.getFirstValue(), tzidOf(ps), zones);
  const pe = comp.getFirstProperty('dtend');
  const dur = comp.getFirstPropertyValue('duration');
  let endFor;
  if (pe) {
    const end = moment(pe.getFirstValue(), tzidOf(pe), zones);
    if (start.day || end.tz === start.tz) { const len = Math.max(0, end.wall - start.wall); endFor = (s) => shift(s, s.wall + len); }
    else { const len = Math.max(0, end.ms - start.ms); endFor = (s) => ({ ...s, ms: s.ms + len }); } // z. B. Flug über Zeitzonen
  } else if (dur) {
    const days = (dur.weeks * 7 + dur.days) * DAY, rest = (dur.hours * 3600 + dur.minutes * 60 + dur.seconds) * 1000;
    endFor = (s) => { const e = shift(s, s.wall + days); return s.day ? e : { ...e, ms: e.ms + rest }; };
  } else endFor = (s) => s;
  return { start, endFor: (s) => { const e = endFor(s); return s.day && e.wall <= s.wall ? shift(s, s.wall + DAY) : e; } };
}

const mail = (v) => String(v || '').trim().toLowerCase().replace(/^mailto:/, '');
function describe(comp, me) {
  const text = (n) => String(comp.getFirstPropertyValue(n) ?? '').trim();
  const mine = comp.getAllProperties('attendee').find((p) => me.has(mail(p.getFirstValue())));
  return {
    summary: text('summary'),
    description: [text('location') && `Ort: ${text('location')}`, text('description')].filter(Boolean).join('\n'),
    skip: text('status').toUpperCase() === 'CANCELLED' || String(mine?.getParameter('partstat') || '').toUpperCase() === 'DECLINED',
  };
}

/** Alle Startzeiten der Serie (Uhranzeige) bis `untilWall`, ab `fromWall` */
function* starts(master, start, fromWall, untilWall) {
  const seed = new Date(start.wall);
  yield start.wall;
  for (const p of master.getAllProperties('rrule')) {
    const rule = p.getFirstValue().clone();
    if (rule.until) {
      const u = rule.until;
      const raw = Date.UTC(u.year, u.month - 1, u.day, u.isDate ? 0 : u.hour, u.isDate ? 0 : u.minute, u.isDate ? 0 : u.second);
      let w = raw;
      if (start.day) w = Date.UTC(u.year, u.month - 1, u.day);
      else if (u.isDate) w = raw + DAY - 1000;
      else if (u.zone === ICAL.Timezone.utcTimezone && start.tz !== 'UTC') w = start.at ? raw + (start.wall - start.ms) : wallOf(raw, start.tz);
      const d = new Date(w);
      rule.until = new ICAL.Time({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds(), isDate: !!start.day });
    }
    const it = rule.iterator(new ICAL.Time({ year: seed.getUTCFullYear(), month: seed.getUTCMonth() + 1, day: seed.getUTCDate(), hour: seed.getUTCHours(), minute: seed.getUTCMinutes(), second: seed.getUTCSeconds(), isDate: !!start.day }));
    for (let i = 0, t; (t = it.next()); i++) {
      if (i > MAX_STEPS) throw new Error('Serie hat zu viele Vorkommen');
      const w = Date.UTC(t.year, t.month - 1, t.day, t.isDate ? 0 : t.hour, t.isDate ? 0 : t.minute, t.isDate ? 0 : t.second);
      if (w > untilWall) break;
      if (w >= fromWall) yield w;
    }
  }
}

/**
 * Termine einer CalDAV-Datei, die [from, to) berühren (JJJJ-MM-TT, Berliner Tage).
 * me: eigene Mailadressen (für abgelehnte Einladungen). Wirft bei unlesbaren Dateien.
 * Ergebnis: [{ id, recurringEventId, summary, description, start, end, skip }], start/end = { date } | { dateTime } (Ende exklusiv)
 */
export function expandIcs(text, from, to, me = []) {
  const root = new ICAL.Component(ICAL.parse(text));
  const roots = root.name === 'vcalendar' ? [root] : root.getAllSubcomponents('vcalendar');
  if (!roots.length) throw new Error('Keine Kalenderdatei');
  const mine = new Set([...me].map(mail).filter(Boolean));
  const dayMs = (s) => Date.parse(`${s}T00:00:00Z`);
  const lo = dayMs(from), hi = dayMs(to), loMs = instantOf(lo, TZ), hiMs = instantOf(hi, TZ);
  const inside = (s, e) => (s.day ? s.wall < hi && e.wall > lo : s.ms < hiMs && (e.ms > loMs || s.ms >= loMs));

  const groups = new Map(), zones = new Map();
  for (const r of roots) {
    for (const z of r.getAllSubcomponents('vtimezone')) zones.set(String(z.getFirstPropertyValue('tzid')), new ICAL.Timezone(z));
    for (const v of r.getAllSubcomponents('vevent')) {
      const uid = String(v.getFirstPropertyValue('uid') || '');
      if (!uid) throw new Error('UID fehlt');
      if (!groups.has(uid)) groups.set(uid, { master: null, overrides: [] });
      const g = groups.get(uid);
      if (v.getFirstProperty('recurrence-id')) g.overrides.push(v); else g.master = v;
    }
  }

  const out = [];
  for (const [uid, { master, overrides }] of groups) {
    const add = (id, series, s, e, info) => { if (inside(s, e)) out.push({ id, recurringEventId: series ? uid : null, start: stamp(s), end: stamp(e), ...info }); };
    const replaced = new Set(), replacedDays = new Set();
    for (const o of overrides) {
      const [rid] = values(o, 'recurrence-id', zones);
      const { start, endFor } = span(o, zones);
      const key = keyOf(rid);
      replaced.add(key);
      if (rid.day) replacedDays.add(key);
      add(`${uid}_${key}`, true, start, endFor(start), describe(o, mine));
    }
    if (!master) continue;
    const { start, endFor } = span(master, zones);
    const info = describe(master, mine);
    const extra = values(master, 'rdate', zones);
    if (!master.getFirstProperty('rrule') && !extra.length) { add(uid, false, start, endFor(start), info); continue; }

    const gone = new Set(), goneDays = new Set();
    for (const x of values(master, 'exdate', zones)) (x.day && !start.day ? goneDays : gone).add(keyOf(x));
    const len = endFor(start).ms - start.ms, seen = new Set();
    const take = (s, e) => {
      const key = keyOf(s), local = dayStr(s.wall).replaceAll('-', '');
      if (seen.has(key) || gone.has(key) || goneDays.has(local) || replaced.has(key) || (!s.day && replacedDays.has(local))) return;
      seen.add(key);
      add(`${uid}_${key}`, true, s, e, info);
    };
    for (const w of starts(master, start, lo - len - 2 * DAY, hi + 2 * DAY)) { const s = shift(start, w); take(s, endFor(s)); }
    for (const x of extra) take(x, x.end || endFor(x));
  }
  return out;
}
