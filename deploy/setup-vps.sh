#!/usr/bin/env bash
set -euo pipefail

# Turnkey Ubuntu/Debian VPS setup script for Duo Private Chat (No Nginx, No PM2)
# Uses Node.js native HTTPS with an auto-generated self-signed certificate + systemd.
# Usage: sudo bash deploy/setup-vps.sh [domain] [port]

DOMAIN="${1:-chat.siliconhost.info}"
PORT="${2:-3000}"
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VPS_IP="$(curl -4 -s https://ifconfig.me || echo '127.0.0.1')"

echo "==> Installing system packages (curl, openssl, ufw)..."
apt-get update -y
apt-get install -y curl openssl ufw

if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | cut -d. -f1 | tr -d v)" -lt 22 ]]; then
  echo "==> Installing Node.js 24..."
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi

cd "$APP_DIR"
echo "==> Installing production Node dependencies..."
npm ci --omit=dev

echo "==> Generating self-signed TLS certificate for ${DOMAIN} and ${VPS_IP}..."
mkdir -p "$APP_DIR/certs"
openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 365 \
  -keyout "$APP_DIR/certs/key.pem" \
  -out "$APP_DIR/certs/cert.pem" \
  -subj "/CN=${DOMAIN}" \
  -addext "subjectAltName=DNS:${DOMAIN},IP:${VPS_IP}"

if [[ ! -f "$APP_DIR/.env" ]]; then
  echo "==> Creating .env with fresh encryption key..."
  ENC_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
  cat > "$APP_DIR/.env" <<EOF
PORT=${PORT}
NODE_ENV=production
ALLOWED_ORIGIN=https://${VPS_IP}:${PORT},https://${DOMAIN}:${PORT},https://${DOMAIN}
TRUST_PROXY=false
FORCE_HTTPS=true
SSL_KEY_PATH=${APP_DIR}/certs/key.pem
SSL_CERT_PATH=${APP_DIR}/certs/cert.pem

DB_PATH=${APP_DIR}/data/chat.db
UPLOAD_DIR=${APP_DIR}/uploads
MAX_UPLOAD_MB=25

SESSION_IDLE_TIMEOUT_MS=1800000
MESSAGE_ENCRYPTION_KEY=${ENC_KEY}

USER1_USERNAME=alex
USER1_DISPLAY_NAME=Alex
USER1_PASSWORD=ChangeMe123!

USER2_USERNAME=sam
USER2_DISPLAY_NAME=Sam
USER2_PASSWORD=ChangeMe456!
EOF
fi

mkdir -p "$APP_DIR/data" "$APP_DIR/uploads"
npm run seed

echo "==> Opening SSH and port ${PORT}/tcp in UFW firewall..."
ufw allow OpenSSH
ufw allow "${PORT}/tcp"
ufw --force enable

echo "==> Creating systemd service (duo-chat.service)..."
cat > /etc/systemd/system/duo-chat.service <<EOF
[Unit]
Description=Duo Private Chat PWA
After=network.target

[Service]
Type=simple
WorkingDirectory=${APP_DIR}
ExecStart=$(command -v node) ${APP_DIR}/src/server.js
Restart=always
RestartSec=3
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable duo-chat
systemctl restart duo-chat

echo ""
echo "==> Done! Duo Chat is running over HTTPS."
echo "    Open: https://${VPS_IP}:${PORT}  (or https://${DOMAIN}:${PORT})"
echo "    To change user passwords: nano ${APP_DIR}/.env && cd ${APP_DIR} && npm run seed && systemctl restart duo-chat"
echo "    To view logs: journalctl -u duo-chat -f"
