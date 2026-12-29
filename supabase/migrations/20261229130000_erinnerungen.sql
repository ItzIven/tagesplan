-- Erinnerungen vom iPhone-Kurzbefehl: Schlüssel je Nutzer (nur als Hash) und Übernahme des ganzen Stands in einem Rutsch.
create table tagesplan_private.import_tokens (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  token_hash bytea not null unique,
  created_at timestamptz not null default now()
);
revoke all on tagesplan_private.import_tokens from public, anon, authenticated;

alter table public.tagesplan_google_status add column reminders_at timestamptz;

-- Neuer Schlüssel für das angemeldete Konto; der alte gilt sofort nicht mehr. Der Klartext wird nirgends gespeichert.
create function public.tagesplan_new_import_token()
returns text
language plpgsql security definer set search_path = ''
as $$
declare v_token text; v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Nicht angemeldet'; end if;
  v_token := 'tp_' || encode(extensions.gen_random_bytes(32), 'hex');
  insert into tagesplan_private.import_tokens (user_id, token_hash) values (v_user, extensions.digest(v_token, 'sha256'))
    on conflict (user_id) do update set token_hash = excluded.token_hash, created_at = now();
  return v_token;
end $$;
revoke execute on function public.tagesplan_new_import_token() from public, anon;
grant execute on function public.tagesplan_new_import_token() to authenticated;

create function public.tagesplan_import_user(p_token text)
returns uuid
language sql security definer stable set search_path = ''
as $$
  select user_id from tagesplan_private.import_tokens where token_hash = extensions.digest(coalesce(p_token, ''), 'sha256');
$$;
revoke execute on function public.tagesplan_import_user(text) from public, anon, authenticated;
grant execute on function public.tagesplan_import_user(text) to service_role;

-- p_rows ist der vollständige Stand aller offenen Erinnerungen. Was fehlt, ist erledigt oder gelöscht.
create function public.tagesplan_reminders_commit(p_user uuid, p_rows jsonb)
returns void
language plpgsql security invoker set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('tagesplan_reminders' || p_user::text, 0));
  insert into public.tagesplan_entries as t (user_id, id, data, google)
    select p_user, r->>'id', '{}'::jsonb, (r->'google') || jsonb_build_object('guessCat', r->>'guessCat') from jsonb_array_elements(p_rows) r
  on conflict (user_id, id) do update set google = excluded.google
    where t.google is distinct from excluded.google;
  update public.tagesplan_entries t
     set google = t.google || '{"gone": true}'::jsonb
   where t.user_id = p_user and t.google->>'type' = 'reminder' and coalesce(t.google->>'gone', 'false') <> 'true'
     and not exists (select 1 from jsonb_array_elements(p_rows) r where r->>'id' = t.id);
  insert into public.tagesplan_google_status (user_id, reminders_at) values (p_user, clock_timestamp())
    on conflict (user_id) do update set reminders_at = excluded.reminders_at;
end $$;
revoke execute on function public.tagesplan_reminders_commit(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.tagesplan_reminders_commit(uuid, jsonb) to service_role;
