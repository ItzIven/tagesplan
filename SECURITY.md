# Sicherheitsregeln

- **Das Repository ist öffentlich.** Keine echten Termine, Zugangsdaten, Mailadressen oder Nutzer-IDs in Code, Tests, Doku oder Commits.
- **Geheimnisse nur in Supabase → Edge Functions → Secrets.** Nie im Client, im Chat, im Log oder in Fehlermeldungen.
- **Das app-spezifische Apple-Passwort ist nicht auf den Kalender beschränkt** und kann auch andere iCloud-Daten wie Mail und Kontakte öffnen. Bei Verdacht sofort auf <https://account.apple.com> widerrufen.
- **iCloud wird nur gelesen:** ausschließlich PROPFIND, REPORT und GET. Kein PUT, DELETE oder POST.
- **Zugangsdaten gehen nur an `icloud.com` und Unteradressen per HTTPS**, auch bei Weiterleitungen.
- **Row Level Security** auf allen Tabellen. Die Spalte `google` schreibt nur der Server.
- **Abgleich starten** dürfen nur der Zeitplan (Schlüssel im Vault) und das Besitzerkonto (`TP_USER_ID`).
- **Protokolle** enthalten keine Termininhalte.
- `ICLOUD_BASE` ist nur für lokale Tests und wird im echten Projekt nie gesetzt.
