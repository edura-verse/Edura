#!/bin/bash
# First boot only (EC2 user data, rendered by Terraform: bucket, prefix, region). prefix is the
# folder of host files in the bucket: "host" (production) or "dev" (dev/staging).
# Installs Docker + Compose, adds swap, and installs edura.service, which runs edura-up on every
# boot. Everything that changes over time lives in up.sh/compose.yml in S3, not here.
set -euo pipefail

dnf -y install docker jq
dnf -y upgrade --security

# Docker Compose plugin, pinned and checksum-verified.
install -d /usr/libexec/docker/cli-plugins
curl -fsSL -o /usr/libexec/docker/cli-plugins/docker-compose \
  https://github.com/docker/compose/releases/download/v5.7.0/docker-compose-linux-aarch64
echo "15861535d14e26555736b49376c95e14bfd94285366c8446bfac7156a972e76f  /usr/libexec/docker/cli-plugins/docker-compose" | sha256sum -c -
chmod 755 /usr/libexec/docker/cli-plugins/docker-compose

# Small logs (a full disk is the classic single-server outage), no privilege escalation in containers.
cat >/etc/docker/daemon.json <<'EOF'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "3" },
  "live-restore": true,
  "no-new-privileges": true
}
EOF

# 1 GiB swap: absorbs memory spikes (Next.js renders, migrations) on a 2 GiB machine.
if [ ! -f /swapfile ]; then
  fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile
fi
grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
swapon -a

cat >/usr/local/bin/edura-up <<'EOF'
#!/bin/bash
# Fetch the current host files and bring the stack up. Run at boot and by every deploy.
set -euo pipefail
exec 9>/run/edura-up.lock
flock 9
mkdir -p /opt/edura
aws s3 cp --quiet --recursive "s3://${bucket}/${prefix}/" /opt/edura/ --region ${region}
exec bash /opt/edura/up.sh
EOF
chmod 755 /usr/local/bin/edura-up

cat >/etc/systemd/system/edura.service <<'EOF'
[Unit]
Description=Edura stack
Requires=docker.service
After=docker.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/bin/edura-up
# Give PostgreSQL time for a clean shutdown when the server is switched off ($$ = a literal $ for systemd).
ExecStop=/bin/sh -c 'ids=$$(docker ps -q); [ -z "$$ids" ] || docker stop --time 60 $$ids'
TimeoutStartSec=1200
TimeoutStopSec=120

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now docker
systemctl enable edura.service
systemctl start --no-block edura.service
