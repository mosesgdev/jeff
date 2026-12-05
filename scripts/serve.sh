#!/bin/zsh
# Starts the Jeff server for launchd. The server reads its keys from 1Password itself, in the background
# (server/core/secrets.ts), so it answers right away even when 1Password is slow.
set -e
cd "${0:A:h}/.."
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
exec node server/index.ts
