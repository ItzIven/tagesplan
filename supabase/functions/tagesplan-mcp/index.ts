// MCP-Server „Tagesplan“ für Claude. Anmeldung über Supabase Auth (OAuth 2.1), Datenzugriff mit dem Token des Nutzers (RLS gilt).
// Drei Werkzeuge: get_day (nur lesen), set_task_done (ein Häkchen), add_entry (nur Neues anlegen). Ändern und Löschen gibt es hier nicht.
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { pipeline } from '@supabase/middleware';
import { withOAuthProtectedResource, withSupabase } from '@supabase/server';
import { z } from 'zod';
import * as C from '../_shared/core.js';

const MAX_BYTES = 45_000;
const ymd = z.string().refine(C.isYmd, 'Datum bitte als JJJJ-MM-TT');

// deno-lint-ignore no-explicit-any
async function loadRows(supabase: any) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('tagesplan_entries').select('id,data,google,deleted,updated_at').eq('deleted', false).order('id').range(from, from + 999);
    if (error) throw new Error('Daten konnten nicht gelesen werden');
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

// deno-lint-ignore no-explicit-any
const result = (o: any) => ({ content: [{ type: 'text' as const, text: JSON.stringify(o) }], structuredContent: o });
const size = (o: unknown) => new TextEncoder().encode(JSON.stringify(o)).length;

const Task = z.object({ id: z.string(), title: z.string(), category: z.string(), time: z.string().nullable(), done: z.boolean() });
const Block = z.object({
  id: z.string(), title: z.string(), category: z.string(), all_day: z.boolean(), start: z.string().nullable(), end: z.string().nullable(),
  first_day: z.string().optional(), last_day: z.string().optional(), tasks: z.array(Task),
});
const Day = z.object({
  date: z.string(), weekday: z.string(),
  holiday: z.array(z.object({ name: z.string(), kind: z.string(), states: z.array(z.string()) })).nullable(),
  blocks: z.array(Block), tasks_without_block: z.array(Task), truncated: z.boolean().optional(),
});

const Countdown = z.object({ id: z.string(), title: z.string(), category: z.string(), date: z.string(), days_left: z.number() });

// deno-lint-ignore no-explicit-any
function makeServer(supabase: any, userId: string) {
  const server = new McpServer({ name: 'tagesplan', title: 'Tagesplan', version: '1.1.0' });

  server.registerTool('get_day', {
    title: 'Tag lesen',
    description: 'Liest den Tagesplan für einen Tag oder bis zu 14 aufeinanderfolgende Tage: Feiertag, Blöcke mit ihren Aufgaben, Aufgaben ohne Block, den letzten iCloud-Abgleich und die Countdowns (höchstens 6, ab heute gezählt). Zeiten in Europe/Berlin.',
    inputSchema: z.object({
      date: ymd.optional().describe('Erster Tag als JJJJ-MM-TT; ohne Angabe heute (Europe/Berlin)'),
      days: z.number().int().min(1).max(14).default(1).describe('Anzahl Tage, 1 bis 14'),
      filter: z.enum(['alle', 'arbeit', 'kawa', 'sport', 'privat']).default('alle'),
    }),
    outputSchema: z.object({ timezone: z.string(), now: z.string(), filter: z.string(), last_calendar_sync: z.string().nullable(), days: z.array(Day), countdowns: z.array(Countdown) }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ date, days, filter }) => {
    const now = C.berlinNow();
    const first = date || now.date;
    const rows = await loadRows(supabase);
    const { data: st } = await supabase.from('tagesplan_google_status').select('last_success').maybeSingle();
    let sync = null;
    if (st?.last_success) { const b = C.isoToBerlin(st.last_success); sync = C.berlinISO(b.date, b.time); }
    const countdowns = C.countdowns(C.effectiveAll(rows), now.date, { state: C.stateOf(rows) }).filter(({ o }) => filter === 'alle' || o.cat === filter).slice(0, 6)
      .map(({ o, days }) => ({ id: o.id, title: String(o.title).slice(0, 90), category: o.cat, date: o.date, days_left: days }));
    // deno-lint-ignore no-explicit-any
    const build = (max: number): any => ({
      timezone: C.TZ, now: C.berlinISO(now.date, now.time), filter, last_calendar_sync: sync,
      days: Array.from({ length: days }, (_, i) => C.publicDay(rows, C.addDays(first, i), { filter, state: C.stateOf(rows) }, max)),
      countdowns,
    });
    let out = build(160);
    if (size(out) > MAX_BYTES) out = build(50);
    while (size(out) > MAX_BYTES) { // außergewöhnlich volle Tage: von hinten kürzen und kennzeichnen
      // deno-lint-ignore no-explicit-any
      const lists = out.days.flatMap((d: any) => [d.tasks_without_block, d.blocks, ...d.blocks.map((b: any) => b.tasks)]);
      // deno-lint-ignore no-explicit-any
      const longest = lists.reduce((a: any, b: any) => (JSON.stringify(b).length > JSON.stringify(a).length ? b : a));
      longest.splice(Math.floor(longest.length * 0.8));
      // deno-lint-ignore no-explicit-any
      out.days.forEach((d: any) => { d.truncated = true; });
    }
    return result(out);
  });

  server.registerTool('set_task_done', {
    title: 'Aufgabe abhaken',
    description: 'Setzt oder entfernt das Häkchen genau einer Aufgabe an einem Tag. Bei wiederkehrenden Aufgaben nur für diesen Tag. task_id und date stammen aus get_day.',
    inputSchema: z.object({
      task_id: z.string().min(1).max(320).describe('ID der Aufgabe aus get_day'),
      date: ymd.describe('Tag aus get_day, JJJJ-MM-TT'),
      done: z.boolean().describe('true = erledigt, false = offen'),
    }),
    outputSchema: z.object({ date: z.string(), changed: z.boolean(), task: Task }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ task_id, date, done }) => {
    // deno-lint-ignore no-explicit-any
    const fail = (text: string): any => ({ isError: true, content: [{ type: 'text', text }] });
    for (let i = 0; i < 4; i++) {
      const rows = await loadRows(supabase);
      const task = C.findTask(rows, date, task_id, { state: C.stateOf(rows) });
      if (!task) return fail('Diese Aufgabe gibt es an diesem Tag nicht.');
      const out = { date, changed: false, task: { id: task_id, title: task.title.slice(0, 160), category: task.cat, time: task.start && !task.allDay ? C.berlinISO(task.date, task.start) : null, done } };
      if (task.done === done) return result(out);
      const row = rows.find((r) => r.id === (task.parentId || task.id));
      let data;
      try { data = C.applyDone(row, task.id, task.occDate, done); }
      catch (e) { return fail((e as Error).message); }
      // Nur schreiben, wenn die Zeile seit dem Lesen unverändert ist – sonst neu lesen
      const { data: written, error } = await supabase.from('tagesplan_entries').update({ data }).eq('id', row.id).eq('updated_at', row.updated_at).select('id');
      if (error) return fail('Das Häkchen konnte nicht gespeichert werden.');
      if (written.length) return result({ ...out, changed: true });
    }
    return fail('Die Aufgabe wird gerade an anderer Stelle geändert. Bitte noch einmal versuchen.');
  });

  server.registerTool('add_entry', {
    title: 'Eintrag anlegen',
    description: 'Legt genau einen neuen Termin oder eine neue Aufgabe im Tagesplan an. Ändert und löscht nichts und schreibt nicht in den iCloud-Kalender. Steht am selben Tag zur selben Zeit schon etwas mit ähnlichem Titel, wird nichts angelegt und der vorhandene Eintrag gemeldet. Zeiten in Europe/Berlin. Fehlt das Ende, wird eine Stunde angenommen (end_assumed).',
    inputSchema: z.object({
      kind: z.enum(['termin', 'aufgabe']).default('termin'),
      title: z.string().min(1).max(200),
      date: ymd.describe('Tag als JJJJ-MM-TT'),
      all_day: z.boolean().default(false).describe('Ganztägiger Termin'),
      start: z.string().max(5).optional().describe('HH:MM; bei Terminen nötig, wenn nicht ganztägig'),
      end: z.string().max(5).optional().describe('HH:MM; vor dem Start heißt: endet am Folgetag'),
      category: z.enum(['arbeit', 'kawa', 'sport', 'privat']).optional().describe('kawa = GbR, arbeit = Finanzamt; ohne Angabe aus dem Titel abgeleitet'),
      note: z.string().max(4000).optional().describe('Notiz, z. B. Ort, Ansprechpartner, Herkunft'),
      ref: z.string().min(1).max(300).optional().describe('Eindeutige Herkunft, z. B. die Mail-ID; bei mehreren Terminen aus einer Mail mit Zusatz wie „-2“. Dieselbe ref legt nie zweimal an, auch nicht nach dem Löschen.'),
      allow_similar: z.boolean().default(false).describe('Trotz ähnlichem Eintrag zur selben Zeit anlegen. Nur nach Rückfrage beim Nutzer.'),
    }),
    outputSchema: z.object({ created: z.boolean(), reason: z.string().nullable(), end_assumed: z.boolean(), entry: z.object({ id: z.string(), kind: z.string(), title: z.string(), category: z.string(), date: z.string(), all_day: z.boolean(), start: z.string().nullable(), end: z.string().nullable() }) }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ ref, allow_similar, ...input }) => {
    // deno-lint-ignore no-explicit-any
    const fail = (text: string): any => ({ isError: true, content: [{ type: 'text', text }] });
    // deno-lint-ignore no-explicit-any
    const show = (id: string, e: any) => ({ id, kind: e.kind === 'task' ? 'aufgabe' : 'termin', title: String(e.title || '').slice(0, 200), category: e.cat || 'privat', date: e.date, all_day: !!e.allDay, start: e.start || null, end: e.end || null });
    // deno-lint-ignore no-explicit-any
    let data: any;
    // deno-lint-ignore no-explicit-any
    try { data = C.newEntryData(input as any); } catch (e) { return fail((e as Error).message); }
    const end_assumed = data.kind === 'block' && !data.allDay && !input.end;
    const id = ref ? await C.refRowId(ref) : crypto.randomUUID();
    // deno-lint-ignore no-explicit-any
    const already = async (): Promise<any> => {
      const { data: old, error } = await supabase.from('tagesplan_entries').select('data,deleted').eq('id', id).maybeSingle();
      if (error) throw new Error('Daten konnten nicht gelesen werden');
      return old && result({ created: false, reason: old.deleted ? 'aus dieser Quelle schon angelegt, vom Nutzer gelöscht' : 'aus dieser Quelle schon angelegt', end_assumed: false, entry: show(id, old.data) });
    };
    if (ref) { const old = await already(); if (old) return old; }
    if (!allow_similar) {
      const rows = await loadRows(supabase);
      const twin = C.findSimilar(rows, data, { state: C.stateOf(rows) });
      if (twin) return result({ created: false, reason: 'ähnlicher Eintrag zur selben Zeit vorhanden', end_assumed: false, entry: show(twin.id, twin) });
    }
    const { error } = await supabase.from('tagesplan_entries').insert({ user_id: userId, id, data, deleted: false });
    if (error?.code === '23505') { const old = await already(); if (old) return old; }
    if (error) return fail('Der Eintrag konnte nicht gespeichert werden.');
    return result({ created: true, reason: null, end_assumed, entry: show(id, data) });
  });
  return server;
}

Deno.serve(pipeline(
  [withOAuthProtectedResource(), withSupabase({ auth: 'user' })],
  // deno-lint-ignore no-explicit-any
  async (req: Request, ctx: any) => {
    const owner = (Deno.env.get('TP_USER_ID') || '').trim().toLowerCase();
    if (!owner || ctx.userClaims?.id !== owner) {
      return new Response(JSON.stringify({ error: 'forbidden', message: 'Dieses Konto hat keinen Zugriff.' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
    }
    return await createMcpHandler(() => makeServer(ctx.supabase, owner)).fetch(req);
  },
));
