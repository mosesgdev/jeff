#!/bin/zsh
# Starts the Jeff server for launchd. Loads the Buzz key from 1Password into this process only.
set -e
cd "${0:A:h}/.."
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
JEFF_BUZZ_KEY="$(agent-op read "op://Hermes/<item>/credential")" || JEFF_BUZZ_KEY=""
export JEFF_BUZZ_KEY
exec node server/index.ts
