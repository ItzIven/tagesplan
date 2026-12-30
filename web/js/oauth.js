// Zustimmungsseite für den Claude-Connector (Supabase OAuth-2.1-Server).
import { AUTH_STORAGE_KEY, SUPABASE_KEY, SUPABASE_URL } from './config.js';

const box = document.getElementById('box');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const id = new URLSearchParams(location.search).get('authorization_id');
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: AUTH_STORAGE_KEY } });

const show = (title, html) => { box.innerHTML = `<h1>${esc(title)}</h1>${html}`; };
const problem = (text) => show('Das hat nicht geklappt', `<p class="err-text" role="alert">${esc(text)}</p><p class="muted">Schließe diese Seite und starte die Verbindung in Claude neu.</p>`);

function loginForm() {
  show('Bei Tagesplan anmelden', `<form id="f" class="menu-list" autocomplete="on">
    <label class="f">E-Mail <input type="email" id="mail" autocomplete="username" required></label>
    <label class="f">Passwort <input type="password" id="pass" autocomplete="current-password" required></label>
    <button class="btn primary" type="submit">Anmelden</button><div class="err-text" id="err" role="alert"></div></form>`);
  document.getElementById('f').onsubmit = async (e) => {
    e.preventDefault();
    const { error } = await sb.auth.signInWithPassword({ email: document.getElementById('mail').value.trim(), password: document.getElementById('pass').value });
    if (error) { document.getElementById('err').textContent = error.message === 'Invalid login credentials' ? 'E-Mail oder Passwort falsch.' : error.message; return; }
    consent();
  };
}

function hostOf(uri) { try { return new URL(uri).hostname; } catch { return ''; } }
function go(url) {
  const u = new URL(url);
  if (!['https:', 'http:'].includes(u.protocol)) throw new Error('Ungültige Rücksprungadresse');
  location.assign(url);
}

async function consent() {
  show('Zugriff erlauben', '<p class="muted">Prüft …</p>');
  // Nur das Besitzerkonto darf zustimmen; der Server prüft das bei jedem Zugriff noch einmal selbst.
  const who = await sb.functions.invoke('gcal-sync', { body: { action: 'whoami' } });
  if (who.error) return problem('Der Server konnte dein Konto nicht prüfen.');
  if (!who.data.owner) {
    show('Kein Zugriff', '<p class="err-text">Dieses Konto darf keine Verbindung erlauben.</p><button class="btn" id="out">Mit anderem Konto anmelden</button>');
    document.getElementById('out').onclick = async () => { await sb.auth.signOut({ scope: 'local' }); loginForm(); };
    return;
  }
  const { data, error } = await sb.auth.oauth.getAuthorizationDetails(id);
  if (error || !data) return problem('Die Anfrage ist abgelaufen oder ungültig.');
  if (data.redirect_url && !data.client) return go(data.redirect_url); // schon früher zugestimmt
  const host = hostOf(data.redirect_uri), claude = host === 'claude.ai' || host === 'claude.com';
  show(`„${data.client?.name || 'Unbekannte App'}“ möchte auf deinen Tagesplan zugreifen`, `
    <p>Angemeldet als <b>${esc(data.user?.email)}</b></p>
    <ul><li>deinen Tagesplan lesen</li><li>Aufgaben abhaken oder wieder öffnen</li><li>neue Termine und Aufgaben anlegen, aber nichts ändern oder löschen</li></ul>
    <p>Danach geht es weiter zu: <code>${esc(host || data.redirect_uri)}</code></p>
    ${claude ? '' : '<p class="err-text">⚠ Das ist nicht Claude. Erlaube den Zugriff nur, wenn du diese Verbindung gerade selbst gestartet hast.</p>'}
    <div style="display:flex;gap:8px"><button class="btn primary" style="flex:1" id="yes">Erlauben</button><button class="btn" style="flex:1" id="no">Ablehnen</button></div>`);
  const decide = (fn) => async () => {
    box.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    const res = await fn();
    if (res.error) return problem(res.error.message);
    go(res.data.redirect_url);
  };
  document.getElementById('yes').onclick = decide(() => sb.auth.oauth.approveAuthorization(id, { skipBrowserRedirect: true }));
  document.getElementById('no').onclick = decide(() => sb.auth.oauth.denyAuthorization(id, { skipBrowserRedirect: true }));
}

(async () => {
  if (!id) return problem('Diese Seite wird von Claude geöffnet, wenn du den Connector „Tagesplan“ verbindest.');
  const { data } = await sb.auth.getSession();
  if (data.session) consent(); else loginForm();
})().catch((e) => problem(e.message));
