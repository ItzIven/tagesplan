// Google Calendar API, nur lesend, mit Dienstkonto (JWT → Zugriffstoken).
import { env } from './server.js';

const SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
const apiBase = () => env('GOOGLE_API_BASE') || 'https://www.googleapis.com/calendar/v3'; // Umleitung nur für lokale Tests

export class GoogleError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));

function account() {
  const raw = env('GOOGLE_SERVICE_ACCOUNT_JSON');
  if (!raw) throw new GoogleError('Secret GOOGLE_SERVICE_ACCOUNT_JSON fehlt');
  let a;
  try { a = JSON.parse(raw); } catch { throw new GoogleError('Secret GOOGLE_SERVICE_ACCOUNT_JSON ist kein gültiges JSON (ganze Datei einfügen)'); }
  if (!a.client_email || !a.private_key) throw new GoogleError('Secret GOOGLE_SERVICE_ACCOUNT_JSON ist unvollständig (client_email/private_key fehlt)');
  return a;
}

let cached = null;
async function accessToken() {
  const a = account();
  if (cached && cached.email === a.client_email && cached.exp > Date.now() + 60000) return cached.token;
  const pem = a.private_key.replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  let key;
  try {
    key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), (c) => c.charCodeAt(0)), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  } catch { throw new GoogleError('Der private Schlüssel im Dienstkonto-JSON ist beschädigt'); }
  const now = Math.floor(Date.now() / 1000);
  const aud = a.token_uri || 'https://oauth2.googleapis.com/token';
  const unsigned = `${enc({ alg: 'RS256', typ: 'JWT', kid: a.private_key_id })}.${enc({ iss: a.client_email, scope: SCOPE, aud, iat: now, exp: now + 3600 })}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  const res = await fetch(aud, {
    method: 'POST', signal: AbortSignal.timeout(20000),
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${b64url(sig)}` }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new GoogleError(`Google-Anmeldung des Dienstkontos fehlgeschlagen (${j.error || res.status})`, res.status);
  cached = { email: a.client_email, token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return cached.token;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Ein API-Aufruf; bei Überlastung und Serverfehlern bis zu 3 Versuche */
async function call(path, { method = 'GET', body } = {}) {
  let last;
  for (let i = 0; i < 3; i++) {
    if (i) await sleep(500 * 4 ** (i - 1) + Math.random() * 300);
    let res, j;
    try {
      res = await fetch(apiBase() + path, {
        method, signal: AbortSignal.timeout(20000),
        headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      if (res.ok) return text ? JSON.parse(text) : {};
      try { j = JSON.parse(text); } catch { j = {}; }
    } catch (e) {
      if (e instanceof GoogleError) throw e;
      last = new GoogleError(`Google nicht erreichbar (${e.name === 'TimeoutError' ? 'Zeitüberschreitung' : e.message})`);
      continue;
    }
    const reason = j?.error?.errors?.[0]?.reason || '';
    const detail = j?.error?.message || '';
    if (res.status === 401) cached = null;
    last = new GoogleError(
      res.status === 404 ? 'Kalender nicht gefunden oder nicht für das Dienstkonto freigegeben (404)'
        : res.status === 403 && /accessNotConfigured|SERVICE_DISABLED/i.test(reason + detail) ? 'Die Google Calendar API ist im Cloud-Projekt nicht aktiviert (403)'
          : `Google-Fehler ${res.status}${reason ? ` ${reason}` : ''}${detail ? `: ${detail.slice(0, 160)}` : ''}`, res.status);
    const retry = res.status === 429 || res.status >= 500 || res.status === 401 || (res.status === 403 && /rateLimit/i.test(reason));
    if (!retry) throw last;
  }
  throw last;
}

const cal = (id) => `/calendars/${encodeURIComponent(id)}`;

/**
 * Alle Seiten eines Abrufs. Mit syncToken sind timeMin/timeMax verboten, alle übrigen Parameter müssen gleich bleiben.
 * Liefert erst dann ein Ergebnis, wenn wirklich alle Seiten da sind.
 */
export async function listEvents(calendarId, { syncToken, timeMin, timeMax }) {
  const items = [];
  let pageToken = null;
  for (let page = 0; page < 200; page++) {
    const q = new URLSearchParams({ singleEvents: 'true', maxResults: '2500' });
    if (syncToken) q.set('syncToken', syncToken); else { q.set('timeMin', timeMin); q.set('timeMax', timeMax); }
    if (pageToken) q.set('pageToken', pageToken);
    const r = await call(`${cal(calendarId)}/events?${q}`);
    if (r.accessRole === 'freeBusyReader') throw new GoogleError('Kalender ist nur mit „Verfügbarkeit“ freigegeben – bitte „Alle Termindetails anzeigen“ wählen');
    items.push(...(r.items || []));
    if (r.nextPageToken) { pageToken = r.nextPageToken; continue; }
    if (!r.nextSyncToken) throw new GoogleError('Google hat keinen syncToken geliefert');
    return { items, syncToken: r.nextSyncToken };
  }
  throw new GoogleError('Zu viele Ergebnisseiten');
}

/** Einzelnen Termin nachsehen; null = gibt es nicht mehr */
export async function getEvent(calendarId, eventId) {
  try { return await call(`${cal(calendarId)}/events/${encodeURIComponent(eventId)}`); }
  catch (e) { if (e.status === 404 || e.status === 410) return null; throw e; }
}

export const watchEvents = (calendarId, { id, token, address }) => call(`${cal(calendarId)}/events/watch`, { method: 'POST', body: { id, type: 'web_hook', address, token, params: { ttl: '604800' } } });
export const stopChannel = (id, resourceId) => call('/channels/stop', { method: 'POST', body: { id, resourceId } });
