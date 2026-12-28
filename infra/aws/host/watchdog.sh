#!/bin/sh
# The watchdog (compose service "watchdog"). Docker restarts a container whose process EXITS, but
# leaves one that hangs running forever, marked "unhealthy". Every 15 s this restarts:
#   - an Edura container Docker marks unhealthy (health checks are liveness only, never "is the
#     database up", so an outage elsewhere never triggers restarts here);
#   - a web or portal container started before the gateway: both live in the gateway's network
#     namespace, and Docker does not move them into the new one when the gateway restarts;
#   - a named tunnel whose /ready fails for a minute (a quick tunnel would come back on a new
#     address, so it is only reported).
# Budget, so it can never cause a restart storm: at most 3 restarts of one container in 30 minutes,
# 1 then 2 minutes apart; after that it only says so. Nothing happens while up.sh rolls out a
# release (/state/deploying), unless that marker is older than 30 minutes (a deploy that died).
set -u
# Fixed in production; set only by a local test against a fake Docker API.
SOCK=${DOCKER_SOCK:-/var/run/docker.sock} STATE=${STATE_DIR:-/state} EVERY=${INTERVAL:-15}
READY=${TUNNEL_READY:-http://tunnel:20241/ready}
API="http://docker"
d() { curl -sf --max-time 30 --unix-socket "$SOCK" "$@"; }
say() { echo "watchdog: $*"; }
warn() { echo "watchdog: $*" >&2; }
mkdir -p /tmp/wd

# restart <container> <reason>
restart() {
  f=/tmp/wd/$1
  now=$(date +%s)
  # Restarts of this container in the last 30 minutes, oldest first.
  recent=$(awk -v since=$((now - 1800)) '$1 > since' "$f" 2>/dev/null)
  n=$(printf '%s' "$recent" | grep -c .)
  if [ "$n" -ge 3 ]; then
    [ -e "$f.gave-up" ] || warn "$1 is $2, but it was restarted 3 times in 30 minutes: leaving it alone"
    touch "$f.gave-up"
    return
  fi
  rm -f "$f.gave-up"
  last=$(printf '%s\n' "$recent" | tail -n 1)
  [ "$n" -gt 0 ] && [ $((now - last)) -lt $((60 * n)) ] && return # 1 min after the 1st, 2 after the 2nd
  if d -X POST "$API/containers/$1/restart?t=20" >/dev/null; then
    printf '%s\n%s\n' "$recent" "$now" | grep . >"$f"
    warn "restarted $1 ($2; restart $((n + 1)) of 3 allowed in 30 minutes)"
  else
    warn "could not restart $1 ($2)"
  fi
}

# Container names (without the leading /) from a /containers/json answer.
names() { grep -o '"Names": *\[ *"/[^"]*"' | cut -d/ -f2 | tr -d '"'; }
# When a container last started, to the second ("2026-12-12T10:00:00"), or nothing.
started() { d "$API/containers/$1/json" | grep -o '"StartedAt": *"[^"]*"' | cut -d'"' -f4 | cut -c1-19; }

tunnel_failures=0
say "watching (budget: 3 restarts per container per 30 minutes)"
while :; do
  sleep "$EVERY"
  if [ -e "$STATE/deploying" ] && [ -n "$(find "$STATE/deploying" -mmin -30)" ]; then
    continue
  fi

  for c in $(d -G "$API/containers/json" \
    --data-urlencode 'filters={"health":["unhealthy"],"label":["com.docker.compose.project=edura"]}' | names); do
    restart "$c" unhealthy
  done

  gw=$(started edura-gateway-1)
  if [ -n "$gw" ]; then
    for c in $(d -G "$API/containers/json" \
      --data-urlencode 'filters={"label":["com.docker.compose.project=edura"],"name":["edura-web-","edura-portal-"]}' | names); do
      w=$(started "$c")
      if [ -n "$w" ] && awk -v w="$w" -v g="$gw" 'BEGIN { exit !(w < g) }'; then
        restart "$c" "older than the gateway's network"
      fi
    done
  fi

  if curl -sf --max-time 5 -o /dev/null "$READY"; then
    tunnel_failures=0
  else
    tunnel_failures=$((tunnel_failures + 1))
    if [ "$tunnel_failures" -ge 4 ]; then
      if [ "${TUNNEL_ARGS:-}" = run ]; then
        restart edura-tunnel-1 "not connected to Cloudflare for a minute"
      elif [ "$tunnel_failures" = 4 ]; then
        warn "the quick tunnel is not connected to Cloudflare (not restarted: its address would change)"
      fi
    fi
  fi
done
