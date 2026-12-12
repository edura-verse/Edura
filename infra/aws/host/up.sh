#!/bin/bash
# Brings the Edura stack up on the host. Idempotent; run by edura-up at every boot and by every
# deploy (SSM Run Command). Prints no secret.
set -euo pipefail
cd /opt/edura
# shellcheck disable=SC1091
. ./host.env # REGION REGISTRY DATA_VOLUME AUTO_OFF_MINUTES PARAMS (written by Terraform)
# PARAMS: this server's Parameter Store folder: /edura (production) or /edura-dev (dev/staging).
P=${PARAMS:-/edura}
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

# ---- 2. Data volume (legacy PostgreSQL data; production only). Terraform attaches it, possibly
# just after the first boot. The dev/staging server has none (DATA_VOLUME empty).
if [ -n "${DATA_VOLUME:-}" ]; then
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
fi

# ---- 3. Secrets: generated here on first start, kept in SSM Parameter Store (SecureString), so
# they never pass through GitHub and survive replacing the server.
umask 077
param() { aws ssm get-parameter --name "$P/$1" --with-decryption --query Parameter.Value --output text 2>/dev/null; }
# Generate ONLY when Parameter Store says the marker does not exist. Any other failure (network,
# permissions) must stop here: regenerating would replace the real database passwords.
fresh=no
if ! out=$(aws ssm get-parameter --name "$P/postgres-password" --query Parameter.Name --output text 2>&1); then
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
  # postgres-password last: its presence marks the set as complete.
  for k in migrator-password runtime-password platform-password app-key postgres-password; do
    aws ssm put-parameter --name "$P/$k" --type SecureString --value "file://$g/$k" --overwrite >/dev/null
  done
  rm -rf "$g"
fi

R=/opt/edura/run
mkdir -p "$R"
MIG=$(param migrator-password)
RT=$(param runtime-password)
PLAT=$(param platform-password)
# The database is Supabase (dev: Neon, any Postgres works). $P/supabase-url holds the admin ("postgres") connection string from
# Project Settings > Database > Connection string > Session pooler; it is put there by hand, never
# through GitHub. The three app roles' passwords are the ones generated above.
SUPA=$(param supabase-url || true)
[ -n "$SUPA" ] || { log "no database: set $P/supabase-url (Supabase session pooler connection string)"; exit 1; }
# Supabase's root CA plus the system bundle: production is Supabase, dev is Neon (public CA). Not secret.
cat /opt/edura/supabase-ca.crt /etc/pki/tls/certs/ca-bundle.crt >"$R/ca.pem"
chmod 644 "$R/ca.pem"                      # read by the non-root app containers
read -r NETLOC DB REF < <(python3 - "$SUPA" <<'PY'
import sys, urllib.parse as u
p = u.urlparse(sys.argv[1])
print(p.netloc, (p.path or "/postgres")[1:] or "postgres", (p.username or "").partition(".")[2] or "-")
PY
)
[ "$REF" = "-" ] && REF="" # pooler logins are "role.projectref"; a direct connection has no suffix
HOSTPORT=${NETLOC#*@}
SSL="sslmode=verify-full&sslrootcert=/run/edura/ca.pem"
url() { echo "postgres://$1${REF:+.$REF}:$2@$HOSTPORT/$DB?$SSL"; }
{
  echo "DATABASE_URL=$(url app_runtime "$RT")"
  echo "APP_ENCRYPTION_KEY=$(param app-key)"
} >"$R/api.env"
{
  echo "MANAGED_DATABASE=true"
  echo "ADMIN_DATABASE_URL=postgres://$NETLOC/$DB?$SSL"
  echo "MIGRATOR_DATABASE_URL=$(url app_migrator "$MIG")"
  echo "DATABASE_URL=$(url app_runtime "$RT")"
  echo "PLATFORM_DATABASE_URL=$(url app_platform "$PLAT")"
} >"$R/migrate.env"
# Optional: the AI provider behind Rahbar (Amazon Bedrock). It is on only while a Bedrock API key
# sits in $P/bedrock-api-key (SecureString, made by Terraform: infra/aws/ai.tf); without the
# parameter the API runs with AI off. $P/ai-model (String) chooses the model;
# without it the API uses its built-in default. Spending limits keep the API's defaults.
BEDROCK=$(param bedrock-api-key || true)
if [ -n "$BEDROCK" ]; then
  AI_MODEL_ID=$(param ai-model || true)
  {
    echo "AI_PROVIDER=bedrock"
    echo "AWS_BEARER_TOKEN_BEDROCK=$BEDROCK"
    if [ -n "$AI_MODEL_ID" ]; then echo "AI_MODEL=$AI_MODEL_ID"; fi
  } >>"$R/api.env"
fi
# Optional: Live Meetings video (Cloudflare Realtime), from $P/cf-* (infra/aws/meetings.tf).
# Without them meetings have the whiteboard and chat, but no sound or video.
for p in cf-realtime-app-id cf-realtime-app-secret cf-turn-key-id cf-turn-key-secret; do
  v=$(param "$p" || true)
  if [ -n "$v" ]; then echo "$(echo "$p" | tr 'a-z-' 'A-Z_')=$v" >>"$R/api.env"; fi
done
# Optional: container logs to Axiom (infra/aws/logs.tf). Without $P/axiom-token nothing is sent.
AXIOM=$(param axiom-token || true)
if [ -n "$AXIOM" ]; then
  echo "AXIOM_TOKEN=$AXIOM" >"$R/logs.env"
  # Dev/staging logs go to their own dataset; production keeps vector.yaml's default "edura".
  if [ "$P" = /edura-dev ]; then echo "AXIOM_DATASET=development" >>"$R/logs.env"; fi
fi
[ -f "$R/origin.env" ] || : >"$R/origin.env"

# ---- 4. Which release, and which tunnel.
TAG=$(aws ssm get-parameter --name "$P/image-tag" --query Parameter.Value --output text 2>/dev/null || true)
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

# ---- 5. Migrations, tunnel, app.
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
if [ -n "$TOKEN" ]; then
  # School addresses <code>.<domain> exist only with the real domain (never on a quick tunnel).
  # Host only, lower case, no port: the API refuses to start on anything else.
  SITE_DOMAIN=$(printf '%s' "$PUBLIC_URL" | sed -E 's#^https?://##; s#[/?].*$##; s#:[0-9]+$##' | tr 'A-Z' 'a-z')
else
  SITE_DOMAIN=""
fi
printf 'WEB_ORIGINS=%s\nSITE_DOMAIN=%s\n' "$PUBLIC_URL" "$SITE_DOMAIN" >"$R/origin.env"
dc up -d --wait --remove-orphans api web
if [ -n "$AXIOM" ]; then
  dc --profile logs up -d logs
else
  dc --profile logs rm -sf logs >/dev/null 2>&1 || true
  rm -f "$R/logs.env"
fi
aws ssm put-parameter --name "$P/public-url" --type String --value "$PUBLIC_URL" --overwrite >/dev/null
docker image prune -af --filter until=72h >/dev/null 2>&1 || true
log "release $TAG is up at $PUBLIC_URL"
