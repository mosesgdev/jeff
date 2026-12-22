# iPhone-App: Tempo (22 Dec)

Alex: "die iPhone-App ist sehr langsam". Erst gemessen, dann behoben. Alle Werte: **Simulator** (iPhone 17 Pro,
iOS 27, MacBook), Release-Build, gegen den echten Server (nur lesen). Auf dem iPhone nicht gemessen.

## Messen

- Messpunkte: `ios/Jeff/Core/Perf.swift`, nur mit dem Startargument `-JeffPerf YES`. Jede Anfrage, jedes Decodieren,
  jedes Live-Event, der Aufbau von Bereich und Home und die Ruckler (Display-Link: wie spät jedes Bild kam) als eine
  Zeile: `xcrun simctl spawn <sim> log stream --predicate 'category == "perf"'`. Dieselben Spannen als Signposts.
- CPU pro Prozess: Instruments Time Profiler (`xctrace record --all-processes`), 10 s Leerlauf auf Home.
- Mobilfunk: ein lokaler Proxy mit 2 Mbit/s runter, 0,5 Mbit/s hoch, 150 ms RTT, per `-serverURL`.
- Immer derselbe Ablauf (agent-device): 3 Kaltstarts, Leerlauf, 2x aus dem Hintergrund, Bereich wechseln und
  scrollen, Projekt, Tabs, Session öffnen und langen Chat scrollen.

## Ergebnis

Vorher = Build 78 (48ba379); "79" = main vor Tempo (neue Bereichsansicht, ohne Index); nachher = mit Tempo.

| Ablauf | vorher (78) | 79 | nachher |
|---|---|---|---|
| Bereich: ein Aufbau (Main Thread) | 393 ms | 4,3 ms | 0,3 ms |
| Bereich scrollen: Ruckler | 771 ms/s | 104 ms/s | 85 ms/s |
| Bereich wechseln: Ruckler | 300 ms/s | 328 ms/s | 133 ms/s |
| Leerlauf Home: CPU App (Main) | 126 (116) ms/s | 108 (104) | 39 (32) ms/s |
| Leerlauf Home: CPU WebKit (Figuren) | 77 ms/s | 93 ms/s | 42 ms/s |
| Kaltstart: Liste geladen / decodiert | 4x / 5,1 MB | 4x / 5,2 MB | 2x / 1,3 MB |
| Kaltstart: Liste da (ab Prozessstart) | 2,1 s | 2,4 s | 2,4 s (Cache ~1,9 s) |
| Mobilfunk: Liste vom Server | 7,6–11,8 s | 7,1–7,2 s | 3,5–4,5 s (Cache sofort) |
| Aus dem Hintergrund: Ruckler | 244 ms/s | 215 ms/s | 202 ms/s |

Session öffnen, Chat scrollen und Tabs: vorher wie nachher 80–150 ms/s Ruckler. Das Steuern über die
Bedienungshilfen (agent-device) kostet selbst Main-Thread-Zeit, keine Ursache in Jeffs Code gefunden.

## Ursachen (Stand 48ba379)

1. `ios/Jeff/Views/Bereich.swift:56,60`: `nested()` und `kids()` suchten pro Session in allen ~380 Sessions;
   `:234,283` rechneten `running` pro Element neu. Quadratisch, bei jedem `session.changed` (~1/s) neu: 0,4 s Main Thread.
   `ios/Jeff/Views/Sessions.swift:183` (`rowKind` pro Zeile) dasselbe in klein.
2. `ios/Jeff/Design/Theme.swift:147`: der Spinner („arbeitet") baute SwiftUI 30-mal pro Sekunde neu, je laufende Zeile
   (12 auf Home): der größte Teil der Leerlauf-CPU.
3. `ios/Jeff/Core/Store.swift:70,82` und `ios/Jeff/JeffApp.swift:30`: Start, aktiv werden und Verbinden luden je alles;
   dazu der Hello-Stream mit der Liste (`server/sessions/index.ts:1125`): 4x 742 KB. `Store.swift:93-94,211-212,316-317`:
   `/api/eingang/state` (290 KB) zweimal pro Laden.
4. `server/sessions/index.ts:888,1125`: 65 % der Liste sind Antworten erledigter Sessions, die das iPhone nie zeigt.
5. `ios/Jeff/JeffApp.swift:86`: verdeckte Tabs sind nur durchsichtig; ihre Jeff-Figur (WebView) lief weiter.
6. Geprüft und kein Engpass: Decodieren lief schon abseits des Main Actors (`API.get`), nur `session.list` aus dem
   Stream nicht (4–15 ms); `Store.upsert` setzte auch unveränderte Sessions (gemessen: keine kam unverändert, alle
   ~1/s ändern `activeAt`), Home-Gruppen 0,3 ms.

## Behoben

- `Core/SessionIndex.swift`: nach id und Eltern, einmal pro Änderung im Store gebaut; Bereich und Zeilen schlagen nach.
- Spinner als Core-Animation-Drehung (gleiche Striche, 1,1 s; Reduce Motion: atmet).
- `Store.refresh`: gleichzeitige Auslöser teilen ein Laden; beim (Re)Connect bringt der Hello die Liste; Eingang-State
  einmal. Neu-Laden-Regeln bei Reconnect und Vordergrund unverändert.
- `?lite=1` (`server/sessions/lite.ts`) für Liste und Hello: erledigte Sessions ohne Antwort (747 → 360 KB). Web, Mac
  und ältere App-Builds fragen ohne und bekommen alles.
- `Core/ListCache.swift`: letzte Liste und Config im Cache, beim Kaltstart sofort; Badge und Presence erst vom Server.
- Unveränderte `session.changed` verworfen (`Store.upserted`), Stream-Listen abseits des Main Actors decodiert.
- Jeff-Figur pausiert auf verdeckten Tabs (`tabShown`, `jeffHidden` in avatar.html).

Tests: `ios/JeffTests/TempoTests.swift` (Index = Suche, verworfene Events), `server/sessions/lite.test.ts`.

## Nach dem Navigationsumbau (Build 84, 22 Dec)

Dieselben Abläufe (Simulator, Release, `-JeffPerf YES`) mit dem neuen Kopf, dem Bereichs-Knopf und dem Plus-Menü,
gegen Build 80:

| Messung | Build 80 | Build 84 |
|---|---|---|
| Kaltstart bis erste Liste (Median aus 3) | 2,06 s | 2,41 s (1,81–2,42, Streuung des Live-Servers) |
| Kaltstart über Mobilfunk-Drossel | 1,88 s | 1,73 s |
| Liste beim Kaltstart | 2× / 1,3 MB | 2× / 1,3 MB |
| Bereich-Aufbau | 0,3 ms | 0,3 ms |
| Ruckler beim Bereich-Scrollen | 85 ms/s | 99 ms/s |
| Leerlauf Home, CPU App + WebKit | 82 ms/s | 21 ms/s |

Der Leerlauf sinkt, weil die Übersicht keine Jeff-Figur (WebView) mehr zeigt. Die Menüs zeichnet nur der sichtbare
Tab (`RootMenus`, `tabShown`).
