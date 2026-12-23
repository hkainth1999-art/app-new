import express from 'express';
import dns from 'node:dns/promises';
import net from 'node:net';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';

const urlQuerySchema = z.object({
  url: z.string().url().max(1024)
});

function isPrivateIp(ip) {
  if (!net.isIP(ip)) return true;
  if (ip === '127.0.0.1' || ip === '::1') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return true;
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) return true;
  return false;
}

function extractMeta(html, targetUrl) {
  const getTag = (regex) => {
    const match = html.match(regex);
    return match ? match[1].trim().slice(0, 240) : null;
  };

  const title =
    getTag(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
    getTag(/<title[^>]*>([^<]+)<\/title>/i);
  const description =
    getTag(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i) ||
    getTag(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
  const image = getTag(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);

  return {
    url: targetUrl,
    hostname: new URL(targetUrl).hostname,
    title,
    description,
    image: image && image.startsWith('http') ? image : null
  };
}

export function createLinkPreviewRouter(db, config) {
  const router = express.Router();
  router.use(requireAuth(db, config));

  router.get('/', async (req, res) => {
    const parsed = urlQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid URL' });
    }

    let target;
    try {
      target = new URL(parsed.data.url);
    } catch {
      return res.status(400).json({ error: 'Malformed URL' });
    }

    if (!['http:', 'https:'].includes(target.protocol)) {
      return res.status(400).json({ error: 'Only HTTP/HTTPS URLs are supported' });
    }

    try {
      // SSRF protection: resolve DNS and block private/loopback addresses
      const lookup = await dns.lookup(target.hostname);
      if (isPrivateIp(lookup.address)) {
        return res.status(403).json({ error: 'Private network URLs are blocked' });
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);

      const response = await fetch(target.toString(), {
        signal: controller.signal,
        headers: { 'User-Agent': 'DuoChatLinkPreview/1.0' }
      });
      clearTimeout(timer);

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('text/html')) {
        return res.json({ preview: { url: target.toString(), hostname: target.hostname, title: target.hostname } });
      }

      const text = (await response.text()).slice(0, 200_000);
      return res.json({ preview: extractMeta(text, target.toString()) });
    } catch {
      return res.json({ preview: null });
    }
  });

  return router;
}
