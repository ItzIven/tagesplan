# Sicherheitsregeln

- **Das Repository ist öffentlich.** Keine echten Termine, Zugangsdaten, Mailadressen oder Nutzer-IDs in Code, Tests, Doku oder Commits.
- **Geheimnisse nur in Supabase → Edge Functions → Secrets.** Nie im Client, im Chat, im Log oder in Fehlermeldungen.
- **Das app-spezifische Apple-Passwort ist nicht auf den Kalender beschränkt** und kann auch andere iCloud-Daten wie Mail und Kontakte öffnen. Bei Verdacht sofort auf <https://account.apple.com> widerrufen.
- **iCloud wird nur gelesen:** ausschließlich PROPFIND, REPORT und GET. Kein PUT, DELETE oder POST.
- **Zugangsdaten gehen nur an `icloud.com` und Unteradressen per HTTPS**, auch bei Weiterleitungen.
- **Row Level Security** auf allen Tabellen. Die Spalte `google` schreibt nur der Server.
- **Abgleich starten** dürfen nur der Zeitplan (Schlüssel im Vault) und das Besitzerkonto (`TP_USER_ID`).
- **Erinnerungen senden** darf nur, wer den Schlüssel aus der App hat. Er wird einmal angezeigt, nur als Hash gespeichert, gilt allein für diesen Import und verfällt, sobald ein neuer erzeugt wird. Einen Kurzbefehl mit Schlüssel nie teilen.
- **Der Claude-Connector** kann lesen, Aufgaben abhaken und neue Einträge anlegen. Er hat kein Werkzeug zum Ändern oder Löschen und schreibt nie nach iCloud.
- **Mitteilungen** sind Ende-zu-Ende für das Gerät verschlüsselt; der Push-Dienst (Apple, Google, Mozilla, Microsoft) sieht keinen Inhalt. Gesendet wird nur an deren Adressen. Das Schlüsselpaar liegt im Vault, Geräteadressen sind nur für den Server lesbar, beim Abmelden wird das Gerät ausgetragen.
- **OAuth-Apps** werden nur von Hand angelegt; die offene Selbstregistrierung in Supabase bleibt aus.
- **Protokolle** enthalten keine Termininhalte.
- `ICLOUD_BASE` ist nur für lokale Tests und wird im echten Projekt nie gesetzt.
