#!/bin/bash
# Brings the Edura stack up on the host. Idempotent; run by edura-up at every boot and by every
# deploy (SSM Run Command). Prints no secret.
set -euo pipefail
cd /opt/edura
# shellcheck disable=SC1091
. ./host.env # REGION REGISTRY DATA_VOLUME AUTO_OFF_MINUTES (written by Terraform)
export AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION
log() { echo "[edura-up] $*"; }

# ---- 1. Winter soldier: power off AUTO_OFF_MINUTES after boot. Armed first, so it holds even if
# a later step fails. A poweroff from inside stops (never deletes) the instance.
if [ "${AUTO_OFF_MINUTES:-0}" -gt 0 ]; then
  cat >/etc/systemd/system/edura-auto-off.timer <<EOF
[Unit]
Description=Power the server off ${AUTO_OFF_MINUTES} minutes after boot
[Timer]
OnBootSec=${AUTO_OFF_MINUTES}min
AccuracySec=1min
[Install]
WantedBy=timers.target
EOF
  cat >/etc/systemd/system/edura-auto-off.service <<'EOF'
[Unit]
Description=Power the server off (Edura auto-off)
[Service]
Type=oneshot
ExecStart=/usr/bin/systemctl poweroff
EOF
  systemctl daemon-reload
  systemctl enable edura-auto-off.timer >/dev/null 2>&1
  systemctl restart edura-auto-off.timer
  booted=$(($(date +%s) - $(cut -d. -f1 /proc/uptime)))
  log "auto-off at $(TZ=Asia/Karachi date -d "@$((booted + AUTO_OFF_MINUTES * 60))" '+%H:%M %Z')"
else
  systemctl disable --now edura-auto-off.timer >/dev/null 2>&1 || true
fi

# ---- 2. Data volume (PostgreSQL). Terraform attaches it, possibly just after the first boot.
DATA=/var/lib/edura
dev=/dev/disk/by-id/nvme-Amazon_Elastic_Block_Store_${DATA_VOLUME//-/}
for _ in $(seq 60); do [ -e "$dev" ] && break; sleep 5; done
[ -e "$dev" ] || { log "data volume $DATA_VOLUME is not attached"; exit 1; }
rc=0
blkid -p "$dev" >/dev/null 2>&1 || rc=$?
if [ "$rc" = 2 ]; then # 2 = no filesystem at all: a brand-new volume
  log "formatting new data volume"
  mkfs.xfs -q -L edura-data "$dev"
elif [ "$rc" != 0 ]; then
  log "cannot read data volume (blkid $rc): refusing to touch it"
  exit 1
fi
mkdir -p "$DATA"
mountpoint -q "$DATA" || mount "$dev" "$DATA"
grep -q 'LABEL=edura-data' /etc/fstab || echo "LABEL=edura-data $DATA xfs defaults,nofail 0 2" >>/etc/fstab
mkdir -p "$DATA/pg"

# ---- 3. Secrets: generated here on first start, kept in SSM Parameter Store (SecureString), so
# they never pass through GitHub and survive replacing the server.
umask 077
param() { aws ssm get-parameter --name "/edura/$1" --with-decryption --query Parameter.Value --output text 2>/dev/null; }
# Generate ONLY when Parameter Store says the marker does not exist. Any other failure (network,
# permissions) must stop here: regenerating would replace the real database passwords.
fresh=no
if ! out=$(aws ssm get-parameter --name /edura/postgres-password --query Parameter.Name --output text 2>&1); then
  case "$out" in
    *ParameterNotFound*) fresh=yes ;;
    *) log "cannot read secrets: $out"; exit 1 ;;
  esac
fi
if [ "$fresh" = yes ]; then
  log "first start: generating secrets"
  g=$(mktemp -d)
  for k in postgres-password migrator-password runtime-password platform-password; do
    openssl rand -hex 24 | tr -d '\n' >"$g/$k"
  done
  openssl rand -base64 32 | tr -d '\n' >"$g/app-key"
  # Private CA for the database certificate; its key is thrown away after this one signature.
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 3650 -subj /CN=edura-db-ca \
    -addext basicConstraints=critical,CA:TRUE -addext keyUsage=critical,keyCertSign,cRLSign \
    -keyout "$g/ca.key" -out "$g/db-ca" 2>/dev/null
  openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj /CN=postgres \
    -keyout "$g/db-key" -out "$g/db.csr" 2>/dev/null
  printf 'subjectAltName=DNS:postgres\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' >"$g/ext"
  openssl x509 -req -in "$g/db.csr" -CA "$g/db-ca" -CAkey "$g/ca.key" -CAcreateserial -days 3650 \
    -extfile "$g/ext" -out "$g/db-cert" 2>/dev/null
  # postgres-password last: its presence marks the set as complete.
  for k in migrator-password runtime-password platform-password app-key db-ca db-cert db-key postgres-password; do
    aws ssm put-parameter --name "/edura/$k" --type SecureString --value "file://$g/$k" --overwrite >/dev/null
  done
  rm -rf "$g"
fi

R=/opt/edura/run
mkdir -p "$R/pg"
PG=$(param postgres-password)
MIG=$(param migrator-password)
RT=$(param runtime-password)
PLAT=$(param platform-password)
param db-ca >"$R/ca.pem"
param db-cert >"$R/pg/server.crt"
param db-key >"$R/pg/server.key"
cat >"$R/pg/pg_hba.conf" <<'EOF'
# Unix socket inside the container only (docker exec on this host).
local   all  all                  trust
# The internal "db" Docker network only, TLS and password required.
hostssl all  all  172.30.0.0/24   scram-sha-256
EOF
chown -R 999:999 "$R/pg" # postgres user of the official image
chmod 644 "$R/ca.pem"    # read by the non-root app containers; a CA certificate is not secret
url() { echo "postgres://$1:$2@postgres:5432/$3?sslmode=verify-full&sslrootcert=/run/edura/ca.pem"; }
echo "POSTGRES_PASSWORD=$PG" >"$R/postgres.env"
{
  echo "DATABASE_URL=$(url app_runtime "$RT" edura)"
  echo "APP_ENCRYPTION_KEY=$(param app-key)"
} >"$R/api.env"
{
  echo "ADMIN_DATABASE_URL=$(url postgres "$PG" postgres)"
  echo "MIGRATOR_DATABASE_URL=$(url app_migrator "$MIG" edura)"
  echo "DATABASE_URL=$(url app_runtime "$RT" edura)"
  echo "PLATFORM_DATABASE_URL=$(url app_platform "$PLAT" edura)"
} >"$R/migrate.env"
[ -f "$R/origin.env" ] || : >"$R/origin.env"

# ---- 4. Which release, and which tunnel.
TAG=$(aws ssm get-parameter --name /edura/image-tag --query Parameter.Value --output text 2>/dev/null || true)
if [ -z "$TAG" ]; then
  log "no release yet: the first deploy starts the app"
  exit 0
fi
export API_IMAGE=$REGISTRY/edura-api:$TAG WEB_IMAGE=$REGISTRY/edura-web:$TAG
TOKEN=$(param tunnel-token || true)
if [ -n "$TOKEN" ]; then # named tunnel: fixed address on the product domain
  echo "TUNNEL_TOKEN=$TOKEN" >"$R/tunnel.env"
  export TUNNEL_ARGS=run
else # quick tunnel: random https://*.trycloudflare.com address, new on every start
  : >"$R/tunnel.env"
  export TUNNEL_ARGS="--url http://api:8080"
fi

dc() { docker compose -f /opt/edura/compose.yml "$@"; }
aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY" >/dev/null
dc pull --quiet

# ---- 5. Database, migrations, tunnel, app.
dc up -d --wait postgres
dc run --rm migrate
dc up -d tunnel
if [ -n "$TOKEN" ]; then
  PUBLIC_URL=$(param site-url)
else
  host=""
  for _ in $(seq 60); do
    host=$(curl -sf http://127.0.0.1:20241/quicktunnel | jq -r '.hostname // empty' || true)
    [ -n "$host" ] && break
    sleep 2
  done
  [ -n "$host" ] || { log "the tunnel did not report an address"; exit 1; }
  PUBLIC_URL="https://$host"
fi
echo "WEB_ORIGINS=$PUBLIC_URL" >"$R/origin.env"
dc up -d --wait --remove-orphans api web
aws ssm put-parameter --name /edura/public-url --type String --value "$PUBLIC_URL" --overwrite >/dev/null
docker image prune -af --filter until=72h >/dev/null 2>&1 || true
log "release $TAG is up at $PUBLIC_URL"
