# Tagesplan

Web-App zur Tagesstruktur: Arbeit, Sport, Freizeit und Aufgaben auf einen Blick.
Läuft als installierbare PWA auf iPhone und Mac (GitHub Pages), synchronisiert über Supabase
und übernimmt laufend Termine aus Google Kalender.

## Aufbau

| Ordner | Inhalt |
|---|---|
| `web/` | Die App (HTML/CSS/JS ohne Build-Schritt, Service Worker, Manifest, Icons, Schrift und supabase-js lokal) |
| `web/js/core.js` | Gemeinsame Logik für App **und** Edge Functions: Feiertage, Wiederholungen, Aufgaben→Blöcke, `buildDay`, `applyDone` |
| `supabase/migrations/` | Datenbank-Migrationen |
| `supabase/functions/` | Edge Functions (`gcal-sync`, `gcal-webhook`, `tagesplan-mcp`) |
| `tests/` | Tests der gemeinsamen Logik (`node --test tests/*.test.mjs`) |
| `.github/workflows/pages.yml` | Tests + Deploy auf GitHub Pages bei jedem Push |

## Lokal starten

```sh
cd web && python3 -m http.server 8765
# http://localhost:8765
```
