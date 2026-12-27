// Abgleich Google → Tagesplan. Google bestimmt Titel, Zeiten, Beschreibung (Spalte google);
// Kategorie, Häkchen, Notiz und „ausgeblendet“ (Spalte data) werden hier nie geschrieben.
import * as C from './core.js';
import { env, ownerId, rest, rpc, SUPABASE_URL } from './server.js';
import { getEvent, listEvents, stopChannel, watchEvents } from './google.js';

const FAR_DAYS = 400;            // Serientermine weiter in der Zukunft holt der nächtliche Abgleich
const RENEW_MS = 2 * 86400000;   // Push-Kanal zwei Tage vor Ablauf erneuern
const eq = (v) => `eq.${encodeURIComponent(v)}`;

export const calendarIds = () => [...new Set(env('GCAL_CALENDAR_IDS').split(',').map((s) => s.trim()).filter(Boolean))];

function configError() {
  if (!calendarIds().length) return 'Secret GCAL_CALENDAR_IDS fehlt';
  if (!env('GOOGLE_SERVICE_ACCOUNT_JSON')) return 'Secret GOOGLE_SERVICE_ACCOUNT_JSON fehlt';
  return null;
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

/** Ein Abruf für einen Kalender. Schreibt erst, wenn alle Seiten vollständig da sind. */
async function fetchAndCommit(user, calendarId, owner, syncToken) {
  const today = C.berlinNow().date;
  let full = !syncToken, res;
  const from = C.addMonths(today, -1), to = C.addMonths(today, 12);
  const window = { timeMin: C.berlinISO(from), timeMax: C.berlinISO(to) };
  if (full) res = await listEvents(calendarId, window);
  else {
    try { res = await listEvents(calendarId, { syncToken }); }
    catch (e) {
      // 410: syncToken abgelaufen (400: ungültig) → sofort vollständig neu abgleichen
      if (e.status !== 410 && e.status !== 400) throw e;
      full = true;
      res = await listEvents(calendarId, window);
    }
  }
  const byId = new Map(); // letzter Stand je Termin gewinnt
  for (const ev of res.items) byId.set(ev.id, ev);
  const rows = [], gone = [];
  const take = async (ev) => {
    if (C.googleSkip(ev) || !ev.start) { gone.push(ev.id); return; }
    const g = C.googleEventToObj(ev, calendarId);
    if (g.recurringEventId && C.diffDays(today, g.date) > FAR_DAYS) { gone.push(ev.id); return; }
    rows.push({ id: await C.googleRowId(calendarId, ev.id), google: g, guessCat: C.guessCategory(g.title) });
  };
  for (const ev of byId.values()) await take(ev);

  if (full) {
    // Was liegt ab heute im Fenster und fehlt im vollständigen Ergebnis? Einzeln nachsehen, bevor etwas entfernt wird.
    const known = await allRows(user, `&google->>calendarId=${eq(calendarId)}`);
    const missing = known.filter(({ google: g }) => !g.gone && !byId.has(g.eventId) && (g.endDate || g.date) >= today && g.date < to).slice(0, 300);
    for (let i = 0; i < missing.length; i += 10) {
      await Promise.all(missing.slice(i, i + 10).map(async (r) => {
        const ev = await getEvent(calendarId, r.google.eventId);
        if (ev) await take(ev); else gone.push(r.google.eventId);
      }));
    }
  }
  const stat = await rpc('tagesplan_gcal_commit', { p_user: user, p_calendar: calendarId, p_owner: owner, p_rows: rows, p_gone: gone, p_today: today, p_sync_token: res.syncToken, p_full: full });
  return { ...stat, full, fetched: res.items.length };
}

/** Einen Kalender abgleichen: Sperre holen, arbeiten, freigeben, vorgemerkte Wünsche nachholen */
export async function syncCalendar(user, calendarId, mode) {
  let result = { calendar: calendarId, new: 0, changed: 0, gone: 0 };
  let want = mode;
  for (let round = 0; round < 4 && want; round++) {
    const owner = crypto.randomUUID();
    const [st] = await rpc('tagesplan_gcal_lock', { p_user: user, p_calendar: calendarId, p_owner: owner, p_mode: want });
    if (!st) return { ...result, busy: true }; // der andere Abgleich holt es nach
    let error = null;
    try {
      const r = await fetchAndCommit(user, calendarId, owner, want === 'full' ? null : st.sync_token);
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
    if (!g || g.gone) continue;
    let res = r.deleted || r.data?.hidden ? { match: null, dup: null } : C.detectDuplicate(g, own, C.stateOf(own));
    // abgehakter Hinweis verschwindet; der Schlüssel bleibt, damit er nur bei geänderten Zeiten wiederkommt
    if (res.dup && r.data?.dupDone === res.dup.key) res = { match: res.match, dup: { key: res.dup.key, text: null } };
    if (JSON.stringify([g.match ?? null, g.dup?.key ?? null, g.dup?.text ?? null]) !== JSON.stringify([res.match, res.dup?.key ?? null, res.dup?.text ?? null])) changes.push({ id: r.id, ...res });
  }
  if (changes.length) await rpc('tagesplan_gcal_set_dups', { p_user: user, p_rows: changes });
  await rest(`tagesplan_gcal_state?user_id=${eq(user)}`, { method: 'PATCH', body: { dup_checked_at: latest.updated_at }, headers: { Prefer: 'return=minimal' } });
}

/** Push-Kanäle anlegen bzw. rechtzeitig ersetzen (Google verlängert sie nicht von selbst) */
export async function ensureChannels(user) {
  const token = env('GCAL_WEBHOOK_TOKEN');
  const address = `${env('GCAL_WEBHOOK_BASE') || SUPABASE_URL}/functions/v1/gcal-webhook`;
  const out = [];
  for (const id of calendarIds()) {
    const where = `tagesplan_gcal_state?user_id=${eq(user)}&calendar_id=${eq(id)}`;
    const [st] = await rest(where);
    if (!st) continue;
    if (st.channel_id && new Date(st.channel_expires).getTime() > Date.now() + RENEW_MS) { out.push({ calendar: id, ok: true }); continue; }
    if (st.channel_tried_at && Date.now() - new Date(st.channel_tried_at).getTime() < 15 * 60000) continue;
    // Versuch atomar beanspruchen, damit parallele Läufe nicht zwei Kanäle anlegen
    const claim = await rest(`${where}&channel_tried_at=${st.channel_tried_at ? eq(st.channel_tried_at) : 'is.null'}`, { method: 'PATCH', body: { channel_tried_at: new Date().toISOString() }, headers: { Prefer: 'return=representation' } });
    if (!claim.length) continue;
    try {
      if (!token) throw new Error('Secret GCAL_WEBHOOK_TOKEN fehlt');
      const ch = await watchEvents(id, { id: crypto.randomUUID(), token, address });
      await rest(where, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { channel_id: ch.id, channel_resource_id: ch.resourceId, channel_expires: new Date(Number(ch.expiration) || Date.now() + 86400000).toISOString(), channel_error: null, channel_tried_at: null } });
      if (st.channel_id) await stopChannel(st.channel_id, st.channel_resource_id).catch(() => {});
      out.push({ calendar: id, ok: true, renewed: true });
    } catch (e) {
      const error = e.message || String(e);
      await rest(where, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { channel_error: error } });
      out.push({ calendar: id, ok: false, error });
    }
  }
  return out;
}

/** Kalender, die nicht mehr in GCAL_CALENDAR_IDS stehen: künftige Termine ausblenden, Kanal beenden */
async function dropRemovedCalendars(user) {
  const ids = calendarIds();
  for (const st of await rest(`tagesplan_gcal_state?user_id=${eq(user)}`)) {
    if (ids.includes(st.calendar_id)) continue;
    const owner = crypto.randomUUID();
    const [locked] = await rpc('tagesplan_gcal_lock', { p_user: user, p_calendar: st.calendar_id, p_owner: owner, p_mode: 'inc' });
    if (!locked) continue;
    const rows = await allRows(user, `&google->>calendarId=${eq(st.calendar_id)}`);
    await rpc('tagesplan_gcal_commit', { p_user: user, p_calendar: st.calendar_id, p_owner: owner, p_rows: [], p_gone: rows.map((r) => r.google.eventId), p_today: C.berlinNow().date, p_sync_token: null, p_full: false });
    if (st.channel_id) await stopChannel(st.channel_id, st.channel_resource_id).catch(() => {});
    await rest(`tagesplan_gcal_state?user_id=${eq(user)}&calendar_id=${eq(st.calendar_id)}`, { method: 'DELETE' });
  }
}

/** Status für die App: ältester Erfolg aller Kalender und alle Gründe */
async function writeStatus(user, fallbackError) {
  const ids = calendarIds();
  const states = (await rest(`tagesplan_gcal_state?user_id=${eq(user)}`)).filter((s) => ids.includes(s.calendar_id));
  const ok = ids.length && states.length === ids.length && states.every((s) => s.last_success);
  const errors = [...new Set(states.map((s) => s.last_error).filter(Boolean))];
  const body = { user_id: user, last_error: fallbackError || errors.join(' · ') || null };
  if (ok) body.last_success = states.map((s) => s.last_success).sort()[0];
  await rest('tagesplan_google_status?on_conflict=user_id', { method: 'POST', body, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
}

/** Kompletter Lauf. mode: 'inc' | 'full'; only: nur dieser Kalender (Push) */
export async function runSync(mode, only = null) {
  const user = ownerId();
  if (!user) return { error: 'Secret TP_USER_ID fehlt' };
  const bad = configError();
  if (bad) { await writeStatus(user, bad); return { error: bad }; }
  if (!only) await dropRemovedCalendars(user);
  const calendars = await Promise.all(calendarIds().filter((id) => !only || id === only).map((id) => syncCalendar(user, id, mode)));
  await refreshDuplicates(user);
  await writeStatus(user);
  const channels = only ? undefined : await ensureChannels(user);
  return { calendars, channels };
}
