# Jeff in Elyx

The Elyx project is the repo root (`elyx.json`); everything design lives under `design/`. Open the repo folder in
Elyx.app. Nothing here is part of the web build (`web/src/elyx/` is never imported by the app).

## Live components, not copies

Screens place the app's **real React components** as Elyx code components, with the app's real CSS:

- `web/src/elyx/Root.tsx` – the render root (`package.json` → `elyx.root`): loads `tokens.css`, `components.css`, …,
  wraps in `.rd` (dark: `.rd-dark`), answers `fetch` from `fixture.json`, German dates in Europe/Berlin.
- `web/src/elyx/Screens.tsx` – whole screens assembled like `web/src/ui/index.tsx` does (`HomeScreen`,
  `BereichScreen`, `SessionScreen`, `MeetingScreen`); `Blocks.tsx` – parts of them (`RailBlock`, `SessionList`,
  `ContextColumn`). Root also answers Hermes' gateway (the session transcript) from the recorded data.
- `web/src/elyx/fixture.json` – anonymized data recorded from mini1 (`scripts/elyx/app-shots.ts` → `fixture.ts`).
  The repo is public: names, titles and texts are placeholders, links are gone.
- `web/src/elyx/longhand.css` – generated (`node scripts/elyx/css-longhand.ts`): Elyx does not read the `font:`
  shorthand nor `:where()`, so they are restated as longhands. Run again after changing the app CSS.

States the app keeps per device (localStorage) are optional props, unset = the app's own behaviour:
`nav`, `Rail collapsed`, `ThreadSplit listWidth`, `KontextSide moreOpen`, `KalenderPage view`. The screens
pass them on (`nav`, `railCollapsed`, `listWidth`, `moreOpen`), so the inspector switches them; in every screen file the
main frames show the navbar on top (`nav`, unset = top), the variants the collapsed rail (64px), light and dark. Rule (Alex, 22 Dec): the app's main view is the navbar on
top (`TopBar.tsx`); the open rail (200px) never goes into a mockup, artifact or screenshot (DESIGN.md "Navbar oben ist
die Hauptansicht").

Place a component: `import "web/src/ui/ui.tsx" as ui`, then `save = frame : ui.Button { props: {…} }`.
Light and dark: `@with-context(appearance=dark)` on a top-level frame (screens also take `dark: .true`).

## Folders

| Folder | What |
| --- | --- |
| `design/tokens/` | Generated from `web/src/ui/tokens.css` by `node scripts/elyx-tokens.ts`. Never edit by hand. |
| `design/icons/` | The Hugeicons of `ui.tsx`'s `ICON` map and the layer logos (`node scripts/elyx/icons.ts`). |
| `design/controls/bauteile.elyx` | The in-app Bauteile page (every control, every state, light + dark) and single live controls. |
| `design/blocks/blocks.elyx` | Rail, session list, context column (Meetings card), live. |
| `design/screens/` | `home`, `bereich-immo`, `session-immo`, `meeting-immo`: one file each, light + dark. |
| `design/flows/jeff.elyx` | The screens connected (Bereich, Session öffnen, Meeting, Zurück). `index.elyx` is the start. |

## Fidelity check

`node scripts/elyx/app-shots.ts docs/screenshots/elyx web/src/elyx/fixture.json` shoots the real app headless on the
same data (needs the Jeff server on 127.0.0.1:4410, writes nothing to it); `elyx render` each screen to
`elyx-<screen>-<mode>.png`; `compare-*.png` put both side by side. To refresh the data: record a new snapshot
(`app-shots.ts <dir> <new snapshot.json>`, kept out of the repo), then `node scripts/elyx/fixture.ts <snapshot>`.

Known differences (Elyx's renderer, not the design): a scroll position is the first paint (a session starts at
its top, the app at its end), the Eingang items of the context column are empty (the Eingang store is not in the
fixture; the Eingang card can open where the app shows it folded), titles in a flex header are not cut with "…", masks and the glass rim are not drawn.

## From a draft to the app

Draft new UI (e.g. a meeting overview) as TSX next to the real components, place it in Elyx, iterate, then move
the component into `web/src/ui/…` and wire it in `index.tsx`. Rules from `DESIGN.md` apply as in code.
