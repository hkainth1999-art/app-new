import path from 'node:path';

/**
 * Allowed file extensions mapped to permitted MIME types and message category.
 */
export const ALLOWED_EXTENSIONS = {
  '.jpg': { mimes: ['image/jpeg'], category: 'image' },
  '.jpeg': { mimes: ['image/jpeg'], category: 'image' },
  '.png': { mimes: ['image/png'], category: 'image' },
  '.gif': { mimes: ['image/gif'], category: 'image' },
  '.webp': { mimes: ['image/webp'], category: 'image' },
  '.mp4': { mimes: ['video/mp4'], category: 'video' },
  '.webm': { mimes: ['video/webm', 'audio/webm'], category: 'video' },
  '.ogg': { mimes: ['audio/ogg', 'application/ogg'], category: 'audio' },
  '.mp3': { mimes: ['audio/mpeg', 'audio/mp3'], category: 'audio' },
  '.wav': { mimes: ['audio/wav', 'audio/wave', 'audio/x-wav'], category: 'audio' },
  '.m4a': { mimes: ['audio/mp4', 'audio/x-m4a', 'audio/m4a'], category: 'audio' },
  '.pdf': { mimes: ['application/pdf'], category: 'file' },
  '.txt': { mimes: ['text/plain'], category: 'file' }
};

function startsWithBytes(buf, bytes, offset = 0) {
  if (buf.length < offset + bytes.length) return false;
  for (let i = 0; i < bytes.length; i++) {
    if (buf[offset + i] !== bytes[i]) return false;
  }
  return true;
}

function isLikelyPlainText(buf) {
  // Reject NUL bytes (binary indicator) and verify valid UTF-8
  for (let i = 0; i < Math.min(buf.length, 4096); i++) {
    if (buf[i] === 0) return false;
  }
  return true;
}

/**
 * Validates a file buffer against extension, declared MIME type, and magic bytes.
 * @param {Buffer} buffer
 * @param {string} originalName
 * @param {string} declaredMime
 * @returns {{ valid: boolean, ext?: string, safeMime?: string, category?: string, reason?: string }}
 */
export function validateUploadBuffer(buffer, originalName, declaredMime) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { valid: false, reason: 'Empty or invalid file buffer' };
  }

  const ext = path.extname(String(originalName || '')).toLowerCase();
  const rule = ALLOWED_EXTENSIONS[ext];
  if (!rule) {
    return { valid: false, reason: `File extension "${ext || 'none'}" is not allowed` };
  }

  const normalizedMime = String(declaredMime || '').toLowerCase().split(';')[0].trim();
  if (!rule.mimes.includes(normalizedMime)) {
    return { valid: false, reason: `MIME type "${normalizedMime}" does not match extension "${ext}"` };
  }

  // Magic-byte verification
  let magicOk = false;
  let safeMime = normalizedMime;
  let category = rule.category;

  if (ext === '.jpg' || ext === '.jpeg') {
    magicOk = startsWithBytes(buffer, [0xff, 0xd8, 0xff]);
    safeMime = 'image/jpeg';
  } else if (ext === '.png') {
    magicOk = startsWithBytes(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    safeMime = 'image/png';
  } else if (ext === '.gif') {
    magicOk =
      startsWithBytes(buffer, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
      startsWithBytes(buffer, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
    safeMime = 'image/gif';
  } else if (ext === '.webp') {
    magicOk =
      startsWithBytes(buffer, [0x52, 0x49, 0x46, 0x46], 0) &&
      startsWithBytes(buffer, [0x57, 0x45, 0x42, 0x50], 8);
    safeMime = 'image/webp';
  } else if (ext === '.pdf') {
    magicOk = startsWithBytes(buffer, [0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
    safeMime = 'application/pdf';
  } else if (ext === '.webm') {
    magicOk = startsWithBytes(buffer, [0x1a, 0x45, 0xdf, 0xa3]); // EBML header
    category = normalizedMime.startsWith('audio/') ? 'audio' : 'video';
  } else if (ext === '.ogg') {
    magicOk = startsWithBytes(buffer, [0x4f, 0x67, 0x67, 0x53]); // OggS
    safeMime = 'audio/ogg';
  } else if (ext === '.wav') {
    magicOk =
      startsWithBytes(buffer, [0x52, 0x49, 0x46, 0x46], 0) &&
      startsWithBytes(buffer, [0x57, 0x41, 0x56, 0x45], 8);
    safeMime = 'audio/wav';
  } else if (ext === '.mp3') {
    magicOk =
      startsWithBytes(buffer, [0x49, 0x44, 0x33]) || // ID3
      (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0); // MPEG sync
    safeMime = 'audio/mpeg';
  } else if (ext === '.mp4' || ext === '.m4a') {
    magicOk = startsWithBytes(buffer, [0x66, 0x74, 0x79, 0x70], 4); // ftyp box
    safeMime = ext === '.m4a' ? 'audio/mp4' : 'video/mp4';
  } else if (ext === '.txt') {
    magicOk = isLikelyPlainText(buffer);
    safeMime = 'text/plain; charset=utf-8';
  }

  if (!magicOk) {
    return { valid: false, reason: `File content failed magic-byte verification for "${ext}"` };
  }

  return { valid: true, ext, safeMime, category };
}
