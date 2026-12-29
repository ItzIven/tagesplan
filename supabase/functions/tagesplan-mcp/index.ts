// MCP-Server „Tagesplan“ für Claude. Anmeldung über Supabase Auth (OAuth 2.1), Datenzugriff mit dem Token des Nutzers (RLS gilt).
// Genau zwei Werkzeuge: get_day (nur lesen) und set_task_done (ein Häkchen).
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

// deno-lint-ignore no-explicit-any
function makeServer(supabase: any) {
  const server = new McpServer({ name: 'tagesplan', title: 'Tagesplan', version: '1.0.0' });

  server.registerTool('get_day', {
    title: 'Tag lesen',
    description: 'Liest den Tagesplan für einen Tag oder zwei aufeinanderfolgende Tage: Feiertag, Blöcke mit ihren Aufgaben, Aufgaben ohne Block und den letzten iCloud-Abgleich. Zeiten in Europe/Berlin.',
    inputSchema: z.object({
      date: ymd.optional().describe('Erster Tag als JJJJ-MM-TT; ohne Angabe heute (Europe/Berlin)'),
      days: z.number().int().min(1).max(2).default(1).describe('Anzahl Tage: 1 oder 2'),
      filter: z.enum(['alle', 'arbeit', 'kawa', 'sport', 'privat']).default('alle'),
    }),
    outputSchema: z.object({ timezone: z.string(), now: z.string(), filter: z.string(), last_calendar_sync: z.string().nullable(), days: z.array(Day) }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ date, days, filter }) => {
    const now = C.berlinNow();
    const first = date || now.date;
    const rows = await loadRows(supabase);
    const { data: st } = await supabase.from('tagesplan_google_status').select('last_success').maybeSingle();
    let sync = null;
    if (st?.last_success) { const b = C.isoToBerlin(st.last_success); sync = C.berlinISO(b.date, b.time); }
    // deno-lint-ignore no-explicit-any
    const build = (max: number): any => ({
      timezone: C.TZ, now: C.berlinISO(now.date, now.time), filter, last_calendar_sync: sync,
      days: Array.from({ length: days }, (_, i) => C.publicDay(rows, C.addDays(first, i), { filter, state: C.stateOf(rows) }, max)),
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
    return await createMcpHandler(() => makeServer(ctx.supabase)).fetch(req);
  },
));
