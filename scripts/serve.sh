#!/bin/zsh
# Starts the Jeff server for launchd. Loads the Buzz keys from 1Password into this process only:
# Jeff's (reads Buzz) and Alex's own Alex key (signs what Alex writes on Jeff's Buzz pages).
set -e
cd "${0:A:h}/.."
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
JEFF_BUZZ_KEY="$(agent-op read "op://Hermes/<item>/credential")" || JEFF_BUZZ_KEY=""
JEFF_BUZZ_USER_KEY="$(agent-op read "op://Hermes/<item>/credential")" || JEFF_BUZZ_USER_KEY=""
# OpenAI for GPT Live and dictation ("OpenAI API Key Hermes Voice").
JEFF_OPENAI_KEY="$(agent-op read "op://Hermes/<item>/credential" | tr -d '[:space:]')" || JEFF_OPENAI_KEY=""
export JEFF_BUZZ_KEY JEFF_BUZZ_USER_KEY JEFF_OPENAI_KEY
exec node server/index.ts
