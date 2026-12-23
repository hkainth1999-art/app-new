#!/usr/bin/env bash
set -euo pipefail

# Turnkey Ubuntu/Debian VPS setup script for Duo Private Chat
# Usage: sudo bash deploy/setup-vps.sh chat.yourdomain.com

DOMAIN="${1:-}"
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ -z "$DOMAIN" ]]; then
  echo "Usage: sudo bash deploy/setup-vps.sh <your-domain.com>"
  exit 1
fi

echo "==> Installing system packages (curl, nginx, certbot)..."
apt-get update -y
apt-get install -y curl nginx certbot python3-certbot-nginx ufw

if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | cut -d. -f1 | tr -d v)" -lt 22 ]]; then
  echo "==> Installing Node.js 24..."
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi

if ! command -v pm2 >/dev/null 2>&1; then
  echo "==> Installing PM2..."
  npm install -g pm2
fi

cd "$APP_DIR"
echo "==> Installing production Node dependencies..."
npm ci --omit=dev

if [[ ! -f .env ]]; then
  echo "==> Creating .env from .env.example with fresh encryption key..."
  cp .env.example .env
  ENC_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
  sed -i "s/^NODE_ENV=.*/NODE_ENV=production/" .env
  sed -i "s|^ALLOWED_ORIGIN=.*|ALLOWED_ORIGIN=https://${DOMAIN}|" .env
  sed -i "s/^TRUST_PROXY=.*/TRUST_PROXY=true/" .env
  sed -i "s/^FORCE_HTTPS=.*/FORCE_HTTPS=true/" .env
  sed -i "s/^MESSAGE_ENCRYPTION_KEY=.*/MESSAGE_ENCRYPTION_KEY=${ENC_KEY}/" .env
  echo "IMPORTANT: Edit $APP_DIR/.env to set USER1_PASSWORD and USER2_PASSWORD, then re-run: npm run seed"
fi

mkdir -p data uploads
npm run seed

echo "==> Configuring temporary HTTP Nginx block for ${DOMAIN} (for Certbot)..."
cat > /etc/nginx/sites-available/duo-chat <<EOF
server {
    listen 80;
    server_name ${DOMAIN};

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF
ln -sf /etc/nginx/sites-available/duo-chat /etc/nginx/sites-enabled/duo-chat
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx

echo "==> Configuring UFW firewall (SSH, HTTP, HTTPS)..."
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw --force enable

echo "==> Starting app with PM2..."
pm2 start "$APP_DIR/ecosystem.config.cjs" || pm2 restart duo-chat
pm2 save
pm2 startup systemd -u root --hp /root || true

echo "==> Obtaining Let's Encrypt TLS certificate..."
if certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "admin@${DOMAIN}"; then
  echo "==> Applying hardened HTTPS Nginx config..."
  sed "s/chat.yourdomain.com/${DOMAIN}/g" "$APP_DIR/nginx.conf" > /etc/nginx/sites-available/duo-chat
  nginx -t && systemctl reload nginx
  echo "==> Done! Duo Chat is live at https://${DOMAIN}"
else
  echo "WARNING: Certbot failed (check DNS A record for ${DOMAIN} -> 18.184.142.69, and AWS Security Group ports 80 & 443)."
  echo "HTTP fallback is active at http://${DOMAIN}"
fi
