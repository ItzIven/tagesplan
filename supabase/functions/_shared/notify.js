// Welche Mitteilungen sind gerade fällig? Reine Logik ohne Netz und Datenbank.
import * as C from './core.js';

const LATE_MS = 15 * 60000; // nach einem Ausfall höchstens so viel verspätet, sonst gar nicht
const MORNING_MS = 60 * 60000;
export const PUSH_DEFAULTS = { morning: '07:00', lead: 30, scope: 'eigene' };

/** Einstellungen aus der gemeinsamen Zeile; Ungültiges fällt auf den Standard zurück. morning '' und lead -1 heißen: aus. */
export function pushSettings(rows) {
  const p = rows.find((r) => r.id === C.SETTINGS_ID && !r.deleted)?.data?.push || {};
  return {
    morning: p.morning === '' || (C.isHm(p.morning) && p.morning !== '24:00') ? p.morning : PUSH_DEFAULTS.morning,
    lead: [-1, 0, 10, 15, 30, 60, 120].includes(p.lead) ? p.lead : PUSH_DEFAULTS.lead,
    scope: p.scope === 'alle' ? 'alle' : 'eigene',
  };
}
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const inWords = (min) => (min <= 0 ? 'Jetzt' : min === 1 ? 'In 1 Minute' : min < 60 ? `In ${min} Minuten` : min % 60 ? `In ${Math.floor(min / 60)} Std. ${min % 60} Min.` : min === 60 ? 'In 1 Stunde' : `In ${min / 60} Stunden`);

/** Morgenüberblick als Text; null, wenn nichts ansteht */
export function morningText(rows, date) {
  const state = C.stateOf(rows), effs = C.effectiveAll(rows), d = C.buildDay(null, date, { effs, state });
  const lines = [];
  for (const b of d.allDayBlocks) lines.push(b.title);
  for (const b of d.blocks) if (!b.continued) lines.push(`${b.start} ${b.title}`);
  const open = [...d.blocks.flatMap((b) => b.tasks), ...d.looseTasks].filter((t) => !t.done);
  const late = effs.filter((e) => e.kind === 'task' && e.source === 'app' && !e.repeat && !e.done && e.date < date && e.date >= C.addDays(date, -60)).length;
  const shown = lines.slice(0, 5).map((l) => cut(l, 60));
  if (lines.length > 5) shown.push(`und ${lines.length - 5} weitere`);
  if (open.length) shown.push(open.length === 1 ? `Aufgabe: ${cut(open[0].title, 60)}` : `${open.length} Aufgaben offen`);
  if (late) shown.push(late === 1 ? '1 Aufgabe liegen geblieben' : `${late} Aufgaben liegen geblieben`);
  const next = C.countdowns(effs, date, { state }).find((x) => x.days > 0 && x.days <= 14);
  if (next) shown.push(`${next.days === 1 ? 'Noch 1 Tag' : `Noch ${next.days} Tage`}: ${cut(next.o.title, 50)}`);
  if (!shown.length) return null;
  const p = C.parseYmd(date);
  return { title: `${d.weekday}, ${p.d}. ${C.MONTHS[p.m - 1]}`, body: shown.join('\n') };
}

/** Fällige Mitteilungen: [{ key, title, body, date }]. key ist je Anlass gleich, damit jede nur einmal rausgeht. */
export function dueNotifications(rows, now = new Date()) {
  const s = pushSettings(rows), ms = now.getTime(), today = C.berlinNow(now).date, out = [];
  if (s.morning) {
    const at = C.berlinToDate(today, s.morning).getTime();
    if (ms >= at && ms < at + MORNING_MS) { const t = morningText(rows, today); if (t) out.push({ key: `m:${today}`, date: today, ...t }); }
  }
  if (s.lead < 0) return out;
  const state = C.stateOf(rows), effs = C.effectiveAll(rows).filter((e) => e.source === 'app' || (s.scope === 'alle' && e.source === 'google'));
  for (const date of [today, C.addDays(today, 1)]) {
    const d = C.buildDay(null, date, { effs, state });
    for (const b of d.blocks) {
      if (b.continued) continue;
      const start = C.berlinToDate(date, b.start).getTime(), at = start - s.lead * 60000;
      if (ms < at || ms >= at + LATE_MS || ms > start + 5 * 60000) continue;
      out.push({ key: `b:${b.id}:${date}:${b.start}`, date, title: cut(b.title, 80), body: `${inWords(Math.round((start - ms) / 60000))}, ${b.start}${b.end ? `–${b.end}` : ''} · ${C.CAT_NAMES[b.cat]}${b.note ? `\n${cut(b.note.replace(/\s+/g, ' '), 120)}` : ''}` });
    }
    for (const t of [...d.blocks.flatMap((b) => b.tasks), ...d.looseTasks]) {
      if (t.source !== 'app' || t.done || !t.start || t.allDay) continue;
      const at = C.berlinToDate(date, t.start).getTime();
      if (ms >= at && ms < at + LATE_MS) out.push({ key: `t:${t.id}:${date}:${t.start}`, date, title: cut(t.title, 80), body: `Aufgabe, ${t.start} · ${C.CAT_NAMES[t.cat]}` });
    }
  }
  return out;
}
