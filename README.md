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
