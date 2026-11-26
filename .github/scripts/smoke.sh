#!/usr/bin/env bash
# Is the Edura test site really up? Home page answers 200, and a wrong sign-in goes all the way to
# the database (a 4xx means the whole chain works). Usage: smoke.sh <site-url>
# Shared by the deploy (aws.yml) and the morning check (watch.yml).
set -euo pipefail
url=${1:?usage: smoke.sh <site-url>}
home=000
for _ in $(seq 30); do
  home=$(curl -s -o /dev/null -w '%{http_code}' "$url/" || true)
  [ "$home" = 200 ] && break
  sleep 5
done
login=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$url/api/auth/login" \
  -H "Origin: $url" -H 'Content-Type: application/json' \
  -d '{"email":"nobody@example.test","password":"not-a-real-password"}' || true)
echo "home page: HTTP $home, sign-in check: HTTP $login"
[ "$home" = 200 ] && [ "${login:0:1}" = 4 ]
