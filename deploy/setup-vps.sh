#!/usr/bin/env bash
set -euo pipefail

# Turnkey Ubuntu/Debian VPS setup with Cloudflare Tunnel (No Nginx, No PM2, No open ports needed)
# Usage:
#   Quick free HTTPS tunnel:  sudo bash deploy/setup-vps.sh
#   Named tunnel (own domain): sudo bash deploy/setup-vps.sh <TUNNEL_TOKEN> <YOUR_DOMAIN>

TUNNEL_TOKEN="${1:-}"
DOMAIN="${2:-}"
PORT=3000
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "==> Installing system packages (curl, ca-certificates)..."
apt-get update -y
apt-get install -y curl ca-certificates

if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | cut -d. -f1 | tr -d v)" -lt 22 ]]; then
  echo "==> Installing Node.js 24..."
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "==> Installing cloudflared..."
  ARCH="$(dpkg --print-architecture)"
  curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${ARCH}.deb" -o /tmp/cloudflared.deb
  dpkg -i /tmp/cloudflared.deb
  rm -f /tmp/cloudflared.deb
fi

cd "$APP_DIR"
echo "==> Installing production Node dependencies..."
npm ci --omit=dev

if [[ -n "$DOMAIN" ]]; then
  ORIGINS="https://${DOMAIN}"
else
  ORIGINS="https://*.trycloudflare.com"
fi

echo "==> Writing .env for Cloudflare Tunnel..."
ENC_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
cat > "$APP_DIR/.env" <<EOF
PORT=${PORT}
NODE_ENV=production
ALLOWED_ORIGIN=${ORIGINS}
TRUST_PROXY=true
FORCE_HTTPS=true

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

mkdir -p "$APP_DIR/data" "$APP_DIR/uploads"
npm run seed

echo "==> Creating systemd service for Duo Chat (duo-chat.service)..."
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

echo "==> Configuring Cloudflare Tunnel..."
if [[ -n "$TUNNEL_TOKEN" ]]; then
  cloudflared service uninstall >/dev/null 2>&1 || true
  cloudflared service install "$TUNNEL_TOKEN"
  echo "==> Named Cloudflare Tunnel installed! Your app is live at https://${DOMAIN}"
else
  cat > /etc/systemd/system/duo-tunnel.service <<EOF
[Unit]
Description=Cloudflare Quick Tunnel for Duo Chat
After=network.target duo-chat.service

[Service]
Type=simple
ExecStart=$(command -v cloudflared) tunnel --no-autoupdate --url http://127.0.0.1:${PORT}
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable duo-tunnel
  systemctl restart duo-tunnel

  echo "==> Waiting for Cloudflare Quick Tunnel URL..."
  sleep 4
  TUNNEL_URL="$(journalctl -u duo-tunnel -n 50 --no-pager | grep -oE 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' | tail -n 1 || true)"
  echo ""
  echo "==> Done! Duo Chat is live over HTTPS via Cloudflare Tunnel:"
  echo "    ${TUNNEL_URL:-Run: journalctl -u duo-tunnel -n 30 --no-pager | grep trycloudflare}"
fi

echo "    To change user passwords: nano ${APP_DIR}/.env && cd ${APP_DIR} && npm run seed && systemctl restart duo-chat"
