#!/usr/bin/env bash
# EC2-1 ("web-tools") user-data bootstrap script (Amazon Linux 2023)
# Status: NOT VERIFIED ON AWS
set -euo pipefail

dnf update -y
dnf install -y docker git
systemctl enable --now docker
usermod -aG docker ec2-user || true

# Install Docker Compose v2 plugin
mkdir -p /usr/local/lib/docker/cli-plugins
ARCH="$(uname -m)"
COMPOSE_ARCH="x86_64"
if [ "$ARCH" = "aarch64" ]; then
  COMPOSE_ARCH="aarch64"
fi
curl -fsSL "https://github.com/docker/compose/releases/download/v2.27.0/docker-compose-linux-${COMPOSE_ARCH}" \
  -o /usr/local/lib/docker/cli-plugins/docker-compose
chmod +x /usr/local/lib/docker/cli-plugins/docker-compose

mkdir -p /opt/cloudpulse
chown -R ec2-user:ec2-user /opt/cloudpulse
