#!/bin/sh
# Renders deploy/*.plist (templates with __HOME__, __REPO__, __NODE__, __WA_DATA__) into
# ~/Library/LaunchAgents and (re)loads them. Usage: scripts/install-launchd.sh [label ...]
# Without labels: the server and WhatsApp plists (the Jeff server host). The tunnel plist is for the laptop:
#   scripts/install-launchd.sh dev.mosesgdev.jeff.tunnel
# Settings come from deploy/local.env (gitignored, see deploy/local.env.example).
set -e
REPO="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$REPO/deploy/local.env" ] && . "$REPO/deploy/local.env"
NODE="${JEFF_NODE:-$(command -v node || echo "$HOME/.local/bin/node")}"
WA_DATA="${JEFF_WA_DATA:-$HOME/.local/share/jeff-whatsapp}"
LA="$HOME/Library/LaunchAgents"
[ $# -gt 0 ] || set -- dev.mosesgdev.jeff.server dev.mosesgdev.jeff.whatsapp
for label in "$@"; do
  src="$REPO/deploy/$label.plist"
  [ -f "$src" ] || { echo "no template: $src"; exit 1; }
  sed -e "s#__REPO__#$REPO#g" -e "s#__HOME__#$HOME#g" -e "s#__NODE__#$NODE#g" -e "s#__WA_DATA__#$WA_DATA#g" "$src" > "$LA/$label.plist"
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$LA/$label.plist"
  echo "installed: $label"
done
