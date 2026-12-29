// Nimmt die offenen Erinnerungen vom iPhone-Kurzbefehl entgegen (immer der ganze Stand).
// Der Schlüssel darf nur diesen Import. Antwort ist lesbarer Text, damit der Kurzbefehl ihn anzeigen kann.
import { rpc } from '../_shared/server.js';
import { parseReminders } from '../_shared/reminders.js';

const MAX = 300_000;
const say = (status, text) => new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return say(405, 'Nur POST');
  try {
    const token = (req.headers.get('x-tagesplan-key') || '').trim();
    const user = /^tp_[0-9a-f]{64}$/.test(token) ? await rpc('tagesplan_import_user', { p_token: token }) : null;
    if (!user) return say(401, 'Schlüssel fehlt oder ist ungültig.');
    if (Number(req.headers.get('content-length') || 0) > MAX) return say(413, 'Zu viele Daten.');
    let text = await req.text();
    if (text.length > MAX) return say(413, 'Zu viele Daten.');
    if (/^\s*\{/.test(text)) { // aus dem Kurzbefehl als JSON mit einem Feld „text“
      try { text = JSON.parse(text).text; } catch { text = null; }
      if (typeof text !== 'string') return say(422, 'Nichts geändert: Das Feld „text“ fehlt.');
    }
    let r;
    try { r = await parseReminders(text); } catch (e) { return say(422, `Nichts geändert. ${e.message}.`); }
    // Leer kann auch heißen: iPhone gesperrt oder Zugriff verweigert. Dann lieber nichts löschen.
    if (!r.lines) return say(422, 'Nichts geändert: Es kam keine Erinnerung an.');
    await rpc('tagesplan_reminders_commit', { p_user: user, p_rows: r.rows });
    return say(200, `${r.rows.length} Erinnerungen übernommen${r.undated ? `, ${r.undated} ohne Datum übersprungen` : ''}.`);
  } catch (e) {
    console.error(e);
    return say(500, 'Interner Fehler. Nichts geändert.');
  }
});
