# Platz-Audit (20. Dez 2026)

Anlass: Alex, 20.12., Kalender-Woche "zu viel lost space". Danach die ganze App auf toten Platz geprüft, Web und iPhone.
Grundlage sind echte Headless-Aufnahmen der laufenden App (Web: Chrome headless gegen mini1, eingeklappte Leiste, 1600 und
1100 px; iPhone: Simulator, iPhone-Größe 402 pt). Die Aufnahmen liegen nicht im Repo (sie zeigen echte Daten), sondern
lokal unter `~/projects/mosesgdev/jeff-ux-tour/kalender-2026-12-20/`.

Maßstab: Platz ist tot, wenn er auf der Hauptansicht dauerhaft leer bleibt und dafür Inhalt abgeschnitten, gekürzt oder
weggescrollt wird. Leere Fläche, die nur entsteht, weil gerade wenig Inhalt da ist, gilt nicht als tot.
Festgelegte Maße aus DESIGN.md ("Fixed measures") werden hier nicht still geändert. Wo sie Platz kosten, steht unten ein
Vorschlag, den Alex entscheidet.

## Behoben

| Ort | Befund | Änderung |
| :--- | :--- | :--- |
| Web · Kalender Woche/Tag | Das Raster begann bei 00:00 (in der Mac-App griff der Auto-Scroll beim Einhängen nicht: die Seite hatte noch keine Höhe). 00–09 füllten über die halbe Höhe, der Nachmittag war weg. | Das Raster zeigt nur die genutzten Stunden: 7–20 Uhr, erweitert um jeden Termin der sichtbaren Tage und um jetzt. Die Stundenhöhe streckt sich auf die Kartenhöhe (mindestens 36 px, sonst scrollt es). Scroll läuft erneut, wenn Termine laden, die Woche wechselt oder die Karte ihre Höhe bekommt; die Jetzt-Linie bleibt im Blick. |
| Web · Kalender Kopf | Titel und Datum zweizeilig, 40 px Luft darüber: rund 110 px bis zur Karte, die Mitte leer. | Eine Zeile (Titel 22 px, Datum daneben, Tag/Woche/Monat und Heute rechts). Die Karte beginnt 48 px höher. |
| Web · Kalender "Heute" | 300 px volle Höhe mit nur "Keine Termine mehr heute." | Steht heute nichts mehr an, folgen unter "Als Nächstes" die nächsten Termine (höchstens 5, "Morgen 09:00", "Di 09:00"; aus den nächsten 15 Tagen, ganztägige wie "Zuhause" zählen nicht). Ist gar nichts da, wird die Spalte 220 statt 280 px breit. |
| Web · Kalender Termine | Kurze Termine kürzten den Titel ("Erdmann x Makeautom…"), die Uhrzeit blieb ganz. | Die Uhrzeit gibt zuerst nach, der Titel behält seine Buchstaben. Jeder Termin (Raster, Ganztägig, Monat, Agenda) trägt Titel und Zeit als `title`. |
| iPhone · Jeff (Home) | Statusspalte 92 pt mit Wort ("arbeitet", "Fertig") plus 52 pt Zeit: der Titel bekam knapp die halbe Zeilenbreite ("Zu viel Leerraum im…"). | Nur noch das Statuszeichen (Spinner, blauer Punkt, Haken), 16 pt; das Wort bleibt für VoiceOver. Titel sind jetzt rund doppelt so lang lesbar. |

iPhone hat keine Kalender-Ansicht (Termine erscheinen nur als Zeilen im Bereich und auf der Jeff-Seite), daher dort kein
Kalender-Fix.

## Geprüft, in Ordnung

- **Web · Jeff, Bereich, Session, Buzz:** Spalten füllen die Breite, leere Fläche nur unter kurzem Inhalt.
- **Web · WhatsApp (nicht verbunden), Browser (kein Tab):** Leerzustände, gewollt.
- **iPhone · Eingang, Buzz, Mail:** dicht, keine dauerhaft leeren Flächen.

## Vorschläge (Alex entscheidet; berühren festgelegte Maße oder Inhalte)

1. **Web · Eingang bei 1600 px:** Die Komposition ist fest 300 + 64 + 520 px breit mit 110 px Luft oben (DESIGN.md
   "Fixed measures"). Bei 1600 px bleiben links und rechts je rund 320 px leer, während die Karten lange Antworten hinter
   "Mehr" abschneiden. Vorschlag: Kartenspalte ab 1440 px bis 720 px wachsen lassen, Luft oben 110 → 64 px.
2. **Web · Mail-Lesespalte bei 1600 px:** fest 760 px, linksbündig; rechts bleiben rund 390 px leer. Vorschlag: die Spalte
   (Kopf, Mail, Antwortfeld) in der Fläche mitteln, Breite bleibt 760 px.
3. **Web · Bereich-Seitenspalte:** "Termine" und "Meetings" zeigen dieselben anstehenden Termine zweimal (z. B. "Morgen
   09:00 Weekly Meeting" in beiden). Vorschlag: "Meetings" nur für vergangene/aufgezeichnete Gespräche.
4. **Web · Kalender bei 1100 px:** Die Spalte "Heute" ist unter 1100 px ganz ausgeblendet, also auch "Als Nächstes".
   Vorschlag: so lassen (das Raster braucht die Breite) oder "Als Nächstes" als eine Zeile im Kopf.
5. **iPhone · Jeff (Home) Kopf:** Titel "Jeff", darunter die Figur 84 pt mittig und die Zahlenzeile: rund 330 pt bis zur
   ersten Gruppe, über ein Drittel der Höhe. Die 84 pt sind festgelegt (DESIGN.md, Alex 17. Dez). Vorschlag: Figur 56 pt
   links neben der Zahlenzeile, spart rund 90 pt.
