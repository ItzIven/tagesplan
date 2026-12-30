-- Mitteilungen auf iPhone und Rechner (Web Push): Geräte, Protokoll gegen Doppeltes, Schlüsselpaar im Vault.
create table tagesplan_private.push_subs (
  endpoint   text primary key check (char_length(endpoint) between 20 and 1000),
  user_id    uuid not null references auth.users (id) on delete cascade,
  p256dh     text not null check (char_length(p256dh) between 80 and 100),
  auth       text not null check (char_length(auth) between 20 and 30),
  label      text not null default '' check (char_length(label) <= 60),
  created_at timestamptz not null default now(),
  last_ok    timestamptz
);
create index push_subs_user on tagesplan_private.push_subs (user_id);
create table tagesplan_private.push_log (
  user_id uuid not null references auth.users (id) on delete cascade,
  key     text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, key)
);
revoke all on tagesplan_private.push_subs, tagesplan_private.push_log from public, anon, authenticated;

create function public.tagesplan_push_save(p_user uuid, p_endpoint text, p_p256dh text, p_auth text, p_label text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  insert into tagesplan_private.push_subs as s (endpoint, user_id, p256dh, auth, label) values (p_endpoint, p_user, p_p256dh, p_auth, left(coalesce(p_label, ''), 60))
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label;
  -- höchstens zehn Geräte, die ältesten fallen weg
  delete from tagesplan_private.push_subs where user_id = p_user and endpoint in
    (select endpoint from tagesplan_private.push_subs where user_id = p_user order by (endpoint = p_endpoint) desc, coalesce(last_ok, created_at) desc offset 10);
end $$;

create function public.tagesplan_push_remove(p_user uuid, p_endpoint text)
returns void
language sql security definer set search_path = ''
as $$ delete from tagesplan_private.push_subs where user_id = p_user and endpoint = p_endpoint $$;

create function public.tagesplan_push_list(p_user uuid)
returns jsonb
language sql security definer stable set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('endpoint', endpoint, 'p256dh', p256dh, 'auth', auth, 'label', label) order by created_at), '[]'::jsonb)
  from tagesplan_private.push_subs where user_id = p_user
$$;

create function public.tagesplan_push_ok(p_user uuid, p_endpoint text)
returns void
language sql security definer set search_path = ''
as $$ update tagesplan_private.push_subs set last_ok = now() where user_id = p_user and endpoint = p_endpoint $$;

-- Wahr nur für den ersten Aufruf je Schlüssel: So geht jede Mitteilung höchstens einmal raus, auch bei überlappenden Läufen.
create function public.tagesplan_push_claim(p_user uuid, p_key text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  delete from tagesplan_private.push_log where user_id = p_user and sent_at < now() - interval '14 days';
  insert into tagesplan_private.push_log (user_id, key) values (p_user, left(p_key, 500)) on conflict do nothing;
  return found;
end $$;
create function public.tagesplan_push_release(p_user uuid, p_key text)
returns void
language sql security definer set search_path = ''
as $$ delete from tagesplan_private.push_log where user_id = p_user and key = left(p_key, 500) $$;

-- Schlüsselpaar für die Push-Dienste. Die Funktion schlägt beim ersten Mal eins vor; gespeichert wird nur das erste.
create function public.tagesplan_push_keys(p_new text default null)
returns text
language plpgsql security definer set search_path = ''
as $$
declare v text;
begin
  select decrypted_secret into v from vault.decrypted_secrets where name = 'tagesplan_push_keys';
  if v is null and p_new is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('tagesplan_push_keys', 0));
    select decrypted_secret into v from vault.decrypted_secrets where name = 'tagesplan_push_keys';
    if v is null then
      perform vault.create_secret(p_new, 'tagesplan_push_keys', 'Schlüsselpaar für Mitteilungen (VAPID)');
      v := p_new;
    end if;
  end if;
  return v;
end $$;

do $$
declare f text;
begin
  foreach f in array array['tagesplan_push_save(uuid,text,text,text,text)', 'tagesplan_push_remove(uuid,text)', 'tagesplan_push_list(uuid)', 'tagesplan_push_ok(uuid,text)', 'tagesplan_push_claim(uuid,text)', 'tagesplan_push_release(uuid,text)', 'tagesplan_push_keys(text)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- Alle 5 Minuten, aber nur wenn überhaupt ein Gerät angemeldet ist
create function tagesplan_private.call_push()
returns void
language plpgsql security invoker set search_path = ''
as $$
declare v_url text; v_key text;
begin
  if not exists (select 1 from tagesplan_private.push_subs) then return; end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'tagesplan_functions_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'tagesplan_cron_key';
  if v_url is null or v_key is null then return; end if;
  perform net.http_post(url := v_url || '/mitteilungen', headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', v_key), body := '{}'::jsonb, timeout_milliseconds := 10000);
end $$;
revoke execute on function tagesplan_private.call_push() from public, anon, authenticated;
select cron.schedule('tagesplan-mitteilungen', '*/5 * * * *', $$select tagesplan_private.call_push()$$);
