# Jeff

Alex's own app: one Eingang for everything that waits for him, areas (Bereiche) with their sessions,
Buzz, Mail and a real Chromium browser, with Jeff (Hermes) doing the work. See `PRODUCT.md`,
`DESIGN.md` and `docs/ARCHITECTURE.md` (what came from the predecessor, and why).

## Run

```bash
pnpm install
cp config/jeff.example.json config/jeff.json   # then fill in areas, Buzz channels, mailboxes
pnpm build                                      # the web app into web/dist
JEFF_BUZZ_KEY=… pnpm start                      # server on 127.0.0.1:4410
pnpm --dir app install --ignore-workspace && pnpm app   # the Electron window
```

Development: `pnpm dev:server` and `pnpm dev:web` (Vite on :5173, proxying /api to :4410).
Secrets come only from the environment (`JEFF_BUZZ_KEY`, `JEFF_HERMES_API_KEY`); never in files.

## Local configuration

Everything that belongs to one person's setup lives outside the repo, in gitignored files:

| File | What |
| --- | --- |
| `config/jeff.json` | The server config (template `config/jeff.example.json`): areas, Buzz communities, mailboxes, tailnet door, and `secrets` (env var → `op://…` reference that `server/core/secrets.ts` loads with `agent-op`). |
| `deploy/local.env` | Deploy host, its checkout, Hermes profiles for the plugin, WhatsApp state dir (template `deploy/local.env.example`). Read by `scripts/deploy-mini1.sh` and `scripts/install-launchd.sh`. |
| `ios/Local.xcconfig` | iPhone build: tailnet URL, signing team, TestFlight values (template `ios/Local.example.xcconfig`, see `ios/README.md`). |
| `~/.config/t3-agent/jeff.env` | Optional, on the T3 machine: `JEFF_OP_ACCOUNT` / `JEFF_OP_VAULT` for filing secrets in 1Password. |
| `web/public/brand/*` | Logos for areas and communities (only `jeff.png` is in the repo). |

Hermes gets Jeff's tools (start, follow, answer and close sub-sessions; read WhatsApp, prepare WhatsApp sends that Alex releases on a Freigabe card) from the plugin
`hermes-plugin/jeff`; see "Sub-sessions" in `docs/ARCHITECTURE.md`.

launchd jobs: `deploy/*.plist` are templates (`__HOME__`, `__REPO__`, `__NODE__`, `__WA_DATA__`);
`scripts/install-launchd.sh` renders and loads them.

## Status / Contributing

Jeff is a personal project, built for one person's setup and published as is under the MIT license
(`LICENSE`). Exception: `mac/` (the native Mac launcher) contains AGPL-3.0 code adapted from Tinycast and is
licensed under the AGPL-3.0 as a whole; see `mac/NOTICE.md`. The calendar (`server/calendar`, `web/src/lib/cal`,
`web/src/ui/views/Kalender*.tsx`) adapts Apache-2.0 code from OpenMausBot by way of Life OS; see `server/calendar/NOTICE.md`.
External pull requests are not accepted and are closed automatically; issues (bugs,
questions, ideas) are welcome. See `CONTRIBUTING.md`. Security problems: `SECURITY.md`.
