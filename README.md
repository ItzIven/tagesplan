# Tagesplan

Web-App zur Tagesstruktur: Arbeit, Sport, Freizeit und Aufgaben auf einen Blick.
Läuft als installierbare PWA auf iPhone und Mac (GitHub Pages), synchronisiert über Supabase
und übernimmt laufend Termine aus dem iCloud-Kalender. Regeln: [PRODUCT.md](PRODUCT.md), [DESIGN.md](DESIGN.md), [SECURITY.md](SECURITY.md).

## Aufbau

| Ordner | Inhalt |
|---|---|
| `web/` | Die App (HTML/CSS/JS ohne Build-Schritt, Service Worker, Manifest, Icons, Schrift und supabase-js lokal) |
| `supabase/functions/_shared/core.js` | Gemeinsame Logik für App **und** Edge Functions (`web/js/core.js` ist ein Link darauf): Feiertage, Wiederholungen, Aufgaben→Blöcke, `buildDay`, `applyDone` |
| `web/js/plus.js` | Schnelleingabe, Suche, Überblick (getestet in `tests/plus.test.mjs`) |
| `supabase/migrations/` | Datenbank-Migrationen |
| `supabase/functions/` | Edge Functions (`gcal-sync` = iCloud-Abgleich, `erinnerungen` = Empfang vom iPhone-Kurzbefehl, `tagesplan-mcp`) |
| `docs/EINRICHTUNG.md` | Einrichtung Schritt für Schritt (Pages, Supabase, iCloud, Claude) |
| `tests/` | Tests der gemeinsamen Logik und des iCloud-Abgleichs (`node --test tests/*.test.mjs`) |
| `.github/workflows/pages.yml` | Tests + Deploy auf GitHub Pages bei jedem Push |

## Lokal starten

```sh
cd web && python3 -m http.server 8765
# http://localhost:8765
```

## iCloud-Abgleich in Kürze

- Nur iCloud → Tagesplan, per CalDAV und nur lesend. Kalenderdaten stehen in der Spalte `google` (Name aus der ersten Fassung), eigene Angaben in `data`; keine Seite überschreibt die andere.
- Auslöser: alle 5 Minuten `pg_cron` und beim Öffnen der App. iCloud hat für eigene Programme keine Push-Nachrichten. Unveränderte Kalender (gleiches `ctag`) werden nicht neu geladen. Nachts Vollabgleich (1 Monat zurück bis 12 Monate voraus).
- `_shared/caldav.js` liest, `_shared/ics.js` löst Serien und Ausnahmen auf, `_shared/calsync.js` speichert.
- Ein Abruf wird erst übernommen, wenn alle Antworten vollständig da sind. Fehlt ein künftiger Termin, wird er einzeln nachgesehen, bevor er verschwindet.
- Nach abgelehnter Anmeldung pausiert der Abgleich 30 Minuten.
- Abonnierte Kalender sind nicht dabei.
- Kategorie: Wahl am Termin → feste Zuordnung des Kalenders (Menü **⋯**) → aus dem Titel geraten.

## Erinnerungen in Kürze

- Apple gibt Erinnerungen nicht über CalDAV heraus. Ein Kurzbefehl auf dem iPhone schickt deshalb immer **alle offenen** Erinnerungen, je Zeile `Fälligkeit|Liste|Titel` (Einrichtung: `docs/EINRICHTUNG.md`).
- Was in einem Lauf fehlt, gilt als erledigt oder gelöscht. Leere oder unlesbare Läufe ändern nichts.
- Abgehakt wird in der Erinnerungen-App, der Tagesplan liest nur.

## Gleichzeitige Änderungen

Änderungen von zwei Geräten werden feldweise zusammengeführt, Häkchen und Ausnahmen von Serien Tag für Tag.
Wurde dasselbe Feld auf beiden geändert, gewinnt die Änderung, die zuletzt hochgeladen wird.
