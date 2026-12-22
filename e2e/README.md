# e2e pilot (Dec 2026)

A trial of [e2e](https://e2e.com) (open source, `e2e` runner, experimental Electron engine `@e2e-dev/electron`) for
Jeff. It is separate from the existing tests (`pnpm test`, `test:web`, `test:app`) and changes none of them. Its own
`package.json` and lockfile live here; versions are pinned exactly (the Electron engine is experimental).

```bash
cd e2e && pnpm install
E2E_CLAUDE_TOKEN_OP=op://… pnpm test        # all, or: pnpm test:electron / pnpm test:web
```

- **Target:** the real `app/main.cjs` through `harness/main.cjs`, and the web UI in headless Chromium. Both talk to the
  Jeff server at `JEFF_URL` (default `http://127.0.0.1:4410`) with live data.
- **Never on Alex's screen, never his Jeff:** the harness makes every window hidden (no dock icon, no focus, no
  `win.show`), keeps the test's own profile (main.cjs would switch to "Jeff (neu)" and lose the single-instance lock
  to the running app, which would come to the front), and registers no `jeff://` handler, shows no notifications and
  opens no links.
- **Read-only:** the harness cancels every non-GET request and every WebSocket to the Jeff server (sending,
  answering, archiving, Hermes chat, terminal). The agent's instructions also forbid those buttons.
- **Model:** agent steps run on Claude Code over ACP (`@e2e-dev/acp`, Sonnet). It needs a Claude Code login:
  `CLAUDE_CODE_OAUTH_TOKEN` / `ANTHROPIC_API_KEY` in the environment, or `E2E_CLAUDE_TOKEN_OP` (an existing
  `op://` reference, read by `run.sh` with agent-op into the run's environment only). Telemetry is off.
- `JEFF_E2E_APP_DIR=<dir>` runs another checkout of `app/` (used to run the same tests against the pre-fix build).
- `.e2e/` (reports, screenshots, replay cache) holds real data and is gitignored.

## Tests

Every test runs with the navbar on top (`jeff.nav=top`, Jeff's default and only view since 22 Dec; DESIGN.md
"Navbar oben ist die Hauptansicht"); the open rail (200px) appears in no test or screenshot.

| Test | What | How |
| --- | --- | --- |
| a | App starts, Eingang visible, open a session | locators + `agent.act` ("Session öffnen") |
| b | Browser pane open (1100×800): the session's "Aktionen" menu and the navbar's Bereich menu fully visible and clickable | locators, `agent.assert`, and a geometric check against the native views |
| c | Browser pane open, ⌘J: Jeff's page, its input usable | menu item clicked in the main process, locators, `agent.assert` |
| d | Chat column beside the open pane: nothing cut off | `scrollWidth == clientWidth`, no overlap with native views, `agent.assert` |
| b-web | b on the web UI | locators + `agent.assert` |

## Results (20 Dec 2026, MacBook, e2e 0.26.1)

| Test | main 840d258 | before the fix (339cca5) | 1st / 2nd run | stable |
| --- | --- | --- | --- | --- |
| a | green | – | 11.7 s / 1.4 s (act replayed from cache) | 3/3 |
| b | green | **red** (4 of 5 Bereich items under the native view; session column gone) | 16.9 s / 18.8 s | 3/3 each |
| c | green | – | 6.5 s / 6.6 s | 3/3 |
| d | green | – | 11.3 s / 8.6 s | 3/3 |
| b-web | green | – | 9.0 s / 8.6 s | 3/3 |

Whole suite: 60 s first run, 40–46 s after; 5–6 model calls, about 460–530k tokens (80 % prompt-cached), reported
as $0.42–0.49 per run. Only `agent.act` replays from the cache; every `agent.assert` calls the model each run.

## What the pilot showed

- **e2e cannot see a native view over the page.** Each `WebContentsView` is its own "window" to e2e; screenshots
  and the agent's view are the app page alone (CDP capture). On the pre-fix build all locator checks
  (`toBeVisible`) passed and the agent judged "all items fully visible" (3/3) while the menu was cut off on screen.
  Only the geometric check (menu item rects vs. the shown native views' bounds, read with `electron.evaluate`) is
  red. `tests/lib/jeff.ts` also composes the window picture as macOS shows it (`composedShot`).
- **Menu accelerators** (⌘J, ⌘K, ⌘L) never reach the app: e2e's keyboard goes to the page. Tests click the menu
  item with `electron.evaluate`.
- **`agent.assert({ vision })` is unsupported** with the Claude Code executor; the prompt asks for a screenshot.
- **Hidden windows** work on macOS (screenshots too); e2e itself has no headless mode for Electron.
- **`window.reload()` right after a hash change** aborts a navigation; main.cjs's `did-fail-load` handler then loads the
  start page 3 s later. The tests use `app.restart()` to apply settings.

## Explore and bug bash (20 Dec 2026)

`e2e.explore.config.ts` adds web targets at 1600, 1100 and 390 px (all through `harness/readonly-proxy.mjs`: GET only,
no WebSockets), the electron target (window size via `JEFF_E2E_SIZE=1100x800`), and a `designer` persona with the
budgets an exploration step needs and this setup's limits as context. Live data, read-only: no test database needed.

```bash
export CLAUDE_CODE_OAUTH_TOKEN=…   # or ANTHROPIC_API_KEY
E2E_TELEMETRY_DISABLED=1 pnpm exec e2e explore '<goal>' --config e2e.explore.config.ts --target web-1100 --agent designer --max-steps 6
pnpm test:bugbash                  # repro tests of confirmed findings (tag bugbash, left out of pnpm test)
```

7 runs (Electron 10 steps, 3 web widths 6 each, pre-fix Electron 6, 2 charters 4 each): 59 findings, many repeats.
3–14 min and $0.86–7.27 per run as e2e reports it ($21 in all, Sonnet over ACP, 10–22 model calls a run).

| Finding | Verdict |
| --- | --- |
| Mail "Nur Text zeigen" shows `&ouml;`, `&#252;` raw | **real**: `server/mail/parse.ts` `htmlToText` decodes 6 entities only; repro red |
| Open rail overlaps the Eingang at 1100 px | **real**, small (rail ends at 212 px, heading starts at 209); repro red. Since 22 Dec the open rail is out of every run |
| Pre-fix build: address field squeezed to "h1" in a narrow pane | real on 339cca5, gone on main |
| Phone width (390 px): rail stays open, cards past the edge, Mail/Buzz panes unreachable, titles cut | real observations, but the web UI has no phone layout (smallest breakpoint 980 px, the Mac app's minimum 900 px; the iPhone has its own app) |
| Kalender week without Saturday (5 runs) | false alarm: design, `Kalender.tsx:3`, `:91` (weekend only with events or today) |
| Mail body a black block (Electron) | false alarm: the body is an iframe, which the Electron engine does not capture yet |
| Esc in "Aktionen" also closes the session | false alarm: repro green, Esc closes only the menu |
| "Fertig" in the header vs "läuft" in lists, "1 läuft" vs 5, Back after "Session öffnen", order after opening, Mail badge count | not confirmed: depend on live state the explorer saw once |

The known overlay bug (menu under the browser pane): explore against the pre-fix build at 1100×800 opened the pane
and the menus and did **not** report it. Same blind spot as `agent.assert`: e2e's screenshot has no native views.
