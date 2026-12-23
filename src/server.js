import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cookieParser from 'cookie-parser';
import { Server as SocketIOServer } from 'socket.io';
import { loadConfig } from './config/env.js';
import { initDb, closeDb } from './db/index.js';
import { logger } from './utils/logger.js';
import {
  attachConnectionLimiter,
  createCorsMiddleware,
  createHelmetMiddleware,
  enforceHttpsMiddleware,
  slowRequestTimeout
} from './middleware/security.js';
import {
  LoginBackoffTracker,
  createGlobalLimiter,
  createLoginLimiter,
  createUploadLimiter
} from './middleware/rateLimit.js';
import { createAuthRouter } from './routes/auth.js';
import { createMessagesRouter } from './routes/messages.js';
import { createMediaRouter } from './routes/media.js';
import { createLinkPreviewRouter } from './routes/linkPreview.js';
import { createCoupleRouter } from './routes/couple.js';
import { attachSocketHandlers } from './socket/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');

export function createApp(customConfig = null, options = {}) {
  const config = customConfig || loadConfig();
  const db = initDb(config.DB_PATH);

  const app = express();
  const useHttps = Boolean(config.SSL_KEY_PATH && config.SSL_CERT_PATH);
  const server = useHttps
    ? https.createServer(
        {
          key: fs.readFileSync(path.resolve(config.SSL_KEY_PATH)),
          cert: fs.readFileSync(path.resolve(config.SSL_CERT_PATH))
        },
        app
      )
    : http.createServer(app);

  if (config.TRUST_PROXY) {
    app.set('trust proxy', 1);
  }

  attachConnectionLimiter(server, options.maxConnectionsPerIp ?? 50);

  const io = new SocketIOServer(server, {
    cors: {
      origin: config.ALLOWED_ORIGIN.split(',').map((s) => s.trim()),
      credentials: true
    },
    maxHttpBufferSize: 1e6 // 1MB max WebSocket frame
  });

  const socketController = attachSocketHandlers(io, db, config);

  // Core security & request limits
  app.use(enforceHttpsMiddleware(config));
  app.use(slowRequestTimeout(15_000));
  app.use(createHelmetMiddleware(config));
  app.use(createCorsMiddleware(config));
  app.use(cookieParser());
  app.use(express.json({ limit: '64kb' }));
  app.use(express.urlencoded({ extended: false, limit: '64kb' }));
  // Support navigator.sendBeacon text/plain fallback
  app.use('/api/auth/beacon-logout', express.text({ type: 'text/plain', limit: '4kb' }), (req, _res, next) => {
    if (typeof req.body === 'string') {
      try {
        req.body = JSON.parse(req.body);
      } catch {
        req.body = {};
      }
    }
    next();
  });

  const globalLimiter = createGlobalLimiter(options.globalLimitMax ?? 100);
  const loginLimiter = createLoginLimiter(options.loginLimitMax ?? 5);
  const uploadLimiter = createUploadLimiter(options.uploadLimitMax ?? 20);
  const backoffTracker = new LoginBackoffTracker();

  app.use('/api/', globalLimiter);

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, ts: Date.now() });
  });

  app.use(
    '/api/auth',
    createAuthRouter(db, config, {
      loginLimiter,
      backoffTracker,
      onUserLogout: (userId, sessionId) => socketController.disconnectUserSession(userId, sessionId)
    })
  );
  app.use('/api/messages', createMessagesRouter(db, config));
  app.use('/api/media', createMediaRouter(db, config, { uploadLimiter }));
  app.use('/api/link-preview', createLinkPreviewRouter(db, config));
  app.use('/api/couple', createCoupleRouter(db, config, { io }));

  // Serve static PWA frontend
  app.use(
    express.static(PUBLIC_DIR, {
      etag: true,
      maxAge: config.NODE_ENV === 'production' ? '1d' : 0,
      setHeaders(res, filePath) {
        if (filePath.endsWith('sw.js') || filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      }
    })
  );

  // SPA fallback
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });

  // Error handler
  app.use((err, _req, res, _next) => {
    logger.error('Unhandled error', err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  function shutdown() {
    socketController.cleanup();
    io.close();
    server.close();
    closeDb();
  }

  return { app, server, io, db, config, shutdown };
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith('server.js');
if (isDirectRun) {
  const instance = createApp();
  const proto = instance.config.SSL_KEY_PATH && instance.config.SSL_CERT_PATH ? 'https' : 'http';
  instance.server.listen(instance.config.PORT, '0.0.0.0', () => {
    logger.info(`Duo Private Chat listening on ${proto}://0.0.0.0:${instance.config.PORT}`);
  });

  process.on('SIGINT', () => {
    instance.shutdown();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    instance.shutdown();
    process.exit(0);
  });
}
