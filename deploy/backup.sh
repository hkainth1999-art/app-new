#!/usr/bin/env bash
set -euo pipefail

# Safe SQLite (WAL) + /uploads backup script for VPS cron
# Example cron (daily at 3am): 0 3 * * * /path/to/app/deploy/backup.sh

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_DIR="${APP_DIR}/backups"
STAMP="$(date +%Y%m%d-%H%M%S)"

mkdir -p "$BACKUP_DIR"

echo "==> Backing up SQLite database..."
node -e "import('better-sqlite3').then(async (m) => {
  const db = new m.default('${APP_DIR}/data/chat.db');
  await db.backup('${BACKUP_DIR}/chat-${STAMP}.db');
  db.close();
});"

echo "==> Archiving uploads..."
tar -czf "${BACKUP_DIR}/uploads-${STAMP}.tar.gz" -C "${APP_DIR}" uploads

# Keep only the 7 most recent backups
ls -1t "${BACKUP_DIR}"/chat-*.db 2>/dev/null | tail -n +8 | xargs -r rm -f
ls -1t "${BACKUP_DIR}"/uploads-*.tar.gz 2>/dev/null | tail -n +8 | xargs -r rm -f

echo "==> Backup complete in ${BACKUP_DIR} (stamp: ${STAMP})"
