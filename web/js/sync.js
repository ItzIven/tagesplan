// Sync zwischen Geräten über Supabase (local-first).
// - Anmeldung mit E-Mail + Passwort
// - Hochladen: nur user_id, id, data, deleted (updated_at setzt der Server, Spalte google (iCloud) schreibt nur der Server)
// - Nachladen: alles mit updated_at > letzter Stand − 10 s (Überlappung), beim Öffnen und beim Zurückkehren
// - Realtime: Änderungen anderer Geräte sofort
import * as S from './store.js';
import * as C from './core.js';

import { AUTH_STORAGE_KEY, SUPABASE_KEY, SUPABASE_URL } from './config.js';

const TABLE = 'tagesplan_entries';
const OVERLAP_MS = 10 * 1000;
const PAGE = 1000;

let sb = null;
let ui = { render() {}, renderStatus() {}, toast() {}, openMenu() {}, onLogin() {}, async beforeLogout() {} };
let user = null;
let channel = null;
let pushTimer = null;
let pushing = false;
let pulling = null;
let epoch = 0;
let state = { phase: 'local', error: null, lastOk: null, online: navigator.onLine, google: null };
let retryDelay = 2000;
let recovering = false; // über den Link „Passwort vergessen“ geöffnet

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hm = (d) => { const b = C.berlinNow(new Date(d)); return b.date === C.berlinNow().date ? b.time : `${b.date.slice(8, 10)}.${b.date.slice(5, 7)}. ${b.time}`; };

export function client() { return sb; }
export function currentUser() { return user; }

export async function init(hooks) {
  ui = { ...ui, ...hooks };
  if (!window.supabase || !window.supabase.createClient) { state.phase = 'local'; state.error = 'Sync-Bibliothek nicht geladen'; ui.renderStatus(); return; }
  const hash = new URLSearchParams(location.hash.slice(1)), linkError = hash.get('error_code');
  // Ein App-Update lädt die Seite direkt nach dem Öffnen neu; der Wunsch „neues Passwort“ muss das überstehen
  if (hash.get('type') === 'recovery') sessionStorage.setItem('tp.recovery', String(Date.now()));
  if (linkError) {
    history.replaceState(null, '', location.pathname + location.search);
    ui.toast(linkError === 'otp_expired' ? 'Der Link ist abgelaufen oder wurde schon benutzt. Bitte neu anfordern.' : 'Der Link aus der E-Mail hat nicht funktioniert.');
  }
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
    if (event === 'PASSWORD_RECOVERY') { recovering = true; setTimeout(async () => { if (!user || user.id !== u?.id) await onUser(u); ui.openMenu(); }, 0); return; }
    if (event === 'TOKEN_REFRESHED' && u && user && u.id === user.id) return;
    if ((u && u.id) !== (user && user.id)) setTimeout(() => onUser(u), 0);
  });
  const { data } = await sb.auth.getSession();
  await onUser(data.session ? data.session.user : null);
  if (user && !recovering && Date.now() - Number(sessionStorage.getItem('tp.recovery') || 0) < 60000) { recovering = true; ui.openMenu(); }
}

/** Laufende Abrufe des bisherigen Kontos entwerten */
function newEpoch() { epoch++; pulling = null; pushing = false; clearTimeout(pushTimer); }

async function onUser(u) {
  newEpoch();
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
  ui.onLogin();
  await kick();
}

function subscribe() {
  const ep = epoch;
  channel = sb.channel('tp-entries-' + user.id)
    .on('postgres_changes', { event: '*', schema: 'public', table: TABLE, filter: `user_id=eq.${user.id}` }, (payload) => {
      const r = payload.new;
      if (ep === epoch && r && r.id) S.applyRemote([r]);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'tagesplan_google_status', filter: `user_id=eq.${user.id}` }, (payload) => {
      const g = payload.new;
      if (ep === epoch && g && g.user_id) { state.google = { last_success: g.last_success, last_error: g.last_error }; ui.renderStatus(); }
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

/** Alles Anstehende erledigen: nachladen, dann hochladen */
export async function kick() {
  if (!user) return;
  await pull(); // erst holen, damit Offline-Änderungen auf dem neuesten Stand aufsetzen
  await push();
  google();
}

// ───────── iCloud-Status und Auslöser beim Öffnen ─────────
const GOOGLE_EVERY_MS = 60 * 1000; // der Server drosselt zusätzlich selbst
let googleTriedAt = 0;

async function loadGoogleStatus() {
  const ep = epoch;
  const { data, error } = await sb.from('tagesplan_google_status').select('last_success,last_error').maybeSingle();
  if (!error && ep === epoch) { state.google = data; ui.renderStatus(); } // keine Zeile: der Abgleich ist für dieses Konto nicht eingerichtet
}

async function google() {
  if (!user || !navigator.onLine) return;
  const uid = user.id;
  try {
    await loadGoogleStatus();
    if (Date.now() - googleTriedAt < GOOGLE_EVERY_MS) return;
    googleTriedAt = Date.now();
    const { error } = await sb.functions.invoke('gcal-sync', { body: { action: 'inc' } });
    if (error && error.context && error.context.status === 403 && user && user.id === uid) googleTriedAt = Infinity; // nicht das Besitzerkonto
    if (user && user.id === uid) { await loadGoogleStatus(); await pull(); }
  } catch (e) { console.warn('iCloud-Abgleich', e); }
}

export function pullNow() { return pull(); }

/** Garantiert ein Nachladen, das nach diesem Aufruf beginnt (ein laufendes könnte die neueste Änderung verpassen) */
async function pullAgain() { if (pulling) await pulling; await pull(); }

async function pull() {
  if (!user || !navigator.onLine) return;
  if (pulling) return pulling;
  const ep = epoch; // wechselt beim Ab- oder Ummelden: dann darf nichts mehr geschrieben werden
  const run = (async () => {
    try {
      const last = S.getMeta('lastPulled');
      const since = last ? new Date(new Date(last).getTime() - OVERLAP_MS).toISOString() : null;
      let maxTs = last || null;
      let from = 0;
      for (;;) {
        let q = sb.from(TABLE).select('id,data,google,deleted,updated_at').eq('user_id', user.id).order('updated_at', { ascending: true }).order('id', { ascending: true }).range(from, from + PAGE - 1);
        if (since) q = q.gt('updated_at', since);
        const { data, error } = await q;
        if (ep !== epoch) return;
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
    } catch (e) { if (ep === epoch) fail(e); } finally { if (pulling === run) pulling = null; }
  })();
  pulling = run;
  return run;
}

function schedulePush() { clearTimeout(pushTimer); pushTimer = setTimeout(push, 300); }

/** Neue Zeilen gesammelt anlegen */
async function pushNew(batch, uid, ep) {
  const payload = batch.map((r) => ({ user_id: uid, id: r.id, data: r.data || {}, deleted: !!r.deleted }));
  const { data, error } = await sb.from(TABLE).upsert(payload, { onConflict: 'user_id,id' }).select('id,updated_at');
  if (ep !== epoch) return;
  if (error) throw error;
  const ts = new Map((data || []).map((d) => [d.id, d.updated_at]));
  for (const r of batch) S.markClean(r.id, r.localTs, ts.get(r.id), { data: r.data, deleted: r.deleted });
}

/** Bekannte Zeile nur ändern, wenn der Server noch den Stand hat, auf dem die Änderung beruht; sonst erst zusammenführen */
async function pushKnown(r, uid, ep) {
  const { data, error } = await sb.from(TABLE).update({ data: r.data || {}, deleted: !!r.deleted }).eq('user_id', uid).eq('id', r.id).eq('updated_at', r.updated_at).select('id,updated_at');
  if (ep !== epoch) return;
  if (error) throw error;
  if (data.length) { S.markClean(r.id, r.localTs, data[0].updated_at, { data: r.data, deleted: r.deleted }); return; }
  const cur = await sb.from(TABLE).select('id,data,google,deleted,updated_at').eq('user_id', uid).eq('id', r.id).maybeSingle();
  if (ep !== epoch) return;
  if (cur.error) throw cur.error;
  if (cur.data) S.applyRemote([cur.data]); // bleibt „dirty“, wenn danach noch etwas hochzuladen ist
  else await pushNew([r], uid, ep);
}

async function push() {
  if (!user || pushing || !navigator.onLine) return;
  // Kopien: der Speicher kann sich während des Hochladens weiter ändern
  const dirty = S.dirtyRows().map((r) => ({ ...r }));
  if (!dirty.length) return;
  pushing = true;
  const ep = epoch, uid = user.id;
  let good = false;
  try {
    const fresh = dirty.filter((r) => !r.updated_at), known = dirty.filter((r) => r.updated_at);
    for (let i = 0; i < fresh.length && ep === epoch; i += 200) await pushNew(fresh.slice(i, i + 200), uid, ep);
    for (let i = 0; i < known.length && ep === epoch; i += 10) await Promise.all(known.slice(i, i + 10).map((r) => pushKnown(r, uid, ep)));
    if (ep !== epoch) return;
    retryDelay = 2000;
    good = true;
    ok();
  } catch (e) {
    if (ep !== epoch) return;
    fail(e);
    setTimeout(push, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 60000);
  } finally {
    if (ep === epoch) pushing = false;
  }
  if (good && S.dirtyRows().length && navigator.onLine) schedulePush();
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

const ago = (ms) => { const m = Math.round(ms / 60000); return m < 120 ? `${m} Min.` : m < 2880 ? `${Math.round(m / 60)} Std.` : `${Math.round(m / 1440)} Tagen`; };
function googleHtml(g) {
  if (!g) return '';
  if (!g.last_success) return `<span class="warn">iCloud: noch kein Abgleich${g.last_error ? ' – ' + esc(g.last_error) : ''}</span>`;
  const age = Date.now() - new Date(g.last_success).getTime();
  if (age > 30 * 60 * 1000) {
    return `<span class="err">⚠ iCloud: letzter Abgleich ${hm(g.last_success)} (vor ${ago(age)})${g.last_error ? ' – Grund: ' + esc(g.last_error) : ' – Grund unbekannt (Server-Abgleich läuft nicht)'}</span>`;
  }
  return `<span${g.last_error ? ` class="warn" title="${esc(g.last_error)}"` : ''}>iCloud: zuletzt abgeglichen um ${hm(g.last_success)}${g.last_error ? ' (letzter Versuch fehlgeschlagen)' : ''}</span>`;
}

const IMPORT_URL = `${SUPABASE_URL}/functions/v1/erinnerungen`;
/** Erinnerungen: Schlüssel für den iPhone-Kurzbefehl erzeugen (wird nur einmal angezeigt) */
export async function renderReminders(el) {
  if (!sb || !user) return;
  const uid = user.id;
  const { data } = await sb.from('tagesplan_google_status').select('reminders_at').maybeSingle();
  if (!user || user.id !== uid) return;
  el.innerHTML = `<h4 style="margin:0 0 8px;font-size:13px;color:var(--muted)">Erinnerungen vom iPhone</h4>
    <p class="muted" style="margin:0 0 8px">${data?.reminders_at ? `Zuletzt empfangen: ${esc(new Date(data.reminders_at).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }))}` : 'Noch nichts empfangen. Dafür brauchst du einen Kurzbefehl auf dem iPhone.'}</p>
    <div class="menu-list"><button class="btn" id="rm-new">Schlüssel für den Kurzbefehl erzeugen</button></div>`;
  el.querySelector('#rm-new').onclick = async () => {
    if (!confirm('Neuen Schlüssel erzeugen? Ein früherer Schlüssel gilt dann nicht mehr.')) return;
    const { data: key, error } = await sb.rpc('tagesplan_new_import_token');
    if (error) { ui.toast('Schlüssel konnte nicht erzeugt werden: ' + error.message); return; }
    const box = el.querySelector('.menu-list');
    box.innerHTML = `<label class="f">Adresse <input type="text" readonly value="${esc(IMPORT_URL)}"></label><button class="btn" data-copy="0">Adresse kopieren</button>
      <label class="f">Schlüssel (nur jetzt sichtbar) <input type="text" readonly value="${esc(key)}"></label><button class="btn" data-copy="1">Schlüssel kopieren</button>`;
    box.querySelectorAll('[data-copy]').forEach((b) => { b.onclick = async () => {
      const f = box.querySelectorAll('input')[+b.dataset.copy];
      try { await navigator.clipboard.writeText(f.value); ui.toast('Kopiert.'); } catch { f.select(); ui.toast('Bitte markieren und kopieren.'); }
    }; });
  };
}

/** Neues Passwort festlegen (nach „Passwort vergessen“ oder aus dem Menü) */
function passwordForm(el) {
  el.innerHTML = `<form id="np-form" class="menu-list" autocomplete="on">
      <input type="email" autocomplete="username" value="${esc(user.email)}" readonly hidden>
      <label class="f">Neues Passwort für ${esc(user.email)} <input type="password" id="np-pass" autocomplete="new-password" minlength="8" required></label>
      <label class="f">Wiederholen <input type="password" id="np-again" autocomplete="new-password" minlength="8" required></label>
      <button class="btn primary" type="submit">Passwort speichern</button><button class="btn" type="button" id="np-cancel">Abbrechen</button><div class="err-text" id="np-err" role="alert"></div></form>`;
  const err = el.querySelector('#np-err'), val = (id) => el.querySelector(id).value;
  el.querySelector('#np-cancel').onclick = () => { recovering = false; sessionStorage.removeItem('tp.recovery'); renderMenu(el); };
  el.querySelector('#np-form').onsubmit = async (e) => {
    e.preventDefault(); err.textContent = '';
    if (val('#np-pass') !== val('#np-again')) { err.textContent = 'Die beiden Eingaben sind verschieden.'; return; }
    const { error } = await sb.auth.updateUser({ password: val('#np-pass') });
    if (error) {
      err.textContent = /reauthentication/i.test(error.message) ? 'Zur Sicherheit bitte abmelden und „Passwort vergessen?“ benutzen.'
        : /different from the old/i.test(error.message) ? 'Das ist dein bisheriges Passwort. Bitte ein anderes wählen.' : error.message;
      return;
    }
    recovering = false; sessionStorage.removeItem('tp.recovery');
    renderMenu(el); ui.toast('Neues Passwort gespeichert.');
  };
}

export function renderMenu(el) {
  if (!sb) { el.innerHTML = `<p class="err-text">Sync nicht verfügbar: ${esc(state.error || '')}</p>`; return; }
  if (user && recovering) { passwordForm(el); return; }
  if (user) {
    el.innerHTML = `<p class="muted" style="margin:0 0 8px">Angemeldet als <b>${esc(user.email)}</b><br>Nutzer-ID: <code style="user-select:all">${esc(user.id)}</code></p>
      <div class="menu-list"><button class="btn" id="sy-now">Jetzt synchronisieren</button><button class="btn" id="sy-newpass">Passwort ändern</button><button class="btn danger" id="sy-out">Abmelden</button></div>`;
    el.querySelector('#sy-newpass').onclick = () => passwordForm(el);
    el.querySelector('#sy-now').onclick = async () => { await kick(); ui.toast(state.phase === 'error' ? 'Sync-Fehler: ' + state.error : 'Synchronisiert.'); };
    el.querySelector('#sy-out').onclick = async () => {
      if (S.dirtyRows().length && !confirm('Es gibt noch nicht hochgeladene Änderungen. Trotzdem abmelden?')) return;
      await ui.beforeLogout(); // Mitteilungen dieses Kontos auf dem Gerät beenden
      newEpoch();
      await sb.auth.signOut({ scope: 'local' });
      await onUser(null);
      S.clearAll();
      el.closest('dialog')?.close();
      ui.toast('Abgemeldet. Lokale Daten dieses Kontos wurden entfernt.');
    };
    return;
  }
  el.innerHTML = `<form id="sy-form" class="menu-list" autocomplete="on">
      <label class="f">E-Mail <input type="email" id="sy-mail" autocomplete="username" required></label>
      <label class="f">Passwort <input type="password" id="sy-pass" autocomplete="current-password" minlength="8" required></label>
      <div style="display:flex;gap:8px"><button class="btn primary" style="flex:1" type="submit">Anmelden</button><button class="btn" style="flex:1" type="button" id="sy-signup">Registrieren</button></div>
      <button class="btn ghost" type="button" id="sy-forgot" style="border:0;text-decoration:underline">Passwort vergessen?</button>
      <div class="err-text" id="sy-err" role="alert"></div>
      <p class="muted" style="margin:0">Einträge, die du vorher auf diesem Gerät angelegt hast, werden nach der Anmeldung hochgeladen.</p></form>`;
  const err = el.querySelector('#sy-err');
  const creds = () => ({ email: el.querySelector('#sy-mail').value.trim(), password: el.querySelector('#sy-pass').value });
  el.querySelector('#sy-form').onsubmit = async (e) => {
    e.preventDefault(); err.textContent = ''; err.style.color = '';
    const { error } = await sb.auth.signInWithPassword(creds());
    if (error) { err.textContent = error.message === 'Invalid login credentials' ? 'E-Mail oder Passwort falsch.' : error.message; return; }
    el.closest('dialog')?.close(); ui.toast('Angemeldet.');
  };
  el.querySelector('#sy-forgot').onclick = async (e) => {
    const { email } = creds();
    if (!el.querySelector('#sy-mail').checkValidity()) { err.textContent = 'Bitte zuerst oben deine E-Mail eingeben.'; return; }
    e.target.disabled = true;
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    e.target.disabled = false;
    err.style.color = error ? '' : 'var(--ok)';
    err.textContent = error ? (/rate limit|security purposes/i.test(error.message) ? 'Zu viele Versuche. Bitte später noch einmal.' : error.message)
      : 'Wenn es das Konto gibt, ist eine E-Mail unterwegs. Öffne den Link darin und leg ein neues Passwort fest.';
  };
  el.querySelector('#sy-signup').onclick = async () => {
    err.textContent = '';
    const c = creds();
    if (!c.email || c.password.length < 8) { err.textContent = 'Bitte E-Mail und ein Passwort mit mindestens 8 Zeichen eingeben.'; return; }
    const { data, error } = await sb.auth.signUp({ ...c, options: { emailRedirectTo: location.origin + location.pathname } });
    if (error) { err.textContent = /not allowed|disabled/i.test(error.message) ? 'Neuanmeldung ist abgeschaltet.' : error.message; return; }
    if (!data.session) err.textContent = 'Fast geschafft: Bitte den Link in der Bestätigungs-E-Mail öffnen und dich dann hier anmelden.';
    else { el.closest('dialog')?.close(); ui.toast('Konto angelegt und angemeldet.'); }
  };
}
