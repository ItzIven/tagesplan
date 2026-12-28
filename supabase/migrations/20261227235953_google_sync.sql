-- Google-Abgleich: Zustand pro Kalender, Status für die App, atomare Schreib-Funktionen, Zeitpläne.
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;
create extension if not exists supabase_vault with schema vault;

-- ───────── Zustand pro Kalender (nur Server) ─────────
create table public.tagesplan_gcal_state (
  user_id             uuid        not null references auth.users (id) on delete cascade,
  calendar_id         text        not null,
  sync_token          text,
  lock_owner          uuid,
  locked_until        timestamptz,
  pending             text        check (pending in ('inc', 'full')),
  last_success        timestamptz,
  last_full           timestamptz,
  last_error          text,
  last_error_at       timestamptz,
  dup_checked_at      timestamptz,
  channel_id          text,
  channel_resource_id text,
  channel_expires     timestamptz,
  channel_error       text,
  channel_tried_at    timestamptz,
  last_push           timestamptz,
  primary key (user_id, calendar_id)
);
alter table public.tagesplan_gcal_state enable row level security;
revoke all on public.tagesplan_gcal_state from anon, authenticated;
grant select, insert, update, delete on public.tagesplan_gcal_state to service_role;
comment on table public.tagesplan_gcal_state is 'Nur für den Server: syncToken, Sperre und Push-Kanal je Google-Kalender.';

-- ───────── Status für die Anzeige in der App (nur lesen) ─────────
create table public.tagesplan_google_status (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  last_success timestamptz,
  last_error   text,
  last_app_run timestamptz
);
alter table public.tagesplan_google_status enable row level security;
create policy "Eigenen Google-Status lesen" on public.tagesplan_google_status
  for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.tagesplan_google_status from anon, authenticated;
grant select on public.tagesplan_google_status to authenticated;
grant select, insert, update, delete on public.tagesplan_google_status to service_role;
alter publication supabase_realtime add table public.tagesplan_google_status;

-- ───────── Sperre pro Kalender ─────────
-- Liefert die Zustandszeile, wenn die Sperre frei war. Sonst wird der Wunsch vorgemerkt (pending) und nichts geliefert.
create function public.tagesplan_gcal_lock(p_user uuid, p_calendar text, p_owner uuid, p_mode text, p_seconds int default 140)
returns setof public.tagesplan_gcal_state
language plpgsql security invoker set search_path = ''
as $$
begin
  insert into public.tagesplan_gcal_state (user_id, calendar_id) values (p_user, p_calendar)
    on conflict do nothing;
  return query
    update public.tagesplan_gcal_state s
       set lock_owner = p_owner, locked_until = clock_timestamp() + make_interval(secs => p_seconds)
     where s.user_id = p_user and s.calendar_id = p_calendar
       and (s.locked_until is null or s.locked_until < clock_timestamp())
    returning s.*;
  if not found then
    update public.tagesplan_gcal_state s
       set pending = case when p_mode = 'full' or s.pending = 'full' then 'full' else 'inc' end
     where s.user_id = p_user and s.calendar_id = p_calendar;
  end if;
end $$;

-- Gibt die Sperre frei und liefert einen inzwischen vorgemerkten Wunsch ('inc' | 'full' | null).
create function public.tagesplan_gcal_unlock(p_user uuid, p_calendar text, p_owner uuid, p_error text)
returns text
language plpgsql security invoker set search_path = ''
as $$
declare v_pending text;
begin
  select pending into v_pending from public.tagesplan_gcal_state
   where user_id = p_user and calendar_id = p_calendar and lock_owner = p_owner for update;
  if not found then return null; end if;
  update public.tagesplan_gcal_state
     set lock_owner = null, locked_until = null, pending = null,
         last_success = case when p_error is null then clock_timestamp() else last_success end,
         last_error = p_error,
         last_error_at = case when p_error is null then null else clock_timestamp() end
   where user_id = p_user and calendar_id = p_calendar;
  return v_pending;
end $$;

-- Übernimmt ein Abruf-Ergebnis in einem Rutsch: Termine, Verschwundene und neuer syncToken gehören zusammen.
-- Schreibt ausschließlich die Spalte google; data und deleted bestehender Zeilen bleiben unberührt.
create function public.tagesplan_gcal_commit(
  p_user uuid, p_calendar text, p_owner uuid,
  p_rows jsonb, p_gone text[], p_today date, p_sync_token text, p_full boolean)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare v_new int; v_changed int; v_gone int;
begin
  perform 1 from public.tagesplan_gcal_state
    where user_id = p_user and calendar_id = p_calendar and lock_owner = p_owner and locked_until > clock_timestamp()
    for update;
  if not found then raise exception 'Sperre verloren'; end if;

  with src as (
    select r->>'id' as id, r->'google' as google, r->>'guessCat' as guess
      from jsonb_array_elements(p_rows) r
  ), up as (
    insert into public.tagesplan_entries as t (user_id, id, data, google)
      select p_user, id, '{}'::jsonb, google || jsonb_build_object('guessCat', guess, 'match', null, 'dup', null) from src
    on conflict (user_id, id) do update
      set google = excluded.google || jsonb_build_object(
            'guessCat', coalesce(t.google->'guessCat', excluded.google->'guessCat'),
            'match', coalesce(t.google->'match', 'null'::jsonb),
            'dup', coalesce(t.google->'dup', 'null'::jsonb))
      where t.google is distinct from excluded.google || jsonb_build_object(
            'guessCat', coalesce(t.google->'guessCat', excluded.google->'guessCat'),
            'match', coalesce(t.google->'match', 'null'::jsonb),
            'dup', coalesce(t.google->'dup', 'null'::jsonb))
    returning (xmax = 0) as is_new
  )
  select count(*) filter (where is_new), count(*) filter (where not is_new) into v_new, v_changed from up;

  -- Abgesagt/gelöscht: nur, was heute noch läuft oder in der Zukunft liegt
  update public.tagesplan_entries t
     set google = t.google || '{"gone": true}'::jsonb
   where t.user_id = p_user and t.google->>'calendarId' = p_calendar
     and (t.google->>'eventId' = any (p_gone) or t.google->>'recurringEventId' = any (p_gone))
     and not exists (select 1 from jsonb_array_elements(p_rows) r where r->>'id' = t.id)
     and coalesce(t.google->>'endDate', t.google->>'date') >= p_today::text
     and coalesce(t.google->>'gone', 'false') <> 'true';
  get diagnostics v_gone = row_count;

  update public.tagesplan_gcal_state
     set sync_token = p_sync_token,
         last_full = case when p_full then clock_timestamp() else last_full end
   where user_id = p_user and calendar_id = p_calendar;
  return jsonb_build_object('new', v_new, 'changed', v_changed, 'gone', v_gone);
end $$;

-- Doppelt-Ergebnis setzen, ohne die übrigen Google-Felder anzufassen
create function public.tagesplan_gcal_set_dups(p_user uuid, p_rows jsonb)
returns int
language sql security invoker set search_path = ''
as $$
  with src as (select r->>'id' as id, r->'match' as match, r->'dup' as dup from jsonb_array_elements(p_rows) r),
  up as (
    update public.tagesplan_entries t
       set google = t.google || jsonb_build_object('match', src.match, 'dup', src.dup)
      from src
     where t.user_id = p_user and t.id = src.id and t.google is not null
       and t.google is distinct from t.google || jsonb_build_object('match', src.match, 'dup', src.dup)
    returning 1)
  select count(*)::int from up;
$$;

-- Auslöser „App geöffnet“: höchstens einmal pro Minute
create function public.tagesplan_gcal_app_slot(p_user uuid)
returns boolean
language plpgsql security invoker set search_path = ''
as $$
begin
  insert into public.tagesplan_google_status as s (user_id, last_app_run) values (p_user, clock_timestamp())
    on conflict (user_id) do update set last_app_run = excluded.last_app_run
      where s.last_app_run is null or s.last_app_run < clock_timestamp() - interval '60 seconds';
  return found;
end $$;

revoke execute on function
  public.tagesplan_gcal_lock(uuid, text, uuid, text, int),
  public.tagesplan_gcal_unlock(uuid, text, uuid, text),
  public.tagesplan_gcal_commit(uuid, text, uuid, jsonb, text[], date, text, boolean),
  public.tagesplan_gcal_set_dups(uuid, jsonb),
  public.tagesplan_gcal_app_slot(uuid)
from public, anon, authenticated;
grant execute on function
  public.tagesplan_gcal_lock(uuid, text, uuid, text, int),
  public.tagesplan_gcal_unlock(uuid, text, uuid, text),
  public.tagesplan_gcal_commit(uuid, text, uuid, jsonb, text[], date, text, boolean),
  public.tagesplan_gcal_set_dups(uuid, jsonb),
  public.tagesplan_gcal_app_slot(uuid)
to service_role;

-- ───────── Zeitpläne (pg_cron → Edge Function), Schlüssel im Vault ─────────
create schema if not exists tagesplan_private;
revoke all on schema tagesplan_private from public, anon, authenticated;

-- Zufälliger Schlüssel nur für diese Aufrufe; steht nirgends im Code.
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'tagesplan_cron_key', 'Schlüssel für pg_cron → gcal-sync')
 where not exists (select 1 from vault.secrets where name = 'tagesplan_cron_key');

-- Die Adresse steht ebenfalls im Vault (Name: tagesplan_functions_url). Ohne sie passiert nichts,
-- damit ein lokaler Teststand nie das echte Projekt anruft.
create function tagesplan_private.call_gcal(p_action text)
returns void
language plpgsql security invoker set search_path = ''
as $$
declare v_url text; v_key text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'tagesplan_functions_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'tagesplan_cron_key';
  if v_url is null or v_key is null then return; end if;
  perform net.http_post(
    url := v_url || '/gcal-sync',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', v_key),
    body := jsonb_build_object('action', p_action),
    timeout_milliseconds := 10000);
end $$;
revoke execute on function tagesplan_private.call_gcal(text) from public, anon, authenticated;

-- Prüft den Schlüssel, ohne ihn herauszugeben (Vault ist für service_role nicht direkt erreichbar)
create function public.tagesplan_check_cron_key(p_key text)
returns boolean
language sql security definer stable set search_path = ''
as $$
  select exists (select 1 from vault.decrypted_secrets
    where name = 'tagesplan_cron_key'
      and extensions.digest(decrypted_secret, 'sha256') = extensions.digest(coalesce(p_key, ''), 'sha256'));
$$;
revoke execute on function public.tagesplan_check_cron_key(text) from public, anon, authenticated;
grant execute on function public.tagesplan_check_cron_key(text) to service_role;

select cron.schedule('tagesplan-gcal-5min',    '*/5 * * * *', $$select tagesplan_private.call_gcal('inc')$$);
select cron.schedule('tagesplan-gcal-nacht',   '17 2 * * *',  $$select tagesplan_private.call_gcal('full')$$);
select cron.schedule('tagesplan-gcal-kanaele', '41 4 * * *',  $$select tagesplan_private.call_gcal('channels')$$);
