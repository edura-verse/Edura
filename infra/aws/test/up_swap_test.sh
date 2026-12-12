#!/usr/bin/env bash
# The blue/green swap() from host/up.sh, with Docker stubbed out. Run: bash infra/aws/test/up_swap_test.sh
set -uo pipefail
here=$(dirname "$0")
eval "$(sed -n '/^swap() {/,/^}/p' "$here/../host/up.sh")"
declare -A img      # what each color runs ("" = not running)
calls=() fail_up=""
log() { :; }
running() { echo "${img[$1]:-}"; }
dc() { # records what up.sh asks Compose to do, and plays it out
  calls+=("$*")
  local svc=${*: -1}
  case "$1" in
    up) [ "$svc" = "$fail_up" ] && return 1
        local s=${svc%-*} c=${svc##*-} v="${svc%-*}_${svc##*-}_IMAGE"; v=${v^^}; img[$svc]=${!v} ;;
    stop|rm) img[$svc]="" ;;
  esac
}
pass=0 fail=0
expect() { # expect <name> <exit> <exit wanted> <blue> <green> <calls wanted>
  local got="${img[api-blue]:-}|${img[api-green]:-}|$(IFS=';'; echo "${calls[*]}")"
  if [ "$2" = "$3" ] && [ "$got" = "$4|$5|$6" ]; then pass=$((pass + 1)); echo "PASS $1"
  else fail=$((fail + 1)); echo "FAIL $1: exit $2, got $got"; fi
}
run() { calls=(); swap api "$1" "$2"; }
UP='up -d --no-deps --force-recreate --wait --wait-timeout 300'

img=(); run new no; expect "first start goes to blue" $? 0 new "" "$UP api-blue"
img=([api-blue]=new); run new no; expect "same release: untouched" $? 0 new "" ""
img=([api-blue]=old); run new no; expect "blue live: green starts, then blue stops" $? 0 "" new "$UP api-green;stop -t 20 api-blue;rm -f api-blue"
img=([api-green]=old); run new no; expect "green live: blue starts, then green stops" $? 0 new "" "$UP api-blue;stop -t 20 api-green;rm -f api-green"
img=([api-blue]=old); fail_up=api-green; run new no; expect "unhealthy release: removed, blue keeps serving" $? 1 old "" "$UP api-green;logs --no-color --tail 40 api-green;rm -sf api-green"; fail_up=""
img=([api-blue]=old [api-green]=new); run new no; expect "two left over: keeps the wanted one" $? 0 "" new "stop -t 20 api-blue;rm -f api-blue"
img=([api-blue]=new); run new yes; expect "forced (new address): same release, other color" $? 0 "" new "$UP api-green;stop -t 20 api-blue;rm -f api-blue"
echo "$pass passed, $fail failed"
[ "$fail" = 0 ]
