# iPhone-App: UI-Inventur (22 Dec 2026)

Alex: "UI doubles on the ios app, in general there are a lot of UI inconsistencies and dirty parts." Every view of
`ios/` checked on the running app (Simulator against the live server, light and dark, iPhone 17, iPhone 13 mini,
Dynamic Type "accessibility medium"). Fixed centrally in `ios/Jeff/Design` where a shared component exists or was
made; the rules are in DESIGN.md §12 "Clean-up rules".

Status: **behoben** = in this change; **offen** = seen, not changed (small, outside scope or another session's file);
**Entscheidung** = a product decision for Alex, not rebuilt.

## A. Screenshot (Bereich "Jeff App" → Projekt "WatchApp")

| Ort | Fehler | Fix | Status |
| --- | --- | --- | --- |
| Projekt-Kopf (`Bereich.swift` `projectHead`) | Bereich-Pill oben und darunter Zurück-Capsule "‹ [Logo] Jeff App": dasselbe Icon und derselbe Name zweimal, eigene Zeile | Ein Zurück-Element: `BackChevron` (nur Chevron, 44 pt, Label "Alle Projekte in …") in der Titelzeile vor Projekt-Icon und Name; die Capsule-Zeile ist weg | behoben |
| Alle Übersichten (`OverviewBar`, `RootHeader`) | Zurück-Capsule, Großtitel ("Jeff", "Eingang", "Buzz", "Mail") und die Statuszeile des Bereichs ungescrollt blass. **Ursache A2:** die Kopf-Verläufe (`TopFade` 156 pt ab −56 bzw. 130 pt ab −50) reichten 48 bzw. 26 pt unter den Kopf, der Inhalt begann aber direkt am Kopf | Inhalt beginnt `T.headFade` unter dem Kopf (`overviewHead`); Overview-Bar: deckend genau hinter dem Kopf + 16 pt Verlauf (`HeadGround`); App-Rahmen: Inhalt wird unter dem Kopf maskiert, der Bereich-Schimmer läuft durch | behoben |
| Session-Zeile (`Sessions.swift` `SessionRow`) | T3-Logo, Badge "T3" und "T3 · 14:07" in einer Zeile | Runner nur als Logo (`RunnerMark`); Badge-Parameter `runner` und "T3" in der Unterzeile entfernt; DESIGN.md "Hierarchie" für iPhone angepasst | behoben |
| Meeting → Session (`Bereich.swift` `MeetingView.ref`) | T3-Logo und "· T3" in der Unterzeile | Logo bleibt, Wort entfällt | behoben |
| Status "Fertig" (`Theme.swift` `Arrival`) | Eine Zeile "Fertig" mit Punktkreis (sah aus wie Laden), blass. **Ursache A4:** Status-Zeichen lief über `keyframeAnimator`; wurde es unterbrochen (Zeile aus dem Bild gescrollt, App im Hintergrund, Neu-Rendern in der Lazy-Liste), blieben die neun Punkte stehen und der Haken bei Deckkraft/Skalierung ≈ 0 | Zeichen aus der Uhr gezeichnet (`TimelineView`, Zeit seit `arrivedAt`, nach 0,52 s immer Ruhebild); `arrivedAt` geht nach 0,62 s, beim Verschwinden und mit Reduce Motion auf nil | behoben |
| Unterzeilen (`SessionRow`) | Hauptsession Vorschau ohne Zeit, Unter-Session Zeit ohne Vorschau | Ein Muster: `[Bereich · ]Zeit[ · letzte Antwort]` für jede Session-Zeile (`SessionRow.line`), Parameter `showPreview` entfernt | behoben |
| Leertexte | "Noch kein Meeting zu WatchApp." / "Keine Dokumente im Ordner." / "Hier läuft gerade nichts." / "Hier ist nichts." … | Ein Muster "Keine <Dinge>." über `EmptyLine` (auch zentriert): Sessions, Meetings, Dokumente, Kanäle, Direktnachrichten, Nachrichten, Treffer, Mails, Unter-Sessions, Termine | behoben (Web am 23. Dez. ebenso, Regel in DESIGN.md §9) |
| Linke Kanten | Zurück 16, Ordner 19, Abschnittstitel 21, Zeilen-Icons 25 pt | Ein Inhaltsrand `T.pad + T.inset` (20 pt) für Großtitel, Abschnitte, Zeilen-Icons, Leerzeilen, Chevron-Glyphe; T3-Logo 22 statt zentriert 20 in 24 | behoben |

## B. Inventur der ganzen App

| Ort | Fehler | Fix | Status |
| --- | --- | --- | --- |
| Projekt-Liste nach dem Einstieg | Die Lazy-Liste behielt die Zeilen des Bereich-Dashboards: dieselbe Session zeigte im Projekt den Projekt-Chip | `.id(filter)` am Listenstapel | behoben |
| Projekt-Kacheln (Bereich) | Kachel ohne "nächsten Schritt" saß tiefer als die daneben | Gleiche Mindesthöhe, oben ausgerichtet | behoben |
| `ProjectChip` | Nahm immer 190 pt, Vorschau daneben auf "Nur…" gequetscht | So breit wie der Name, höchstens 160 pt | behoben |
| Eingang-Karte | Titel "X: Antwort von Jeff" und Kontextzeile "Antwort von Jeff" (auch "hängt fest", "wartet auf deine Entscheidung") | Titel = Session-Titel, das Ereignis nur in der Kontextzeile | behoben (Web am 23. Dez. ebenso: `web/src/ui/eingang/model.ts` `fromSession`, Test `web/src/lib/eingangCard.test.ts`) |
| Home-Karte, Unter-Session (`HomeRowView`) | Runner als Textbadge "T3"/"Hermes", anders als überall sonst | `RunnerMark` (Logo, 18 pt) | behoben |
| Bereich-Liste (`AreaRow`) | "Braucht dich" in Blau mit Fragezeichen, "arbeitet" als neutraler Spinner: andere Marken als jede Session | `StatusMark` (Amber-Punkt / blauer Ring, Farben §4) | behoben |
| Drei Badge-Formen | `WhoBadge` (ungenutzt), Badge in `PlainRow`, Textbadge in Home, "Bot" in Eingang und Buzz je eigen | `WhoBadge` gelöscht, `BtwTag` → `MiniTag` für btw und Bot | behoben |
| Status-Wörter | `SessionState.word` ("Läuft", "Ruhe") neben `HomeKind.word` ("arbeitet", "Bereit") | `SessionState.word` und `StateDot` (ungenutzt) gelöscht; eine Marke `StatusMark` | behoben |
| Toasts | `HeldToast` (Eingang) und `undoToast` (Bereich) doppelt gebaut | `UndoToast` in Chrome | behoben |
| Unter-Sessions-Sheet | Schließen-Knopf hieß "Fertig" (Statuswort, steht in den Zeilen darunter); Punkt am Knopf blau auch für laufende | "Schließen"; blauer Punkt nur, wenn eine wartet | behoben |
| Meeting-Kopf | ••• als nacktes Symbol statt runder Glasknopf | `RoundIcon` | behoben |
| T3-Session | Kopfzeile "No project · main · MacBook" (Englisch, Platzhalter von T3) | "No project" weggelassen | behoben |
| Chat-Kopf (alle Sessions, Buzz, Mail) | Deckender Grund schnitt Text hart ab, Titel-Pill auf 72 pt Rand gekürzt ("Propose Jeff app for watc…") | Wie Buzz: Unschärfe + Schleier statt deckend; Pill unter dem Avatar volle Breite (Alex, 22 Dec) | behoben |
| Tab-Leiste | 38 pt über dem Rand, nutzte die Displayrundung nicht | 16 pt über dem Rand, wie seitlich (Alex, 22 Dec) | behoben |
| Kalender, Tagesraster | Erste Stundenzahl ("12:00") unter dem Ganztags-Streifen abgeschnitten | Siehe C1 (10 pt oben halfen nur bei Scrollposition 0) | behoben in C |
| Rohe Schriftgrößen | Text in `.system(size:)` (13/14/17/10 pt) ohne Dynamic Type: Status, Home-Gruppen, Zeit, Toasts, Tags, Eingang "Mehr" | Tokens `T.section`, `T.time`, `T.tag`, `T.toast`, `.footnote` | behoben |
| Radien | `cornerRadius: 12` mehrfach roh | `T.cardRadius` (+ `T.tileRadius`, `T.groupRadius`) in den angefassten Views | behoben, Rest offen |
| Rohe Schriftgrößen (Rest) | LiveCall (13/15/20), T3-Trace (11/11.5/13 mono), TermSheet, ServerBadge, ActionSheet-Kacheln (16), CalendarGlyph | Bewusst nicht angefasst (Vollbild/Monospace, andere Sessions arbeiten dort) | offen |
| Buzz, Widget, Chat-Rendering | Nur Leertexte, `MiniTag`; Rest nicht angefasst (parallele Sessions) | – | offen |
| Home-Kopf vs. Eingang-Kopf | Jeff 36 pt + Zahlenzeile ("Alles ruhig") gegen Jeff 44 pt + Satz in Titelgröße ("Nichts wartet mehr auf dich.") | – | Entscheidung |
| Statuswort "arbeitet" | Zeilen sagen "arbeitet", Abschnitt und Zählzeile "Läuft"/"läuft"; PRODUCT.md §9 nennt "Läuft" als festes Wort. Web genauso (`wordOf`) | – | Entscheidung (Web und iPhone gemeinsam) |
| Englisch in fester UI | "Thread" (Buzz-Kopf), "N Tools", "Subagent" (T3-Trace), "GPT Live" | – | entschieden (Alex, 23.12.): bleibt englisch ("Thread"/"GPT Live" sind Namen) |
| Eingang "83 weitere ohne Handlungsbedarf" | Langer Satz als Zeile | – | offen |
| Session-Kopf eines Bereichs | Bereichs-Logo rund beschnitten (App-Icon-Logos verlieren Ecken) | – | offen |

## C. Nacharbeit zu Build 76

Gemessen im laufenden Layout (Accessibility-Rahmen über agent-device), Screenshots `after-2` nach dem letzten Commit.

| # | Ort | Ursache | Fix | Status |
|---|---|---|---|---|
| C1 | Kalender, erste Stunde | Der Screenshot war nach dem Fix. Das Raster scrollt beim Start auf die Stunde (`scrollTo(h, anchor: .top)`); deren Zeile beginnt auf der Linie, die Zahl stand 7 pt darüber und wurde abgeschnitten. Die 10 pt Rand wirkten nur bei Position 0 | Scrollziele je Stunde `labelRoom` über der Linie; Rand oben ebenso groß | behoben |
| C2 | Kalender, große Schrift | `gutter` fest 44 pt, Zahl mit `offset(y: -7)` | `@ScaledMetric` für Spalte und Abstand, einzeilig, Zahl per `alignmentGuide` mittig auf der Linie; Kopfdatum lang, sonst kurz ("Di., 22. Dez.", `ViewThatFits`) | behoben |
| C3 | Alle Tabs, kleines iPhone | Mit "Eingang" aktiv war die Tab-Leiste 385 pt breit (Wort `fixedSize`, dazu ein `Spacer`, der den 12-pt-Abstand doppelt zählte). Die vier Tabs liegen in einem ZStack: jeder Tab wurde 385 pt, Ränder 11 statt 16 pt (bei großer Schrift mehr) | Kein `Spacer`, freier Raum in `frame(maxWidth:)`; Wort darf schrumpfen; Leiste bis `.xxLarge` | behoben |
| C4 | Bereich/Projekt gegen Home, Status | `SessionRow` zeigte nur den eigenen Status, Home den mit Unter-Sessions | `HomeStatus.rowKind` für jede Liste | behoben |
| C5 | Bereich gegen Home, Zahlen | Bereich zählte nur Hauptzeilen, "6 läuft" | `HomeStatus.group` (dieselbe Zählung wie Home, Kinderzeilen mit), Wörter aus `HomeStatus.parts` ("6 laufen") | behoben |
| C6 | Chat-Kopf | Schleier 0,9→0,55 und dünnes Material: neben und unter der Kapsel blieb Text lesbar | Bis zum Kopfende deckend, im Verlauf Unschärfe bis 90 % und Schleier 0,9 bis 60 %, nur die letzten Punkte laufen aus | behoben |
| C7 | Jeff-Chat (Hermes ohne Bereich) | `scrollTo("end")` ohne Anker liess den Verlauf 12 pt seitlich verschoben stehen (Inhalt bei x = −12) | Anker `.bottom` wie in T3 und Buzz | behoben |
| C8 | Session-Zeilen | `Spacer(minLength: 8)` neben dem Text: halbierte den Rest, später 36 pt frei vor dem Status (14 pt Abstand doppelt) | Text mit `frame(maxWidth: .infinity)` und Vorrang; bei Accessibility-Größen zweizeilig; Baumlinie per Anker auf die Icon-Mitte (`treeLine`/`treeAnchor`) | behoben |

| C9 | Eingang-Karte, große Schrift | Uhrzeit der Kontextzeile brach um ("15:4" / "7") | Uhrzeit einzeilig, feste Breite; die Kontextzeile kürzt zuerst | behoben |
| C10 | Jeff- und T3-Chat beim Öffnen | Beim Abnahme-Lauf gesehen: `scrollTo("end")` landete auf der geschätzten Höhe der Lazy-Zeilen und blieb eine Bildschirmhöhe vor dem Ende stehen | Erst `scrollTo`, nach 150 und 450 ms noch einmal (`scrollToEnd`); `defaultScrollAnchor(.bottom)` liess den T3-Chat bei großer Schrift zeitweise leer. Seit 28.12. entscheidet allein `Core/ChatFollow.swift`, wo ein Chat steht | behoben |
| C12 | Jeff-Chat, Accessibility-Schrift, langer Verlauf | Beim Öffnen zeitweise leer (1 von 3 auch mit dem Code von Build 76): der LazyVStack schätzt die Höhe falsch (58 346 statt 33 554 pt) und zeichnet am Sprungziel keine Zeilen. Weder `defaultScrollAnchor` noch erneutes `scrollTo` halfen | – | offen (gehört zu Tempo/Lazy-Verlauf) |
| C11 | Home-Zeile, große Schrift | Zeitspalte fest 52 pt: "Gestern" lief ins Statuszeichen | Mindestbreite statt fester Breite | behoben |

Tests: `ios/JeffTests/HomeStatusTests.swift` (laufende und wartende Unter-Session, Branch/Archiv zählen nicht, Zählung
"6 laufen"/"1 läuft").

## Nicht geprüft

Watch-App, Live Activity, Widgets auf dem Home-Bildschirm, Terminal-Sheet und GPT Live im Betrieb (brauchen echte
Befehle bzw. Anrufe), Aktions-Sheets mit Zustandsänderung (nur auf Live-Daten bedienbar), Web.
