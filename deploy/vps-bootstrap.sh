#!/usr/bin/env bash
set -euo pipefail

# One-time setup script for Ubuntu/Debian VPS
APP_DIR="/opt/tx-platform"
REPO_URL="https://github.com/salimshehu/ktx.git"

echo "1) Installing Docker & Compose plugin..."
sudo apt-get update -y
sudo apt-get install -y ca-certificates curl gnupg git ufw
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sudo sh
fi

echo "2) Configuring UFW firewall (SSH 22, HTTP 80, HTTPS 443)..."
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw --force enable

echo "3) Cloning repository to ${APP_DIR}..."
if [ ! -d "${APP_DIR}/.git" ]; then
  sudo mkdir -p "${APP_DIR}"
  sudo chown -R "$USER:$USER" "${APP_DIR}"
  git clone "${REPO_URL}" "${APP_DIR}"
fi

cd "${APP_DIR}"
if [ ! -f .env ]; then
  cp .env.production.example .env
  RAND_DB=$(openssl rand -hex 16)
  RAND_SESS=$(openssl rand -hex 32)
  sed -i "s/replace_with_strong_random_db_password/${RAND_DB}/" .env
  sed -i "s/replace_with_64_char_random_hex_secret/${RAND_SESS}/" .env
  echo "Created ${APP_DIR}/.env — edit PUBLIC_DOMAIN, ADMIN_DOMAIN, and ADMIN_PASSWORD before starting."
else
  echo "${APP_DIR}/.env already exists."
fi

echo "Bootstrap complete! Next:"
echo "  1. nano ${APP_DIR}/.env"
echo "  2. cd ${APP_DIR} && docker compose -f docker-compose.prod.yml up -d --build"
