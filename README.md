# Duo — Private 2-Person Chat PWA

A fast, private, real-time chat web app for exactly 2 users, inspired by WhatsApp and Gmail. Built with vanilla HTML/CSS/JS, Node.js, Express, Socket.IO, and local SQLite (`better-sqlite3`).

## 1. Local Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and customize your secrets and 2 user accounts:
   ```bash
   cp .env.example .env
   ```
   Generate a 32-byte AES-256-GCM encryption key:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
3. Seed the 2 pre-registered users into SQLite:
   ```bash
   npm run seed
   ```
4. Start the server:
   ```bash
   npm start
   ```
5. Open `http://localhost:3000` in your browser.

## 2. Running on Your Phone Over the Same Wi-Fi

1. Find your PC's local IPv4 address:
   - **Windows**: `ipconfig` (look for `IPv4 Address`, e.g. `192.168.1.42`).
   - **macOS/Linux**: `hostname -I` or `ipconfig getifaddr en0`.
2. Update `.env` so CORS allows your local IP:
   ```env
   ALLOWED_ORIGIN=http://localhost:3000,http://192.168.1.42:3000
   ```
3. Allow TCP port `3000` through your PC firewall.
4. On both phones, open `http://192.168.1.42:3000`.
   - Note: Browser `MediaRecorder` (voice notes) and Service Worker PWA install require **HTTPS** on non-localhost origins. For full PWA + mic on LAN, use a free local HTTPS tunnel (like `cloudflared tunnel --url http://localhost:3000`) or Caddy/mkcert.

## 3. Free / Cheap Deployment + Cloudflare Protection

- **Netlify (Frontend) + Persistent Node Backend (Recommended for Free HTTPS + PWA + Voice Notes)**:
  Netlify serves static files (`public/`) over HTTPS, which enables **Voice Notes (`MediaRecorder`)** and **PWA installation** on phones, while your Node.js + Socket.IO + SQLite + `/uploads` backend runs on a persistent host (Render, Railway, Fly.io, or your own PC with `cloudflared tunnel --url http://localhost:3000`):
  1. Deploy the backend (`src/`, `schema.sql`, `package.json`) to your Node host or run locally with `cloudflared tunnel`.
  2. Set `ALLOWED_ORIGIN=https://your-site.netlify.app` and `FORCE_HTTPS=true`, `TRUST_PROXY=true` in the backend `.env`.
  3. In `public/js/config.js`, set `API_BASE_URL` and `SOCKET_URL` to your backend HTTPS URL (or uncomment the `/api/*` proxy in `netlify.toml` and set `SOCKET_URL` in `public/js/config.js`).
  4. Drag-and-drop or connect your repo to **Netlify** (publish directory: `public`, configured in `netlify.toml`).
- **Cheap VPS (Ubuntu/Debian — Turnkey Setup)**:
  1. Upload/clone the project to your VPS (e.g. `/opt/duo-chat`) and point your domain's DNS `A` record to the VPS IP.
  2. Run the automated setup script (installs Node 24, Nginx, PM2, UFW firewall, Let's Encrypt SSL, generates `.env` key, and seeds the DB):
     ```bash
     sudo bash deploy/setup-vps.sh chat.yourdomain.com
     ```
  3. Edit `.env` to set your own `USER1_*` / `USER2_*` credentials and run `npm run seed`.
  4. Enable daily backups in `crontab -e`:
     ```cron
     0 3 * * * /opt/duo-chat/deploy/backup.sh
     ```
- **Docker**:
  ```bash
  docker compose up -d --build
  docker compose exec duo-chat npm run seed
  ```
- **Cloudflare (Recommended)**:
  1. Point your domain DNS `A` record to your VPS IP with **Proxy status: Proxied (Orange Cloud)**.
  2. SSL/TLS mode: **Full (strict)**.
  3. Security -> Bots: enable **Bot Fight Mode**.
  4. Security -> WAF: add a custom rule blocking non-GET/POST/PATCH/DELETE methods or challenging countries you don't travel in.
  5. During an attack, toggle **Under Attack Mode** from the Cloudflare Overview page.

## 4. Backing Up SQLite & `/uploads`

Because SQLite uses WAL mode, use SQLite's online backup or copy while stopped, or run:
```bash
node -e "import('better-sqlite3').then(m => { const db = new m.default('./data/chat.db'); db.backup('./data/backup-' + Date.now() + '.db'); })"
```
Archive both `./data/backup-*.db` and `./uploads/` to encrypted cloud storage or an external drive.

## 5. Testing Rate Limiting & Running Automated Tests

Run the built-in test suite (auth, rate limiting + exponential backoff, upload magic-byte validation):
```bash
npm test
```

To manually test login rate limiting against a running server:
```bash
for i in {1..7}; do
  curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:3000/api/auth/login \
    -H "Content-Type: application/json" \
    -d '{"username":"alex","password":"wrong"}'
done
```
You will see `401` for the first attempts, followed by `429 Too Many Requests` with `Retry-After`.
