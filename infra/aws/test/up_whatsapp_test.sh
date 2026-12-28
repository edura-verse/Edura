#!/usr/bin/env bash
# The whole of host/up.sh and host/whatsapp.sh with AWS and Docker stubbed out: when the WhatsApp
# gateway and the internal portal run, what reaches them and the API, and that neither ever fails
# a release.
# Run: bash infra/aws/test/up_whatsapp_test.sh (needs jq and python3)
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/host" "$T/params" "$T/bin" "$T/run-state"
export T
for f in up.sh whatsapp.sh supabase-ca.crt; do
  sed -e "s#/opt/edura#$T/host#g" -e 's#/etc/pki/tls/certs/ca-bundle.crt#/dev/null#' \
    "$here/../host/$f" >"$T/host/$f"
done
printf 'REGION=r\nREGISTRY=reg\nDATA_VOLUME=\nAUTO_OFF_MINUTES=0\nPARAMS=/p\n' >"$T/host/host.env"

cat >"$T/bin/aws" <<'STUB'
#!/usr/bin/env bash
name="" value="" prev=""
for a in "$@"; do
  case $prev in --name) name=${a##*/} ;; --value) value=$a ;; esac
  prev=$a
done
case "$1 $2" in
  "ssm get-parameter")
    [ -f "$T/params/$name" ] || { echo ParameterNotFound >&2; exit 254; }
    cat "$T/params/$name" ;;
  "ssm put-parameter")
    case $value in file://*) value=$(cat "${value#file://}") ;; esac
    printf '%s' "$value" >"$T/params/$name" ;;
  *) echo pw ;;
esac
STUB

cat >"$T/bin/docker" <<'STUB'
#!/usr/bin/env bash
state="$T/run-state"
case $1 in
  inspect) # -f <format> <container>
    f=$state/$4
    [ -f "$f" ] || exit 1
    case $3 in
      *StartedAt*) echo 2026-01-01T00:00:00 ;;
      *Config.Image*) cat "$f" ;;
      *) echo true ;;
    esac ;;
  image) [ "$2" = inspect ] && echo '{"edura.migrations":"m"}' ;;
  pull | login) cat >/dev/null 2>&1 </dev/null ;;
  ps) echo edura-api-blue-1 ;;
  stats) echo "edura-whatsapp-gateway-1 120MiB / 224MiB" ;;
  logs) ;;
  exec)
    # -e WHATSAPP_KEY -e LINK_WAIT_MS <container> node edura-link.mjs <command> [arg]
    [ "$2" = -e ] || exit 0 # a plain check inside a container
    cmd=$9
    echo "gw $cmd ${10:-}" >>"$T/calls"
    case $cmd in
      status) [ -f "$T/linked" ] && echo connected || { echo "not connected"; exit 3; } ;;
      link) [ "${LINK_WAIT_MS:-}" = 0 ] || touch "$T/linked" ;;
      wait) [ -f "$T/linked" ] || exit 3 ;;
      key) printf wa_live_new ;;
      key-ok) [ "${WHATSAPP_KEY:-}" = wa_live_new ] || exit 3 ;;
    esac ;;
  compose)
    shift 3 # compose -f <file>
    echo "dc $*" >>"$T/calls"
    profile=""
    if [ "$1" = --profile ]; then profile=$2; shift 2; fi
    svc=${*: -1}
    case $1 in
      up)
        [ -f "$T/fail-$svc" ] && exit 1
        case $svc in
          api-* | web-*)
            v="${svc%-*}_${svc##*-}_IMAGE"
            v=${v^^}
            echo "${!v}" >"$state/edura-$svc-1" ;;
          whatsapp-gateway) echo "$WHATSAPP_IMAGE" >"$state/edura-$svc-1" ;;
          *) echo x >"$state/edura-$svc-1" ;;
        esac ;;
      stop | rm) rm -f "$state/edura-$svc-1" ;;
    esac ;;
esac
exit 0
STUB
printf '#!/bin/sh\nexit 0\n' >"$T/bin/systemctl"
chmod +x "$T"/bin/*
export PATH="$T/bin:$PATH"
export EDURA_UP="$T/bin/edura-up"
printf '#!/bin/sh\nexec bash "$T/host/up.sh"\n' >"$EDURA_UP"
chmod +x "$EDURA_UP"

set_param() { printf '%s' "$2" >"$T/params/$1"; }
a=$(printf 'a%.0s' {1..40}) b=$(printf 'b%.0s' {1..40}) h=$(printf 'c%.0s' {1..40})
for k in postgres-password migrator-password runtime-password platform-password app-key; do set_param "$k" x; done
set_param supabase-url 'postgres://postgres.ref:pw@db.pooler.example:5432/postgres'
set_param tunnel-token t
set_param site-url https://edura.example
set_param image-tag "api=$a web=$b whatsapp=$h"

pass=0 fail=0 out="" rc=0
up() {
  : >"$T/calls"
  out=$(bash "$T/host/up.sh" 2>&1)
  rc=$?
}
wa() {
  : >"$T/calls"
  out=$(bash "$T/host/whatsapp.sh" "$@" 2>&1)
  rc=$?
}
check() { # check <name> <command...>: passes when the command succeeds
  local name=$1
  shift
  if "$@"; then
    pass=$((pass + 1))
    echo "PASS $name"
  else
    fail=$((fail + 1))
    echo "FAIL $name: exit $rc"
    echo "$out" | tail -8
    cat "$T/calls"
  fi
}
called() { grep -q -- "$1" "$T/calls"; }
not() { ! "$@"; }
said() { grep -q -- "$1" <<<"$out"; }
env_has() { grep -qx -- "$1" "$T/host/run/api.env"; }
gateway() { cat "$T/run-state/edura-whatsapp-gateway-1" 2>/dev/null; }

up
check "a three-part tag releases" [ "$rc" = 0 ]
check "the API and web images are not taken from the gateway's tag" \
  [ "$(cat "$T/run-state/edura-api-blue-1") $(cat "$T/run-state/edura-web-blue-1")" = "reg/edura-api:$a reg/edura-web:$b" ]
check "no password yet: no gateway" not called whatsapp-gateway
check "no switch: no WhatsApp settings for the API" not grep -q WHATSAPP "$T/host/run/api.env"

up
check "nothing changed: the API is left alone" not called 'up -d --no-deps --force-recreate --wait --wait-timeout 300 api'

wa on
check "on is refused while the gateway is not running" [ "$rc" != 0 ]

wa start
check "start runs the gateway and makes a key, with no number yet" \
  [ "$rc $(cat "$T/params/whatsapp-gateway-key")" = "0 wa_live_new" ]
LINK_WAIT_MS=0 wa link 923001234567
check "link without waiting returns at once" [ "$rc" = 0 ]
wa wait
check "wait says the number is not linked yet" [ "$rc" = 3 ]

wa link 923001234567
check "link starts the gateway and links" [ "$rc" = 0 ]
check "the gateway runs this release's image" [ "$(gateway)" = "reg/edura-api:whatsapp-$h" ]
check "link stores Edura's key" [ "$(cat "$T/params/whatsapp-gateway-key")" = wa_live_new ]
check "linking alone does not switch codes on" [ ! -f "$T/params/whatsapp-codes" ]
check "the key is not printed" not said wa_live_new
check "the password is not printed" not said "$(cat "$T/params/whatsapp-admin-password")"

rm "$T/linked"
wa on
check "on is refused while no number is connected" [ "$rc" != 0 ]
check "and changes nothing" [ ! -f "$T/params/whatsapp-codes" ]
touch "$T/linked"

wa on
check "on succeeds" [ "$rc" = 0 ]
check "the API is replaced though its image did not change" called 'force-recreate --wait --wait-timeout 300 api-green'
check "it gets the switch" env_has WHATSAPP_CODES=gateway
check "the key" env_has WHATSAPP_GATEWAY_KEY=wa_live_new
check "and the gateway's address on this server" env_has WHATSAPP_GATEWAY_URL=http://whatsapp-gateway:3100

wa check
check "check reports health, the API's route and email codes" said 'email codes set up: no'

wa off
check "off replaces the API again" env_has WHATSAPP_CODES=off

touch "$T/fail-whatsapp-gateway"
rm "$T/run-state/edura-whatsapp-gateway-1"
up
check "a gateway that does not start does not fail the release" [ "$rc" = 0 ]
check "and is warned about" said 'WhatsApp gateway did not start'
rm "$T/fail-whatsapp-gateway"

set_param image-tag "api=$a web=$b"
up
check "a release without a gateway image still releases" [ "$rc" = 0 ]
check "and says so" said 'no WhatsApp gateway image'

set_param image-tag "api=$a web=$b whatsapp=$h"
set_param whatsapp-codes gateway
touch "$T/fail-api-green" "$T/fail-api-blue"
up
check "new settings the API cannot start with fail the release" [ "$rc" != 0 ]
rm "$T/fail-api-green" "$T/fail-api-blue"
up
check "and are tried again on the next run" called 'force-recreate --wait --wait-timeout 300 api'

# The internal portal: off unless asked for, except on dev.
origin_has() { grep -qx -- "$1" "$T/host/run/origin.env"; }
portal_up='up -d --no-deps --force-recreate --wait --wait-timeout 120 portal'
check "production without the parameter: no portal" not called "$portal_up"
check "and web is told no address" not grep -q PORTAL_PATH "$T/host/run/origin.env"

set_param portal-path internalportal
up
check "no email key: the portal is not started" not called "$portal_up"
check "and the release stands, with a warning" said 'nobody can sign in'

set_param resend-api-key re_key
up
check "with email: the portal starts" called "$portal_up"
check "web is told the address" origin_has PORTAL_PATH=internalportal
check "it gets the platform role and the email key" \
  [ "$(grep -cE '^(DATABASE_URL|PLATFORM_DATABASE_URL|APP_ENCRYPTION_KEY|RESEND_API_KEY)=' "$T/host/run/portal.env")" = 4 ]
check "the API never gets the platform role" not grep -q PLATFORM_DATABASE_URL "$T/host/run/api.env"

set_param portal-path off
up
check "off stops it" called 'rm -sf portal'
check "and takes the address away" not grep -q PORTAL_PATH "$T/host/run/origin.env"

set_param portal-path /admin
up
check "an address that is not understood keeps it off" said 'is not understood'
check "without failing the release" [ "$rc" = 0 ]

rm "$T/params/portal-path"
sed -i 's#^PARAMS=.*#PARAMS=/edura-dev#' "$T/host/host.env"
up
check "dev has it at /internalportal without being asked" origin_has PORTAL_PATH=internalportal
check "and runs it" called "$portal_up"

touch "$T/fail-portal"
up
check "a portal that does not start does not fail the release" [ "$rc" = 0 ]
check "and is warned about" said 'internal portal did not start'

echo "$pass passed, $fail failed"
[ "$fail" = 0 ]
