import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config/env.js';
import { createApp } from '../src/server.js';
import { seedUsers } from '../src/db/seed.js';

export async function createTestServer(options = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duo-chat-test-'));
  const config = loadConfig({
    NODE_ENV: 'test',
    PORT: '0',
    DB_PATH: path.join(tmpDir, 'test.db'),
    UPLOAD_DIR: path.join(tmpDir, 'uploads'),
    ALLOWED_ORIGIN: 'http://localhost',
    FORCE_HTTPS: 'false',
    SESSION_IDLE_TIMEOUT_MS: String(options.idleTimeoutMs ?? 60_000),
    MESSAGE_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
  });

  const instance = createApp(config, options);
  seedUsers(instance.db, [
    { username: 'alex', displayName: 'Alex', password: 'Password123!', avatarColor: '#e11d48' },
    { username: 'sam', displayName: 'Sam', password: 'Password456!', avatarColor: '#7c3aed' }
  ]);

  await new Promise((resolve) => instance.server.listen(0, '127.0.0.1', resolve));
  const addr = instance.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    ...instance,
    baseUrl,
    cleanup() {
      instance.shutdown();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  };
}
