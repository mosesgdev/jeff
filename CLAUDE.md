# Jeff

Read README.md and docs/ARCHITECTURE.md first.

## Where it runs

- The server runs on **mini1** (`~/projects/mosesgdev/jeff`, launchd `dev.mosesgdev.jeff.server`, port 4410), beside mini1's Hermes gateway.
- The MacBook app (`~/Applications/Jeff (neu).app`) loads it through `scripts/tunnel.sh` (ssh -L 4410).
- T3 Code sessions run on the MacBook: `scripts/t3-agent.ts` (launchd `dev.mosesgdev.jeff.t3-agent`, port 4322)
  and `scripts/t3-tunnel.sh` (`dev.mosesgdev.jeff.t3-tunnel`, ssh -R to mini1, self-healing). Install or update
  both with `scripts/install-t3-agent.sh` on the MacBook. A Bereich's repo is `areas[].t3` in mini1's config
  (one repo per Bereich: acme-app → immo, client → client).
- The old Jeff (legacy-app-v2, port 4310) stays untouched.

## After every change: merge to main and deploy so Alex sees it

Alex's standing rule: in this project, merge straight to `main` (no PR, no asking) and deploy to mini1
right away, so the change shows in the MacBook app. After committing to `main`:

```bash
git push origin main && scripts/deploy-mini1.sh
```

This pushes to mini1, builds and restarts the server. Open Jeff windows reload by themselves when the
build changes. A change to the Electron shell (`app/`) needs `scripts/make-app.sh` and an app restart.

## Rules

- Secrets only through `agent-op` into a child process env. Never in files, argv or logs.
- Mail and Buzz never send in Alex's name without his OK on the exact text.
