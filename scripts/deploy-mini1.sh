#!/bin/zsh
# Ships main to the Jeff server on mini1: push, build, restart. Open Jeff windows (the MacBook app)
# reload by themselves once the new build is up (see server/core/live.ts, app.build).
# Also links the Hermes plugin (hermes-plugin/jeff) into mini1's Hermes; Hermes loads a changed plugin
# only after its gateway restarts, so that stays a separate, deliberate step.
set -e
cd "${0:A:h}/.."
git push -q mini1 main
ssh -o BatchMode=yes mini1 'cd ~/projects/mosesgdev/jeff && pnpm install --frozen-lockfile --silent && pnpm --dir services/whatsapp install --frozen-lockfile --silent && pnpm -s build >/dev/null && ln -sfn ~/projects/mosesgdev/jeff/hermes-plugin/jeff ~/.hermes/plugins/jeff && ln -sfn ~/projects/mosesgdev/jeff/hermes-plugin/jeff ~/.hermes/profiles/acme/plugins/jeff && launchctl kickstart -k gui/$(id -u)/dev.mosesgdev.jeff.server && git log --oneline -1'
