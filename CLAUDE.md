# Jeff

Read README.md and docs/ARCHITECTURE.md first.

## Where it runs

- The server runs on **mini1** (`~/projects/mosesgdev/jeff`, launchd `dev.mosesgdev.jeff.server`, port 4410), beside mini1's Hermes gateway.
- The MacBook app (`~/Applications/Jeff (neu).app`) loads it through `scripts/tunnel.sh` (ssh -L 4410).
- T3 Code sessions run on the MacBook: `scripts/t3-agent.ts` (launchd `dev.mosesgdev.jeff.t3-agent`, port 4322)
  and `scripts/t3-tunnel.sh` (`dev.mosesgdev.jeff.t3-tunnel`, ssh -R to mini1, self-healing). Install or update
  both with `scripts/install-t3-agent.sh` on the MacBook. A Bereich's repo is `areas[].t3` in mini1's config
  (one repo per Bereich).
- WhatsApp: `services/whatsapp` (launchd `dev.mosesgdev.jeff.whatsapp` on mini1, 127.0.0.1:4320, state in
  `WA_DATA`, set from `deploy/local.env`). Exactly one process may hold the pairing: never start a second one.
- "Jeff Bildschirm" (`screen/`, the MacBook's screen as a video stream for the iPhone app) runs on the MacBook:
  `scripts/make-screen.sh` builds, signs and installs it, and never starts it (see `screen/README.md`).
- Hermes gets Jeff's tools from the plugin `hermes-plugin/jeff` (linked into mini1's Hermes by the deploy;
  a changed plugin needs a Hermes gateway restart).
- Older predecessor apps are retired; Jeff (neu) is the only app. Don't build on or revive the old ones.
- Personal values (hosts, team ids, secret references, logos) live only in the gitignored local files listed
  in README.md ("Local configuration"). This repo is public: never commit them.

## After every change: merge to main and deploy so Alex sees it

Alex's standing rule: in this project, merge straight to `main` (no PR, no asking) and deploy to mini1
right away, so the change shows in the MacBook app. After committing to `main`:

```bash
git push origin main && scripts/deploy-mini1.sh
```

This first checks exactly the commit on `main` (`scripts/check.ts`: typecheck, build, unit tests, the stable browser
tests); when a check is red the deploy stops before the push and nothing goes live: fix the cause, never work around it.
The only other way is back to a state that was already live (`scripts/deploy-mini1.sh --rollback <commit>`, logged on mini1).
Then it pushes to mini1, builds and restarts the server. Open Jeff windows reload by themselves when the
build changes. A change to the Electron shell (`app/`) needs `scripts/make-app.sh` and an app restart.

A change to the iPhone app (`ios/`): bump `CURRENT_PROJECT_VERSION` in `ios/project.yml`, merge to `main`, push,
and upload that build to TestFlight (internal only, never App Store review) until the script reports
`TestFlight ok: build N` (runbook in `ios/README.md`). Alex wants the newest version in TestFlight after every change.

## Design in Elyx

The repo root is an Elyx project (`elyx.json`, `design/`); start with `design/README.md`. Screens and controls are the
app's real React components rendered live (render root `web/src/elyx/Root.tsx`, data `web/src/elyx/fixture.json`,
anonymized: the repo is public). Draft new UI as TSX beside the real components, iterate in Elyx, then move it into
`web/src/ui/` and wire it in `index.tsx`. Mockups, artifacts, screenshots and the UX-Rundgang always show the **navbar on top** (`jeff.nav=top`, the
default; Alex uses only the navbar, 22 Dec; DESIGN.md "Navbar oben ist die Hauptansicht"). The open rail (200px) never appears. After changing `tokens.css` run `node scripts/elyx-tokens.ts`; after changing
app CSS run `node scripts/elyx/css-longhand.ts`. Nothing under `web/src/elyx/` or `design/` goes into the web build.

## Rules

- Secrets only through `agent-op` into a child process env. Never in files, argv or logs.
- Mail and Buzz never send in Alex's name without his OK on the exact text.
- Web and iOS in step (Alex, 9 Dec): a UI change that makes sense on both is built for both, the web app
  (`web/`) and the iPhone app (`ios/`), in the same task. Say so when one side does not apply and why.
