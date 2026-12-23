import { hashToken, safeEqual } from '../utils/crypto.js';
import { logAudit } from '../utils/logger.js';

export const SESSION_COOKIE_NAME = 'duo_sid';

/**
 * Extracts session token from HttpOnly cookie or Authorization Bearer header.
 */
export function extractSessionToken(req) {
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (cookieToken && typeof cookieToken === 'string') return cookieToken;

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

/**
 * Validates a session token against SQLite and enforces idle timeout.
 * Updates last_active_at on valid session.
 */
export function verifySessionToken(db, config, rawToken, { ip = null, userAgent = null } = {}) {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const tokenHash = hashToken(rawToken);

  const row = db
    .prepare(
      `SELECT s.id AS session_id, s.user_id, s.csrf_token, s.last_active_at,
              u.username, u.display_name, u.avatar_color
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash);

  if (!row) return null;

  const now = Date.now();
  if (now - row.last_active_at > config.SESSION_IDLE_TIMEOUT_MS) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(row.session_id);
    logAudit(db, {
      userId: row.user_id,
      username: row.username,
      event: 'idle_logout',
      ip,
      userAgent,
      details: 'Session expired due to inactivity'
    });
    return null;
  }

  db.prepare('UPDATE sessions SET last_active_at = ? WHERE id = ?').run(now, row.session_id);
  return row;
}

/**
 * Express middleware requiring an authenticated session.
 */
export function requireAuth(db, config) {
  return (req, res, next) => {
    const token = extractSessionToken(req);
    const session = verifySessionToken(db, config, token, {
      ip: req.ip,
      userAgent: req.get('user-agent')
    });

    if (!session) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    req.session = session;
    req.user = {
      id: session.user_id,
      username: session.username,
      displayName: session.display_name,
      avatarColor: session.avatar_color
    };
    next();
  };
}

/**
 * CSRF protection for state-changing requests (POST/PATCH/PUT/DELETE).
 * Uses double-submit / session-bound CSRF token in X-CSRF-Token header.
 */
export function requireCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

  const headerToken = req.get('x-csrf-token');
  if (!req.session || !headerToken || !safeEqual(headerToken, req.session.csrf_token)) {
    return res.status(403).json({ error: 'Invalid or missing CSRF token' });
  }
  next();
}

/**
 * Cookie options for the temporary session cookie (no maxAge/expires -> cleared on browser close).
 */
export function getSessionCookieOptions(config) {
  const isSecure = config.NODE_ENV === 'production' || config.FORCE_HTTPS;
  return {
    httpOnly: true,
    secure: isSecure,
    sameSite: 'strict',
    path: '/'
  };
}
