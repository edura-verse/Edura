#!/bin/bash
# The free WhatsApp gateway on this server (tools/whatsapp-gateway). Run it in a Session Manager
# shell (AWS console > EC2 > the server > Connect):
#   sudo bash /opt/edura/whatsapp.sh start               start the gateway and make Edura's key
#   sudo bash /opt/edura/whatsapp.sh link 923001234567   start it if needed and link that number
#   sudo bash /opt/edura/whatsapp.sh wait                after "link" without waiting: is it linked?
#   sudo bash /opt/edura/whatsapp.sh check               health, memory, can the API reach it
#   sudo bash /opt/edura/whatsapp.sh test 923007654321   send a test message to ANOTHER number
#   sudo bash /opt/edura/whatsapp.sh on                  Edura starts asking for WhatsApp codes
#   sudo bash /opt/edura/whatsapp.sh off                 stop asking (the number stays linked)
#   sudo bash /opt/edura/whatsapp.sh status
# It prints no secret. The Power workflow runs the same commands from GitHub.
set -euo pipefail
cd /opt/edura
# shellcheck disable=SC1091
. ./host.env
P=${PARAMS:-/edura}
export AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION
C=edura-whatsapp-gateway-1
say() { echo "[whatsapp] $*"; }
die() { say "$*" >&2; exit 1; }
param() { aws ssm get-parameter --name "$P/$1" --with-decryption --query Parameter.Value --output text 2>/dev/null; }
# store <name> <type> <value>: through a root-only file, so the value is in no process list.
store() {
  local f
  f=$(umask 077 && mktemp)
  printf '%s' "$3" >"$f"
  aws ssm put-parameter --name "$P/$1" --type "$2" --value "file://$f" --overwrite >/dev/null
  rm -f "$f"
}
release() { "${EDURA_UP:-/usr/local/bin/edura-up}"; }
running() { [ "$(docker inspect -f '{{.State.Running}}' "$C" 2>/dev/null || true)" = true ]; }
gw() { docker exec -e WHATSAPP_KEY -e LINK_WAIT_MS "$C" node edura-link.mjs "$@"; }
key_works() { WHATSAPP_KEY=$(param whatsapp-gateway-key) gw key-ok; }
need_running() { running || die "the gateway is not running: sudo bash /opt/edura/whatsapp.sh start"; }
# Starts the gateway (the first time: after making its password) and makes sure Edura has a key.
start() {
  if [ -z "$(param whatsapp-admin-password || true)" ]; then
    say "first time: making the gateway's password"
    store whatsapp-admin-password SecureString "$(openssl rand -hex 24)"
  fi
  running || { say "starting the gateway"; release; }
  running || die "the gateway did not start: see the messages above (a release must have built its image)"
  if [ -z "$(param whatsapp-gateway-key || true)" ] || ! key_works; then
    local key
    key=$(gw key)
    store whatsapp-gateway-key SecureString "$key"
    say "made Edura's key for the gateway"
    if [ "$(param whatsapp-codes || true)" = gateway ]; then release; fi
  fi
}

case ${1:-} in
  start)
    start
    say "the gateway is running"
    ;;
  link)
    number=${2:?give the number with its country code, e.g. 923001234567}
    start
    gw link "$number"
    say "once linked: test another phone (whatsapp.sh test <number>), then: whatsapp.sh on"
    ;;
  wait)
    need_running
    gw wait
    ;;
  check)
    need_running
    say "container: $(docker inspect -f '{{.State.Health.Status}}' "$C")"
    docker exec "$C" sh -c 'test -w auth_info && test -w data' && say "its folders are writable"
    api=$(docker ps --format '{{.Names}}' | grep -m1 '^edura-api-') || die "no API container is running"
    docker exec "$api" node -e "fetch('http://whatsapp-gateway:3100/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" &&
      say "the API reaches it" || die "the API cannot reach it"
    say "email codes set up: $(grep -q '^RESEND_API_KEY=.' run/api.env && echo yes || echo no)"
    say "API told codes are off since it started: $(docker logs "$api" 2>&1 | grep -c 'whatsapp codes off' || true)"
    docker stats --no-stream --format '{{.Name}} {{.MemUsage}}'
    ;;
  test)
    need_running
    WHATSAPP_KEY=$(param whatsapp-gateway-key || true) gw test "${2:?give the number to send to}"
    ;;
  on)
    need_running
    state=$(gw status) || die "$state: nothing changed"
    key_works || die "Edura has no working key for the gateway (run link again): nothing changed"
    store whatsapp-codes String gateway
    release
    say "on: registering an organization now asks for a WhatsApp code; first sign-ins too, where email codes are set up"
    say "if the gateway stops working they cannot finish: whatsapp.sh off"
    ;;
  off)
    store whatsapp-codes String off
    release
    say "off: only the email is checked"
    ;;
  status)
    running && say "gateway: running, $(gw status || true)" || say "gateway: not running"
    say "codes: $(param whatsapp-codes || echo off)"
    ;;
  *) die "usage: sudo bash /opt/edura/whatsapp.sh start|link <number>|wait|check|test <number>|on|off|status" ;;
esac
