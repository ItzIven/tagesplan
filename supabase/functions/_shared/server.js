// Kleine Server-Helfer für die Edge Functions (Deno). Keine Geheimnisse im Code: alles kommt aus den Secrets.
const env = (k) => (Deno.env.get(k) || '').trim();

export const SUPABASE_URL = env('SUPABASE_URL');
export const ownerId = () => env('TP_USER_ID').toLowerCase();

function secretKey() {
  try { const k = JSON.parse(env('SUPABASE_SECRET_KEYS') || '{}').default; if (k) return k; } catch { /* alte Schlüssel */ }
  return env('SUPABASE_SERVICE_ROLE_KEY');
}
function serviceHeaders() {
  const k = secretKey();
  const h = { apikey: k, 'Content-Type': 'application/json' };
  if (!k.startsWith('sb_')) h.Authorization = `Bearer ${k}`; // alte JWT-Schlüssel
  return h;
}

/** Aufruf der Datenbank-Schnittstelle mit Server-Rechten */
export async function rest(path, { method = 'GET', body, headers = {} } = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method, headers: { ...serviceHeaders(), ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Datenbank: ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
export const rpc = (name, args) => rest(`rpc/${name}`, { method: 'POST', body: args });

/** Angemeldeter Nutzer zu einem Bearer-Token oder null (fragt den Auth-Server, erkennt also auch Abmeldungen) */
export async function userOf(req) {
  const auth = req.headers.get('authorization') || '';
  if (!/^bearer .+/i.test(auth)) return null;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: secretKey(), Authorization: auth } });
  if (!res.ok) { await res.body?.cancel(); return null; }
  return await res.json();
}

/** Vergleich ohne Zeitunterschied, der Rückschlüsse zulässt */
export function sameSecret(a, b) {
  const x = new TextEncoder().encode(a || ''), y = new TextEncoder().encode(b || '');
  let d = x.length ^ y.length;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ (y[i % (y.length || 1)] || 0);
  return d === 0 && x.length > 0;
}

export const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });

/** Arbeit nach der Antwort weiterlaufen lassen */
export function background(promise) {
  const p = promise.catch((e) => console.error(e));
  if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime.waitUntil) EdgeRuntime.waitUntil(p);
}
export { env };
