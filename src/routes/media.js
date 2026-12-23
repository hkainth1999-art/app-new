import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { requireAuth, requireCsrf } from '../middleware/auth.js';
import { validateUploadBuffer } from '../utils/magicBytes.js';

export function createMediaRouter(db, config, { uploadLimiter }) {
  const router = express.Router();

  if (!fs.existsSync(config.UPLOAD_DIR)) {
    fs.mkdirSync(config.UPLOAD_DIR, { recursive: true });
  }

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: config.MAX_UPLOAD_BYTES,
      files: 1
    }
  });

  // Auth required for all media endpoints
  router.use(requireAuth(db, config));

  router.post('/upload', uploadLimiter, requireCsrf, (req, res) => {
    upload.single('file')(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({ error: `File exceeds ${config.MAX_UPLOAD_MB}MB limit` });
        }
        return res.status(400).json({ error: err.message || 'Upload error' });
      }

      if (!req.file) {
        return res.status(400).json({ error: 'No file provided' });
      }

      const check = validateUploadBuffer(req.file.buffer, req.file.originalname, req.file.mimetype);
      if (!check.valid) {
        return res.status(400).json({ error: check.reason });
      }

      const id = crypto.randomUUID();
      const storedName = `${id}${check.ext}`;
      const destPath = path.join(config.UPLOAD_DIR, storedName);

      fs.writeFileSync(destPath, req.file.buffer);

      const durationSec = req.body?.durationSec ? Number(req.body.durationSec) : null;
      const width = req.body?.width ? Number(req.body.width) : null;
      const height = req.body?.height ? Number(req.body.height) : null;
      const safeOriginalName = path.basename(req.file.originalname).slice(0, 180);

      db.prepare(
        `INSERT INTO media (id, uploader_id, original_name, stored_name, mime_type, extension, size_bytes, duration_sec, width, height, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        req.user.id,
        safeOriginalName,
        storedName,
        check.safeMime,
        check.ext,
        req.file.size,
        Number.isFinite(durationSec) ? durationSec : null,
        Number.isFinite(width) ? width : null,
        Number.isFinite(height) ? height : null,
        Date.now()
      );

      const isVoice = req.body?.isVoice === '1' || req.body?.isVoice === 'true';

      return res.status(201).json({
        media: {
          id,
          originalName: safeOriginalName,
          mimeType: check.safeMime,
          extension: check.ext,
          sizeBytes: req.file.size,
          category: isVoice ? 'voice' : check.category,
          durationSec: Number.isFinite(durationSec) ? durationSec : null,
          width: Number.isFinite(width) ? width : null,
          height: Number.isFinite(height) ? height : null,
          url: `/api/media/${id}`
        }
      });
    });
  });

  // Serve media only to authenticated users with strict headers and Range support
  router.get('/:id', (req, res) => {
    const mediaId = String(req.params.id || '');
    if (!/^[0-9a-f-]{36}$/i.test(mediaId)) {
      return res.status(400).json({ error: 'Invalid media ID' });
    }

    const media = db.prepare('SELECT * FROM media WHERE id = ?').get(mediaId);
    if (!media) {
      return res.status(404).json({ error: 'Media not found' });
    }

    const filePath = path.join(config.UPLOAD_DIR, media.stored_name);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Media file missing on disk' });
    }

    const stat = fs.statSync(filePath);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', media.mime_type);
    res.setHeader('Cache-Control', 'private, max-age=86400');

    // Force attachment download for non-inline document types
    if (media.mime_type === 'text/plain; charset=utf-8' || media.mime_type === 'application/pdf') {
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${encodeURIComponent(media.original_name)}"`
      );
    }

    const range = req.headers.range;
    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
      if (Number.isNaN(start) || start >= stat.size || end >= stat.size || start > end) {
        return res.status(416).setHeader('Content-Range', `bytes */${stat.size}`).end();
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Length', String(end - start + 1));
      fs.createReadStream(filePath, { start, end }).pipe(res);
    } else {
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Accept-Ranges', 'bytes');
      fs.createReadStream(filePath).pipe(res);
    }
  });

  return router;
}
