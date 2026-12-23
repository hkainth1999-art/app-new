import cookie from 'cookie';
import { z } from 'zod';
import { SESSION_COOKIE_NAME, verifySessionToken } from '../middleware/auth.js';
import { encryptText } from '../utils/crypto.js';
import { formatMessage, purgeExpiredMessages } from '../services/messageService.js';

const sendMessageSchema = z.object({
  clientMsgId: z.string().max(64).optional(),
  type: z.enum(['text', 'image', 'video', 'audio', 'voice', 'file', 'miss_you']),
  content: z.string().max(4000).nullable().optional(),
  replyToId: z.number().int().positive().nullable().optional(),
  forwardedFromId: z.number().int().positive().nullable().optional(),
  mediaId: z.string().uuid().nullable().optional(),
  linkPreview: z
    .object({
      url: z.string().url().max(1024),
      hostname: z.string().max(255).optional(),
      title: z.string().max(240).nullable().optional(),
      description: z.string().max(300).nullable().optional(),
      image: z.string().max(1024).nullable().optional()
    })
    .nullable()
    .optional()
});

const editMessageSchema = z.object({
  messageId: z.number().int().positive(),
  content: z.string().trim().min(1).max(4000)
});

const deleteMessageSchema = z.object({
  messageId: z.number().int().positive(),
  scope: z.enum(['me', 'everyone'])
});

const reactSchema = z.object({
  messageId: z.number().int().positive(),
  emoji: z.string().min(1).max(16)
});

function parseCookies(header) {
  if (!header) return {};
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = decodeURIComponent(part.slice(idx + 1).trim());
      out[k] = v;
    }
  }
  return out;
}

export function attachSocketHandlers(io, db, config) {
  // Track online sockets per user
  const userSockets = new Map(); // userId -> Set<Socket>
  // Per-socket rate limit: 20 events per 10 seconds
  const socketBuckets = new Map();

  function allowSocketEvent(socketId) {
    const now = Date.now();
    const bucket = socketBuckets.get(socketId) || [];
    const recent = bucket.filter((ts) => now - ts < 10_000);
    if (recent.length >= 20) {
      socketBuckets.set(socketId, recent);
      return false;
    }
    recent.push(now);
    socketBuckets.set(socketId, recent);
    return true;
  }

  // Periodic cleanup of expired disappearing messages
  const expiryTimer = setInterval(() => {
    const removedIds = purgeExpiredMessages(db);
    if (removedIds.length > 0) {
      io.emit('message:expired', { ids: removedIds });
    }
  }, 5000);

  // Verify session on WebSocket handshake
  io.use((socket, next) => {
    const cookies = parseCookies(socket.handshake.headers.cookie);
    const token = cookies[SESSION_COOKIE_NAME] || socket.handshake.auth?.token;
    const session = verifySessionToken(db, config, token, {
      ip: socket.handshake.address,
      userAgent: socket.handshake.headers['user-agent']
    });

    if (!session) {
      return next(new Error('Unauthorized'));
    }

    socket.user = {
      id: session.user_id,
      username: session.username,
      displayName: session.display_name,
      sessionId: session.session_id
    };
    next();
  });

  io.on('connection', (socket) => {
    const userId = socket.user.id;
    if (!userSockets.has(userId)) userSockets.set(userId, new Set());
    userSockets.get(userId).add(socket);

    const now = Date.now();
    db.prepare('UPDATE users SET is_online = 1, last_seen_at = ? WHERE id = ?').run(now, userId);
    const userPref = db.prepare('SELECT show_last_seen FROM users WHERE id = ?').get(userId);
    const showStatus = Boolean(userPref?.show_last_seen ?? 1);
    io.emit('presence:update', {
      userId,
      isOnline: showStatus,
      lastSeenAt: showStatus ? now : null,
      showLastSeen: showStatus
    });

    // Mark any 'sent' messages addressed to this user as 'delivered'
    const undelivered = db
      .prepare(`SELECT id, sender_id FROM messages WHERE recipient_id = ? AND status = 'sent'`)
      .all(userId);
    if (undelivered.length > 0) {
      db.prepare(`UPDATE messages SET status = 'delivered' WHERE recipient_id = ? AND status = 'sent'`).run(userId);
      io.emit('message:status_bulk', {
        ids: undelivered.map((m) => m.id),
        status: 'delivered'
      });
    }

    socket.on('typing:start', () => {
      if (!allowSocketEvent(socket.id)) return;
      socket.broadcast.emit('typing:update', { userId, isTyping: true });
    });

    socket.on('typing:stop', () => {
      socket.broadcast.emit('typing:update', { userId, isTyping: false });
    });

    socket.on('message:send', (payload, ack) => {
      if (!allowSocketEvent(socket.id)) {
        if (ack) ack({ error: 'Rate limit exceeded (max 20 msgs / 10s)' });
        return;
      }

      const parsed = sendMessageSchema.safeParse(payload);
      if (!parsed.success) {
        if (ack) ack({ error: 'Invalid message payload' });
        return;
      }

      const partner = db.prepare('SELECT id FROM users WHERE id != ? LIMIT 1').get(userId);
      if (!partner) {
        if (ack) ack({ error: 'Partner user not found' });
        return;
      }

      const data = parsed.data;
      if (data.type === 'text' && (!data.content || !data.content.trim())) {
        if (ack) ack({ error: 'Message text cannot be empty' });
        return;
      }

      const disSetting = db
        .prepare(`SELECT value FROM couple_settings WHERE key = 'disappearing_seconds'`)
        .get();
      const disSec = disSetting ? Number(disSetting.value) : 0;
      const msgNow = Date.now();
      const expiresAt = disSec > 0 ? msgNow + disSec * 1000 : null;

      const partnerOnline = (userSockets.get(partner.id)?.size || 0) > 0;
      const initialStatus = partnerOnline ? 'delivered' : 'sent';

      const contentEnc = data.content ? encryptText(data.content, config.MESSAGE_ENCRYPTION_KEY) : null;
      const linkPreviewJson = data.linkPreview ? JSON.stringify(data.linkPreview) : null;

      const info = db
        .prepare(
          `INSERT INTO messages (
            client_msg_id, sender_id, recipient_id, type, content_enc,
            reply_to_id, forwarded_from_id, media_id, link_preview_json,
            status, expires_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          data.clientMsgId || null,
          userId,
          partner.id,
          data.type,
          contentEnc,
          data.replyToId || null,
          data.forwardedFromId || null,
          data.mediaId || null,
          linkPreviewJson,
          initialStatus,
          expiresAt,
          msgNow,
          msgNow
        );

      const insertedRow = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(info.lastInsertRowid));

      // Send tailored DTO to each user (so isStarred / viewer context is accurate)
      for (const [uid, sockets] of userSockets.entries()) {
        const dto = formatMessage(db, config, insertedRow, uid);
        for (const s of sockets) {
          s.emit('message:new', dto);
        }
      }

      if (ack) ack({ ok: true, message: formatMessage(db, config, insertedRow, userId) });
    });

    socket.on('message:read', ({ messageIds }) => {
      if (!Array.isArray(messageIds) || messageIds.length === 0) return;
      const validIds = messageIds.filter((id) => Number.isInteger(id) && id > 0).slice(0, 100);
      if (validIds.length === 0) return;

      const placeholders = validIds.map(() => '?').join(',');
      db.prepare(
        `UPDATE messages SET status = 'read'
         WHERE id IN (${placeholders}) AND recipient_id = ? AND status != 'read'`
      ).run(...validIds, userId);

      io.emit('message:status_bulk', { ids: validIds, status: 'read' });
    });

    socket.on('message:edit', (payload, ack) => {
      if (!allowSocketEvent(socket.id)) return;
      const parsed = editMessageSchema.safeParse(payload);
      if (!parsed.success) return;

      const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(parsed.data.messageId);
      if (!row || row.sender_id !== userId || row.deleted_for_everyone) {
        if (ack) ack({ error: 'Cannot edit this message' });
        return;
      }

      const enc = encryptText(parsed.data.content, config.MESSAGE_ENCRYPTION_KEY);
      const updNow = Date.now();
      db.prepare('UPDATE messages SET content_enc = ?, is_edited = 1, updated_at = ? WHERE id = ?').run(
        enc,
        updNow,
        row.id
      );

      io.emit('message:edited', {
        id: row.id,
        content: parsed.data.content,
        isEdited: true,
        updatedAt: updNow
      });
      if (ack) ack({ ok: true });
    });

    socket.on('message:delete', (payload, ack) => {
      if (!allowSocketEvent(socket.id)) return;
      const parsed = deleteMessageSchema.safeParse(payload);
      if (!parsed.success) return;

      const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(parsed.data.messageId);
      if (!row) return;

      if (parsed.data.scope === 'everyone') {
        if (row.sender_id !== userId) {
          if (ack) ack({ error: 'Only the sender can delete for everyone' });
          return;
        }
        db.prepare(
          'UPDATE messages SET deleted_for_everyone = 1, content_enc = NULL, updated_at = ? WHERE id = ?'
        ).run(Date.now(), row.id);
        io.emit('message:deleted', { id: row.id, scope: 'everyone' });
      } else {
        if (row.sender_id === userId) {
          db.prepare('UPDATE messages SET deleted_by_sender = 1 WHERE id = ?').run(row.id);
        } else if (row.recipient_id === userId) {
          db.prepare('UPDATE messages SET deleted_by_recipient = 1 WHERE id = ?').run(row.id);
        }
        socket.emit('message:deleted', { id: row.id, scope: 'me' });
      }
      if (ack) ack({ ok: true });
    });

    socket.on('message:react', (payload) => {
      if (!allowSocketEvent(socket.id)) return;
      const parsed = reactSchema.safeParse(payload);
      if (!parsed.success) return;

      const { messageId, emoji } = parsed.data;
      const existing = db
        .prepare('SELECT id FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
        .get(messageId, userId, emoji);

      if (existing) {
        db.prepare('DELETE FROM reactions WHERE id = ?').run(existing.id);
      } else {
        db.prepare('INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)').run(
          messageId,
          userId,
          emoji,
          Date.now()
        );
      }

      const reactions = db
        .prepare(
          `SELECT r.emoji, r.user_id AS userId, u.display_name AS displayName
           FROM reactions r JOIN users u ON u.id = r.user_id
           WHERE r.message_id = ? ORDER BY r.id ASC`
        )
        .all(messageId);

      io.emit('message:reactions_updated', { messageId, reactions });
    });

    socket.on('message:star', ({ messageId }) => {
      if (!Number.isInteger(messageId) || messageId <= 0) return;
      const exists = db
        .prepare('SELECT 1 FROM starred_messages WHERE user_id = ? AND message_id = ?')
        .get(userId, messageId);
      if (exists) {
        db.prepare('DELETE FROM starred_messages WHERE user_id = ? AND message_id = ?').run(userId, messageId);
        socket.emit('message:starred', { messageId, isStarred: false });
      } else {
        db.prepare('INSERT INTO starred_messages (user_id, message_id, created_at) VALUES (?, ?, ?)').run(
          userId,
          messageId,
          Date.now()
        );
        socket.emit('message:starred', { messageId, isStarred: true });
      }
    });

    socket.on('message:pin', ({ messageId }) => {
      const current = db.prepare(`SELECT value FROM couple_settings WHERE key = 'pinned_message_id'`).get();
      const isSame = current && Number(current.value) === messageId;
      const nextVal = isSame ? '' : String(messageId || '');

      db.prepare('UPDATE messages SET is_pinned = 0').run();
      if (nextVal) {
        db.prepare('UPDATE messages SET is_pinned = 1 WHERE id = ?').run(messageId);
      }
      db.prepare(
        `INSERT INTO couple_settings (key, value, updated_at) VALUES ('pinned_message_id', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).run(nextVal, Date.now());

      const row = nextVal ? db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId) : null;
      for (const [uid, sockets] of userSockets.entries()) {
        const pinned = row ? formatMessage(db, config, row, uid) : null;
        for (const s of sockets) {
          s.emit('message:pinned_updated', { pinned });
        }
      }
    });

    socket.on('disconnect', () => {
      socketBuckets.delete(socket.id);
      const set = userSockets.get(userId);
      if (set) {
        set.delete(socket);
        if (set.size === 0) {
          userSockets.delete(userId);
          const offNow = Date.now();
          db.prepare('UPDATE users SET is_online = 0, last_seen_at = ? WHERE id = ?').run(offNow, userId);
          const userPref = db.prepare('SELECT show_last_seen FROM users WHERE id = ?').get(userId);
          const showStatus = Boolean(userPref?.show_last_seen ?? 1);
          io.emit('presence:update', {
            userId,
            isOnline: false,
            lastSeenAt: showStatus ? offNow : null,
            showLastSeen: showStatus
          });
        }
      }
    });
  });

  function disconnectUserSession(userId, sessionId) {
    const set = userSockets.get(userId);
    if (!set) return;
    for (const s of set) {
      if (s.user?.sessionId === sessionId) {
        s.disconnect(true);
      }
    }
  }

  return {
    disconnectUserSession,
    cleanup: () => clearInterval(expiryTimer)
  };
}
