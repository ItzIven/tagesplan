// Abgleich iCloud-Kalender → Tagesplan (nur lesend). iCloud bestimmt Titel, Zeiten, Beschreibung; Kategorie, Häkchen,
// Notiz und „ausgeblendet“ (Spalte data) werden hier nie geschrieben.
// Die Spalte `google` und die Tabellen tagesplan_gcal_* / tagesplan_google_status heißen aus der ersten Fassung so;
// sie enthalten jetzt die Daten aus iCloud.
import * as C from './core.js';
import { CalError, createClient } from './caldav.js';
import { expandIcs } from './ics.js';
import { env, ownerId, rest, rpc } from './server.js';

const ACCOUNT = '_icloud';           // Zustandszeile für die Anmeldung selbst
const AUTH_PAUSE_MS = 30 * 60000;    // nach abgelehnter Anmeldung nicht weiter probieren, sonst sperrt Apple evtl. das Konto
const MAX_LOOKUPS = 300;
const eq = (v) => `eq.${encodeURIComponent(v)}`;
const dayMs = (s) => new Date(C.berlinISO(s)).getTime();

function configError() {
  if (!env('ICLOUD_USER')) return 'Secret ICLOUD_USER fehlt';
  if (!env('ICLOUD_APP_PASSWORD')) return 'Secret ICLOUD_APP_PASSWORD fehlt';
  return null;
}
const client = () => createClient({ user: env('ICLOUD_USER'), password: env('ICLOUD_APP_PASSWORD'), base: env('ICLOUD_BASE') || undefined }); // ICLOUD_BASE nur für lokale Tests

/** Optionale Auswahl über ICLOUD_CALENDARS (Namen mit Komma). Ein unbekannter Name bricht ab, damit ein Tippfehler nichts ausblendet. */
export function pickCalendars(list, names) {
  const want = names.split(',').map((s) => s.trim()).filter(Boolean);
  if (!want.length) return list;
  const low = (s) => s.normalize('NFC').toLowerCase();
  const unknown = want.filter((w) => !list.some((c) => low(c.name) === low(w)));
  if (unknown.length) throw new CalError(`ICLOUD_CALENDARS: „${unknown.join('“, „')}“ gibt es nicht. Vorhanden: ${list.map((c) => c.name).join(', ')}`);
  return list.filter((c) => want.some((w) => low(c.name) === low(w)));
}

/** Alle Zeilen des Nutzers (seitenweise) */
async function allRows(user, extra = '') {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const part = await rest(`tagesplan_entries?select=id,data,google,deleted,updated_at&user_id=${eq(user)}${extra}&order=id&limit=1000&offset=${from}`);
    out.push(...part);
    if (part.length < 1000) return out;
  }
}

/** Ein Abruf für einen Kalender. Schreibt erst, wenn alle Antworten vollständig da sind. */
async function fetchAndCommit(user, cal, ctx, owner, lastTag) {
  // Unveränderter Kalender (gleiches ctag): nichts zu tun
  if (lastTag && cal.ctag && lastTag === cal.ctag) return { new: 0, changed: 0, gone: 0, full: false, fetched: 0 };
  const today = C.berlinNow().date;
  const from = C.addMonths(today, -1), to = C.addMonths(today, 12);
  const files = await ctx.icloud.resources(cal, dayMs(from), dayMs(to));

  const rows = new Map(), unreadable = new Set();
  let complete = true;
  const read = (path, ics, a, b) => {
    try { return expandIcs(ics, a, b, ctx.me); }
    catch (e) { console.warn('Termin nicht lesbar:', e.message); unreadable.add(path); return null; } // Inhalt nie protokollieren
  };
  const take = async (ev, path) => {
    if (ev.skip) return;
    const id = await C.calRowId(cal.id, ev.id);
    rows.set(id, { id, google: C.calEventToObj({ ...ev, path, calendarName: cal.name }, cal.id), guessCat: C.guessCategory(ev.summary) });
  };
  for (const [path, ics] of files) for (const ev of read(path, ics, from, to) || []) await take(ev, path);

  // Was liegt ab heute im Fenster und fehlt im Ergebnis? Fehlt die ganze Datei, einzeln nachsehen, bevor etwas entfernt wird.
  const known = (await allRows(user, `&google->>calendarId=${eq(cal.id)}`))
    .filter((r) => !r.google.gone && !rows.has(r.id) && (r.google.endDate || r.google.date) >= today && r.google.date < to);
  const gone = [], lookup = new Map();
  for (const r of known) {
    const path = r.google.path;
    if (unreadable.has(path)) continue;
    if (!path || files.has(path)) gone.push(r.google.eventId);
    else lookup.set(path, [...(lookup.get(path) || []), r]);
  }
  const paths = [...lookup.keys()];
  if (paths.length > MAX_LOOKUPS) complete = false; // Rest beim nächsten Lauf
  const todo = paths.slice(0, MAX_LOOKUPS);
  for (let i = 0; i < todo.length; i += 10) {
    await Promise.all(todo.slice(i, i + 10).map(async (path) => {
      const ics = await ctx.icloud.resource(cal, path);
      const evs = ics === null ? [] : read(path, ics, '1990-01-01', C.addMonths(today, 120));
      if (!evs) return;
      const byId = new Map(evs.map((e) => [e.id, e]));
      for (const r of lookup.get(path)) { // z. B. aus dem Zeitraum hinaus verschoben: neuen Stand übernehmen
        const ev = byId.get(r.google.eventId);
        if (ev && !ev.skip) await take(ev, path); else gone.push(r.google.eventId);
      }
    }));
  }
  const stat = await rpc('tagesplan_gcal_commit', { p_user: user, p_calendar: cal.id, p_owner: owner, p_rows: [...rows.values()], p_gone: gone, p_today: today, p_sync_token: complete ? cal.ctag : null, p_full: true });
  return { ...stat, full: true, fetched: files.size };
}

/** Einen Kalender abgleichen: Sperre holen, arbeiten, freigeben, vorgemerkte Wünsche nachholen */
async function syncCalendar(user, cal, ctx, mode) {
  const calendarId = cal.id;
  let result = { calendar: cal.name, new: 0, changed: 0, gone: 0 };
  let want = mode;
  for (let round = 0; round < 4 && want; round++) {
    const owner = crypto.randomUUID();
    const [st] = await rpc('tagesplan_gcal_lock', { p_user: user, p_calendar: calendarId, p_owner: owner, p_mode: want });
    if (!st) return { ...result, busy: true }; // der andere Abgleich holt es nach
    let error = null;
    try {
      const r = await fetchAndCommit(user, cal, ctx, owner, want === 'full' ? null : st.sync_token);
      result = { ...result, new: result.new + r.new, changed: result.changed + r.changed, gone: result.gone + r.gone, full: result.full || r.full, fetched: r.fetched };
    } catch (e) { error = e.message || String(e); console.error('Abgleich', error); }
    want = await rpc('tagesplan_gcal_unlock', { p_user: user, p_calendar: calendarId, p_owner: owner, p_error: error });
    if (error) return { ...result, error };
  }
  return result;
}

/** Doppelte neu bestimmen, wenn sich seit dem letzten Mal irgendein Eintrag geändert hat */
export async function refreshDuplicates(user) {
  const states = await rest(`tagesplan_gcal_state?select=dup_checked_at&user_id=${eq(user)}&order=dup_checked_at.asc.nullsfirst&limit=1`);
  const since = states[0]?.dup_checked_at;
  const [latest] = await rest(`tagesplan_entries?select=updated_at&user_id=${eq(user)}&order=updated_at.desc&limit=1`);
  if (!latest || (since && latest.updated_at <= since)) return;
  const rows = await allRows(user);
  const own = rows.filter((r) => !r.google && !r.deleted);
  const changes = [];
  for (const r of rows) {
    const g = r.google;
    if (!g || g.gone || g.type === 'reminder') continue;
    let res = r.deleted || r.data?.hidden ? { match: null, dup: null } : C.detectDuplicate(g, own, C.stateOf(own));
    // abgehakter Hinweis verschwindet; der Schlüssel bleibt, damit er nur bei geänderten Zeiten wiederkommt
    if (res.dup && r.data?.dupDone === res.dup.key) res = { match: res.match, dup: { key: res.dup.key, text: null } };
    if (JSON.stringify([g.match ?? null, g.dup?.key ?? null, g.dup?.text ?? null]) !== JSON.stringify([res.match, res.dup?.key ?? null, res.dup?.text ?? null])) changes.push({ id: r.id, ...res });
  }
  if (changes.length) await rpc('tagesplan_gcal_set_dups', { p_user: user, p_rows: changes });
  await rest(`tagesplan_gcal_state?user_id=${eq(user)}`, { method: 'PATCH', body: { dup_checked_at: latest.updated_at }, headers: { Prefer: 'return=minimal' } });
}

/** Kalender, die es in iCloud nicht mehr gibt oder die abgewählt sind: künftige Termine ausblenden */
async function dropRemovedCalendars(user, ids) {
  for (const st of await rest(`tagesplan_gcal_state?user_id=${eq(user)}`)) {
    if (st.calendar_id === ACCOUNT || ids.includes(st.calendar_id)) continue;
    const owner = crypto.randomUUID();
    const [locked] = await rpc('tagesplan_gcal_lock', { p_user: user, p_calendar: st.calendar_id, p_owner: owner, p_mode: 'inc' });
    if (!locked) continue;
    const rows = await allRows(user, `&google->>calendarId=${eq(st.calendar_id)}`);
    await rpc('tagesplan_gcal_commit', { p_user: user, p_calendar: st.calendar_id, p_owner: owner, p_rows: [], p_gone: rows.map((r) => r.google.eventId), p_today: C.berlinNow().date, p_sync_token: null, p_full: false });
    await rest(`tagesplan_gcal_state?user_id=${eq(user)}&calendar_id=${eq(st.calendar_id)}`, { method: 'DELETE' });
  }
}

/** Status für die App: ältester Erfolg aller Kalender und alle Gründe */
async function writeStatus(user, ids, fallbackError) {
  const states = ids.length ? (await rest(`tagesplan_gcal_state?user_id=${eq(user)}`)).filter((s) => ids.includes(s.calendar_id)) : [];
  const ok = ids.length && states.length === ids.length && states.every((s) => s.last_success);
  const errors = [...new Set(states.map((s) => s.last_error).filter(Boolean))];
  const body = { user_id: user, last_error: fallbackError || errors.join(' · ') || null };
  if (ok) body.last_success = states.map((s) => s.last_success).sort()[0];
  await rest('tagesplan_google_status?on_conflict=user_id', { method: 'POST', body, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
}

/** Abgelehnte Anmeldung merken (error) bzw. Merker löschen (null) */
async function rememberAuth(user, error) {
  if (!error) { await rest(`tagesplan_gcal_state?user_id=${eq(user)}&calendar_id=${eq(ACCOUNT)}`, { method: 'DELETE' }); return; }
  await rest('tagesplan_gcal_state?on_conflict=user_id,calendar_id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: { user_id: user, calendar_id: ACCOUNT, last_error: error, last_error_at: new Date().toISOString() } });
}

/** Kompletter Lauf. mode: 'inc' (nur geänderte Kalender) | 'full' (alle, rückt auch das Zeitfenster weiter) */
export async function runSync(mode) {
  const user = ownerId();
  if (!user) return { error: 'Secret TP_USER_ID fehlt' };
  const fail = async (error) => { await writeStatus(user, [], error); return { error }; };
  const bad = configError();
  if (bad) return fail(bad);
  const [auth] = await rest(`tagesplan_gcal_state?select=last_error,last_error_at&user_id=${eq(user)}&calendar_id=${eq(ACCOUNT)}`);
  if (auth?.last_error && Date.now() - new Date(auth.last_error_at).getTime() < AUTH_PAUSE_MS) return { error: auth.last_error, paused: true };

  const icloud = client();
  let me, cals;
  try {
    const all = await icloud.calendars();
    me = all.me;
    cals = pickCalendars(all.list, env('ICLOUD_CALENDARS'));
  } catch (e) {
    if (!(e instanceof CalError)) throw e;
    const error = e.auth ? `${e.message}. Nächster Versuch nach 30 Minuten` : e.message;
    if (e.auth) await rememberAuth(user, error);
    return fail(error);
  }
  if (auth) await rememberAuth(user, null);
  const ids = cals.map((c) => c.id);
  await dropRemovedCalendars(user, ids);
  const calendars = [];
  for (const cal of cals) calendars.push(await syncCalendar(user, cal, { icloud, me }, mode));
  await refreshDuplicates(user);
  await writeStatus(user, ids);
  return { calendars };
}
