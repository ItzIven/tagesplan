# Tagesplan

Web-App zur Tagesstruktur: Arbeit, Sport, Freizeit und Aufgaben auf einen Blick.
Läuft als installierbare PWA auf iPhone und Mac (GitHub Pages), synchronisiert über Supabase
und übernimmt laufend Termine aus Google Kalender.

## Aufbau

| Ordner | Inhalt |
|---|---|
| `web/` | Die App (HTML/CSS/JS ohne Build-Schritt, Service Worker, Manifest, Icons, Schrift und supabase-js lokal) |
| `supabase/functions/_shared/core.js` | Gemeinsame Logik für App **und** Edge Functions (`web/js/core.js` ist ein Link darauf): Feiertage, Wiederholungen, Aufgaben→Blöcke, `buildDay`, `applyDone` |
| `supabase/migrations/` | Datenbank-Migrationen |
| `supabase/functions/` | Edge Functions (`gcal-sync`, `gcal-webhook`, `tagesplan-mcp`) |
| `docs/EINRICHTUNG.md` | Einrichtung Schritt für Schritt (Pages, Supabase, Google, Claude) |
| `tests/` | Tests der gemeinsamen Logik (`node --test tests/*.test.mjs`) |
| `.github/workflows/pages.yml` | Tests + Deploy auf GitHub Pages bei jedem Push |

## Lokal starten

```sh
cd web && python3 -m http.server 8765
# http://localhost:8765
```

## Google-Abgleich in Kürze

- Nur Google → Tagesplan (Scope `calendar.readonly`). Google-Daten stehen in der Spalte `google`, eigene Angaben in `data`; keine Seite überschreibt die andere.
- Auslöser: Push von Google (`gcal-webhook`), alle 5 Minuten `pg_cron`, beim Öffnen der App. Nachts Vollabgleich (1 Monat zurück bis 12 Monate voraus).
- Ein Abruf wird erst übernommen, wenn alle Seiten da sind; Termine und neuer `syncToken` werden zusammen gespeichert.
- Fehlt beim Vollabgleich ein künftiger Termin, wird er einzeln bei Google nachgesehen, bevor er verschwindet.

## Gleichzeitige Änderungen

Änderungen von zwei Geräten werden feldweise zusammengeführt, Häkchen und Ausnahmen von Serien Tag für Tag.
Wurde dasselbe Feld auf beiden geändert, gewinnt die Änderung, die zuletzt hochgeladen wird.
