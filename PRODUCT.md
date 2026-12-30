# Produktregeln

- **Zweck:** den Tag auf einen Blick zeigen: Arbeit (Finanzamt), KaWa (GbR), Sport, Privat, Aufgaben je Block. Der Überblick beantwortet zuerst: Was läuft gerade, was kommt, was ist offen? Ein Nutzer, iPhone und Rechner.
- **Eingabe bleibt in den Apple-Apps.** Termine und Erinnerungen werden dort angelegt, geändert und abgehakt, der Tagesplan liest nur.
- **Supabase ist die zentrale Datenquelle.** Web-App, Claude-Connector, Widgets und weitere Ansichten lesen dieselben Daten über dieselbe Logik (`core.js`).
- **Eigene Angaben gehen nie verloren.** Kategorie, Häkchen, Notiz und Ausblenden überstehen jeden Abgleich.
- **Lieber ein alter Termin zu viel als ein fehlender.** Bei Fehlern oder unvollständigen Antworten bleibt der Bestand stehen.
- **Der Stand ist sichtbar:** letzter Abgleich und Fehlergrund stehen in der App.

- **Schnelleingabe rät nie still.** Sie füllt das sichtbare Formular aus; was sie nicht versteht, bleibt im Titel.

- **Claude legt an, mehr nicht.** Über den Connector entstehen neue Einträge nur im Tagesplan, nie doppelt aus derselben Quelle (`ref`); ändern und löschen bleibt Handarbeit.
- **Countdown** ist eine eigene Angabe am Eintrag (`pin`), auch bei iCloud-Terminen.

## Messbare Ziele
- Änderung im iCloud-Kalender ist nach höchstens 5 Minuten auf dem Server, beim Öffnen der App früher.
- Serientermine: keine Abweichung gegenüber einer unabhängigen Bibliothek (zuletzt 1.500 zufällige Serien, 0 Abweichungen).

## Offen
- Countdown im iPhone-Widget
- Erinnerungen aus dem Tagesplan heraus abhaken
