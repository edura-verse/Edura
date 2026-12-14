#!/usr/bin/env bash
# Stop the stack on THIS stage's ports only, delete the web build cache, and with --purge also the whole data
# directory (database, Chrome profile, logs, screenshots, cookie jars). Run it after every UI session.
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
eval "$(python3 "$HERE/e2e_env.py")"
for p in "$E2E_WEB_PORT" "$E2E_API_PORT" "$E2E_DB_PORT" "$E2E_CDP_PORT"; do fuser -k -n tcp "$p" >/dev/null 2>&1; done
sleep 2
for p in "$E2E_DB_PORT"; do fuser -k -9 -n tcp "$p" >/dev/null 2>&1; done  # a stuck postgres
rm -rf "$E2E_REPO/frontend/web/.next"
rm -rf "$E2E_HOME/chrome"
if [ "${1:-}" = "--purge" ]; then rm -rf "$E2E_HOME"; echo "purged $E2E_HOME"; else echo "stopped (data kept in $E2E_HOME; --purge deletes it)"; fi
