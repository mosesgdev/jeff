# Jeff in Elyx

The Elyx project is the repo root (`elyx.json`); everything design lives under `design/`. Open the repo folder in
Elyx.app. Nothing here is part of the web build (`web/src/elyx/` is never imported by the app).

## Live components, not copies

Screens place the app's **real React components** as Elyx code components, with the app's real CSS:

- `web/src/elyx/Root.tsx` – the render root (`package.json` → `elyx.root`): loads `tokens.css`, `components.css`, …,
  wraps in `.rd` (dark: `.rd-dark`), answers `fetch` from `fixture.json`, German dates in Europe/Berlin.
- `web/src/elyx/Screens.tsx` – whole screens assembled like `web/src/ui/index.tsx` does (e.g. `BereichScreen`).
- `web/src/elyx/fixture.json` – anonymized data recorded from mini1 (`scripts/elyx/app-shots.ts` → `fixture.ts`).
  The repo is public: names, titles and texts are placeholders, links are gone.
- `web/src/elyx/longhand.css` – generated (`node scripts/elyx/css-longhand.ts`): Elyx does not read the `font:`
  shorthand nor `:where()`, so they are restated as longhands. Run again after changing the app CSS.

Place a component: `import "web/src/ui/ui.tsx" as ui`, then `save = frame : ui.Button { props: {…} }`.
Light and dark: `@with-context(appearance=dark)` on a top-level frame (screens also take `dark: .true`).

## Folders

| Folder | What |
| --- | --- |
| `design/tokens/` | Generated from `web/src/ui/tokens.css` by `node scripts/elyx-tokens.ts`. Never edit by hand. |
| `design/icons/` | The Hugeicons of `ui.tsx`'s `ICON` map and the layer logos (`node scripts/elyx/icons.ts`). |
| `design/controls/`, `design/blocks/` | Static Elyx parts for sketching; the real thing is the code component. |
| `design/screens/` | One file per screen, light + dark. |
| `design/flows/` | Screens connected into journeys. |

## From a draft to the app

Draft new UI (e.g. a meeting overview) as TSX next to the real components, place it in Elyx, iterate, then move
the component into `web/src/ui/…` and wire it in `index.tsx`. Rules from `DESIGN.md` apply as in code.
