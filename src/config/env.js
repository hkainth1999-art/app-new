import dotenv from 'dotenv';
import path from 'node:path';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  ALLOWED_ORIGIN: z.string().default('http://localhost:3000'),
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  FORCE_HTTPS: z
    .string()
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  SSL_KEY_PATH: z.string().optional().default(''),
  SSL_CERT_PATH: z.string().optional().default(''),
  DB_PATH: z.string().default('./data/chat.db'),
  UPLOAD_DIR: z.string().default('./uploads'),
  MAX_UPLOAD_MB: z.coerce.number().min(1).max(100).default(25),
  SESSION_IDLE_TIMEOUT_MS: z.coerce.number().int().min(60_000).default(30 * 60 * 1000),
  MESSAGE_ENCRYPTION_KEY: z
    .string()
    .optional()
    .refine((v) => !v || /^[0-9a-fA-F]{64}$/.test(v), {
      message: 'MESSAGE_ENCRYPTION_KEY must be a 64-character hex string (32 bytes)'
    })
});

export function loadConfig(overrides = {}) {
  const parsed = envSchema.parse({
    ...process.env,
    ...overrides
  });

  return Object.freeze({
    ...parsed,
    DB_PATH: path.resolve(parsed.DB_PATH),
    UPLOAD_DIR: path.resolve(parsed.UPLOAD_DIR),
    MAX_UPLOAD_BYTES: parsed.MAX_UPLOAD_MB * 1024 * 1024
  });
}

export const config = loadConfig();
