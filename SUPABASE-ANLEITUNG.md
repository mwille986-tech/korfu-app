# Echte Datenbank einschalten (Supabase, kostenlos)

Dauer: etwa 15 Minuten. Kosten: 0 €. Keine Kreditkarte nötig.

## 1. Konto und Projekt
1. Auf https://supabase.com auf „Start your project“ klicken und mit **GitHub** anmelden.
2. „New project“: Name `korfu-app`, Region **Central EU (Frankfurt)**, Datenbank-Passwort „Generate“ und für dich speichern. Plan **Free**. „Create new project“.
3. Etwa 2 Minuten warten, bis das Projekt bereit ist.

## 2. Datenbank einrichten
1. Links auf **SQL Editor** → „New query“.
2. Die Datei [`supabase/einrichten.sql`](supabase/einrichten.sql) öffnen, auf GitHub oben rechts „Copy raw file“, im SQL Editor einfügen.
3. **Run** klicken. Falls Supabase vor einer „destructive operation“ warnt: bestätigen. Am Ende steht „Success. No rows returned“.

## 3. Push-Dienst anlegen
1. Links auf **Edge Functions** → „Deploy a new function“ → „Via Editor“.
2. Name: `push`.
3. Den Inhalt von [`supabase/functions/push/index.ts`](supabase/functions/push/index.ts) komplett einfügen (vorhandenen Beispielcode vorher löschen) → **Deploy function**.
4. In der Funktion auf **Details** bzw. Settings: „Verify JWT with legacy secret“ / „Enforce JWT verification“ **ausschalten** und speichern. (Die Funktion prüft die Anmeldung selbst.)

## 4. Zugangsdaten an Claude
1. Links auf **Project Settings** → **API Keys**.
2. Die **Project URL** (`https://….supabase.co`) und den **Publishable key** (`sb_publishable_…`) in den Thread schicken. Beide sind öffentlich.
3. **Nicht** den Secret key und nicht das Datenbank-Passwort schicken.

Claude trägt beides in `config.js` ein. Danach ist der Demo-Modus aus und alle teilen denselben Datenstand.

## Gut zu wissen
- Gruppen-Code der Testdaten: `KORFU27`. PINs: Janine 1111, Bernd 2222, Marcel 3333, alle anderen 1234. Vor dem echten Start setzen wir alles zurück und legen nur die Boote und Skipper an.
- Ein Gratis-Projekt pausiert nach 7 Tagen ohne Nutzung. Das GitHub-Skript „Datenbank wach halten“ pingt alle 3 Tage, damit das nicht passiert.
- Überschreitet ihr die Gratis-Grenzen (500 MB), bremst Supabase nur. Es wird nichts berechnet.
