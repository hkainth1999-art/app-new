import rateLimit from 'express-rate-limit';

/**
 * Global API & static rate limiter: 100 requests / minute / IP.
 */
export function createGlobalLimiter(maxRequests = 100) {
  return rateLimit({
    windowMs: 60 * 1000,
    max: maxRequests,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests, please slow down.' }
  });
}

/**
 * Strict login rate limiter: 5 attempts / 15 min / IP + username.
 */
export function createLoginLimiter(maxAttempts = 5) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: maxAttempts,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => {
      const username = typeof req.body?.username === 'string' ? req.body.username.toLowerCase().trim() : '';
      return `${req.ip}:${username}`;
    },
    message: { error: 'Too many login attempts. Please wait 15 minutes.' }
  });
}

/**
 * Upload rate limiter: 20 uploads / 5 min / IP.
 */
export function createUploadLimiter(maxUploads = 20) {
  return rateLimit({
    windowMs: 5 * 60 * 1000,
    max: maxUploads,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Upload rate limit exceeded. Try again shortly.' }
  });
}

/**
 * Exponential backoff lockout tracker for failed login attempts per IP+username.
 */
export class LoginBackoffTracker {
  constructor() {
    this.attempts = new Map(); // key -> { failures, lockedUntil }
  }

  _key(ip, username) {
    return `${ip}:${String(username || '').toLowerCase().trim()}`;
  }

  check(ip, username) {
    const key = this._key(ip, username);
    const entry = this.attempts.get(key);
    if (!entry) return { locked: false, retryAfterSec: 0 };

    const now = Date.now();
    if (entry.lockedUntil && now < entry.lockedUntil) {
      return {
        locked: true,
        retryAfterSec: Math.ceil((entry.lockedUntil - now) / 1000)
      };
    }
    return { locked: false, retryAfterSec: 0 };
  }

  recordFailure(ip, username) {
    const key = this._key(ip, username);
    const entry = this.attempts.get(key) || { failures: 0, lockedUntil: 0 };
    entry.failures += 1;

    // Exponential backoff starting at 3rd failure: 15s, 30s, 60s, 120s, max 15m
    if (entry.failures >= 3) {
      const exponent = entry.failures - 3;
      const delayMs = Math.min(15 * 60 * 1000, 15_000 * Math.pow(2, exponent));
      entry.lockedUntil = Date.now() + delayMs;
    }

    this.attempts.set(key, entry);
    return entry;
  }

  recordSuccess(ip, username) {
    this.attempts.delete(this._key(ip, username));
  }
}
