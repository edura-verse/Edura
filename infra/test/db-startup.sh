#!/bin/bash
# Startup script of edura-db (Container-Optimized OS); runs as root on every boot, idempotent.
# Runs PostgreSQL 18 in Docker with TLS, reachable only from the Cloud Run subnet.
# The VM has no external IP: the image comes from Google's Docker Hub mirror and the secret from
# Secret Manager, both over Private Google Access.
set -euo pipefail
export HOME=/var/lib/edura # the root filesystem is read-only on COS
D=/mnt/stateful_partition/edura
RUN_NET=10.20.8.0/22
mkdir -p "$HOME" "$D/data" "$D/conf"

md() { curl -sf -H 'Metadata-Flavor: Google' "http://metadata.google.internal/computeMetadata/v1/$1"; }
PROJECT=$(md project/project-id)

# Secret edura-db-vm holds KEY=VALUE lines: POSTGRES_PASSWORD, PG_CERT_B64, PG_KEY_B64.
# On the first boot the deploy workflow writes it a minute or two after the VM exists: wait.
until
  TOKEN=$(md instance/service-accounts/default/token | sed -E 's/.*"access_token":"([^"]+)".*/\1/')
  secret=$(curl -sf -H "Authorization: Bearer $TOKEN" \
    "https://secretmanager.googleapis.com/v1/projects/$PROJECT/secrets/edura-db-vm/versions/latest:access")
do
  echo "waiting for secret edura-db-vm"
  sleep 20
done

umask 077
printf '%s' "$secret" | grep -o '"data": *"[^"]*"' | cut -d'"' -f4 | base64 -d >"$D/conf/env"
# shellcheck disable=SC1091
. "$D/conf/env"
printf '%s' "$PG_CERT_B64" | base64 -d >"$D/conf/server.crt"
printf '%s' "$PG_KEY_B64" | base64 -d >"$D/conf/server.key"
cat >"$D/conf/pg_hba.conf" <<EOF
# Unix socket inside the container only (docker exec as root on this VM).
local   all  all                trust
# Cloud Run subnet, TLS and password only.
hostssl all  all  $RUN_NET      scram-sha-256
EOF
chown -R 999:999 "$D/conf" "$D/data" # postgres user of the official image

# COS drops inbound traffic by default; open 5432 to the Cloud Run subnet only.
iptables -C INPUT -p tcp --dport 5432 -s "$RUN_NET" -j ACCEPT 2>/dev/null ||
  iptables -A INPUT -p tcp --dport 5432 -s "$RUN_NET" -j ACCEPT

docker rm -f postgres >/dev/null 2>&1 || true
docker run -d --name postgres --restart=always --network host --shm-size=128m \
  -e POSTGRES_PASSWORD="$POSTGRES_PASSWORD" \
  -v "$D/data:/var/lib/postgresql" -v "$D/conf:/etc/edura:ro" \
  mirror.gcr.io/library/postgres:18 \
  -c listen_addresses='*' \
  -c ssl=on -c ssl_min_protocol_version=TLSv1.2 \
  -c ssl_cert_file=/etc/edura/server.crt -c ssl_key_file=/etc/edura/server.key \
  -c hba_file=/etc/edura/pg_hba.conf -c password_encryption=scram-sha-256 \
  -c max_connections=40 -c shared_buffers=128MB
echo "postgres started"
