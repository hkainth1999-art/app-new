import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = path.resolve(__dirname, '../../schema.sql');

let dbInstance = null;

/**
 * Initializes and returns the SQLite database connection.
 * @param {string} dbPath
 * @returns {import('better-sqlite3').Database}
 */
export function initDb(dbPath) {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
  db.exec(schemaSql);

  // Safe migrations for existing DBs
  const userCols = db.prepare(`PRAGMA table_info(users)`).all().map((c) => c.name);
  if (!userCols.includes('bio_status')) {
    db.exec(`ALTER TABLE users ADD COLUMN bio_status TEXT NOT NULL DEFAULT 'Available 💖'`);
  }
  if (!userCols.includes('show_last_seen')) {
    db.exec(`ALTER TABLE users ADD COLUMN show_last_seen INTEGER NOT NULL DEFAULT 1`);
  }

  dbInstance = db;
  return db;
}

export function getDb() {
  if (!dbInstance) {
    throw new Error('Database not initialized. Call initDb() first.');
  }
  return dbInstance;
}

export function closeDb() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}
