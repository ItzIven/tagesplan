// Empfängt Push-Nachrichten von Google. Nur mit richtigem Token UND bekanntem, nicht abgelaufenem Kanal geht es weiter.
import { background, env, ownerId, rest, sameSecret } from '../_shared/server.js';
import { runSync } from '../_shared/gsync.js';

Deno.serve(async (req) => {
  const no = (status) => new Response(null, { status });
  if (req.method !== 'POST') return no(405);
  const channel = req.headers.get('x-goog-channel-id') || '';
  if (!sameSecret(req.headers.get('x-goog-channel-token'), env('GCAL_WEBHOOK_TOKEN'))) return no(403);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(channel) || !ownerId()) return no(404);
  try {
    const [st] = await rest(`tagesplan_gcal_state?select=calendar_id,channel_resource_id,channel_expires&user_id=eq.${ownerId()}&channel_id=eq.${channel}`);
    if (!st || st.channel_resource_id !== req.headers.get('x-goog-resource-id') || new Date(st.channel_expires) < new Date()) return no(404);
    if (req.headers.get('x-goog-resource-state') === 'sync') return no(200); // Begrüßung nach dem Anlegen des Kanals
    background((async () => {
      await rest(`tagesplan_gcal_state?user_id=eq.${ownerId()}&channel_id=eq.${channel}`, { method: 'PATCH', body: { last_push: new Date().toISOString() }, headers: { Prefer: 'return=minimal' } });
      await runSync('inc', st.calendar_id);
    })());
    return no(200);
  } catch (e) {
    console.error(e);
    return no(503); // Google versucht es erneut
  }
});
