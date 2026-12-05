#!/bin/sh
# Jeff app tunnel to mini1 (launchd: dev.mosesgdev.jeff.tunnel).
# ssh keepalives can stay green while the forwarded port stalls, so a probe through the
# tunnel restarts ssh after two failed checks in a row.
PORT=${JEFF_PORT:-4410}
PROBE="http://127.0.0.1:$PORT/api/config"
log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }
SSH_PID=""
# SIGKILL: a stalled (or stopped) ssh may never act on SIGTERM, and wait would block forever.
stop_ssh() { [ -n "$SSH_PID" ] && kill -KILL "$SSH_PID" 2>/dev/null && wait "$SSH_PID" 2>/dev/null; SSH_PID=""; }
trap 'stop_ssh; exit 0' TERM INT

while true; do
  /usr/bin/ssh -N -T -o BatchMode=yes -o ControlMaster=no -o ControlPath=none -o ExitOnForwardFailure=yes \
    -o ConnectTimeout=10 -o TCPKeepAlive=yes -o ServerAliveInterval=10 -o ServerAliveCountMax=3 \
    -L 127.0.0.1:$PORT:127.0.0.1:$PORT mini1 &
  SSH_PID=$!
  log "ssh started (pid $SSH_PID)"
  sleep 10
  fails=0
  while kill -0 "$SSH_PID" 2>/dev/null; do
    if /usr/bin/curl -s -m 6 -o /dev/null "$PROBE"; then
      fails=0
    else
      fails=$((fails + 1))
      log "probe failed ($fails)"
      if [ "$fails" -ge 2 ]; then
        log "tunnel stalled, restarting ssh"
        stop_ssh
        break
      fi
    fi
    sleep 15
  done
  stop_ssh
  sleep 2
done
