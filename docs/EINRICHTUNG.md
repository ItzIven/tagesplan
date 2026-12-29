# Einrichtung

Reihenfolge einhalten. Geheimnisse kommen nur in **Supabase → Edge Functions → Secrets**, nie ins Repo oder in einen Chat.
Beschriftungen in den Weboberflächen können sich leicht ändern.

## 1. App veröffentlichen
GitHub → `ItzIven/tagesplan` → **Settings** → **Pages** → **Build and deployment** → **Source: GitHub Actions**.
Danach: <https://itziven.github.io/tagesplan/>

## 2. Supabase (Projekt „tagesplan“)
1. **Authentication → URL Configuration**: Site URL `https://itziven.github.io/tagesplan/`, Redirect URL `https://itziven.github.io/tagesplan/**`.
2. In der App registrieren, Bestätigungs-Mail öffnen, anmelden. Die Nutzer-ID steht in der App unter **⋯**.
3. **Authentication → Sign In / Providers**: „Allow new users to sign up“ **aus**.

## 3. App-spezifisches Passwort bei Apple
1. <https://account.apple.com> → anmelden → **Anmeldung und Sicherheit** → **App-spezifische Passwörter** → neues Passwort erzeugen, Name „Tagesplan“. Voraussetzung ist die Zwei-Faktor-Authentifizierung.
2. Das Passwort direkt in Schritt 4 eintragen und nirgends sonst speichern. Es ist nicht auf den Kalender beschränkt (siehe [SECURITY.md](../SECURITY.md)) und lässt sich auf derselben Seite jederzeit widerrufen.

Wird das Hauptpasswort des Apple-Accounts geändert, werden app-spezifische Passwörter ungültig. Dann hier ein neues erzeugen.

## 4. Secrets (Supabase → Edge Functions → Secrets)
| Name | Wert |
|---|---|
| `ICLOUD_USER` | E-Mail-Adresse des Apple-Accounts |
| `ICLOUD_APP_PASSWORD` | das app-spezifische Passwort, **nicht** das Apple-Passwort |
| `TP_USER_ID` | Nutzer-ID aus der App (Menü **⋯**) |
| `ICLOUD_CALENDARS` | freiwillig: nur diese Kalender, Namen mit Komma, z. B. `Privat, Arbeit`. Ohne Angabe alle |

Nach höchstens 5 Minuten steht unten in der App „iCloud: zuletzt abgeglichen um …“ oder der Grund, warum nicht.

## 5. Zeitpläne scharf schalten
Bereits erledigt (28.12.2026). Nur bei einem neuen Projekt nötig, einmal nach dem Bereitstellen der Funktionen (SQL-Editor). Ohne diese Adresse tun die Zeitpläne nichts:
```sql
select vault.create_secret('https://qyyktaxlwqwkqzcxjwhr.supabase.co/functions/v1', 'tagesplan_functions_url');
```

## 6. Claude-Connector
1. Supabase → **Authentication → OAuth Server**: aktivieren, Authorization Path `/oauth.html`. **Allow Dynamic OAuth Apps bleibt aus**, sonst könnte jeder Apps registrieren.
2. Supabase → **Authentication → OAuth Apps → New OAuth App**: Name „Claude“, Redirect URI `https://claude.ai/api/mcp/auth_callback`, **Public Client** an. Die Client-ID wird angezeigt.
3. Claude → **Einstellungen → Connectors** → eigenen Connector hinzufügen: Name „Tagesplan“, Adresse
   `https://qyyktaxlwqwkqzcxjwhr.supabase.co/functions/v1/tagesplan-mcp`, in den erweiterten Einstellungen die Client-ID, Client-Secret leer → verbinden → anmelden → **Erlauben**.

Das in der App gewählte Bundesland gilt auch für den Connector.

## 7. Erinnerungen vom iPhone
Bezeichnungen in der Kurzbefehle-App können je nach iOS-Version leicht abweichen.

**Schlüssel:** Tagesplan auf dem iPhone öffnen → **⋯** → „Schlüssel für den Kurzbefehl erzeugen“. Adresse und Schlüssel kopieren.

**Kurzbefehl „Tagesplan Erinnerungen“** mit diesen Aktionen:
1. **Erinnerungen suchen**: Filter „Ist erledigt“ = Nein. Keine Begrenzung.
2. **Mit jedem wiederholen** (Erinnerungen aus 1). Darin eine Aktion **Text** mit genau diesem Aufbau:
   `Fälligkeitsdatum|Liste|Titel`. Die drei Wörter sind Variablen vom Wiederholungsobjekt, dazwischen steht nur `|`.
   Beim Fälligkeitsdatum als Datumsformat **ISO 8601** mit Uhrzeit wählen.
3. **Text kombinieren**: Wiederholungsergebnisse, Trennzeichen „Neue Zeilen“.
4. **Inhalte von URL abrufen**: die kopierte Adresse. Methode **POST**, Header `x-tagesplan-key` = Schlüssel,
   Anfragetext **JSON** mit einem Textfeld `text` = Kombinierter Text.
5. **Ergebnis zeigen**: Inhalte von URL. Erwartet: „12 Erinnerungen übernommen …“. Wenn alles klappt, diese Aktion löschen.

**Automation:** Kurzbefehle → Automation → **Tageszeit** (z. B. 6:30, 12:00, 18:00) und **App** „Erinnerungen“ wird geschlossen, jeweils „Sofort ausführen“, Aktion **Kurzbefehl ausführen**.

## Funktionen aktualisieren
Die bereitgestellten Funktionen bestehen nur aus einer Zeile, die den Code aus diesem Repo lädt, fest auf einen Commit gelegt.
Änderungen unter `supabase/functions` wirken deshalb erst, wenn die Funktionen mit dem neuen Commit erneut bereitgestellt werden.
