-- Eine Zeile je Eintrag (Block oder Aufgabe) des Tagesplans.
create table public.tagesplan_entries (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id         text        not null check (char_length(id) between 1 and 300),
  data       jsonb       not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  google     jsonb       check (google is null or jsonb_typeof(google) = 'object'),
  deleted    boolean     not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

comment on column public.tagesplan_entries.data is
  'Was in der App gesetzt wird (bei Google-Terminen: Kategorie, Häkchen, eigene Notiz).';
comment on column public.tagesplan_entries.google is
  'Was aus Google kommt (Titel, Zeiten, Beschreibung). Schreibt nur der Server (service_role); NULL bei eigenen Einträgen.';
comment on column public.tagesplan_entries.deleted is
  'Löschmarke. Die App löscht nie hart.';
comment on column public.tagesplan_entries.updated_at is
  'Setzt immer der Server, Grundlage für das Nachladen von Änderungen.';

-- Nachladen: alles seit dem letzten Stand
create index tagesplan_entries_user_updated_idx
  on public.tagesplan_entries (user_id, updated_at);

create function public.tagesplan_set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.clock_timestamp();
  return new;
end;
$$;
revoke execute on function public.tagesplan_set_updated_at() from public, anon, authenticated;

create trigger tagesplan_entries_set_updated_at
  before insert or update on public.tagesplan_entries
  for each row execute function public.tagesplan_set_updated_at();

alter table public.tagesplan_entries enable row level security;

create policy "Eigene Einträge lesen" on public.tagesplan_entries
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Eigene Einträge anlegen" on public.tagesplan_entries
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Eigene Einträge ändern" on public.tagesplan_entries
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Rechte: kein Zugriff ohne Anmeldung, kein hartes Löschen und kein Schreiben der Google-Felder aus der App
revoke all on public.tagesplan_entries from anon, authenticated;
grant select on public.tagesplan_entries to authenticated;
grant insert (user_id, id, data, deleted) on public.tagesplan_entries to authenticated;
grant update (user_id, id, data, deleted) on public.tagesplan_entries to authenticated;
grant select, insert, update, delete on public.tagesplan_entries to service_role;

alter publication supabase_realtime add table public.tagesplan_entries;
