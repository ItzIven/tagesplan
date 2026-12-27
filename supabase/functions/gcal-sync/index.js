// Startet den Abgleich. Zugelassen sind nur: pg_cron (Schlüssel aus dem Vault) und der angemeldete Besitzer (TP_USER_ID).
import { background, json, ownerId, rpc, userOf } from '../_shared/server.js';
import { ensureChannels, runSync } from '../_shared/gsync.js';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Nur POST' }, 405, CORS);
  try {
    const { action = 'inc' } = await req.json().catch(() => ({}));

    const cronKey = req.headers.get('x-cron-key');
    if (cronKey) {
      if (!(await rpc('tagesplan_check_cron_key', { p_key: cronKey }))) return json({ error: 'Nicht erlaubt' }, 401, CORS);
      background(action === 'channels' ? ensureChannels(ownerId()) : runSync(action === 'full' ? 'full' : 'inc'));
      return json({ started: true }, 202);
    }

    const user = await userOf(req);
    if (!user) return json({ error: 'Nicht angemeldet' }, 401, CORS);
    const owner = !!ownerId() && user.id === ownerId();
    if (action === 'whoami') return json({ owner }, 200, CORS); // für die Zustimmungsseite
    if (!owner) return json({ error: 'Nicht erlaubt' }, 403, CORS);
    if (!(await rpc('tagesplan_gcal_app_slot', { p_user: user.id }))) return json({ skipped: 'höchstens einmal pro Minute' }, 200, CORS);
    return json(await runSync('inc'), 200, CORS);
  } catch (e) {
    console.error(e);
    return json({ error: 'Interner Fehler' }, 500, CORS);
  }
});
