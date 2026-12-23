export const logger = {
  info(msg, meta) {
    const line = `[${new Date().toISOString()}] INFO: ${msg}`;
    if (meta) console.log(line, meta);
    else console.log(line);
  },
  warn(msg, meta) {
    const line = `[${new Date().toISOString()}] WARN: ${msg}`;
    if (meta) console.warn(line, meta);
    else console.warn(line);
  },
  error(msg, meta) {
    const line = `[${new Date().toISOString()}] ERROR: ${msg}`;
    if (meta) console.error(line, meta);
    else console.error(line);
  }
};

/**
 * Persists a security audit log entry into SQLite.
 */
export function logAudit(db, { userId = null, username = null, event, ip = null, userAgent = null, details = null }) {
  try {
    db.prepare(
      `INSERT INTO audit_logs (user_id, username, event, ip_address, user_agent, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(userId, username, event, ip, userAgent ? String(userAgent).slice(0, 255) : null, details, Date.now());
  } catch (err) {
    logger.error('Failed to write audit log', err.message);
  }
}
