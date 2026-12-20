#!/bin/sh
# Runs the e2e pilot (see README.md). Agent steps need a Claude Code login for the ACP agent: an existing
# CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_API_KEY in the environment, or E2E_CLAUDE_TOKEN_OP=<op:// reference>, which is
# read with agent-op into this process's environment only (never a file, argv or log). No telemetry.
set -eu
cd "$(dirname "$0")"
if [ -z "${CLAUDE_CODE_OAUTH_TOKEN:-}" ] && [ -z "${ANTHROPIC_API_KEY:-}" ] && [ -n "${E2E_CLAUDE_TOKEN_OP:-}" ]; then
  CLAUDE_CODE_OAUTH_TOKEN="$("$HOME/.local/bin/agent-op" read "$E2E_CLAUDE_TOKEN_OP")"
  export CLAUDE_CODE_OAUTH_TOKEN
fi
export E2E_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1
exec pnpm exec e2e run "$@"
