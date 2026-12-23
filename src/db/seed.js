import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import { loadConfig } from '../config/env.js';
import { initDb, closeDb } from './index.js';
import { logger } from '../utils/logger.js';

dotenv.config();

export function seedUsers(db, usersToSeed) {
  const upsertUser = db.prepare(`
    INSERT INTO users (username, display_name, password_hash, avatar_color, created_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(username) DO UPDATE SET
      display_name = excluded.display_name,
      password_hash = excluded.password_hash,
      avatar_color = excluded.avatar_color
  `);

  const initPref = db.prepare(`
    INSERT OR IGNORE INTO user_preferences (user_id, theme, accent_color, wallpaper, lite_mode, sound_enabled)
    VALUES (?, 'light', '#e11d48', 'none', 0, 1)
  `);

  const now = Date.now();
  const tx = db.transaction(() => {
    // Enforce strictly 2 users by removing any others if re-seeding
    const usernames = usersToSeed.map((u) => u.username.toLowerCase());
    db.prepare(`DELETE FROM users WHERE username NOT IN (${usernames.map(() => '?').join(',')})`).run(...usernames);

    for (const u of usersToSeed) {
      const hash = bcrypt.hashSync(u.password, 12);
      upsertUser.run(u.username.toLowerCase(), u.displayName, hash, u.avatarColor, now);
      const row = db.prepare('SELECT id FROM users WHERE username = ?').get(u.username.toLowerCase());
      initPref.run(row.id);
    }

    // Seed a default special date if none exists
    const dateCount = db.prepare('SELECT COUNT(*) AS cnt FROM special_dates').get().cnt;
    if (dateCount === 0) {
      const firstUser = db.prepare('SELECT id FROM users ORDER BY id ASC LIMIT 1').get();
      if (firstUser) {
        const nextYear = new Date();
        nextYear.setMonth(nextYear.getMonth() + 3);
        const isoDate = nextYear.toISOString().slice(0, 10);
        db.prepare(
          'INSERT INTO special_dates (title, target_date, icon, created_by, created_at) VALUES (?, ?, ?, ?, ?)'
        ).run('Our Special Day', isoDate, '💖', firstUser.id, now);
      }
    }

    // Default couple settings
    db.prepare(`INSERT OR IGNORE INTO couple_settings (key, value) VALUES ('disappearing_seconds', '0')`).run();
    db.prepare(`INSERT OR IGNORE INTO couple_settings (key, value) VALUES ('pinned_message_id', '')`).run();
  });

  tx();
}

// Run when executed directly as CLI
const isDirectRun = process.argv[1] && process.argv[1].endsWith('seed.js');
if (isDirectRun) {
  const cfg = loadConfig();
  const db = initDb(cfg.DB_PATH);

  const u1 = {
    username: process.env.USER1_USERNAME || 'alex',
    displayName: process.env.USER1_DISPLAY_NAME || 'Alex',
    password: process.env.USER1_PASSWORD || 'ChangeMe123!',
    avatarColor: '#e11d48'
  };
  const u2 = {
    username: process.env.USER2_USERNAME || 'sam',
    displayName: process.env.USER2_DISPLAY_NAME || 'Sam',
    password: process.env.USER2_PASSWORD || 'ChangeMe456!',
    avatarColor: '#7c3aed'
  };

  seedUsers(db, [u1, u2]);
  logger.info(`Seeded 2 users: "${u1.username}" and "${u2.username}" into ${cfg.DB_PATH}`);
  closeDb();
}
