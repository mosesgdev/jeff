#!/bin/zsh
# Ships main to the Jeff server host: check (scripts/check.ts: red = stop, nothing is pushed), push, build, restart. Open Jeff windows (the MacBook app)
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
REPO="$PWD"
LOG='~/.jeff-deploys.log'    # on the host: every state that went live, and every rollback
LOCK='~/.jeff-deploy.lock'   # on the host, so deploys from anywhere keep out of each other's way
LOCK_MAX=1200                # seconds; a lock older than this belongs to a deploy that died
on_host() { ssh -o BatchMode=yes "$HOST" "$@"; }

# What goes live: main as committed, or with `--rollback <commit>` an earlier state that was live before (the only
# way past the checks, and it is logged).
ROLLBACK=""
case "${1:-}" in
  "") SHA="$(git rev-parse --verify main^{commit})" ;;
  --rollback)
    SHA="$(git rev-parse --verify "${2:?Aufruf: deploy-mini1.sh --rollback <commit>}^{commit}")"
    ROLLBACK=1
    on_host "grep -q ' live $SHA' $LOG" || { echo "ABBRUCH: $SHA war laut $LOG auf $HOST noch nie live. Rollback geht nur auf einen solchen Stand." >&2; exit 1; } ;;
  *) echo "Unbekannt: $1 (nur --rollback <commit>)" >&2; exit 1 ;;
esac

# One deploy at a time. The lock is a symlink (made in one step, its target says whose it is and since when).
ME="$(hostname -s)-$$"
WT=""
clean_up() {
  [[ -n "$WT" ]] && { git -C "$REPO" worktree remove --force "$WT/jeff" 2>/dev/null; rm -rf "$WT"; }
  on_host "case \"\$(readlink $LOCK)\" in ${ME}:*) rm -f $LOCK;; esac" || true
  WT=""
}
on_host "now=\$(date +%s); held=\$(readlink $LOCK || true); since=\${held##*:}
  if [ -n \"\$held\" ] && [ \$((now - since)) -gt $LOCK_MAX ]; then mv $LOCK $LOCK.old.$ME 2>/dev/null && rm -f $LOCK.old.$ME; fi
  ln -s ${ME}:\$now $LOCK 2>/dev/null || { echo \"ABBRUCH: Es läuft schon ein Deploy (\$(readlink $LOCK)). Später noch einmal.\" >&2; exit 1; }"
trap clean_up EXIT
trap 'exit 130' INT TERM

# The first time, the log starts with what is live now.
on_host "[ -s $LOG ] || echo \"\$(date '+%Y-%m-%d %H:%M:%S') live \$(git -C $DIR rev-parse HEAD) (Beginn)\" >> $LOG"

# What is live now, by the host's log: the spacing check (scripts/spacing) compares with it. Unknown = no deploy.
if [[ -z "$ROLLBACK" ]]; then
  LIVE="$(on_host "sed -nE 's/.* live ([0-9a-f]{40}).*/\\1/p' $LOG | tail -1")" || LIVE=""
  [[ -n "$LIVE" ]] && { git cat-file -e "$LIVE^{commit}" 2>/dev/null || git fetch -q "$HOST" main || true; }
  if [[ -z "$LIVE" ]] || ! git cat-file -e "$LIVE^{commit}" 2>/dev/null; then
    echo "ABBRUCH vor dem Push: Der Stand, der auf $HOST live ist, war nicht zu ermitteln (${LIVE:-nichts in $LOG}). Ohne ihn keine Abstandsprüfung, es ist nichts live gegangen." >&2
    exit 1
  fi
  export JEFF_GATE=1 JEFF_LIVE_COMMIT="$LIVE"
fi

# The gate: exactly the commit that is pushed, in a clean checkout of its own (nothing uncommitted counts or ships).
if [[ -z "$ROLLBACK" ]]; then
  WT="$(mktemp -d)"
  git worktree add -q --detach "$WT/jeff" "$SHA"
  echo "Prüfe $(git log -1 --format='%h %s' "$SHA")"
  (cd "$WT/jeff" && pnpm install --frozen-lockfile --prefer-offline --silent && node scripts/check.ts) || {
    echo "ABBRUCH vor dem Push: Prüfungen rot, es ist nichts live gegangen. Fehler beheben, dann neu ausliefern." >&2
    exit 1
  }
fi

if [[ -n "$ROLLBACK" ]]; then
  on_host "echo \"\$(date '+%Y-%m-%d %H:%M:%S') rollback auf $SHA von \$(git -C $DIR rev-parse HEAD), $ME\" >> $LOG"
  git push -q --force "$HOST" "${SHA}:refs/heads/main"
else
  git push -q "$HOST" "${SHA}:refs/heads/main"
fi
on_host "cd $DIR && pnpm install --frozen-lockfile --silent && pnpm --dir services/whatsapp install --frozen-lockfile --silent && pnpm -s build >/dev/null && $LINKS && launchctl kickstart -k gui/\$(id -u)/dev.mosesgdev.jeff.server && echo \"\$(date '+%Y-%m-%d %H:%M:%S') live $SHA $ME\" >> $LOG && git log --oneline -1"
clean_up
trap - EXIT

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
