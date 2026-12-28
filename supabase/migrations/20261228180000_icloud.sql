-- Umstellung von Google auf iCloud: iCloud kennt keine Push-Kanäle, der Zeitplan dafür entfällt.
select cron.unschedule(jobname) from cron.job where jobname = 'tagesplan-gcal-kanaele';

comment on column public.tagesplan_entries.google is
  'Was aus dem iCloud-Kalender kommt (Name aus der ersten Fassung). Schreibt nur der Server (service_role); NULL bei eigenen Einträgen.';
comment on table public.tagesplan_gcal_state is
  'Nur für den Server: letzter Stand (sync_token = ctag) und Sperre je iCloud-Kalender. Die Spalten channel_* und last_push werden nicht mehr benutzt.';
