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

## 3. Google
1. <https://console.cloud.google.com> → oben Projektauswahl → **Neues Projekt** → „Tagesplan“ → **Erstellen**, Projekt auswählen.
2. **APIs & Dienste → Bibliothek** → „Google Calendar API“ → **Aktivieren**.
3. **IAM & Verwaltung → Dienstkonten → Dienstkonto erstellen** → Name „tagesplan“ → **Erstellen**; Rollen überspringen → **Fertig**.
4. Dienstkonto öffnen → **Schlüssel → Schlüssel hinzufügen → Neuen Schlüssel erstellen → JSON**. Die Datei wird geladen. Nicht weitergeben.
5. Am Rechner <https://calendar.google.com> → beim Kalender **⋮ → Einstellungen und Freigabe** → **Für bestimmte Personen freigeben** → E-Mail des Dienstkontos → **„Alle Termindetails anzeigen“** → Senden.
6. Auf derselben Seite unter **Kalender integrieren** die **Kalender-ID** kopieren.

## 4. Secrets (Supabase → Edge Functions → Secrets)
| Name | Wert |
|---|---|
| `GOOGLE_SERVICE_ACCOUNT_JSON` | ganzer Inhalt der JSON-Datei |
| `GCAL_CALENDAR_IDS` | Kalender-ID, mehrere mit Komma |
| `TP_USER_ID` | Nutzer-ID aus der App |
| `GCAL_WEBHOOK_TOKEN` | lange Zufallszeichenfolge (höchstens 256 Zeichen) |

## 5. Zeitpläne scharf schalten
Bereits erledigt (28.12.2026). Nur bei einem neuen Projekt nötig, einmal nach dem Bereitstellen der Funktionen (SQL-Editor). Ohne diese Adresse tun die Zeitpläne nichts:
```sql
select vault.create_secret('https://qyyktaxlwqwkqzcxjwhr.supabase.co/functions/v1', 'tagesplan_functions_url');
```

## 6. Claude-Connector
1. Supabase → **Authentication → OAuth Server**: aktivieren, Authorization Path `/oauth.html`, **Dynamic Client Registration** an.
2. Claude → **Einstellungen → Connectors → Hinzufügen → Eigenen Connector hinzufügen**: Name „Tagesplan“, Adresse
   `https://qyyktaxlwqwkqzcxjwhr.supabase.co/functions/v1/tagesplan-mcp` → verbinden → anmelden → **Erlauben**.

Das in der App gewählte Bundesland gilt auch für den Connector.

## Funktionen aktualisieren
Die bereitgestellten Funktionen bestehen nur aus einer Zeile, die den Code aus diesem Repo lädt, fest auf einen Commit gelegt.
Änderungen unter `supabase/functions` wirken deshalb erst, wenn die Funktionen mit dem neuen Commit erneut bereitgestellt werden.
