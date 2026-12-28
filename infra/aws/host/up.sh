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
# Optional: the AI provider behind Rahbar and the AI tools (Google Gemini, free tier). It is on only
# while a Gemini API key sits in $P/gemini-api-key (SecureString, made by Terraform from a GitHub
# secret: infra/aws/ai.tf); without the parameter the API runs with AI off. $P/ai-models (String,
# "id, id@perMinute/perDay") chooses the models and their order; without it the API tries every
# free-tier model in turn and the next takes over when one is full (backend/src/platform/ai/chain.ts).
# Spending limits keep the API's defaults.
GEMINI=$(param gemini-api-key || true)
if [ -n "$GEMINI" ]; then
  AI_MODEL_IDS=$(param ai-models || true)
  {
    echo "AI_PROVIDER=gemini"
    echo "GEMINI_API_KEY=$GEMINI"
    if [ -n "$AI_MODEL_IDS" ]; then echo "AI_MODELS=$AI_MODEL_IDS"; fi
  } >>"$R/api.env"
fi
# Optional: email codes (Resend), from $P/resend-api-key and $P/mail-from (infra/aws/email.tf).
# Without the key the API never asks students and parents to confirm an email.
RESEND=$(param resend-api-key || true)
if [ -n "$RESEND" ]; then
  MAIL_FROM_VALUE=$(param mail-from || true)
  {
    echo "RESEND_API_KEY=$RESEND"
    if [ -n "$MAIL_FROM_VALUE" ]; then echo "MAIL_FROM=$MAIL_FROM_VALUE"; fi
  } >>"$R/api.env"
fi
# The internal portal's settings (step 9): what the API has that it needs, plus the platform role.
{
  grep -E '^(DATABASE_URL|APP_ENCRYPTION_KEY|RESEND_API_KEY|MAIL_FROM)=' "$R/api.env"
  echo "PLATFORM_DATABASE_URL=$(url app_platform "$PLAT")"
} >"$R/portal.env"
# Optional: WhatsApp codes at first sign-in (backend/src/platform/whatsapp), from $P/whatsapp-*
# (SecureString for the key and the token). Without $P/whatsapp-codes (gateway or meta) the option is
# not offered. Set them by hand with "aws ssm put-parameter": docs/integrations/whatsapp.md.
if [ -n "$(param whatsapp-codes || true)" ]; then
  for p in whatsapp-codes whatsapp-gateway-url whatsapp-gateway-key whatsapp-code-phone-number-id \
    whatsapp-code-access-token whatsapp-code-template whatsapp-code-template-lang; do
    v=$(param "$p" || true)
    if [ -n "$v" ]; then echo "$(echo "$p" | tr 'a-z-' 'A-Z_')=$v" >>"$R/api.env"; fi
  done
  # The gateway on this server (whatsapp.sh) needs no address of its own in Parameter Store.
  if grep -qx 'WHATSAPP_CODES=gateway' "$R/api.env" && ! grep -q '^WHATSAPP_GATEWAY_URL=' "$R/api.env"; then
    echo "WHATSAPP_GATEWAY_URL=http://whatsapp-gateway:3100" >>"$R/api.env"
  fi
fi
# The gateway runs only once "whatsapp.sh link" has made its password.
WA_ADMIN=$(param whatsapp-admin-password || true)
printf 'ADMIN_PASSWORD=%s\n' "$WA_ADMIN" >"$R/whatsapp.env"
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
# $P/image-tag is "api=<commit> web=<commit>" (aws.yml builds and releases only what changed), or
# one <commit> for both (releases made before that). "whatsapp=<hash>" names the gateway's image
# (tag "whatsapp-<hash>" beside the API's) and may be absent.
TAGS=$(aws ssm get-parameter --name "$P/image-tag" --query Parameter.Value --output text 2>/dev/null || true)
if [ -z "$TAGS" ]; then
  log "no release yet: the first deploy starts the app"
  exit 0
fi
API_TAG="" WEB_TAG="" WA_TAG=""
for t in $TAGS; do
  case $t in
    api=*) API_TAG=${t#api=} ;;
    web=*) WEB_TAG=${t#web=} ;;
    whatsapp=*) WA_TAG=${t#whatsapp=} ;;
    *) API_TAG=$t WEB_TAG=$t ;;
  esac
done
for t in "$API_TAG" "$WEB_TAG"; do
  [[ $t =~ ^[0-9a-f]{7,40}$ ]] || { log "$P/image-tag is not understood: $TAGS"; exit 1; }
done
export API_IMAGE=$REGISTRY/edura-api:$API_TAG WEB_IMAGE=$REGISTRY/edura-web:$WEB_TAG
TOKEN=$(param tunnel-token || true)
if [ -n "$TOKEN" ]; then # named tunnel: fixed address on the product domain
  echo "TUNNEL_TOKEN=$TOKEN" >"$R/tunnel.env"
  export TUNNEL_ARGS=run
else # quick tunnel: random https://*.trycloudflare.com address, new on every start
  : >"$R/tunnel.env"
  export TUNNEL_ARGS="--url http://api:8080"
fi

dc() { docker compose -f /opt/edura/compose.yml "$@"; }
# The image a container runs, or nothing if it is not running.
running() { docker inspect -f '{{if .State.Running}}{{.Config.Image}}{{end}}' "edura-$1-1" 2>/dev/null || true; }
started() { docker inspect -f '{{.State.StartedAt}}' "edura-$1-1" 2>/dev/null | cut -c1-19 || true; }
# A running color keeps its image; one that is not running would start on the new release.
for c in blue green; do
  C=${c^^}
  i=$(running "api-$c"); export "API_${C}_IMAGE=${i:-$API_IMAGE}"
  i=$(running "web-$c"); export "WEB_${C}_IMAGE=${i:-$WEB_IMAGE}"
done

# The watchdog leaves everything alone while this marker exists (or for 30 minutes at most).
mkdir -p /opt/edura/state
touch /opt/edura/state/deploying
trap 'rm -f /opt/edura/state/deploying' EXIT

aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY" >/dev/null
# A registry that cannot answer (ECR keeps only the last 10 builds, which dev shares; Docker Hub
# can be down or rate-limit) must not stop a server that already has the images: use those.
for i in "$API_IMAGE" "$WEB_IMAGE"; do
  docker pull -q "$i" >/dev/null || docker image inspect "$i" >/dev/null \
    || { log "cannot get $i"; exit 1; }
done
dc pull --quiet gateway tunnel watchdog || log "WARNING: could not pull the gateway/tunnel/watchdog images; using the ones on this server"

# ---- 5. Migrations, only when there is something to do: the release's migrations (the image
# label edura.migrations, set by aws.yml) or the database settings changed since the last run on
# this server. An image without the label (older releases) always migrates, as before.
key=$(docker image inspect -f '{{json .Config.Labels}}' "$API_IMAGE" | jq -r '.["edura.migrations"] // empty')
[ -z "$key" ] || key="$key $(sha256sum "$R/migrate.env" | cut -c1-16)"
if [ -n "$key" ] && [ "$key" = "$(cat "$R/migrated" 2>/dev/null || true)" ]; then
  log "migrations: nothing new"
else
  dc run --rm migrate
  if [ -n "$key" ]; then echo "$key" >"$R/migrated"; fi
fi

# ---- 6. Tunnel and public address.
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
# Edura's internal portal (the staff sign-in): the address it answers on. $P/portal-path holds
# "internalportal", a hidden "_..." path, or "off". Dev has it at /internalportal without being
# asked; production only when the parameter is set (put Cloudflare Access in front first: edge.tf).
PORTAL_PATH=$(param portal-path || true)
if [ -z "$PORTAL_PATH" ] && [ "$P" = /edura-dev ]; then PORTAL_PATH=internalportal; fi
if [[ ! $PORTAL_PATH =~ ^(internalportal|_[a-z0-9-]{12,})$ ]]; then
  [[ -z $PORTAL_PATH || $PORTAL_PATH = off ]] || log "WARNING: $P/portal-path is not understood: the internal portal stays off"
  PORTAL_PATH=""
fi
before=$(cat "$R/origin.env")
{
  printf 'WEB_ORIGINS=%s\nSITE_DOMAIN=%s\n' "$PUBLIC_URL" "$SITE_DOMAIN"
  if [ -n "$PORTAL_PATH" ]; then echo "PORTAL_PATH=$PORTAL_PATH"; fi
} >"$R/origin.env"
# A new public address means new settings for both apps, even on the same release.
moved=no
[ "$before" = "$(cat "$R/origin.env")" ] || moved=yes

# ---- 7. Gateway: started once, then only reloaded. Restarting it would cut web's network (web
# lives in its namespace), so a changed Caddyfile is loaded in place.
dc up -d --wait gateway
docker exec edura-gateway-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile \
  --address unix//tmp/caddy-admin.sock >/dev/null

# ---- 8. API and web, blue/green: the new release starts beside the running one in the other
# color, and the old one stops only once the new one is healthy. The gateway sends requests to
# whichever is up and holds them up to 20 s while neither is. A service already on the wanted
# release is not touched. A release that never gets healthy is removed, the old one keeps
# serving, and this script fails: aws.yml then puts the previous release back.
swap() { # swap api|web <image> <yes = also when already on that image>
  local s=$1 want=$2 force=$3 live="" new c
  for c in blue green; do
    if [ -n "$(running "$s-$c")" ]; then live="$live $c"; fi
  done
  live=${live# }
  if [ "$live" = "blue green" ]; then # left over from an interrupted deploy: keep one
    c=green
    [ "$(running "$s-green")" = "$want" ] && c=blue
    dc stop -t 20 "$s-$c" && dc rm -f "$s-$c"
    live=$([ $c = blue ] && echo green || echo blue)
  fi
  if [ -n "$live" ] && [ "$(running "$s-$live")" = "$want" ] && [ "$force" != yes ]; then
    log "$s: unchanged (${want##*:})"
    return 0
  fi
  new=$([ "$live" = blue ] && echo green || echo blue)
  export "${s^^}_${new^^}_IMAGE=$want"
  log "$s: starting $new on ${want##*:}"
  if ! dc up -d --no-deps --force-recreate --wait --wait-timeout 300 "$s-$new"; then
    log "$s: $new did not become healthy; ${live:-nothing} keeps serving"
    dc logs --no-color --tail 40 "$s-$new" || true
    dc rm -sf "$s-$new" >/dev/null 2>&1 || true
    return 1
  fi
  if [ -n "$live" ]; then dc stop -t 20 "$s-$live" && dc rm -f "$s-$live"; fi
  log "$s: $new is live"
}
# Web started before the gateway sits in the gateway's old network: it must be replaced.
stale=no
for c in blue green; do
  w=$(started "web-$c")
  if [ -n "$(running "web-$c")" ] && [[ $w < $(started gateway) ]]; then stale=yes; fi
done
# Compose would not recreate a running color for changed settings, so compare them with what the
# last successful swap started with (a new key or switch in Parameter Store then reaches the API).
envsum=$(sha256sum "$R/api.env" | cut -c1-64)
reenv=no
[ "$envsum" = "$(cat "$R/api.applied" 2>/dev/null || true)" ] || reenv=yes
swap api "$API_IMAGE" "$([ "$moved$reenv" = nono ] && echo no || echo yes)"
echo "$envsum" >"$R/api.applied"
swap web "$WEB_IMAGE" "$([ "$moved$stale" = nono ] && echo no || echo yes)"

# ---- 9. The rest: each is recreated only when its own image or settings changed. Containers
# of the old layout (api and web as single services) are removed once the new ones serve.
# The worker is on no one's request path: if it does not get healthy the site stays up, the deploy
# goes on, and webhooks wait in their queue (the watchdog keeps restarting it, within its budget).
dc up -d --wait --wait-timeout 120 worker || log "WARNING: the worker is not healthy; webhooks wait in the queue"
dc up -d --remove-orphans watchdog
# The internal portal's own process: the only one given the platform database role. It emails the
# sign-in codes, so it cannot run without Resend. Replaced on every run (its sessions are in the
# database): that picks up a new release, new settings and a new gateway network.
if [ -n "$PORTAL_PATH" ] && [ -n "$RESEND" ]; then
  dc --profile portal up -d --no-deps --force-recreate --wait --wait-timeout 120 portal ||
    log "WARNING: the internal portal did not start; nobody can sign in to it until it does"
else
  dc --profile portal rm -sf portal >/dev/null 2>&1 || true
  if [ -n "$PORTAL_PATH" ]; then
    log "WARNING: the internal portal's sign-in page shows, but nobody can sign in: set $P/resend-api-key"
  fi
fi
# The WhatsApp gateway is optional: whatever goes wrong with it, the release stands.
if [ -n "$WA_ADMIN" ]; then
  if [[ $WA_TAG =~ ^[0-9a-f]{40}$ ]]; then
    export WHATSAPP_IMAGE=$REGISTRY/edura-api:whatsapp-$WA_TAG
    dc --profile whatsapp up -d --wait --wait-timeout 120 whatsapp-gateway ||
      log "WARNING: the WhatsApp gateway did not start; codes cannot be sent until it does"
  else
    log "WARNING: this release has no WhatsApp gateway image"
  fi
fi
if [ -n "$AXIOM" ]; then
  dc --profile logs up -d logs
else
  dc --profile logs rm -sf logs >/dev/null 2>&1 || true
  rm -f "$R/logs.env"
fi
aws ssm put-parameter --name "$P/public-url" --type String --value "$PUBLIC_URL" --overwrite >/dev/null
docker image prune -af --filter until=72h >/dev/null 2>&1 || true
log "release api ${API_TAG::7} web ${WEB_TAG::7} is up at $PUBLIC_URL"
