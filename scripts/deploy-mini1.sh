#!/bin/zsh
# Ships main to the Jeff server on mini1: push, build, restart. Open Jeff windows (the MacBook app)
# reload by themselves once the new build is up (see server/core/live.ts, app.build).
set -e
cd "${0:A:h}/.."
git push -q mini1 main
ssh -o BatchMode=yes mini1 'cd ~/projects/mosesgdev/jeff && pnpm install --frozen-lockfile --silent && pnpm -s build >/dev/null && launchctl kickstart -k gui/$(id -u)/dev.mosesgdev.jeff.server && git log --oneline -1'
