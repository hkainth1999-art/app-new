import express from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { formatMessage, purgeExpiredMessages } from '../services/messageService.js';

const querySchema = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
  q: z.string().trim().max(120).optional(),
  starred: z.enum(['0', '1']).optional()
});

export function createMessagesRouter(db, config) {
  const router = express.Router();
  router.use(requireAuth(db, config));

  // Paginated messages (30 per page), supports search & starred filter
  router.get('/', (req, res) => {
    purgeExpiredMessages(db);

    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid query parameters' });
    }

    const { before, limit, q, starred } = parsed.data;
    const userId = req.user.id;

    let sql = `
      SELECT m.*
      FROM messages m
      WHERE ((m.sender_id = ? AND m.deleted_by_sender = 0)
          OR (m.recipient_id = ? AND m.deleted_by_recipient = 0))
    `;
    const params = [userId, userId];

    if (before) {
      sql += ' AND m.id < ?';
      params.push(before);
    }

    if (starred === '1') {
      sql += ' AND EXISTS (SELECT 1 FROM starred_messages s WHERE s.user_id = ? AND s.message_id = m.id)';
      params.push(userId);
    }

    // If searching with encrypted messages, fetch recent window and filter in memory after decrypting
    const fetchLimit = q ? 300 : limit + 1;
    sql += ' ORDER BY m.id DESC LIMIT ?';
    params.push(fetchLimit);

    const rows = db.prepare(sql).all(...params);
    let formatted = rows.map((r) => formatMessage(db, config, r, userId));

    if (q) {
      const needle = q.toLowerCase();
      formatted = formatted.filter(
        (m) =>
          !m.deletedForEveryone &&
          ((m.content && m.content.toLowerCase().includes(needle)) ||
            (m.media?.originalName && m.media.originalName.toLowerCase().includes(needle)))
      );
    }

    const hasMore = formatted.length > limit;
    const page = formatted.slice(0, limit).reverse();

    res.json({
      messages: page,
      hasMore
    });
  });

  // Shared "memories" gallery of media messages
  router.get('/memories', (req, res) => {
    purgeExpiredMessages(db);
    const userId = req.user.id;
    const rows = db
      .prepare(
        `SELECT m.*
         FROM messages m
         WHERE m.media_id IS NOT NULL
           AND m.deleted_for_everyone = 0
           AND ((m.sender_id = ? AND m.deleted_by_sender = 0)
             OR (m.recipient_id = ? AND m.deleted_by_recipient = 0))
         ORDER BY m.id DESC
         LIMIT 200`
      )
      .all(userId, userId);

    const items = rows.map((r) => formatMessage(db, config, r, userId));
    res.json({ items });
  });

  // Current pinned message
  router.get('/pinned', (req, res) => {
    const setting = db
      .prepare(`SELECT value FROM couple_settings WHERE key = 'pinned_message_id'`)
      .get();
    if (!setting || !setting.value) {
      return res.json({ pinned: null });
    }
    const msgId = Number(setting.value);
    const row = db.prepare('SELECT * FROM messages WHERE id = ? AND deleted_for_everyone = 0').get(msgId);
    if (!row) return res.json({ pinned: null });
    res.json({ pinned: formatMessage(db, config, row, req.user.id) });
  });

  return router;
}
