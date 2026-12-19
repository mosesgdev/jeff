#!/bin/zsh
# Ships main to the Jeff server host: push, build, restart. Open Jeff windows (the MacBook app)
# reload by themselves once the new build is up (see server/core/live.ts, app.build).
# Also links the Hermes plugin (hermes-plugin/jeff) into the host's Hermes; Hermes loads a changed plugin
# only after its gateway restarts, so that stays a separate, deliberate step.
# Host, checkout and Hermes profiles come from deploy/local.env (gitignored, see deploy/local.env.example).
set -e
cd "${0:A:h}/.."
[[ -f deploy/local.env ]] && source deploy/local.env
HOST="${JEFF_DEPLOY_HOST:-mini1}"
DEFAULT_DIR='~/projects/mosesgdev/jeff'   # quoted: ~ expands on the host, not here
DIR="${JEFF_REMOTE_DIR:-$DEFAULT_DIR}"
LINKS="ln -sfn $DIR/hermes-plugin/jeff ~/.hermes/plugins/jeff"
for p in ${=JEFF_HERMES_PROFILES:-}; do LINKS="$LINKS && ln -sfn $DIR/hermes-plugin/jeff ~/.hermes/profiles/$p/plugins/jeff"; done
git push -q "$HOST" main
ssh -o BatchMode=yes "$HOST" "cd $DIR && pnpm install --frozen-lockfile --silent && pnpm --dir services/whatsapp install --frozen-lockfile --silent && pnpm -s build >/dev/null && $LINKS && launchctl kickstart -k gui/\$(id -u)/dev.mosesgdev.jeff.server && git log --oneline -1"

# UX-Rundgang (web/test/ux-tour) against the app that is now live, through this Mac's tunnel (JEFF_URL): every width,
# light and dark. Red only warns; the deploy stands. JEFF_SKIP_UX_TOUR=1 skips it. Report and screenshots in
# ~/projects/mosesgdev/jeff-ux-tour/<time>/.
if [[ -n "${JEFF_SKIP_UX_TOUR:-}" ]]; then
  echo "UX-Rundgang übersprungen (JEFF_SKIP_UX_TOUR)."
elif [[ ! -d node_modules/playwright-core ]]; then
  echo "WARNUNG: UX-Rundgang nicht gelaufen (pnpm install fehlt hier)."
else
  OUT="$HOME/projects/mosesgdev/jeff-ux-tour/$(date +%Y-%m-%d-%H%M)"
  mkdir -p "$OUT"
  if UX_TOUR_OUT="$OUT" node web/test/ux-tour/tour.ts >"$OUT.log" 2>&1; then
    echo "UX-Rundgang grün: $OUT/report.md"
  else
    echo "WARNUNG: UX-Rundgang rot, siehe $OUT/report.md (Log $OUT.log). Der Deploy steht trotzdem."
  fi
fi
