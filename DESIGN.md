# Gestaltungsregeln

- Zwei Designs: „Neon“ (Standard, reines Schwarz mit Neongrün und Neonblau; im Code `orbit`) und „Ruhig“ (bisheriges Aussehen), umschaltbar im Menü. Beide müssen bei jeder Änderung funktionieren.
- Herzstück ist der 24-Stunden-Ring im Überblick: Mittag oben, Mitternacht unten, wie der Lauf der Sonne. Alles drumherum bleibt schlicht, nur der laufende Termin leuchtet.
- Farben nur über die Variablen in `web/css/app.css`, keine festen Werte im Code.
- Farbe trägt Bedeutung: Blau = Arbeit, Türkis = KaWa, Grün = Sport, Weiß = Privat, Gelb = Überschneidung (in „Ruhig“: Orange = Privat, Pink = Überschneidung), Rot = Fehler oder freier Feiertag.
- Schrift Inter für Text, Saira für Uhrzeiten und Überschriften in „Neon“ (beide liegen lokal).
- Schaltflächen in Leisten und Dialogen 44 px hoch.
- Termine aus iCloud tragen ☁; Titel und Zeiten sind in der App gesperrt.
- Meldungen sagen, was los ist und was zu tun ist. Fehler nie verschweigen.
- Keine fremden Schriften, Skripte oder Bilder zur Laufzeit; die App muss offline öffnen.
