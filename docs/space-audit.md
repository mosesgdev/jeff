# Platz-Audit (20. Dez 2026)

Anlass: Alex, 20.12., Kalender-Woche "zu viel lost space", danach: "nicht nur der Kalender, die ganze App". Jede Seite und
Ansicht im Web und auf dem iPhone auf toten Platz geprüft.

**Aufnahmen** (echte, laufende App; Web headless Chrome, nie ein Fenster auf dem Bildschirm; iPhone im Simulator):
`~/projects/mosesgdev/jeff-ux-tour/space-audit-2026-12-20/` mit `vorher/` und `nachher/`, je `real/` (echte Daten) und
`leer/` (jede Liste der API leer, nur lesend: Schreibzugriffe werden lokal beantwortet), Dateien
`<breite>-<hell|dunkel>-<seite>.png` bei 1600 und 1100 px; `ios/` mit `<hell|dunkel>-<seite>.png`. Die erste Runde
(nur Kalender) liegt in `~/projects/mosesgdev/jeff-ux-tour/kalender-2026-12-20/`. Die Bilder liegen nicht im Repo
(echte Daten; das Repo ist öffentlich).

Maßstab: Platz ist tot, wenn er dauerhaft leer bleibt und dafür Inhalt abgeschnitten, gekürzt oder weggescrollt wird,
oder wenn eine Fläche in voller Höhe nur einen Satz trägt. Kurze Listen mit Weißraum darunter zählen nicht.

## Gemeinsame Fixes

- **Seitenkopf `.rd-phead`** (`web/src/ui/components.css`): eine Zeile, 36 px, Titel `--t-title`, Zahlen daneben in
  `--ink3`, Aktionen rechts. Gilt für Jeff, Bereich, Projekt und Kalender. `.rd-pad` beginnt `--s6` (24 px) unter der
  Sheet-Oberkante statt 40 px; die Seitenkarte daneben richtet ihre erste Zeile auf die neue Kopfmitte aus (22 statt 38 px).
  DESIGN.md "Fixed measures" nennt die Maße.
- **Leere Seitenspalte**: die Kontextspalte eines Bereichs oder Projekts erscheint nicht mehr, wenn sie nach dem Laden
  nichts zeigt (kein Eingang, keine Termine, keine Meetings, keine Notizen); das Sheet nimmt die Breite.
- **iPhone-Kopf**: die Jeff-Startseite zeigt die Figur 36 pt neben der Zahlenzeile (Token `T.homeAvatar` in
  `Theme.swift`) statt 84 pt allein in einem eigenen Block.

## Inventar Web

| Seite / Ansicht | Toter Platz (wo, ca.) | Fix | Status |
| :--- | :--- | :--- | :--- |
| Jeff (`views/Home.tsx` über `Bereich`) | Kopf zweizeilig, 40 px Luft: Inhalt ab ~150 px | `.rd-phead`, Inhalt ab ~84 px | erledigt |
| Bereich (`views/Bereich.tsx`) | wie Jeff; leer: Seitenkarte 264 px in voller Höhe ohne Inhalt | `.rd-phead`; leere Seitenkarte entfällt | erledigt |
| Projekt (`bereich:<id>/<projekt>`) | Kopf dreizeilig (Zurück, Titel, Unterzeile): ~150 px; leer: leere Seitenkarte | eine Zeile: Zurück · Ordner · Titel · ⋯ · Unterzeile; leere Seitenkarte entfällt | erledigt |
| Bereich + Session (`NarrowList`, `SessionTree`, `SessionPane`, `Side`) | keiner; schmale Liste: Titel 18 px, Unterzeile darunter | Kopf 16 px statt 22 px Luft | erledigt |
| Session/Meeting neben der Liste (`rd-split.with-tree`, Jeff, Bereich, `session:`) | Panel im Panel: das Session-Panel saß 8 px eingerückt mit eigenem Rand und Radius 12 im Sheet, oben, rechts und unten zwei Kanten und ein grauer Streifen | eine Ebene: Panel bis zum Sheet-Rand, Ecken des Sheets, nur eine Haarlinie links zur Liste (eingeklappt: keine) | erledigt |
| Weitere Flächen nach demselben Muster geprüft: Session in Buzz/Mail (`.mo-side`), Browser/Terminal in der Session (`.rd-pane`), Session-Seitenspalte (`.rd-ses-b > .rd-side`) | keiner: schon eine Ebene mit Haarlinie | – | in Ordnung |
| Session (`views/Session.tsx`) | keiner (Lesebreite 560 px ist festgelegt) | – | in Ordnung |
| Meeting (`views/Meeting.tsx`) | keiner; "Keine Zusammenfassung" bietet "Zusammenfassen" an | – | in Ordnung |
| Dokument (`views/DocView.tsx`) | Text in 72ch-Lesespalte, gewollt | – | in Ordnung |
| QuickAnswer (`views/QuickAnswer.tsx`) | keine eigene Seite (Antwortknöpfe in Zeilen) | – | in Ordnung |
| Eingang (`eingang/`) | 110 px Luft oben; Kartenspalte fest 520 px: bei 1600 px je ~320 px leer links und rechts, lange Antworten hinter "Mehr" | 64 px Luft; Karten wachsen 520–680 px | erledigt |
| Mail (`comms/Mail.tsx`) | Lesespalte 760 px linksbündig: bei 1600 px ~390 px leer rechts | Spalte (Kopf, Mail, Antwortfeld) mittig, Breite gleich | erledigt |
| Buzz (`comms/Buzz.tsx`) | keiner | – | in Ordnung |
| WhatsApp (`comms/WhatsApp.tsx`) | Leerzustand "nicht verbunden" mit "Erneut versuchen" | – | in Ordnung |
| Browser (`views/Browser.tsx`) | Leerzustand "Kein Tab offen" unter der Adresszeile | – | in Ordnung |
| Kalender (`views/Kalender.tsx`) | Raster ab 00:00; Kopf ~110 px; "Heute" 300 px mit einem Satz; Titel gekürzt | Runde 1 (Stunden 7–20 gestreckt, "Als Nächstes", Titel vor Zeit); Kopf jetzt `.rd-phead` | erledigt |
| Einstellungen, Aussehen (Panels) | keiner | – | in Ordnung |
| Bauteile (Elyx-Galerie, `Bauteile.tsx`) | Werkzeugseite | – | in Ordnung |

## Inventar iPhone

| Ansicht | Toter Platz | Fix | Status |
| :--- | :--- | :--- | :--- |
| Jeff (`Home.swift`) | Figur 84 pt mittig in eigenem Block: ~130 pt vor der ersten Gruppe | Figur 36 pt neben der Zahlenzeile | erledigt |
| Jeff, Zeilen | Statuswort 92 pt + Zeit 52 pt: Titel nach ~12 Zeichen gekürzt | nur das Statuszeichen (16 pt), Wort für VoiceOver | erledigt |
| Eingang (`Eingang.swift`) | keiner | – | in Ordnung |
| Buzz (`Buzz.swift`), Chat | keiner (Chatkopf ist festgelegt) | – | in Ordnung |
| Mail (`Mail.swift`) | kurze Liste, kein Platzverlust | – | in Ordnung |
| Bereich (`Bereich.swift`), Meeting | keiner | – | in Ordnung |
| Einstellungen (`Settings.swift`) | keiner | – | in Ordnung |
| Sessions, T3-Session (`Sessions.swift`, `T3Session.swift`) | nicht eigens aufgenommen; Zeilen nutzen dieselbe Statusmarke wie vorher (Wort bleibt dort, die Zeilen haben eine zweite Zeile) | – | nicht aufgenommen |
| Kalender | gibt es auf dem iPhone nicht | – | entfällt |
| Session neben einer Liste (Panel im Panel) | gibt es auf dem iPhone nicht (Sessions öffnen bildschirmfüllend) | – | entfällt |

## Offen (Alex entscheidet)

1. **Bereich-Seitenspalte:** "Termine" und "Meetings" zeigen kommende Termine doppelt (z. B. "Morgen 09:00 Weekly
   Meeting" in beiden). Vorschlag: "Meetings" nur für vergangene/aufgezeichnete Gespräche.
2. **Kalender unter 1100 px:** die Spalte "Heute" ist ausgeblendet, also auch "Als Nächstes". Vorschlag: so lassen.
