// Mitteilungen: Geräte an- und abmelden (nur Besitzerkonto) und Fälliges senden (nur Zeitplan).
import { background, json, ownerId, rest, rpc, userOf } from '../_shared/server.js';
import { dueNotifications } from '../_shared/notify.js';
import { newVapidKeys, sendPush, validSubscription } from '../_shared/webpush.js';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const SUBJECT = 'https://itziven.github.io/tagesplan/';

async function keys() {
  const old = await rpc('tagesplan_push_keys', {});
  return JSON.parse(old || await rpc('tagesplan_push_keys', { p_new: JSON.stringify(await newVapidKeys()) }));
}
async function rowsOf(user) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const part = await rest(`tagesplan_entries?select=id,data,google,deleted&user_id=eq.${encodeURIComponent(user)}&deleted=eq.false&order=id&limit=1000&offset=${from}`);
    rows.push(...part);
    if (part.length < 1000) return rows;
  }
}
/** An alle Geräte; wahr, wenn mindestens eins sie angenommen hat */
async function deliver(user, subs, message, k) {
  const done = await Promise.all(subs.map(async (s) => {
    const r = await sendPush(s, message, k, SUBJECT);
    if (r === 'weg') await rpc('tagesplan_push_remove', { p_user: user, p_endpoint: s.endpoint });
    if (r === 'ok') await rpc('tagesplan_push_ok', { p_user: user, p_endpoint: s.endpoint });
    return r;
  }));
  return done.includes('ok');
}
async function tick() {
  const user = ownerId(); if (!user) return;
  const subs = await rpc('tagesplan_push_list', { p_user: user }); if (!subs.length) return;
  const due = dueNotifications(await rowsOf(user)); if (!due.length) return;
  const k = await keys();
  for (const { key, ...message } of due) {
    if (!(await rpc('tagesplan_push_claim', { p_user: user, p_key: key }))) continue;
    if (!(await deliver(user, subs, { ...message, tag: key }, k))) await rpc('tagesplan_push_release', { p_user: user, p_key: key }); // nächster Lauf versucht es noch einmal
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Nur POST' }, 405, CORS);
  try {
    const cronKey = req.headers.get('x-cron-key');
    if (cronKey) {
      if (!(await rpc('tagesplan_check_cron_key', { p_key: cronKey }))) return json({ error: 'Nicht erlaubt' }, 401, CORS);
      background(tick());
      return json({ started: true }, 202);
    }
    const user = await userOf(req);
    if (!user) return json({ error: 'Nicht angemeldet' }, 401, CORS);
    if (!ownerId() || user.id !== ownerId()) return json({ error: 'Nicht erlaubt' }, 403, CORS);
    const { action, endpoint, p256dh, auth, label } = await req.json().catch(() => ({}));
    if (action === 'key') return json({ publicKey: (await keys()).publicKey }, 200, CORS);
    if (action === 'save') {
      if (!validSubscription({ endpoint, p256dh, auth })) return json({ error: 'Dieser Browser wird nicht unterstützt.' }, 422, CORS);
      await rpc('tagesplan_push_save', { p_user: user.id, p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth, p_label: String(label || '').slice(0, 60) });
      return json({ ok: true }, 200, CORS);
    }
    if (action === 'remove') { await rpc('tagesplan_push_remove', { p_user: user.id, p_endpoint: String(endpoint || '') }); return json({ ok: true }, 200, CORS); }
    if (action === 'test') {
      const subs = (await rpc('tagesplan_push_list', { p_user: user.id })).filter((s) => s.endpoint === endpoint);
      if (!subs.length) return json({ error: 'Dieses Gerät ist nicht angemeldet.' }, 404, CORS);
      const ok = await deliver(user.id, subs, { title: 'Tagesplan', body: 'Mitteilungen funktionieren auf diesem Gerät.', tag: 'test' }, await keys());
      return json(ok ? { ok } : { error: 'Der Push-Dienst hat die Mitteilung nicht angenommen.' }, ok ? 200 : 502, CORS);
    }
    return json({ error: 'Unbekannte Aktion' }, 400, CORS);
  } catch (e) {
    console.error(e);
    return json({ error: 'Interner Fehler' }, 500, CORS);
  }
});
