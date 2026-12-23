import crypto from 'node:crypto';

const PREFIX = 'enc:v1:';

/**
 * Generates a cryptographically secure random hex token.
 * @param {number} bytes
 * @returns {string}
 */
export function generateToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

/**
 * Hashes a session token with SHA-256 for safe DB storage.
 * @param {string} token
 * @returns {string}
 */
export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Constant-time string comparison to prevent timing attacks.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Encrypts plaintext using AES-256-GCM.
 * If keyHex is omitted, returns plaintext unchanged.
 * @param {string|null|undefined} plaintext
 * @param {string|undefined} keyHex
 * @returns {string|null}
 */
export function encryptText(plaintext, keyHex) {
  if (plaintext === null || plaintext === undefined) return null;
  if (!keyHex) return plaintext;

  const key = Buffer.from(keyHex, 'hex');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypts AES-256-GCM ciphertext produced by encryptText.
 * @param {string|null|undefined} value
 * @param {string|undefined} keyHex
 * @returns {string|null}
 */
export function decryptText(value, keyHex) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) return value;
  if (!keyHex) return '[Encrypted message - key missing]';

  try {
    const rest = value.slice(PREFIX.length);
    const [ivHex, tagHex, dataHex] = rest.split(':');
    if (!ivHex || !tagHex || !dataHex) return '[Corrupted message]';

    const key = Buffer.from(keyHex, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final()
    ]);
    return decrypted.toString('utf8');
  } catch {
    return '[Unable to decrypt message]';
  }
}
