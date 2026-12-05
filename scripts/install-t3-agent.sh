#!/bin/sh
# Installs Jeff's T3 agent and its tunnel to mini1 as LaunchAgents on this MacBook (run once, again after a
# change to this file). Both start at login and restart when they end. Logs: ~/.config/t3-agent/jeff-*.log
set -e
REPO="$(cd "$(dirname "$0")/.." && pwd)"
LA="$HOME/Library/LaunchAgents"
NODE="$(command -v node || echo "$HOME/.local/bin/node")"
mkdir -p "$HOME/.config/t3-agent"
[ -f "$HOME/.config/t3-agent/token" ] || { echo "missing ~/.config/t3-agent/token"; exit 1; }
plist() { # label, log name, program args...
  label=$1; name=$2; shift 2
  args=""; for a in "$@"; do args="$args<string>$a</string>"; done
  cat > "$LA/$label.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$label</string>
<key>ProgramArguments</key><array>$args</array>
<key>WorkingDirectory</key><string>$REPO</string>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer>
<key>StandardOutPath</key><string>$HOME/.config/t3-agent/$name.log</string>
<key>StandardErrorPath</key><string>$HOME/.config/t3-agent/$name.log</string>
</dict></plist>
P
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$LA/$label.plist"
}
plist dev.mosesgdev.jeff.t3-agent jeff-agent "$NODE" scripts/t3-agent.ts
plist dev.mosesgdev.jeff.t3-tunnel jeff-tunnel /bin/sh scripts/t3-tunnel.sh
echo "installed: dev.mosesgdev.jeff.t3-agent, dev.mosesgdev.jeff.t3-tunnel"
