#!/usr/bin/env bash
# Start the throwaway test stack for the worktree this file is in: embedded Postgres, API (tsx) and web (next dev).
# Ports and data directory: see e2e_env.py (E2E_STAGE=<n> or E2E_DB_PORT / E2E_API_PORT / E2E_WEB_PORT / E2E_CDP_PORT / E2E_HOME).
# Takes its own settings from $E2E_HOME/stack.env (made on first run with fresh random local passwords); it never
# reads or writes the repo's .env. It touches only its own ports. Stop it with down.sh.
set -eu
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
eval "$(python3 "$HERE/e2e_env.py")"
mkdir -p "$E2E_HOME/logs"
ENVF="$E2E_HOME/stack.env"
if [ ! -f "$ENVF" ]; then
  R=$(openssl rand -hex 12); M=$(openssl rand -hex 12); P=$(openssl rand -hex 12)
  cat > "$ENVF" <<EOT
NODE_ENV=development
PORT=$E2E_API_PORT
HOST=127.0.0.1
TRUSTED_PROXIES=127.0.0.1,::1
DATABASE_SSL=disable
RATE_LIMIT_IP_PER_MINUTE=60000
RATE_LIMIT_USER_PER_MINUTE=30000
RATE_LIMIT_TENANT_PER_MINUTE=300000
RATE_LIMIT_USER_WRITES_PER_MINUTE=60000
DATABASE_URL=postgres://app_runtime:$R@localhost:$E2E_DB_PORT/edura
MIGRATOR_DATABASE_URL=postgres://app_migrator:$M@localhost:$E2E_DB_PORT/edura
PLATFORM_DATABASE_URL=postgres://app_platform:$P@localhost:$E2E_DB_PORT/edura
APP_ENCRYPTION_KEY=$(openssl rand -base64 32)
SESSION_COOKIE_NAME=edura_session
WEB_ORIGINS=http://127.0.0.1:$E2E_WEB_PORT
API_ORIGIN=http://127.0.0.1:$E2E_API_PORT
AI_PROVIDER=off
FACE_ENGINE=fake
EDURA_PGDATA=$E2E_HOME/pgdata
EDURA_DEMO_APPROVALS=on
EOT
  chmod 600 "$ENVF"
fi
up() { curl -s -o /dev/null --max-time 2 "$1"; }
run() { # run <log> <dir> <cmd...> : detached, with the stack's environment
  local log="$1" dir="$2"; shift 2
  (cd "$dir" && set -a && . "$ENVF" && set +a && setsid nohup "$@" > "$log" 2>&1 < /dev/null &)
}
if ! (exec 3<>/dev/tcp/127.0.0.1/"$E2E_DB_PORT") 2>/dev/null; then
  run "$E2E_HOME/logs/db.log" "$E2E_REPO/backend" corepack pnpm run db:dev
  for _ in $(seq 150); do grep -q "ready on" "$E2E_HOME/logs/db.log" 2>/dev/null && break; sleep 2; done
fi
grep -q "ready on" "$E2E_HOME/logs/db.log" || { echo "database did not start: see $E2E_HOME/logs/db.log" >&2; exit 1; }
if ! up "http://127.0.0.1:$E2E_API_PORT/healthz"; then
  run "$E2E_HOME/logs/api.log" "$E2E_REPO/backend" corepack pnpm exec tsx src/main.ts
  for _ in $(seq 90); do up "http://127.0.0.1:$E2E_API_PORT/healthz" && break; sleep 2; done
fi
up "http://127.0.0.1:$E2E_API_PORT/healthz" || { echo "api did not start: see $E2E_HOME/logs/api.log" >&2; exit 1; }
if ! up "http://127.0.0.1:$E2E_WEB_PORT/"; then
  run "$E2E_HOME/logs/web.log" "$E2E_REPO/frontend/web" env WATCHPACK_POLLING=true NODE_OPTIONS=--max-old-space-size=1536 corepack pnpm exec next dev --webpack -H 127.0.0.1 -p "$E2E_WEB_PORT"
  for _ in $(seq 120); do up "http://127.0.0.1:$E2E_WEB_PORT/" && break; sleep 2; done
fi
echo "db $E2E_DB_PORT | api $(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$E2E_API_PORT/healthz") | web $(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$E2E_WEB_PORT/") | data $E2E_HOME"
