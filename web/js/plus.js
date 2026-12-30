// Zusatzfunktionen der App: Schnelleingabe, Suche, Überblick (jetzt/als Nächstes, freie Zeiten, Wochenbilanz).
// Reine Logik ohne Oberfläche.
import * as C from './core.js';

// ───────────── Schnelleingabe ─────────────
const WD = { montag: 1, mo: 1, dienstag: 2, di: 2, mittwoch: 3, mi: 3, donnerstag: 4, do: 4, freitag: 5, fr: 5, samstag: 6, sa: 6, sonnabend: 6, sonntag: 7, so: 7 };
const WD_FULL = 'montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonnabend|sonntag';
const MON = ['jan', 'feb', 'mär', 'apr', 'mai', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dez'];
const MON_RE = 'jan(?:uar)?|feb(?:ruar)?|märz?|mrz|apr(?:il)?|mai|juni?|juli?|aug(?:ust)?|sept?(?:ember)?|okt(?:ober)?|nov(?:ember)?|dez(?:ember)?';
const L = '(?<![\\p{L}\\d.:,])', R = '(?![\\p{L}\\d])';
const T = '(\\d{1,2})(?:[:.](\\d{2}))?';

/**
 * „Training morgen 18 bis 20 Uhr“ → Felder für einen neuen Eintrag.
 * Ergebnis: { kind, title, cat, date, allDay, start, end, repeat }. Nicht Erkanntes bleibt im Titel.
 */
export function parseQuick(input, today) {
  let s = ` ${String(input || '').normalize('NFC').replace(/\s+/g, ' ').trim()} `;
  let date = null, start = null, end = null, allDay = false, task = false, cat = null, repeat = null, m;
  const take = (re) => { const x = new RegExp(re, 'iu').exec(s); if (x) s = `${s.slice(0, x.index)} ${s.slice(x.index + x[0].length)}`; return x; };
  const nextWd = (wd) => C.addDays(today, (wd - C.weekday(today) + 7) % 7);
  const mk = (y, mo, d) => {
    const full = y ? (String(y).length === 2 ? 2000 + +y : +y) : +today.slice(0, 4);
    let r = C.ymd(full, mo, d);
    if (!C.isYmd(r)) return null;
    if (!y && r < today) r = C.ymd(full + 1, mo, d);
    return C.isYmd(r) ? r : null;
  };
  const hm = (h, mi) => (+h <= 24 && +(mi || 0) < 60 && +h * 60 + +(mi || 0) <= 1440 ? C.fromMin(+h * 60 + +(mi || 0)) : null);

  if (take('^\\s*(?:aufgabe|todo|to-do)\\s*:?(?=\\s)')) task = true;
  if ((m = take(`#(arbeit|kawa|sport|privat)${R}`))) cat = m[1].toLowerCase();
  if (take(`${L}ganzt(?:ägig|ags)${R}`)) allDay = true;

  // Wiederholung
  if ((m = take(`${L}(?:jeden|jede|immer)\\s+(${WD_FULL})s?${R}`))) { const wd = WD[m[1].toLowerCase()]; date = nextWd(wd); repeat = { freq: 'weekly', interval: 1, weekdays: [wd], until: null, skipHolidays: false }; }
  else if ((m = take(`${L}(${WD_FULL})s${R}`))) { const wd = WD[m[1].toLowerCase()]; date = nextWd(wd); repeat = { freq: 'weekly', interval: 1, weekdays: [wd], until: null, skipHolidays: false }; }
  else if (take(`${L}(?:täglich|jeden\\s+tag)${R}`)) repeat = { freq: 'daily', interval: 1, weekdays: [], until: null, skipHolidays: false };
  else if (take(`${L}wöchentlich${R}`)) repeat = { freq: 'weekly', interval: 1, weekdays: [], until: null, skipHolidays: false };
  else if (take(`${L}monatlich${R}`)) repeat = { freq: 'monthly', interval: 1, weekdays: [], until: null, skipHolidays: false };
  else if (take(`${L}jährlich${R}`)) repeat = { freq: 'yearly', interval: 1, weekdays: [], until: null, skipHolidays: false };

  // Datum
  const dated = (re, fn) => { const x = new RegExp(re, 'iu').exec(s); const d = x && fn(x); if (d) { date = d; s = `${s.slice(0, x.index)} ${s.slice(x.index + x[0].length)}`; } return !!d; };
  if (!date) {
    dated(`${L}(?:am\\s+)?(\\d{1,2})\\.\\s?(\\d{1,2})\\.(\\d{4}|\\d{2})?(?![\\p{L}\\d])`, (x) => mk(x[3], +x[2], +x[1]))
    || dated(`${L}(?:am\\s+)?(\\d{1,2})\\.\\s?(${MON_RE})\\.?(?:\\s(\\d{4}))?${R}`, (x) => mk(x[3], MON.indexOf(x[2].toLowerCase().replace('mrz', 'mär').slice(0, 3)) + 1, +x[1]))
    || dated(`${L}übermorgen${R}`, () => C.addDays(today, 2))
    || dated(`${L}morgen${R}`, () => C.addDays(today, 1))
    || dated(`${L}heute${R}`, () => today)
    || dated(`${L}in\\s+(\\d{1,3})\\s+tag(?:en)?${R}`, (x) => C.addDays(today, +x[1]))
    || dated(`${L}in\\s+(?:einer|1)\\s+woche${R}`, () => C.addDays(today, 7))
    || dated(`${L}in\\s+(\\d{1,2})\\s+wochen${R}`, (x) => C.addDays(today, 7 * +x[1]))
    || dated(`${L}(?:am\\s+|(?:nächsten|kommenden)\\s+)?(${WD_FULL})${R}`, (x) => nextWd(WD[x[1].toLowerCase()]))
    || dated(`${L}am\\s+(mo|di|mi|do|fr|sa|so)\\.?${R}`, (x) => nextWd(WD[x[1].toLowerCase()]))
    || dated(`${L}(Mo|Di|Mi|Do|Fr|Sa)\\.?(?=\\s+(?:um\\s+|ab\\s+|von\\s+)?\\d)`, (x) => (/^[A-Z]/.test(x[1]) ? nextWd(WD[x[1].toLowerCase()]) : null));
  }

  // Uhrzeit: Bereich nur mit „Uhr“, Doppelpunkt oder „von“, damit „Kapitel 3-5“ Text bleibt
  const range = (re) => { const x = new RegExp(re, 'iu').exec(s); if (!x) return false; const a = hm(x[1], x[2]), b = hm(x[3], x[4]); if (!a || !b || a === '24:00' || a === b) return false; start = a; end = b; s = `${s.slice(0, x.index)} ${s.slice(x.index + x[0].length)}`; return true; };
  const DASH = '\\s*(?:uhr\\s*)?(?:-|–|bis)\\s*';
  const ok = range(`${L}(?:von\\s+)?${T}${DASH}${T}\\s*uhr${R}`) || range(`${L}von\\s+${T}${DASH}${T}${R}`) || range(`${L}(\\d{1,2}):(\\d{2})${DASH}(\\d{1,2}):(\\d{2})${R}`);
  if (!ok) {
    const one = (re) => { const x = new RegExp(re, 'iu').exec(s); const a = x && hm(x[1], x[2]); if (!a || a === '24:00') return false; start = a; s = `${s.slice(0, x.index)} ${s.slice(x.index + x[0].length)}`; return true; };
    one(`${L}(?:um\\s+|ab\\s+|gegen\\s+)?${T}\\s*uhr${R}`) || one(`${L}(?:um|ab|gegen)\\s+${T}${R}`) || one(`${L}(\\d{1,2}):(\\d{2})${R}`);
    if (start && (m = take(`${L}(?:für\\s+)?(\\d{1,3}(?:[.,]\\d)?)\\s*(h|std\\.?|stunden?|min\\.?|minuten)${R}`))) {
      const min = Math.round(parseFloat(m[1].replace(',', '.')) * (/^(h|std|stunde)/i.test(m[2]) ? 60 : 1));
      if (min > 0 && min < 1440) end = C.fromMin((C.toMin(start) + min) % 1440);
    }
  }
  const title = s.replace(/\s+/g, ' ').replace(/^[\s,;-]+|[\s,;-]+$/g, '').replace(/\s+(?:am|um|von|ab|bis)$/iu, '').trim();
  const kind = task || (!start && !allDay) ? 'task' : 'block';
  if (kind === 'block' && start && !end) end = C.fromMin((C.toMin(start) + 60) % 1440);
  if (repeat?.freq === 'weekly' && !repeat.weekdays.length) repeat.weekdays = [C.weekday(date || today)];
  return { kind, title, cat: cat || C.guessCategory(title), date: date || today, allDay: allDay && kind === 'block', start: allDay ? null : start, end: allDay || kind === 'task' ? null : end, repeat };
}

// ───────────── Suche ─────────────
const fold = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss');
/** Treffer in Titel, Notiz und Beschreibung; Kommendes zuerst, dann Vergangenes. Serien erscheinen einmal mit dem nächsten Termin. */
export function searchEntries(effs, query, today, { state, limit = 60 } = {}) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits = [], series = new Map();
  for (const e of effs) {
    const hay = fold(`${e.title} ${e.note || ''} ${e.description || ''}`);
    if (!words.every((w) => hay.includes(w))) continue;
    let date = e.date;
    if (e.repeat) {
      date = null;
      for (let i = 0, d = e.date > today ? e.date : today; i < 400 && !date; i++, d = C.addDays(d, 1)) if (C.seriesOccursOn(e, d, state) && !e.exceptions[d]?.deleted) date = e.exceptions[d]?.date || d;
      if (!date) date = e.date;
    }
    hits.push({ e, date });
  }
  hits.sort((a, b) => (a.date >= today) === (b.date >= today) ? (a.date >= today ? (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) : (a.date > b.date ? -1 : a.date < b.date ? 1 : 0)) || String(a.e.start || '').localeCompare(String(b.e.start || '')) : a.date >= today ? -1 : 1);
  const out = [];
  for (const h of hits) { // iCloud-Serien liegen als einzelne Termine vor: Titel + Uhrzeit nur einmal je Richtung zeigen
    const k = h.e.source === 'google' ? `${h.date >= today}|${h.e.title}|${h.e.start}|${h.e.calendarId}` : h.e.id;
    const first = series.get(k);
    if (first) { first.more++; continue; }
    const x = { ...h, more: 0 }; series.set(k, x); out.push(x);
    if (out.length >= limit) break;
  }
  return out;
}

// ───────────── Überblick ─────────────
/** Vereinigte Zeitspannen [[von, bis]] in Minuten */
function union(spans) {
  const out = [];
  for (const [a, b] of spans.filter(([x, y]) => y > x).sort((x, y) => x[0] - y[0])) { const l = out.at(-1); if (l && a <= l[1]) l[1] = Math.max(l[1], b); else out.push([a, b]); }
  return out;
}
const length = (spans) => union(spans).reduce((n, [a, b]) => n + b - a, 0);

/** Verplante Minuten je Kategorie; Überschneidungen derselben Kategorie zählen einmal */
export function minutesByCat(day) {
  return Object.fromEntries(C.CATS.map((c) => [c, length(day.blocks.filter((b) => b.cat === c).map((b) => [b.startMin, b.endMin]))]));
}
/** Freie Zeiten von mindestens `min` Minuten zwischen from und to */
export function freeSlots(day, { from = 8 * 60, to = 22 * 60, min = 60 } = {}) {
  const out = []; let at = from;
  for (const [a, b] of union(day.blocks.map((x) => [x.startMin, x.endMin]))) { if (Math.min(a, to) - at >= min) out.push([at, Math.min(a, to)]); at = Math.max(at, b); }
  if (to - at >= min) out.push([at, to]);
  return out;
}
/** Was läuft gerade, was kommt heute als Nächstes? */
export function nowAndNext(day, minutes) {
  const running = day.blocks.filter((b) => b.startMin <= minutes && minutes < b.endMin).sort((a, b) => b.startMin - a.startMin);
  const next = day.blocks.filter((b) => b.startMin > minutes).sort((a, b) => a.startMin - b.startMin)[0] || null;
  return { current: running[0] || null, next };
}
/** Eigene, einmalige Aufgaben aus den letzten `days` Tagen, die noch offen sind */
export function overdueTasks(effs, today, days = 60) {
  const from = C.addDays(today, -days);
  return effs.filter((e) => e.kind === 'task' && e.source === 'app' && !e.repeat && !e.done && e.date < today && e.date >= from).sort((a, b) => (a.date < b.date ? -1 : 1));
}
/** Einträge mit Countdown: nächster Termin ab heute, nächster zuerst. Mehrtägiges, das schon läuft, hat days = 0. */
export function countdowns(effs, today, { state } = {}) {
  const out = [];
  for (const e of effs) {
    if (!e.pin || (e.kind === 'task' && !e.repeat && e.done)) continue;
    let o = null;
    if (!e.repeat) { const x = C.makeOccurrence(e, e.date); if (x && (x.endDate > today ? x.endDate : x.date) >= today) o = x; }
    else {
      const cand = Object.keys(e.exceptions).filter((k) => C.isYmd(e.exceptions[k]?.date) && C.seriesOccursOn(e, k, state)).map((k) => C.makeOccurrence(e, k));
      for (let i = 0, d = e.date > today ? e.date : today; i < 1500; i++, d = C.addDays(d, 1)) {
        if (!C.seriesOccursOn(e, d, state)) continue;
        const x = C.makeOccurrence(e, d);
        if (x && x.date >= today && !x.done) { cand.push(x); break; }
      }
      o = cand.filter((x) => x && x.date >= today && !x.done).sort((a, b) => (a.date < b.date ? -1 : 1))[0] || null;
    }
    if (o) out.push({ o, days: Math.max(0, C.diffDays(today, o.date)) });
  }
  return out.sort((a, b) => a.days - b.days || a.o.title.localeCompare(b.o.title, 'de'));
}
/** Überschneidungen ab jetzt für `days` Tage; wiederkehrend gleiche Paare nur einmal */
export function conflicts(effs, today, minutes, { state, days = 14 } = {}) {
  const out = new Map();
  for (let i = 0; i < days; i++) {
    const date = C.addDays(today, i);
    for (const x of C.buildDay(null, date, { effs, filter: 'alle', state }).overlaps) {
      if (i === 0 && x.to <= minutes) continue;
      const k = [x.aTitle, x.bTitle].sort().join('\u0000');
      if (out.has(k)) out.get(k).more++; else out.set(k, { date, from: x.from, to: x.to, a: x.aTitle, b: x.bTitle, more: 0 });
    }
  }
  return [...out.values()];
}
export function fmtDur(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return h ? (m ? `${h} Std. ${m} Min.` : `${h} Std.`) : `${m} Min.`;
}
