// Web Push ohne Fremdpaket: Verschlüsselung nach RFC 8291 (aes128gcm), Ausweis nach RFC 8292 (VAPID, ES256).
const enc = new TextEncoder();
export const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };

// Nur echte Push-Dienste: Der Server soll sich nicht als Sprungbrett zu beliebigen Adressen benutzen lassen.
const HOSTS = /^(web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)$/;
export function validSubscription(s) {
  try {
    const u = new URL(s.endpoint);
    return u.protocol === 'https:' && !u.port && !u.username && !u.password && HOSTS.test(u.hostname) && s.endpoint.length <= 1000 && unb64u(s.p256dh).length === 65 && unb64u(s.p256dh)[0] === 4 && unb64u(s.auth).length === 16;
  } catch { return false; }
}

export async function newVapidKeys() {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return { publicKey: b64u(await crypto.subtle.exportKey('raw', k.publicKey)), jwk: await crypto.subtle.exportKey('jwk', k.privateKey) };
}
export async function vapidHeader(endpoint, keys, subject, now = Date.now()) {
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: keys.jwk.x, y: keys.jwk.y, d: keys.jwk.d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = (o) => b64u(enc.encode(JSON.stringify(o)));
  const head = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })}`;
  return `vapid t=${head}.${b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head)))}, k=${keys.publicKey}`;
}
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}
export async function encrypt(text, sub) {
  const data = enc.encode(text);
  if (data.length > 3000) throw new Error('Mitteilung zu lang');
  const ua = unb64u(sub.p256dh), own = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const as = new Uint8Array(await crypto.subtle.exportKey('raw', own.publicKey));
  const peer = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, own.privateKey, 256));
  const ikm = await hkdf(unb64u(sub.auth), shared, cat(enc.encode('WebPush: info\0'), ua, as), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16), nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(data, new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, 65]), as, body);
}
/** Ergebnis: 'ok' | 'weg' (Gerät abgemeldet) | 'fehler' */
export async function sendPush(sub, message, keys, subject, { ttl = 3600, fetchFn = fetch } = {}) {
  if (!validSubscription(sub)) return 'weg';
  try {
    const res = await fetchFn(sub.endpoint, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15000), body: await encrypt(JSON.stringify(message), sub),
      headers: { Authorization: await vapidHeader(sub.endpoint, keys, subject), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: 'high' },
    });
    const text = res.ok ? '' : (await res.text().catch(() => '')).slice(0, 120);
    if (res.ok) { await res.body?.cancel(); return 'ok'; }
    if (res.status === 404 || res.status === 410) return 'weg';
    console.error('Push-Dienst:', res.status, text);
    return 'fehler';
  } catch (e) { console.error('Push-Dienst nicht erreichbar:', e.name); return 'fehler'; }
}
