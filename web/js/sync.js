// Sync zwischen Geräten über Supabase (local-first).
// - Anmeldung mit E-Mail + Passwort
// - Hochladen: nur user_id, id, data, deleted (updated_at setzt der Server, google schreibt nur der Server)
// - Nachladen: alles mit updated_at > letzter Stand − 10 s (Überlappung), beim Öffnen und beim Zurückkehren
// - Realtime: Änderungen anderer Geräte sofort
import * as S from './store.js';
import * as C from './core.js';

import { AUTH_STORAGE_KEY, SUPABASE_KEY, SUPABASE_URL } from './config.js';

const TABLE = 'tagesplan_entries';
const OVERLAP_MS = 10 * 1000;
const PAGE = 1000;

let sb = null;
let ui = { render() {}, renderStatus() {}, toast() {} };
let user = null;
let channel = null;
let pushTimer = null;
let pushing = false;
let pulling = null;
let state = { phase: 'local', error: null, lastOk: null, online: navigator.onLine, google: null };
let retryDelay = 2000;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hm = (d) => { const b = C.berlinNow(new Date(d)); return b.date === C.berlinNow().date ? b.time : `${b.date.slice(8, 10)}.${b.date.slice(5, 7)}. ${b.time}`; };

export function client() { return sb; }
export function currentUser() { return user; }

export async function init(hooks) {
  ui = { ...ui, ...hooks };
  if (!window.supabase || !window.supabase.createClient) { state.phase = 'local'; state.error = 'Sync-Bibliothek nicht geladen'; ui.renderStatus(); return; }
  sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: AUTH_STORAGE_KEY },
    realtime: { params: { eventsPerSecond: 20 } },
  });
  S.on((type, detail) => { if (type === 'change' && detail && detail.local) schedulePush(); });
  addEventListener('online', () => { state.online = true; kick(); });
  addEventListener('offline', () => { state.online = false; ui.renderStatus(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') kick(); });
  addEventListener('pageshow', (e) => { if (e.persisted) kick(); });
  setInterval(() => { if (document.visibilityState === 'visible') kick(); }, 5 * 60 * 1000);
  setInterval(() => ui.renderStatus(), 60 * 1000); // damit die 30-Minuten-Warnung auch ohne neue Daten erscheint

  sb.auth.onAuthStateChange((event, session) => {
    const u = session ? session.user : null;
    if (event === 'TOKEN_REFRESHED' && u && user && u.id === user.id) return;
    if ((u && u.id) !== (user && user.id)) setTimeout(() => onUser(u), 0);
  });
  const { data } = await sb.auth.getSession();
  await onUser(data.session ? data.session.user : null);
}

async function onUser(u) {
  user = u;
  if (channel) { sb.removeChannel(channel); channel = null; }
  state.google = null;
  googleTriedAt = 0;
  if (!u) { state.phase = 'local'; ui.renderStatus(); return; }
  const owner = S.getMeta('owner');
  if (owner && owner !== u.id) {
    // anderes Konto als zuletzt: lokale Daten des alten Kontos nicht vermischen
    S.clearAll();
  }
  S.setMeta('owner', u.id);
  state.phase = 'syncing';
  ui.renderStatus();
  subscribe();
  await kick();
}

function subscribe() {
  channel = sb.channel('tp-entries-' + user.id)
    .on('postgres_changes', { event: '*', schema: 'public', table: TABLE, filter: `user_id=eq.${user.id}` }, (payload) => {
      const r = payload.new;
      if (r && r.id) S.applyRemote([r]);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'tagesplan_google_status', filter: `user_id=eq.${user.id}` }, (payload) => {
      const g = payload.new;
      if (g && g.user_id) { state.google = { last_success: g.last_success, last_error: g.last_error }; ui.renderStatus(); }
    })
    .on('system', {}, (p) => {
      // Erst ab hier kommen Datenbank-Meldungen wirklich an (später als SUBSCRIBED) → Lücke davor schließen
      if (p && p.extension === 'postgres_changes' && p.status === 'ok') pullAgain();
    })
    .subscribe((status) => {
      state.realtime = status;
      if (status === 'SUBSCRIBED') pullAgain(); // Lücke seit Verbindungsabbruch schließen
      ui.renderStatus();
    });
}

/** Alles Anstehende erledigen: hochladen, dann nachladen */
export async function kick() {
  if (!user) return;
  await push();
  await pull();
  google();
}

// ───────── Google-Status und Auslöser beim Öffnen ─────────
const GOOGLE_EVERY_MS = 60 * 1000; // der Server drosselt zusätzlich selbst
let googleTriedAt = 0;

async function loadGoogleStatus() {
  const { data, error } = await sb.from('tagesplan_google_status').select('last_success,last_error').maybeSingle();
  if (!error) { state.google = data || {}; ui.renderStatus(); }
}

async function google() {
  if (!user || !navigator.onLine) return;
  const uid = user.id;
  try {
    await loadGoogleStatus();
    if (Date.now() - googleTriedAt < GOOGLE_EVERY_MS) return;
    googleTriedAt = Date.now();
    await sb.functions.invoke('gcal-sync', { body: { action: 'inc' } });
    if (user && user.id === uid) { await loadGoogleStatus(); await pull(); }
  } catch (e) { console.warn('Google-Abgleich', e); }
}

export function pullNow() { return pull(); }

/** Garantiert ein Nachladen, das nach diesem Aufruf beginnt (ein laufendes könnte die neueste Änderung verpassen) */
async function pullAgain() { if (pulling) await pulling; await pull(); }

async function pull() {
  if (!user || !navigator.onLine) return;
  if (pulling) return pulling;
  pulling = (async () => {
    try {
      const last = S.getMeta('lastPulled');
      const since = last ? new Date(new Date(last).getTime() - OVERLAP_MS).toISOString() : null;
      let maxTs = last || null;
      let from = 0;
      for (;;) {
        let q = sb.from(TABLE).select('id,data,google,deleted,updated_at').order('updated_at', { ascending: true }).order('id', { ascending: true }).range(from, from + PAGE - 1);
        if (since) q = q.gt('updated_at', since);
        const { data, error } = await q;
        if (error) throw error;
        if (data.length) {
          S.applyRemote(data);
          const lastTs = data[data.length - 1].updated_at;
          if (!maxTs || lastTs > maxTs) maxTs = lastTs;
        }
        if (data.length < PAGE) break;
        from += PAGE;
      }
      if (maxTs) S.setMeta('lastPulled', maxTs);
      ok();
    } catch (e) { fail(e); } finally { pulling = null; }
  })();
  return pulling;
}

function schedulePush() { clearTimeout(pushTimer); pushTimer = setTimeout(push, 300); }

async function push() {
  if (!user || pushing || !navigator.onLine) return;
  const dirty = S.dirtyRows();
  if (!dirty.length) return;
  pushing = true;
  try {
    for (let i = 0; i < dirty.length; i += 200) {
      const batch = dirty.slice(i, i + 200);
      const payload = batch.map((r) => ({ user_id: user.id, id: r.id, data: r.data || {}, deleted: !!r.deleted }));
      const { data, error } = await sb.from(TABLE).upsert(payload, { onConflict: 'user_id,id' }).select('id,updated_at');
      if (error) throw error;
      const ts = new Map((data || []).map((d) => [d.id, d.updated_at]));
      for (const r of batch) S.markClean(r.id, r.localTs, ts.get(r.id));
    }
    retryDelay = 2000;
    ok();
  } catch (e) {
    fail(e);
    setTimeout(push, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 60000);
  } finally {
    pushing = false;
  }
  if (S.dirtyRows().length && navigator.onLine && retryDelay === 2000) schedulePush();
}

function ok() { state.phase = 'ok'; state.error = null; state.lastOk = new Date().toISOString(); ui.renderStatus(); }
function fail(e) {
  console.warn('Sync', e);
  state.phase = 'error';
  state.error = (e && (e.message || e.error_description)) || String(e);
  if (/JWT|token|auth/i.test(state.error)) state.error = 'Anmeldung abgelaufen – bitte neu anmelden';
  ui.renderStatus();
}

export function statusHtml() {
  const parts = [];
  if (!user) parts.push('<span>Nur auf diesem Gerät gespeichert · <button data-action="menu-login">Anmelden für Sync</button></span>');
  else if (!state.online) parts.push(`<span class="warn">Offline – ${S.dirtyRows().length} Änderung(en) warten</span>`);
  else if (state.phase === 'error') parts.push(`<span class="err" title="${esc(state.error)}">Sync-Fehler: ${esc(state.error)}</span>`);
  else if (state.phase === 'syncing') parts.push('<span>Sync läuft …</span>');
  else parts.push(`<span>Sync ✓ ${state.lastOk ? hm(state.lastOk) : ''}</span>`);
  if (user && state.google !== null) parts.push(googleHtml(state.google));
  return parts.join('');
}

function googleHtml(g) {
  if (!g) return '';
  if (!g.last_success) return `<span class="warn">Google: noch kein Abgleich${g.last_error ? ' – ' + esc(g.last_error) : ''}</span>`;
  const age = Date.now() - new Date(g.last_success).getTime();
  if (age > 30 * 60 * 1000) {
    return `<span class="err">⚠ Google: letzter Abgleich ${hm(g.last_success)} (vor ${Math.round(age / 60000)} Min.)${g.last_error ? ' – Grund: ' + esc(g.last_error) : ' – Grund unbekannt (Server-Abgleich läuft nicht)'}</span>`;
  }
  return `<span${g.last_error ? ` class="warn" title="${esc(g.last_error)}"` : ''}>Google: zuletzt abgeglichen um ${hm(g.last_success)}${g.last_error ? ' (letzter Versuch fehlgeschlagen)' : ''}</span>`;
}

export function renderMenu(el) {
  if (!sb) { el.innerHTML = `<p class="err-text">Sync nicht verfügbar: ${esc(state.error || '')}</p>`; return; }
  if (user) {
    el.innerHTML = `<p class="muted" style="margin:0 0 8px">Angemeldet als <b>${esc(user.email)}</b><br>Nutzer-ID: <code style="user-select:all">${esc(user.id)}</code></p>
      <div class="menu-list"><button class="btn" id="sy-now">Jetzt synchronisieren</button><button class="btn danger" id="sy-out">Abmelden</button></div>`;
    el.querySelector('#sy-now').onclick = async () => { await kick(); ui.toast(state.phase === 'error' ? 'Sync-Fehler: ' + state.error : 'Synchronisiert.'); };
    el.querySelector('#sy-out').onclick = async () => {
      if (S.dirtyRows().length && !confirm('Es gibt noch nicht hochgeladene Änderungen. Trotzdem abmelden?')) return;
      await sb.auth.signOut({ scope: 'local' });
      S.clearAll();
      ui.toast('Abgemeldet. Lokale Daten dieses Kontos wurden entfernt.');
      el.closest('dialog')?.close();
    };
    return;
  }
  el.innerHTML = `<form id="sy-form" class="menu-list" autocomplete="on">
      <label class="f">E-Mail <input type="email" id="sy-mail" autocomplete="username" required></label>
      <label class="f">Passwort <input type="password" id="sy-pass" autocomplete="current-password" minlength="8" required></label>
      <div style="display:flex;gap:8px"><button class="btn primary" style="flex:1" type="submit">Anmelden</button><button class="btn" style="flex:1" type="button" id="sy-signup">Registrieren</button></div>
      <div class="err-text" id="sy-err" role="alert"></div>
      <p class="muted" style="margin:0">Einträge, die du vorher auf diesem Gerät angelegt hast, werden nach der Anmeldung hochgeladen.</p></form>`;
  const err = el.querySelector('#sy-err');
  const creds = () => ({ email: el.querySelector('#sy-mail').value.trim(), password: el.querySelector('#sy-pass').value });
  el.querySelector('#sy-form').onsubmit = async (e) => {
    e.preventDefault(); err.textContent = '';
    const { error } = await sb.auth.signInWithPassword(creds());
    if (error) { err.textContent = error.message === 'Invalid login credentials' ? 'E-Mail oder Passwort falsch.' : error.message; return; }
    ui.toast('Angemeldet.'); el.closest('dialog')?.close();
  };
  el.querySelector('#sy-signup').onclick = async () => {
    err.textContent = '';
    const c = creds();
    if (!c.email || c.password.length < 8) { err.textContent = 'Bitte E-Mail und ein Passwort mit mindestens 8 Zeichen eingeben.'; return; }
    const { data, error } = await sb.auth.signUp({ ...c, options: { emailRedirectTo: location.origin + location.pathname } });
    if (error) { err.textContent = /not allowed|disabled/i.test(error.message) ? 'Neuanmeldung ist abgeschaltet.' : error.message; return; }
    if (!data.session) err.textContent = 'Fast geschafft: Bitte den Link in der Bestätigungs-E-Mail öffnen und dich dann hier anmelden.';
    else { ui.toast('Konto angelegt und angemeldet.'); el.closest('dialog')?.close(); }
  };
}
