// Tagesplan – gemeinsame Logik für App (Browser) und Server (Supabase Edge Functions, Deno).
// Diese Datei ist die einzige Quelle für: Datum/Zeitzone, Feiertage, Wiederholungen,
// Zusammenführen von App- und iCloud-Daten, Zuordnung von Aufgaben zu Blöcken,
// Tagesansicht (buildDay), Abhaken (applyDone) und Doppelt-Erkennung.
// Keine Abhängigkeiten, keine DOM-Zugriffe.

export const TZ = 'Europe/Berlin';
export const DEFAULT_STATE = 'MV';
export const CORE_VERSION = 11;

// ───────────────────────── Datum & Zeit ─────────────────────────

const pad = (n) => String(n).padStart(2, '0');

export function ymd(y, m, d) { return `${y}-${pad(m)}-${pad(d)}`; }

export function parseYmd(s) {
  const [y, m, d] = s.split('-').map(Number);
  return { y, m, d };
}

function utcOf(s) { const { y, m, d } = parseYmd(s); return Date.UTC(y, m - 1, d); }
function fromUtc(t) { const x = new Date(t); return ymd(x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate()); }

export function isYmd(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && fromUtc(utcOf(s)) === s; }
export function isHm(s) { return typeof s === 'string' && /^([01]\d|2[0-4]):[0-5]\d$/.test(s) && toMin(s) <= 1440; }

export function addDays(s, n) { return fromUtc(utcOf(s) + n * 86400000); }
export function diffDays(a, b) { return Math.round((utcOf(b) - utcOf(a)) / 86400000); } // b - a
/** Wochentag 1 = Montag … 7 = Sonntag */
export function weekday(s) { const w = new Date(utcOf(s)).getUTCDay(); return w === 0 ? 7 : w; }
export function startOfWeek(s) { return addDays(s, 1 - weekday(s)); }
export function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
export function addMonths(s, n) {
  const { y, m, d } = parseYmd(s);
  const t = (y * 12 + (m - 1)) + n;
  const ny = Math.floor(t / 12), nm = (t % 12) + 1;
  return ymd(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}
export function toMin(hm) { if (!hm) return null; const [h, m] = hm.split(':').map(Number); return h * 60 + m; }
export function fromMin(min) { const h = Math.floor(min / 60), m = min % 60; return `${pad(h)}:${pad(m)}`; }

/** ISO-Kalenderwoche */
export function isoWeek(s) {
  const thu = addDays(s, 4 - weekday(s));
  const jan1 = `${thu.slice(0, 4)}-01-01`;
  return Math.floor(diffDays(jan1, thu) / 7) + 1;
}

const _dtf = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
function partsBerlin(date) {
  const p = {};
  for (const x of _dtf.formatToParts(date)) p[x.type] = x.value;
  return p;
}
/** Aktuelles Datum/Uhrzeit in Europe/Berlin */
export function berlinNow(date = new Date()) {
  const p = partsBerlin(date);
  const time = `${p.hour}:${p.minute}`;
  return { date: `${p.year}-${p.month}-${p.day}`, time, minutes: toMin(time) };
}
/** Versatz Berlin gegenüber UTC in Minuten zu einem Zeitpunkt (60 oder 120) */
export function berlinOffset(date) {
  const p = partsBerlin(date);
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}
/** Lokale Berliner Wandzeit → Date (bei Lücke/Doppelung der Umstellung: frühere Variante) */
export function berlinToDate(s, hm = '00:00') {
  const { y, m, d } = parseYmd(s);
  const min = toMin(hm);
  const guess = Date.UTC(y, m - 1, d, 0, min);
  let t = guess - berlinOffset(new Date(guess)) * 60000;
  t = guess - berlinOffset(new Date(t)) * 60000;
  return new Date(t);
}
/** ISO-Zeitstempel mit Berliner Versatz, z. B. 2026-07-01T08:00:00+02:00 */
export function berlinISO(s, hm = '00:00') {
  const dt = berlinToDate(s, hm);
  const off = berlinOffset(dt);
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  const p = partsBerlin(dt);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}
/** Beliebiger Zeitstempel (ISO mit Versatz) → Berliner Datum + Uhrzeit */
export function isoToBerlin(iso) { return berlinNow(new Date(iso)); }

export const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
export const WEEKDAYS_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
export const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
export const MONTHS_SHORT = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];

// ───────────────────────── Feiertage ─────────────────────────

export const STATES = {
  BW: 'Baden-Württemberg', BY: 'Bayern', BE: 'Berlin', BB: 'Brandenburg', HB: 'Bremen',
  HH: 'Hamburg', HE: 'Hessen', MV: 'Mecklenburg-Vorpommern', NI: 'Niedersachsen',
  NW: 'Nordrhein-Westfalen', RP: 'Rheinland-Pfalz', SL: 'Saarland', SN: 'Sachsen',
  ST: 'Sachsen-Anhalt', SH: 'Schleswig-Holstein', TH: 'Thüringen',
};
const ALL = Object.keys(STATES);

/** Ostersonntag nach der Gaußschen Osterformel (mit Ergänzung von Lichtenberg) */
export function easterSunday(Y) {
  const K = Math.floor(Y / 100);
  const M = 15 + Math.floor((3 * K + 3) / 4) - Math.floor((8 * K + 13) / 25);
  const S = 2 - Math.floor((3 * K + 3) / 4);
  const A = Y % 19;
  const D = (19 * A + M) % 30;
  const R = Math.floor((D + Math.floor(A / 11)) / 29);
  const OG = 21 + D - R;
  const SZ = 7 - ((Y + Math.floor(Y / 4) + S) % 7);
  const OE = 7 - ((OG - SZ) % 7);
  const OS = OG + OE; // Tag im März (32 = 1. April)
  return OS <= 31 ? ymd(Y, 3, OS) : ymd(Y, 4, OS - 31);
}

const _holCache = new Map();
/**
 * Alle Feiertage eines Jahres.
 * states: Länder, in denen der Tag gesetzlich frei ist. note: Zusatz (z. B. „nur Augsburg“).
 * none: true für Heiligabend/Silvester (kein gesetzlicher Feiertag).
 */
export function holidaysOfYear(Y) {
  if (_holCache.has(Y)) return _holCache.get(Y);
  const E = easterSunday(Y);
  const e = (n) => addDays(E, n);
  const list = [];
  const add = (date, name, states, extra = {}) => list.push({ date, name, states, ...extra });
  add(ymd(Y, 1, 1), 'Neujahr', ALL);
  add(ymd(Y, 1, 6), 'Heilige Drei Könige', ['BW', 'BY', 'ST']);
  if (Y >= 2019) add(ymd(Y, 3, 8), 'Internationaler Frauentag', Y >= 2023 ? ['BE', 'MV'] : ['BE']);
  add(e(-2), 'Karfreitag', ALL);
  add(E, 'Ostersonntag', ['BB']);
  add(e(1), 'Ostermontag', ALL);
  add(ymd(Y, 5, 1), 'Tag der Arbeit', ALL);
  if (Y === 2020 || Y === 2025) add(ymd(Y, 5, 8), 'Tag der Befreiung', ['BE']);
  add(e(39), 'Christi Himmelfahrt', ALL);
  add(e(49), 'Pfingstsonntag', ['BB']);
  add(e(50), 'Pfingstmontag', ALL);
  add(e(60), 'Fronleichnam', ['BW', 'BY', 'HE', 'NW', 'RP', 'SL'], { note: 'teilweise auch in Sachsen und Thüringen' });
  add(ymd(Y, 8, 8), 'Augsburger Hohes Friedensfest', [], { note: 'nur in der Stadt Augsburg (Bayern)' });
  add(ymd(Y, 8, 15), 'Mariä Himmelfahrt', ['SL'], { note: 'in Bayern in Gemeinden mit überwiegend katholischer Bevölkerung' });
  if (Y >= 2019) add(ymd(Y, 9, 20), 'Weltkindertag', ['TH']);
  add(ymd(Y, 10, 3), 'Tag der Deutschen Einheit', ALL);
  if (Y === 2017) add(ymd(Y, 10, 31), 'Reformationstag', ALL);
  else add(ymd(Y, 10, 31), 'Reformationstag', Y >= 2018
    ? ['BB', 'HB', 'HH', 'MV', 'NI', 'SN', 'ST', 'SH', 'TH']
    : ['BB', 'MV', 'SN', 'ST', 'TH']);
  add(ymd(Y, 11, 1), 'Allerheiligen', ['BW', 'BY', 'NW', 'RP', 'SL']);
  // Buß- und Bettag: Mittwoch vor dem 23. November
  const n22 = ymd(Y, 11, 22);
  add(addDays(n22, -((weekday(n22) - 3 + 7) % 7)), 'Buß- und Bettag', ['SN']);
  add(ymd(Y, 12, 24), 'Heiligabend', [], { none: true });
  add(ymd(Y, 12, 25), '1. Weihnachtstag', ALL);
  add(ymd(Y, 12, 26), '2. Weihnachtstag', ALL);
  add(ymd(Y, 12, 31), 'Silvester', [], { none: true });
  list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  _holCache.set(Y, list);
  return list;
}

/**
 * Feiertage an einem Tag, aus Sicht eines Bundeslandes.
 * kind: 'free' (frei im eigenen Land, rot) | 'other' (nur anderswo frei) | 'none' (kein gesetzlicher Feiertag, grau)
 */
export function holidaysOn(s, state = DEFAULT_STATE) {
  return holidaysOfYear(+s.slice(0, 4)).filter((h) => h.date === s).map((h) => ({
    name: h.name,
    kind: h.none ? 'none' : h.states.includes(state) ? 'free' : 'other',
    states: h.states.length === ALL.length ? ['bundesweit'] : h.states.slice(),
    stateNames: h.states.length === ALL.length ? ['bundesweit'] : h.states.map((c) => STATES[c]),
    note: h.note || (h.none ? 'kein gesetzlicher Feiertag' : null),
  }));
}
export function isFreeDay(s, state = DEFAULT_STATE) { return holidaysOn(s, state).some((h) => h.kind === 'free'); }

/** Kurzer Text für einen Feiertag (für Kopfzeilen und Widget) */
export function holidayLabel(h) {
  if (h.kind === 'free') return h.name;
  if (h.kind === 'none') return `${h.name} (kein gesetzlicher Feiertag)`;
  return `${h.name} (frei in: ${h.states.join(', ') || h.note})`;
}

// ───────────────────────── Kategorien ─────────────────────────

export const CATS = ['arbeit', 'kawa', 'sport', 'privat'];
export const CAT_NAMES = { arbeit: 'Arbeit', kawa: 'KaWa', sport: 'Sport', privat: 'Privat' };
const WORK_WORDS = [
  'arbeit', 'büro', 'buero', 'office', 'homeoffice', 'home office', 'home-office', 'meeting', 'besprechung',
  'notar', 'bank', 'kunde', 'kunden', 'mandant', 'mandat', 'call', 'telko', 'telefonkonferenz', 'konferenz',
  'jour fixe', 'jourfixe', 'workshop', 'schulung', 'seminar', 'präsentation', 'praesentation', 'projekt',
  'dienst', 'schicht', 'finanzamt', 'steuer', 'gericht', 'termin mit', 'team', 'review', 'standup',
  'stand-up', 'interview', 'vorstellungsgespräch', 'chef', 'kollege', 'kollegin', 'firma', 'job',
];
// Teilwörter, die auch in zusammengesetzten Wörtern zählen (z. B. „Teammeeting“, „Büroarbeit“)
const WORK_PARTS = ['arbeit', 'büro', 'buero', 'meeting', 'besprechung', 'homeoffice', 'konferenz', 'schulung', 'projekt', 'kunden', 'mandant'];
const SPORT_WORDS = [
  'sport', 'tt', 'gym', 'fitness', 'laufen', 'joggen', 'lauf', 'yoga', 'padel', 'golf', 'tennis', 'bowlen', 'bowling', 'schwimmen',
  'radfahren', 'radtour', 'wandern', 'skifahren', 'punktspiel', 'landesliga', 'pokal', 'spieltag', 'jugendtrainer', 'halle',
];
const SPORT_PARTS = ['training', 'tischtennis', 'turnier', 'fußball', 'volleyball', 'handball', 'basketball', 'badminton', 'meisterschaft', 'pokalspiel', 'landespokal'];
const NOT_SPORT = /poker|skat|schach|e-?sport/;
const wordsRe = (list) => new RegExp(`(^|[^\\p{L}])(${list.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})($|[^\\p{L}])`, 'u');
const WORK_RE = wordsRe(WORK_WORDS), SPORT_RE = wordsRe(SPORT_WORDS);
const guessed = new Map();
const KAWA_RE = wordsRe(['kawa', 'gbr', 'egbr']);
/** Nennt der Text die GbR ausdrücklich? */
export const isKawa = (text) => KAWA_RE.test(String(text || '').toLowerCase());

/** Kategorie aus dem Titel raten */
export function guessCategory(title) {
  const t = String(title || '').toLowerCase().normalize('NFC');
  let c = guessed.get(t);
  if (!c) {
    if (isKawa(t)) c = 'kawa';
    else if (WORK_PARTS.some((w) => t.includes(w)) || WORK_RE.test(t)) c = 'arbeit';
    else if (!NOT_SPORT.test(t) && (SPORT_PARTS.some((w) => t.includes(w)) || SPORT_RE.test(t))) c = 'sport';
    else c = 'privat';
    if (guessed.size > 5000) guessed.clear();
    guessed.set(t, c);
  }
  return c;
}

// ───────────────────────── Einträge ─────────────────────────
//
// Zeile (Tabelle/LocalStorage): { id, data, google, deleted, updated_at }
// data (App):   { kind:'block'|'task', title, cat, date, allDay, start, end, note,
//                 repeat:{freq,interval,weekdays,until,skipHolidays}|null,
//                 exceptions:{ 'YYYY-MM-DD': {deleted:true} | {title,cat,date,allDay,start,end,note} },
//                 done, doneDates:{ 'YYYY-MM-DD': true },
//                 pin: true → Countdown im Überblick (eigene Einträge und iCloud-Termine),
//                 // nur bei iCloud-Terminen: cat (eigene Wahl), note, hidden, dupDone }
// google (Server, Inhalt aus iCloud): { calendarId, eventId, title, description, date, endDate, allDay, start, end,
//                    calendarName, path, guessCat, gone, match:null|'same'|'overlap', dup:{key,text}|null }

const OVERRIDE_FIELDS = ['title', 'cat', 'date', 'allDay', 'start', 'end', 'note'];

/** Feldweises Zusammenführen einer Zeile zu effektiven Einträgen (0, 1 oder 2: iCloud-Termin + Doppelt-Hinweis). */
export function effectiveEntries(row, { showHidden = false, calCats = {} } = {}) {
  if (!row || row.deleted) return [];
  const d = row.data || {};
  const g = row.google;
  if (!g) {
    if (!d.kind || !isYmd(d.date)) return [];
    return [{
      id: row.id, source: 'app', kind: d.kind === 'task' ? 'task' : 'block',
      title: d.title || '(ohne Titel)', cat: CATS.includes(d.cat) ? d.cat : 'privat',
      date: d.date, endDate: null, allDay: !!d.allDay,
      start: d.allDay ? null : (d.start || null), end: d.allDay ? null : (d.end || null),
      note: d.note || '', repeat: normRepeat(d.repeat), exceptions: d.exceptions || {},
      done: !!d.done, doneDates: d.doneDates || {}, locked: false, link: null, pin: !!d.pin,
    }];
  }
  if (g.gone || !isYmd(g.date)) return [];
  // Kategorie: eigene Wahl am Termin → „KaWa“ im Titel → feste Zuordnung des Kalenders → Kalender heißt nach der GbR → aus dem Titel geraten
  const cat = [d.cat, isKawa(g.title) && 'kawa', calCats[g.calendarId], isKawa(g.calendarName) && 'kawa'].find((c) => CATS.includes(c)) || guessCategory(g.title);
  if (g.type === 'reminder') {
    if (d.hidden && !showHidden) return [];
    return [{
      id: row.id, source: 'reminder', kind: 'task', title: g.title || '(ohne Titel)', cat,
      date: g.date, endDate: null, allDay: false, start: g.start || null, end: null,
      note: d.note || '', repeat: null, exceptions: {}, done: false, doneDates: {}, locked: true, link: null,
      hidden: !!d.hidden, calendarId: g.calendarId || null, calendarName: g.calendarName || null,
    }];
  }
  const out = [];
  if (g.dup && g.dup.text) {
    out.push({
      id: `${row.id}#dup`, parentId: row.id, source: 'dup', kind: 'task', title: g.dup.text, cat,
      date: g.date, endDate: null, allDay: false, start: g.allDay ? null : g.start, end: null,
      note: '', repeat: null, exceptions: {}, done: !!(d.dupDone && d.dupDone === g.dup.key),
      doneDates: {}, locked: true, link: null,
    });
  }
  const suppressed = g.match === 'same' || g.match === 'overlap';
  if (!suppressed && (!d.hidden || showHidden)) {
    out.push({
      id: row.id, source: 'google', kind: 'block', title: g.title || '(ohne Titel)', cat,
      date: g.date, endDate: g.endDate && g.endDate > g.date ? g.endDate : null,
      allDay: !!g.allDay, start: g.allDay ? null : g.start, end: g.allDay ? null : g.end,
      note: d.note || '', description: g.description || '', repeat: null, exceptions: {},
      done: false, doneDates: {}, locked: true, link: null, hidden: !!d.hidden, pin: !!d.pin,
      calendarId: g.calendarId || null, calendarName: g.calendarName || null,
    });
  }
  return out;
}

function normRepeat(r) {
  if (!r || !['daily', 'weekly', 'monthly', 'yearly'].includes(r.freq)) return null;
  return {
    freq: r.freq,
    interval: Math.max(1, Math.floor(+r.interval || 1)),
    weekdays: Array.isArray(r.weekdays) ? r.weekdays.filter((x) => x >= 1 && x <= 7) : [],
    until: isYmd(r.until) ? r.until : null,
    skipHolidays: !!r.skipHolidays,
  };
}

/** Liegt ein Serientermin (ohne Ausnahmen) an Tag s? */
export function seriesOccursOn(e, s, state = DEFAULT_STATE) {
  const r = e.repeat;
  if (!r) return s === e.date;
  if (s < e.date) return false;
  if (r.until && s > r.until) return false;
  const iv = r.interval || 1;
  let ok = false;
  if (r.freq === 'daily') ok = diffDays(e.date, s) % iv === 0;
  else if (r.freq === 'weekly') {
    const days = r.weekdays && r.weekdays.length ? r.weekdays : [weekday(e.date)];
    ok = days.includes(weekday(s)) && (diffDays(startOfWeek(e.date), startOfWeek(s)) / 7) % iv === 0;
  } else if (r.freq === 'monthly') {
    const a = parseYmd(e.date), b = parseYmd(s);
    ok = a.d === b.d && ((b.y - a.y) * 12 + (b.m - a.m)) % iv === 0;
  } else if (r.freq === 'yearly') {
    const a = parseYmd(e.date), b = parseYmd(s);
    ok = a.m === b.m && a.d === b.d && (b.y - a.y) % iv === 0;
  }
  if (ok && r.skipHolidays && isFreeDay(s, state)) ok = false;
  return ok;
}

/** Ein Vorkommen (Instanz) aus Serie + Ausnahme bilden. occDate = ursprüngliches Datum in der Serie. */
export function makeOccurrence(e, occDate) {
  const ex = e.repeat ? e.exceptions[occDate] : null;
  if (ex && ex.deleted) return null;
  const o = { ...e };
  if (ex) for (const f of OVERRIDE_FIELDS) if (f in ex) o[f] = ex[f];
  if (o.allDay) { o.start = null; o.end = null; }
  const date = (ex && isYmd(ex.date)) ? ex.date : (e.repeat ? occDate : e.date);
  // Enddatum: mehrtägig (iCloud) oder über Mitternacht (Ende <= Start)
  let endDate = date;
  if (e.endDate && !e.repeat) endDate = addDays(date, diffDays(e.date, e.endDate));
  else if (e.source === 'app' && !o.allDay && o.kind === 'block' && o.start && o.end && toMin(o.end) <= toMin(o.start) && o.end !== '00:00') endDate = addDays(date, 1);
  else if (e.source === 'app' && !o.allDay && o.kind === 'block' && o.start && o.end === '00:00' && o.start !== '00:00') { endDate = addDays(date, 1); }
  o.occDate = occDate;
  o.date = date;
  o.endDate = endDate;
  o.recurring = !!e.repeat;
  o.done = e.repeat ? !!e.doneDates[occDate] : !!e.done;
  o.key = `${e.id}@${occDate}`;
  return o;
}

function spanOf(e) {
  if (e.endDate && e.endDate > e.date) return diffDays(e.date, e.endDate);
  return 1; // über Mitternacht möglich
}

/** Alle Vorkommen eines Eintrags, die Tag s berühren */
function occurrencesTouching(e, s, state) {
  const cand = new Set();
  const span = spanOf(e);
  for (let k = 0; k <= span; k++) cand.add(addDays(s, -k));
  if (e.repeat) for (const [k, ex] of Object.entries(e.exceptions)) if (ex && isYmd(ex.date)) cand.add(k);
  const out = [];
  for (const occDate of cand) {
    if (!seriesOccursOn(e, occDate, state)) continue;
    const o = makeOccurrence(e, occDate);
    if (!o) continue;
    if (s < o.date || s > o.endDate) continue;
    out.push(o);
  }
  return out;
}

/** Tagesabschnitt eines Vorkommens an Tag s (Minuten 0–1440) */
function segmentFor(o, s) {
  if (o.allDay || o.kind === 'task') return { ...o, segDate: s, startMin: o.start ? toMin(o.start) : null, endMin: o.end ? toMin(o.end) : null, continues: false, continued: false };
  const startMin = s === o.date ? toMin(o.start || '00:00') : 0;
  let endMin = s === o.endDate ? toMin(o.end || o.start || '00:00') : 1440;
  if (s === o.endDate && o.endDate !== o.date && endMin === 0) return null; // endet exakt um Mitternacht
  if (!o.end && s === o.date) endMin = Math.min(1440, startMin + 30);
  if (endMin < startMin) endMin = startMin;
  return { ...o, segDate: s, startMin, endMin, continued: s !== o.date, continues: s !== o.endDate };
}

/** Effektive Einträge aus allen Zeilen */
export function effectiveAll(rows, opts = {}) {
  const out = [];
  const o = { calCats: calCatsOf(rows), ...opts };
  for (const r of rows) for (const e of effectiveEntries(r, o)) out.push(e);
  return out;
}

/** Alle Abschnitte (Blöcke, Aufgaben) an Tag s */
export function segmentsOn(effs, s, { filter = 'alle', state = DEFAULT_STATE } = {}) {
  const out = [];
  for (const e of effs) {
    for (const o of occurrencesTouching(e, s, state)) {
      if (filter !== 'alle' && o.cat !== filter) continue;
      if (o.kind === 'task' && o.date !== s) continue;
      const seg = segmentFor(o, s);
      if (seg) out.push(seg);
    }
  }
  return out;
}

// ───────────────────────── Aufgaben → Blöcke ─────────────────────────

function byStart(a, b) {
  return (a.startMin ?? -1) - (b.startMin ?? -1) || (b.endMin - b.startMin) - (a.endMin - a.startMin) || String(a.title).localeCompare(String(b.title), 'de') || (a.key < b.key ? -1 : 1);
}
function taskSort(a, b) {
  const ta = a.startMin ?? 99999, tb = b.startMin ?? 99999;
  return ta - tb || String(a.title).localeCompare(String(b.title), 'de') || (a.key < b.key ? -1 : 1);
}

/**
 * Ordnet Aufgaben eines Tages Blöcken zu.
 * - Aufgabe mit Uhrzeit → Block, der zu dieser Zeit läuft (gleiche Kategorie bevorzugt, sonst beliebig; bei mehreren der zuletzt begonnene).
 * - Aufgabe ohne Uhrzeit → längster Block derselben Kategorie (zeitgebundene Blöcke; bei Gleichstand der frühere).
 * - Sonst: eigene Karte (loose).
 */
export function assignTasks(segs) {
  const blocks = segs.filter((x) => x.kind === 'block' && !x.allDay).sort(byStart).map((b) => ({ ...b, tasks: [] }));
  const allDayBlocks = segs.filter((x) => x.kind === 'block' && x.allDay).sort((a, b) => String(a.title).localeCompare(String(b.title), 'de'));
  const tasks = segs.filter((x) => x.kind === 'task').sort(taskSort);
  const loose = [];
  for (const t of tasks) {
    let target = null;
    if (t.startMin != null && !t.allDay) {
      const running = blocks.filter((b) => b.startMin <= t.startMin && t.startMin < b.endMin);
      const same = running.filter((b) => b.cat === t.cat);
      const pool = same.length ? same : running;
      for (const b of pool) if (!target || b.startMin > target.startMin) target = b;
    } else {
      for (const b of blocks) {
        if (b.cat !== t.cat) continue;
        if (!target || (b.endMin - b.startMin) > (target.endMin - target.startMin)) target = b;
      }
    }
    if (target) target.tasks.push(t); else loose.push(t);
  }
  return { blocks, allDayBlocks, looseTasks: loose };
}

/** Überschneidungen: Spalten-Layout und markierte Bereiche */
export function layoutOverlaps(blocks) {
  const sorted = blocks.slice().sort(byStart);
  const clusters = [];
  let cur = null, curEnd = -1;
  for (const b of sorted) {
    if (cur && b.startMin < curEnd) { cur.push(b); curEnd = Math.max(curEnd, b.endMin); }
    else { cur = [b]; clusters.push(cur); curEnd = b.endMin; }
  }
  const pos = new Map();
  const overlaps = [];
  for (const c of clusters) {
    const colsEnd = [];
    for (const b of c) {
      let col = colsEnd.findIndex((end) => end <= b.startMin);
      if (col < 0) { col = colsEnd.length; colsEnd.push(b.endMin); } else colsEnd[col] = b.endMin;
      pos.set(b.key, { col, cols: 0 });
    }
    for (const b of c) pos.get(b.key).cols = colsEnd.length;
  }
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i], b = sorted[j];
      if (b.startMin >= a.endMin) continue;
      const from = Math.max(a.startMin, b.startMin), to = Math.min(a.endMin, b.endMin);
      if (to > from) overlaps.push({ a: a.key, b: b.key, from, to, aTitle: a.title, bTitle: b.title });
    }
  }
  return { pos, overlaps };
}

// ───────────────────────── Tag zusammenbauen ─────────────────────────

/**
 * Ein Tag, wie App und Widget ihn zeigen.
 * rows: Zeilen aus Tabelle/LocalStorage. opts: { filter, state }
 */
export function buildDay(rows, s, opts = {}) {
  const effs = opts.effs || effectiveAll(rows, opts);
  const segs = segmentsOn(effs, s, opts);
  const { blocks, allDayBlocks, looseTasks } = assignTasks(segs);
  const { pos, overlaps } = layoutOverlaps(blocks);
  const overlapKeys = new Set();
  for (const o of overlaps) { overlapKeys.add(o.a); overlapKeys.add(o.b); }
  for (const b of blocks) {
    b.layout = pos.get(b.key);
    b.overlap = overlapKeys.has(b.key);
    b.overlapWith = overlaps.filter((o) => o.a === b.key || o.b === b.key).map((o) => (o.a === b.key ? o.bTitle : o.aTitle));
  }
  return {
    date: s,
    weekday: WEEKDAYS[weekday(s) - 1],
    holidays: holidaysOn(s, opts.state || DEFAULT_STATE),
    allDayBlocks, blocks, looseTasks, overlaps,
  };
}

// ───────────────────────── Countdown ─────────────────────────

/** Einträge mit Countdown: nächster Termin ab heute, nächster zuerst. Mehrtägiges, das schon läuft, hat days = 0. */
export function countdowns(effs, today, { state } = {}) {
  const out = [];
  for (const e of effs) {
    if (!e.pin || (e.kind === 'task' && !e.repeat && e.done)) continue;
    let o = null;
    if (!e.repeat) { const x = makeOccurrence(e, e.date); if (x && (x.endDate > today ? x.endDate : x.date) >= today) o = x; }
    else {
      const cand = Object.keys(e.exceptions).filter((k) => isYmd(e.exceptions[k]?.date) && seriesOccursOn(e, k, state)).map((k) => makeOccurrence(e, k));
      for (let i = 0, d = e.date > today ? e.date : today; i < 1500; i++, d = addDays(d, 1)) {
        if (!seriesOccursOn(e, d, state)) continue;
        const x = makeOccurrence(e, d);
        if (x && x.date >= today && !x.done) { cand.push(x); break; }
      }
      o = cand.filter((x) => x && x.date >= today && !x.done).sort((a, b) => (a.date < b.date ? -1 : 1))[0] || null;
    }
    if (o) out.push({ o, days: Math.max(0, diffDays(today, o.date)) });
  }
  return out.sort((a, b) => a.days - b.days || a.o.title.localeCompare(b.o.title, 'de'));
}

// ───────────────────────── Neuer Eintrag über den Connector ─────────────────────────

/** Eingaben von add_entry prüfen und in ein data-Objekt übersetzen; wirft bei Unklarem, statt zu raten */
export function newEntryData({ kind, title, date, all_day = false, start = null, end = null, category = null, note = '' }) {
  const name = String(title || '').replace(/\s+/g, ' ').trim();
  if (!name) throw new Error('Der Titel fehlt.');
  if (!isYmd(date)) throw new Error('Datum bitte als JJJJ-MM-TT.');
  for (const t of [start, end]) if (t && (!isHm(t) || t === '24:00')) throw new Error('Uhrzeit bitte als HH:MM (00:00 bis 23:59).');
  const task = kind === 'aufgabe';
  if (task && (end || all_day)) throw new Error('Eine Aufgabe hat nur ein Datum und höchstens eine Uhrzeit.');
  if (!task && all_day && (start || end)) throw new Error('Ganztägig und Uhrzeit schließen sich aus.');
  if (!task && !all_day && !start) throw new Error('Ein Termin braucht eine Uhrzeit oder all_day = true.');
  if (start && start === end) throw new Error('Start und Ende sind gleich.');
  const data = { kind: task ? 'task' : 'block', title: name.slice(0, 200), cat: CATS.includes(category) ? category : guessCategory(name), date, allDay: !task && !!all_day };
  if (start) data.start = start;
  if (start && !task) data.end = end || fromMin((toMin(start) + 60) % 1440);
  const n = String(note || '').trim().slice(0, 4000);
  if (n) data.note = n;
  return data;
}
/** Gibt es am selben Tag zur selben Zeit schon einen Eintrag mit ähnlichem Titel? */
export function findSimilar(rows, data, opts = {}) {
  const d = buildDay(rows, data.date, { ...opts, filter: 'alle' });
  const pool = data.kind === 'task' ? [...d.blocks.flatMap((b) => b.tasks), ...d.looseTasks] : [...d.allDayBlocks, ...d.blocks];
  return pool.find((x) => x.date === data.date && !!x.allDay === !!data.allDay && (x.start || null) === (data.start || null) && similarTitles(x.title, data.title)) || null;
}
/** Feste ID aus der Herkunft (z. B. Mail-ID): derselbe Auftrag legt nie zweimal an */
export async function refRowId(ref) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`ref\u0000${ref}`));
  return 'c_' + Array.from(new Uint8Array(hash)).slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ───────────────────────── Abhaken ─────────────────────────

/**
 * Häkchen setzen/entfernen. Gibt das neue data-Objekt der Zeile zurück (oder wirft einen Fehler).
 * taskId: Eintrags-ID (bei Doppelt-Hinweisen „<id>#dup“). date: Tag des Vorkommens (bei Serien: ursprüngliches Datum).
 */
export function applyDone(row, taskId, date, done) {
  if (!row || row.deleted) throw new Error('Aufgabe nicht gefunden');
  const data = structuredCloneSafe(row.data || {});
  if (taskId.endsWith('#dup')) {
    const dup = row.google && row.google.dup;
    if (!dup) throw new Error('Hinweis nicht mehr vorhanden');
    if (done) data.dupDone = dup.key; else delete data.dupDone;
    return data;
  }
  if (row.google?.type === 'reminder') throw new Error('Bitte in der Erinnerungen-App abhaken, der Tagesplan liest sie nur.');
  if (row.google || data.kind !== 'task') throw new Error('Das ist keine Aufgabe');
  if (data.repeat && normRepeat(data.repeat)) {
    const dd = { ...(data.doneDates || {}) };
    if (done) dd[date] = true; else delete dd[date];
    data.doneDates = dd;
  } else {
    data.done = !!done;
  }
  return data;
}

// ───────────────────────── Zusammenführen & Einstellungen ─────────────────────────

/** Vergleich unabhängig von der Reihenfolge der Schlüssel (die Datenbank sortiert sie um) */
export function same(a, b) { return canon(a) === canon(b); }
function canon(v) {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return `[${v.map(canon).join()}]`;
  if (typeof v === 'object') return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join()}}`;
  return JSON.stringify(v);
}

const MAP_FIELDS = ['exceptions', 'doneDates']; // werden Tag für Tag zusammengeführt
/**
 * Feldweise zusammenführen: Was seit base lokal geändert wurde, gilt; alles andere kommt vom anderen Stand.
 * Wurde dasselbe Feld auf beiden Seiten geändert, gewinnt local.
 */
export function mergeData(base, local, remote) {
  const b = base || {}, l = local || {}, r = remote || {}, out = {};
  for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) {
    let v;
    if (MAP_FIELDS.includes(k)) v = !(k in l) && k in b ? undefined : pick3(b[k] || {}, l[k] || {}, r[k] || {});
    else v = same(l[k], b[k]) ? r[k] : l[k];
    if (v !== undefined) out[k] = v;
  }
  return structuredCloneSafe(out);
}
function pick3(b, l, r) {
  const out = {};
  for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) { const v = same(l[k], b[k]) ? r[k] : l[k]; if (v !== undefined) out[k] = v; }
  return out;
}

/** Gemeinsame Einstellungen (Bundesland, Kategorie je Kalender) liegen als Zeile ohne kind in derselben Tabelle und gelten für App und Connector */
export const SETTINGS_ID = '_settings';
export function stateOf(rows) {
  const r = rows.find((x) => x.id === SETTINGS_ID && !x.deleted);
  return r && STATES[r.data?.state] ? r.data.state : DEFAULT_STATE;
}
/** Feste Zuordnung { calendarId: Kategorie } */
export function calCatsOf(rows) {
  const r = rows.find((x) => x.id === SETTINGS_ID && !x.deleted);
  return r?.data?.calCats || {};
}
/** Kalender und Erinnerungslisten, die gerade Einträge haben: [{ id, name, reminders }] */
export function calendarsOf(rows) {
  const m = new Map();
  for (const { google: g } of rows) if (g && !g.gone && g.calendarId) m.set(g.calendarId, { id: g.calendarId, name: g.calendarName || 'Kalender', reminders: g.type === 'reminder' });
  return [...m.values()].sort((a, b) => a.reminders - b.reminders || a.name.localeCompare(b.name, 'de'));
}

function structuredCloneSafe(o) { return JSON.parse(JSON.stringify(o)); }

// ───────────────────────── Doppelt-Erkennung (iCloud ↔ eigene Einträge) ─────────────────────────

function normTitle(t) {
  return String(t || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ß]+/g, ' ').trim();
}
/** Ähnliche Titel: gleich, einer enthält den anderen, oder ≥ 50 % gemeinsame Wörter */
export function similarTitles(a, b) {
  const x = normTitle(a), y = normTitle(b);
  if (!x || !y) return false;
  if (x === y || ` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `)) return true;
  const A = new Set(x.split(' ').filter((w) => w.length > 2)), B = new Set(y.split(' ').filter((w) => w.length > 2));
  if (!A.size || !B.size) return false;
  let common = 0;
  for (const w of A) if (B.has(w)) common++;
  return common / Math.min(A.size, B.size) >= 0.5;
}

/**
 * Prüft einen iCloud-Termin gegen eigene Einträge desselben Tages.
 * g: google-Objekt; ownRows: Zeilen ohne google. Ergebnis: { match:null|'same'|'overlap', dup:{key,text}|null }
 */
export function detectDuplicate(g, ownRows, state = DEFAULT_STATE) {
  if (!g || g.gone || !isYmd(g.date)) return { match: null, dup: null };
  const effs = effectiveAll(ownRows.filter((r) => !r.google));
  const segs = segmentsOn(effs, g.date, { state }).filter((x) => x.kind === 'block' && x.date === g.date);
  const gs = g.allDay ? null : toMin(g.start), ge = g.allDay ? null : (g.endDate && g.endDate > g.date ? 1440 : toMin(g.end));
  let overlap = null;
  for (const o of segs) {
    if (!similarTitles(o.title, g.title)) continue;
    if (g.allDay || o.allDay) {
      if (g.allDay && o.allDay) return { match: 'same', dup: null };
      continue;
    }
    const os = o.startMin, oe = o.endMin;
    if (os === gs && oe === ge) return { match: 'same', dup: null };
    if (os < ge && gs < oe && !overlap) overlap = o;
  }
  if (!overlap) return { match: null, dup: null };
  const gTime = `${g.start}–${g.end}`;
  const oTime = `${overlap.start}–${overlap.end || overlap.start}`;
  return {
    match: 'overlap',
    dup: {
      key: `${g.date}|${gTime}|${overlap.key}|${oTime}`,
      text: `Doppelt? „${g.title}“ (iCloud-Kalender, ${gTime}) – im Tagesplan steht „${overlap.title}“ (${oTime})`,
    },
  };
}

// ───────────────────────── iCloud-Termin → google-Objekt ─────────────────────────

/** Termin aus ics.js → google-Objekt (Spaltenname aus der ersten Fassung) in Berliner Zeit */
export function calEventToObj(ev, calendarId) {
  const allDay = !!(ev.start && ev.start.date);
  let date, endDate, start = null, end = null;
  if (allDay) {
    date = ev.start.date;
    // Enddatum bei ganztägigen Terminen ist exklusiv → letzter Tag = Ende − 1
    const last = ev.end && ev.end.date ? addDays(ev.end.date, -1) : date;
    endDate = last > date ? last : null;
  } else {
    const a = isoToBerlin(ev.start.dateTime), b = isoToBerlin(ev.end ? ev.end.dateTime : ev.start.dateTime);
    date = a.date; start = a.time;
    end = b.time;
    endDate = b.date > a.date ? b.date : null;
    if (endDate && end === '00:00' && diffDays(date, endDate) === 1) { endDate = null; end = '24:00'; }
  }
  return {
    calendarId, eventId: ev.id, title: ev.summary || '(ohne Titel)',
    description: (ev.description || '').slice(0, 2000), date, endDate, allDay, start, end,
    path: ev.path || null, calendarName: ev.calendarName || null, recurringEventId: ev.recurringEventId || null,
  };
}

/** Feste Eintrags-ID aus Kalender-ID und Termin-ID (verhindert Doppelte bei parallelen Abgleichen) */
export async function calRowId(calendarId, eventId) {
  const bytes = new TextEncoder().encode(`${calendarId}\u0000${eventId}`);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return 'g_' + Array.from(new Uint8Array(hash)).slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ───────────────────────── Tag für den Connector (get_day) ─────────────────────────

const cut = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + '…' : s || '');

/** Aufgaben-ID nach außen: bei verschobenen Serienterminen mit ursprünglichem Datum, damit sie eindeutig bleibt */
export function publicTaskId(t) { return t.occDate !== t.date ? `${t.id}@${t.occDate}` : t.id; }

function publicBlock(b, maxTitle) {
  return {
    id: b.id, title: cut(b.title, maxTitle), category: b.cat, all_day: !!b.allDay,
    start: b.allDay ? null : berlinISO(b.date, b.start || '00:00'),
    end: b.allDay ? null : berlinISO(b.endDate, b.end || fromMin(b.endMin)),
    ...(b.allDay && b.endDate > b.date ? { first_day: b.date, last_day: b.endDate } : {}),
    tasks: (b.tasks || []).map((t) => publicTask(t, maxTitle)),
  };
}
function publicTask(t, maxTitle) {
  return { id: publicTaskId(t), title: cut(t.title, maxTitle), category: t.cat, time: t.start && !t.allDay ? berlinISO(t.date, t.start) : null, done: !!t.done };
}

/** Kompakter Tag ohne Notizen, aus demselben buildDay wie die App */
export function publicDay(rows, s, opts = {}, maxTitle = 160) {
  const d = buildDay(rows, s, opts);
  return {
    date: d.date, weekday: d.weekday,
    holiday: d.holidays.length ? d.holidays.map((h) => ({ name: h.name, kind: h.kind === 'free' ? 'frei' : h.kind === 'other' ? 'nur_andere_laender' : 'kein_gesetzlicher_feiertag', states: h.states })) : null,
    blocks: [...d.allDayBlocks, ...d.blocks].map((b) => publicBlock(b, maxTitle)),
    tasks_without_block: d.looseTasks.map((t) => publicTask(t, maxTitle)),
  };
}

/** Aufgabe eines Tages über ihre öffentliche ID finden */
export function findTask(rows, s, taskId, opts = {}) {
  const d = buildDay(rows, s, { ...opts, filter: 'alle' });
  return [...d.blocks.flatMap((b) => b.tasks), ...d.looseTasks].find((t) => publicTaskId(t) === taskId) || null;
}
