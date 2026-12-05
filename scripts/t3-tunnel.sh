#!/bin/sh
# Forwards Jeff's T3 agent (127.0.0.1:4322 on this MacBook) to mini1 (launchd dev.mosesgdev.jeff.t3-tunnel),
# so the Jeff server there can start and follow T3 sessions while the MacBook is awake.
# Self-healing: every 30 s it asks mini1 whether the port answers (401 = the agent, unauthenticated). After two
# misses it restarts ssh. When mini1 refuses the forward (a stale listener of a dead session holds the port),
# it frees that listener first: on mini1 the port only ever belongs to this tunnel.
PORT=${JEFF_T3_AGENT_PORT:-4322}
log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }
SSH_PID=""
stop_ssh() { [ -n "$SSH_PID" ] && kill -KILL "$SSH_PID" 2>/dev/null && wait "$SSH_PID" 2>/dev/null; SSH_PID=""; }
trap 'stop_ssh; exit 0' TERM INT
probe() { /usr/bin/ssh -o BatchMode=yes -o ConnectTimeout=8 mini1 "curl -s -m 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:$PORT/sessions" 2>/dev/null; }

while true; do
  /usr/bin/ssh -N -T -o BatchMode=yes -o ControlMaster=no -o ControlPath=none -o ExitOnForwardFailure=yes \
    -o ConnectTimeout=10 -o TCPKeepAlive=yes -o ServerAliveInterval=10 -o ServerAliveCountMax=3 \
    -R 127.0.0.1:$PORT:127.0.0.1:$PORT mini1 &
  SSH_PID=$!
  log "ssh started (pid $SSH_PID)"
  sleep 8
  if ! kill -0 "$SSH_PID" 2>/dev/null; then
    log "forward refused, freeing port $PORT on mini1"
    /usr/bin/ssh -o BatchMode=yes -o ConnectTimeout=8 mini1 "lsof -tiTCP:$PORT -sTCP:LISTEN | xargs kill 2>/dev/null" 2>/dev/null
    SSH_PID=""
    sleep 5
    continue
  fi
  fails=0
  while kill -0 "$SSH_PID" 2>/dev/null; do
    code=$(probe)
    if [ "$code" = "401" ] || [ "$code" = "200" ]; then
      fails=0
    else
      fails=$((fails + 1))
      log "probe failed ($fails, got '$code')"
      if [ "$fails" -ge 2 ]; then
        log "tunnel stalled, restarting ssh"
        stop_ssh
        break
      fi
    fi
    sleep 30
  done
  stop_ssh
  sleep 3
done
