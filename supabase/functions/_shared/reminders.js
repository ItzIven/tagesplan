// Erinnerungen aus dem iPhone-Kurzbefehl: je Zeile „Fälligkeit|Liste|Titel“. Reine Logik, ohne Netz.
import * as C from './core.js';

const MONTHS = ['jan', 'feb', 'mär', 'apr', 'mai', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dez'];
const pad = (n) => String(n).padStart(2, '0');

/** Datum aus dem Kurzbefehl (ISO 8601 oder deutsche Schreibweisen) → { date, start } | null. 00:00 gilt als „ohne Uhrzeit“. */
export function parseDue(text) {
  const s = text.normalize('NFC').replace(/[\u00a0\u202f]/g, ' ').trim();
  let date, time = null, m;
  if ((m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/.exec(s))) {
    [, date, time = null] = m;
    if (!C.isYmd(date)) return null;
    if (m[3]) {
      const ms = Date.parse(`${date}T${time}:00${m[3].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2')}`);
      if (Number.isNaN(ms)) return null;
      const b = C.isoToBerlin(new Date(ms).toISOString()); date = b.date; time = b.time;
    }
  } else if ((m = /^(?:\p{L}+\.?,?\s+)?(\d{1,2})\.\s*(?:(\d{1,2})\.|(\p{L}+)\.?)\s*(\d{4}|\d{2})(?:,?\s*(?:um\s*)?(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*Uhr)?)?$/u.exec(s))) {
    const mon = m[2] ? +m[2] : MONTHS.indexOf(m[3].toLowerCase().replace(/^mrz/, 'mär').slice(0, 3)) + 1;
    date = `${m[4].length === 2 ? '20' + m[4] : m[4]}-${pad(mon)}-${pad(m[1])}`;
    if (m[5]) time = `${pad(m[5])}:${m[6]}`;
  } else return null;
  if (!C.isYmd(date) || (time && (!C.isHm(time) || time > '23:59'))) return null;
  return { date, start: time === '00:00' ? null : time };
}

/** Ganzer Text → Zeilen für die Datenbank. Wirft bei unlesbaren Zeilen, damit nichts still verloren geht. */
export async function parseReminders(text) {
  const rows = [], count = new Map();
  let undated = 0;
  const lines = text.replace(/^\ufeff/, '').split(/\r\n|\r|\n/).filter((l) => l.trim());
  for (const [i, line] of lines.entries()) {
    const m = /^([^|]*)\|([^|]*)\|(.*)$/.exec(line);
    if (!m) throw new Error(`Zeile ${i + 1} ist unvollständig. Erwartet: Fälligkeit|Liste|Titel`);
    const [due, list, title] = m.slice(1).map((x) => x.trim());
    if (!due) { undated++; continue; }
    const d = parseDue(due);
    if (!d) throw new Error(`Zeile ${i + 1}: Datum „${due.slice(0, 40)}“ nicht erkannt. Im Kurzbefehl ISO 8601 wählen`);
    const calendarId = `erinnerung:${list}`, base = `${title}\u0000${d.date}\u0000${d.start || ''}`;
    const n = (count.get(calendarId + base) || 0) + 1; count.set(calendarId + base, n); // gleiche Erinnerung zweimal
    rows.push({
      id: 'r' + (await C.calRowId(calendarId, `${base}\u0000${n}`)).slice(1),
      google: { type: 'reminder', calendarId, calendarName: list || 'Erinnerungen', title: title.slice(0, 500) || '(ohne Titel)', date: d.date, endDate: null, allDay: false, start: d.start, end: null },
      guessCat: C.guessCategory(title),
    });
  }
  return { rows, undated, lines: lines.length };
}
