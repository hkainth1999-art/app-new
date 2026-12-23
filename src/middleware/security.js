import helmet from 'helmet';
import cors from 'cors';

/**
 * Configures Helmet with strict CSP, HSTS, and security headers.
 */
export function createHelmetMiddleware(config) {
  const isProd = config.NODE_ENV === 'production' || config.FORCE_HTTPS;

  return helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'blob:', 'data:'],
        mediaSrc: ["'self'", 'blob:'],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"]
      }
    },
    hsts: isProd
      ? { maxAge: 31536000, includeSubDomains: true, preload: true }
      : false,
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'no-referrer' }
  });
}

/**
 * Strict CORS locked to configured origin.
 */
export function createCorsMiddleware(config) {
  const allowedOrigins = config.ALLOWED_ORIGIN.split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return cors({
    origin(origin, callback) {
      // Allow same-origin requests (no Origin header, e.g. curl/native/same-host)
      if (!origin) return callback(null, true);
      if (allowedOrigins.includes(origin)) return callback(null, true);
      // Support wildcard subdomain entries like https://*.trycloudflare.com
      const matchedWildcard = allowedOrigins.some((pattern) => {
        if (!pattern.includes('*.')) return false;
        const suffix = pattern.replace('https://*.', '').replace('http://*.', '');
        const proto = pattern.startsWith('https://') ? 'https://' : 'http://';
        return origin.startsWith(proto) && origin.endsWith(`.${suffix}`);
      });
      if (matchedWildcard) return callback(null, true);
      return callback(new Error('CORS origin not allowed'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token']
  });
}

/**
 * Enforces HTTPS in production when FORCE_HTTPS is enabled.
 */
export function enforceHttpsMiddleware(config) {
  return (req, res, next) => {
    if (!config.FORCE_HTTPS) return next();
    const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    if (isSecure) return next();
    return res.status(403).json({ error: 'HTTPS is required' });
  };
}

/**
 * Slow-request timeout middleware to mitigate Slowloris-style attacks.
 */
export function slowRequestTimeout(timeoutMs = 15_000) {
  return (req, res, next) => {
    const isUpload = req.path.startsWith('/api/media/upload');
    const limit = isUpload ? 60_000 : timeoutMs;
    req.setTimeout(limit);
    res.setTimeout(limit, () => {
      if (!res.headersSent) {
        res.status(408).json({ error: 'Request timeout' });
      }
    });
    next();
  };
}

/**
 * Limits maximum concurrent connections per IP at the HTTP server level.
 */
export function attachConnectionLimiter(server, maxConnectionsPerIp = 50) {
  const activeByIp = new Map();

  server.on('connection', (socket) => {
    const ip = socket.remoteAddress || 'unknown';
    const count = (activeByIp.get(ip) || 0) + 1;
    if (count > maxConnectionsPerIp) {
      socket.destroy();
      return;
    }
    activeByIp.set(ip, count);

    socket.on('close', () => {
      const current = activeByIp.get(ip) || 1;
      if (current <= 1) activeByIp.delete(ip);
      else activeByIp.set(ip, current - 1);
    });
  });
}
