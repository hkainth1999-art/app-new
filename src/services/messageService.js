import { decryptText } from '../utils/crypto.js';

/**
 * Formats a raw DB message row into a client-safe DTO with decrypted text,
 * reactions, media metadata, reply preview, and starred flag.
 */
export function formatMessage(db, config, row, viewerUserId) {
  if (!row) return null;

  const isDeletedForMe =
    row.deleted_for_everyone ||
    (row.sender_id === viewerUserId && row.deleted_by_sender) ||
    (row.recipient_id === viewerUserId && row.deleted_by_recipient);

  // If deleted only for viewer, caller usually filters it out; if deleted_for_everyone, show tombstone
  let content = null;
  if (!row.deleted_for_everyone && row.content_enc !== null) {
    content = decryptText(row.content_enc, config.MESSAGE_ENCRYPTION_KEY);
  }

  let media = null;
  if (!row.deleted_for_everyone && row.media_id) {
    const m = db
      .prepare(
        `SELECT id, original_name, mime_type, extension, size_bytes, duration_sec, width, height
         FROM media WHERE id = ?`
      )
      .get(row.media_id);
    if (m) {
      media = {
        id: m.id,
        originalName: m.original_name,
        mimeType: m.mime_type,
        extension: m.extension,
        sizeBytes: m.size_bytes,
        durationSec: m.duration_sec,
        width: m.width,
        height: m.height,
        url: `/api/media/${m.id}`
      };
    }
  }

  let replyTo = null;
  if (row.reply_to_id) {
    const r = db
      .prepare(
        `SELECT m.id, m.sender_id, m.type, m.content_enc, m.deleted_for_everyone, u.display_name AS sender_name
         FROM messages m
         JOIN users u ON u.id = m.sender_id
         WHERE m.id = ?`
      )
      .get(row.reply_to_id);
    if (r) {
      replyTo = {
        id: r.id,
        senderId: r.sender_id,
        senderName: r.sender_name,
        type: r.type,
        content: r.deleted_for_everyone
          ? 'Message deleted'
          : decryptText(r.content_enc, config.MESSAGE_ENCRYPTION_KEY)
      };
    }
  }

  const reactions = db
    .prepare(
      `SELECT r.emoji, r.user_id, u.display_name
       FROM reactions r
       JOIN users u ON u.id = r.user_id
       WHERE r.message_id = ?
       ORDER BY r.id ASC`
    )
    .all(row.id)
    .map((r) => ({
      emoji: r.emoji,
      userId: r.user_id,
      displayName: r.display_name
    }));

  const starred = Boolean(
    db
      .prepare('SELECT 1 FROM starred_messages WHERE user_id = ? AND message_id = ?')
      .get(viewerUserId, row.id)
  );

  let linkPreview = null;
  if (!row.deleted_for_everyone && row.link_preview_json) {
    try {
      linkPreview = JSON.parse(row.link_preview_json);
    } catch {
      linkPreview = null;
    }
  }

  return {
    id: row.id,
    clientMsgId: row.client_msg_id,
    senderId: row.sender_id,
    recipientId: row.recipient_id,
    type: row.type,
    content: row.deleted_for_everyone ? null : content,
    replyTo,
    forwardedFromId: row.forwarded_from_id,
    media,
    linkPreview,
    status: row.status,
    isEdited: Boolean(row.is_edited),
    deletedForEveryone: Boolean(row.deleted_for_everyone),
    hiddenForViewer: Boolean(isDeletedForMe && !row.deleted_for_everyone),
    isStarred: starred,
    isPinned: Boolean(row.is_pinned),
    expiresAt: row.expires_at,
    reactions,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

/**
 * Removes expired disappearing messages.
 */
export function purgeExpiredMessages(db) {
  const now = Date.now();
  const expired = db
    .prepare('SELECT id FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ?')
    .all(now);
  if (expired.length === 0) return [];

  db.prepare('DELETE FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ?').run(now);
  return expired.map((r) => r.id);
}
