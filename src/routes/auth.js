import express from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { generateToken, hashToken, safeEqual } from '../utils/crypto.js';
import { logAudit } from '../utils/logger.js';
import {
  SESSION_COOKIE_NAME,
  extractSessionToken,
  getSessionCookieOptions,
  requireAuth,
  requireCsrf,
  verifySessionToken
} from '../middleware/auth.js';

const loginSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(256)
});

export function createAuthRouter(db, config, { loginLimiter, backoffTracker, onUserLogout }) {
  const router = express.Router();

  router.post('/login', loginLimiter, async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid username or password format' });
    }

    const username = parsed.data.username.toLowerCase();
    const { password } = parsed.data;
    const ip = req.ip;
    const userAgent = req.get('user-agent');

    // Exponential backoff lockout check
    const lock = backoffTracker.check(ip, username);
    if (lock.locked) {
      logAudit(db, {
        username,
        event: 'login_locked',
        ip,
        userAgent,
        details: `Retry after ${lock.retryAfterSec}s`
      });
      res.setHeader('Retry-After', String(lock.retryAfterSec));
      return res.status(429).json({
        error: `Account temporarily locked. Try again in ${lock.retryAfterSec}s.`
      });
    }

    const user = db
      .prepare('SELECT id, username, display_name, password_hash, avatar_color, bio_status, show_last_seen FROM users WHERE username = ?')
      .get(username);

    // Always run bcrypt compare to mitigate timing enumeration
    const dummyHash = '$2a$12$CwTycUXWue0Thq9StjUM0uJ8hN6f9i4e7aW1f5J7Q5uJ7f5J7Q5uG';
    const passwordValid = await bcrypt.compare(password, user ? user.password_hash : dummyHash);

    if (!user || !passwordValid) {
      const entry = backoffTracker.recordFailure(ip, username);
      logAudit(db, {
        userId: user?.id || null,
        username,
        event: 'login_failed',
        ip,
        userAgent,
        details: `Failures: ${entry.failures}`
      });
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    backoffTracker.recordSuccess(ip, username);

    const rawToken = generateToken(32);
    const tokenHash = hashToken(rawToken);
    const csrfToken = generateToken(24);
    const sessionId = generateToken(16);
    const now = Date.now();

    db.prepare(
      `INSERT INTO sessions (id, user_id, token_hash, csrf_token, ip_address, user_agent, created_at, last_active_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(sessionId, user.id, tokenHash, csrfToken, ip, userAgent || null, now, now);

    db.prepare('UPDATE users SET is_online = 1, last_seen_at = ? WHERE id = ?').run(now, user.id);

    logAudit(db, {
      userId: user.id,
      username: user.username,
      event: 'login_success',
      ip,
      userAgent
    });

    res.cookie(SESSION_COOKIE_NAME, rawToken, getSessionCookieOptions(config));

    const partner = db
      .prepare('SELECT id, username, display_name, avatar_color, bio_status, show_last_seen, is_online, last_seen_at FROM users WHERE id != ? LIMIT 1')
      .get(user.id);

    return res.json({
      user: {
        id: user.id,
        username: user.username,
        displayName: user.display_name,
        avatarColor: user.avatar_color,
        bioStatus: user.bio_status,
        showLastSeen: Boolean(user.show_last_seen)
      },
      partner: partner
        ? {
            id: partner.id,
            username: partner.username,
            displayName: partner.display_name,
            avatarColor: partner.avatar_color,
            bioStatus: partner.bio_status,
            showLastSeen: Boolean(partner.show_last_seen),
            isOnline: partner.show_last_seen ? Boolean(partner.is_online) : false,
            lastSeenAt: partner.show_last_seen ? partner.last_seen_at : null
          }
        : null,
      sessionToken: rawToken,
      csrfToken,
      idleTimeoutMs: config.SESSION_IDLE_TIMEOUT_MS
    });
  });

  // Current user + partner status
  router.get('/me', requireAuth(db, config), (req, res) => {
    const me = db
      .prepare('SELECT id, username, display_name, avatar_color, bio_status, show_last_seen FROM users WHERE id = ?')
      .get(req.user.id);
    const partner = db
      .prepare('SELECT id, username, display_name, avatar_color, bio_status, show_last_seen, is_online, last_seen_at FROM users WHERE id != ? LIMIT 1')
      .get(req.user.id);

    res.json({
      user: {
        id: me.id,
        username: me.username,
        displayName: me.display_name,
        avatarColor: me.avatar_color,
        bioStatus: me.bio_status,
        showLastSeen: Boolean(me.show_last_seen)
      },
      partner: partner
        ? {
            id: partner.id,
            username: partner.username,
            displayName: partner.display_name,
            avatarColor: partner.avatar_color,
            bioStatus: partner.bio_status,
            showLastSeen: Boolean(partner.show_last_seen),
            isOnline: partner.show_last_seen ? Boolean(partner.is_online) : false,
            lastSeenAt: partner.show_last_seen ? partner.last_seen_at : null
          }
        : null,
      csrfToken: req.session.csrf_token,
      idleTimeoutMs: config.SESSION_IDLE_TIMEOUT_MS
    });
  });

  // Manual logout (requires auth + CSRF)
  router.post('/logout', requireAuth(db, config), requireCsrf, (req, res) => {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(req.session.session_id);
    db.prepare('UPDATE users SET is_online = 0, last_seen_at = ? WHERE id = ?').run(Date.now(), req.user.id);

    logAudit(db, {
      userId: req.user.id,
      username: req.user.username,
      event: 'logout',
      ip: req.ip,
      userAgent: req.get('user-agent')
    });

    if (onUserLogout) onUserLogout(req.user.id, req.session.session_id);

    res.clearCookie(SESSION_COOKIE_NAME, getSessionCookieOptions(config));
    return res.json({ ok: true });
  });

  // Automatic tab/browser-close logout via navigator.sendBeacon
  // sendBeacon cannot set custom headers, so it sends { csrfToken } in the body alongside the SameSite=Strict HttpOnly cookie.
  router.post('/beacon-logout', (req, res) => {
    const rawToken = extractSessionToken(req);
    const session = verifySessionToken(db, config, rawToken, {
      ip: req.ip,
      userAgent: req.get('user-agent')
    });

    if (!session) {
      res.clearCookie(SESSION_COOKIE_NAME, getSessionCookieOptions(config));
      return res.status(204).end();
    }

    const bodyCsrf = typeof req.body?.csrfToken === 'string' ? req.body.csrfToken : '';
    if (!bodyCsrf || !safeEqual(bodyCsrf, session.csrf_token)) {
      return res.status(403).json({ error: 'Invalid CSRF token' });
    }

    db.prepare('DELETE FROM sessions WHERE id = ?').run(session.session_id);
    db.prepare('UPDATE users SET is_online = 0, last_seen_at = ? WHERE id = ?').run(Date.now(), session.user_id);

    logAudit(db, {
      userId: session.user_id,
      username: session.username,
      event: 'beacon_logout',
      ip: req.ip,
      userAgent: req.get('user-agent')
    });

    if (onUserLogout) onUserLogout(session.user_id, session.session_id);

    res.clearCookie(SESSION_COOKIE_NAME, getSessionCookieOptions(config));
    return res.status(204).end();
  });

  return router;
}
