# Korfu Törn 2027

Reise-App (Web-App/PWA) für unseren Segeltörn: Zusagen, Fristen und Zahlungen, Crews und Aufgaben, Einkaufs- und Packlisten, Unterkunfts-Zeitstrahl, Routenwünsche, Bootswertung mit Foto-Challenges und Awards, Infos offline, Push-Mitteilungen.

- **Ohne Build-Schritt**: `index.html`, `app.js`, `styles.css`, `sw.js`. Gehostet auf GitHub Pages.
- **Demo-Modus**: Ist `config.js` leer, läuft die komplette Datenbank im Browser (PGlite) mit Testdaten. Gruppen-Code `KORFU27`, PINs: Janine 1111, Bernd 2222, Marcel 3333, alle anderen 1234.
- **Echter Betrieb**: Supabase (Free, Frankfurt). `supabase/setup.sql` und `supabase/seed.sql` im SQL Editor ausführen, URL und Publishable Key in `config.js` eintragen. Push über die Edge Function in `supabase/functions/push`.
- Alle Rechte (Skipper, Reise-Orga, App-Admin) prüft die Datenbank selbst. Tabellen sind von außen nicht lesbar, nur die `api_*`-Funktionen.
- Gespeichert werden nur Vorname, PIN-Hash, Haken und Einträge. Keine Ausweisdaten, keine E-Mail, keine Telefonnummer.
