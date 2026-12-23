import express from 'express';
import { z } from 'zod';
import { requireAuth, requireCsrf } from '../middleware/auth.js';

const specialDateSchema = z.object({
  title: z.string().trim().min(1).max(60),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  icon: z.string().trim().min(1).max(8).default('💖')
});

const preferencesSchema = z.object({
  theme: z.enum(['light', 'dark']).optional(),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  wallpaper: z.enum(['none', 'hearts', 'aurora', 'dots', 'sunset']).optional(),
  liteMode: z.boolean().optional(),
  soundEnabled: z.boolean().optional()
});

const coupleSettingSchema = z.object({
  disappearingSeconds: z.number().int().min(0).max(7 * 24 * 3600)
});

const profileSchema = z.object({
  displayName: z.string().trim().min(1).max(40).optional(),
  bioStatus: z.string().trim().max(120).optional(),
  showLastSeen: z.boolean().optional()
});

export function createCoupleRouter(db, config, { io }) {
  const router = express.Router();
  router.use(requireAuth(db, config));
  router.use(requireCsrf);

  router.get('/state', (req, res) => {
    const dates = db
      .prepare('SELECT id, title, target_date AS targetDate, icon, created_at AS createdAt FROM special_dates ORDER BY target_date ASC')
      .all();

    const disSetting = db
      .prepare(`SELECT value FROM couple_settings WHERE key = 'disappearing_seconds'`)
      .get();
    const prefs = db
      .prepare('SELECT theme, accent_color AS accentColor, wallpaper, lite_mode AS liteMode, sound_enabled AS soundEnabled FROM user_preferences WHERE user_id = ?')
      .get(req.user.id);

    res.json({
      specialDates: dates,
      disappearingSeconds: disSetting ? Number(disSetting.value) : 0,
      preferences: prefs
        ? {
            theme: prefs.theme,
            accentColor: prefs.accentColor,
            wallpaper: prefs.wallpaper,
            liteMode: Boolean(prefs.liteMode),
            soundEnabled: Boolean(prefs.soundEnabled)
          }
        : {
            theme: 'light',
            accentColor: '#e11d48',
            wallpaper: 'none',
            liteMode: false,
            soundEnabled: true
          }
    });
  });

  router.post('/dates', (req, res) => {
    const parsed = specialDateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid special date input' });
    }

    const { title, targetDate, icon } = parsed.data;
    const now = Date.now();
    const info = db
      .prepare('INSERT INTO special_dates (title, target_date, icon, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(title, targetDate, icon, req.user.id, now);

    const item = { id: Number(info.lastInsertRowid), title, targetDate, icon, createdAt: now };
    if (io) io.emit('couple:dates_updated');
    res.status(201).json({ item });
  });

  router.delete('/dates/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid date ID' });
    }
    db.prepare('DELETE FROM special_dates WHERE id = ?').run(id);
    if (io) io.emit('couple:dates_updated');
    res.json({ ok: true });
  });

  router.patch('/settings', (req, res) => {
    const parsed = coupleSettingSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid disappearing timer value' });
    }
    const val = String(parsed.data.disappearingSeconds);
    db.prepare(
      `INSERT INTO couple_settings (key, value, updated_at) VALUES ('disappearing_seconds', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(val, Date.now());

    if (io) {
      io.emit('couple:disappearing_updated', {
        disappearingSeconds: parsed.data.disappearingSeconds,
        byUserId: req.user.id
      });
    }
    res.json({ disappearingSeconds: parsed.data.disappearingSeconds });
  });

  router.patch('/preferences', (req, res) => {
    const parsed = preferencesSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid preferences' });
    }

    const existing =
      db.prepare('SELECT * FROM user_preferences WHERE user_id = ?').get(req.user.id) || {
        theme: 'light',
        accent_color: '#e11d48',
        wallpaper: 'none',
        lite_mode: 0,
        sound_enabled: 1
      };

    const next = {
      theme: parsed.data.theme ?? existing.theme,
      accent_color: parsed.data.accentColor ?? existing.accent_color,
      wallpaper: parsed.data.wallpaper ?? existing.wallpaper,
      lite_mode: parsed.data.liteMode !== undefined ? (parsed.data.liteMode ? 1 : 0) : existing.lite_mode,
      sound_enabled:
        parsed.data.soundEnabled !== undefined ? (parsed.data.soundEnabled ? 1 : 0) : existing.sound_enabled
    };

    db.prepare(
      `INSERT INTO user_preferences (user_id, theme, accent_color, wallpaper, lite_mode, sound_enabled, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         theme = excluded.theme,
         accent_color = excluded.accent_color,
         wallpaper = excluded.wallpaper,
         lite_mode = excluded.lite_mode,
         sound_enabled = excluded.sound_enabled,
         updated_at = excluded.updated_at`
    ).run(req.user.id, next.theme, next.accent_color, next.wallpaper, next.lite_mode, next.sound_enabled, Date.now());

    res.json({
      preferences: {
        theme: next.theme,
        accentColor: next.accent_color,
        wallpaper: next.wallpaper,
        liteMode: Boolean(next.lite_mode),
        soundEnabled: Boolean(next.sound_enabled)
      }
    });
  });

  router.get('/profile', (req, res) => {
    const me = db
      .prepare('SELECT id, username, display_name, avatar_color, bio_status, show_last_seen FROM users WHERE id = ?')
      .get(req.user.id);
    const partner = db
      .prepare('SELECT id, username, display_name, avatar_color, bio_status, show_last_seen, is_online, last_seen_at FROM users WHERE id != ? LIMIT 1')
      .get(req.user.id);

    const stats = db
      .prepare(
        `SELECT
           COUNT(*) AS totalMessages,
           SUM(CASE WHEN type = 'voice' THEN 1 ELSE 0 END) AS voiceCount,
           SUM(CASE WHEN media_id IS NOT NULL AND type != 'voice' THEN 1 ELSE 0 END) AS mediaCount
         FROM messages WHERE deleted_for_everyone = 0`
      )
      .get();

    res.json({
      me: {
        id: me.id,
        username: me.username,
        displayName: me.display_name,
        avatarColor: me.avatar_color,
        bioStatus: me.bio_status,
        showLastSeen: Boolean(me.show_last_seen)
      },
      partner: partner
        ? {
            id: partner.id,
            username: partner.username,
            displayName: partner.display_name,
            avatarColor: partner.avatar_color,
            bioStatus: partner.bio_status,
            showLastSeen: Boolean(partner.show_last_seen),
            isOnline: partner.show_last_seen ? Boolean(partner.is_online) : false,
            lastSeenAt: partner.show_last_seen ? partner.last_seen_at : null
          }
        : null,
      stats: {
        totalMessages: stats?.totalMessages || 0,
        voiceCount: stats?.voiceCount || 0,
        mediaCount: stats?.mediaCount || 0
      }
    });
  });

  router.patch('/profile', (req, res) => {
    const parsed = profileSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid profile input' });
    }

    const existing = db
      .prepare('SELECT display_name, bio_status, show_last_seen, is_online, last_seen_at FROM users WHERE id = ?')
      .get(req.user.id);

    const nextDisplayName = parsed.data.displayName ?? existing.display_name;
    const nextBio = parsed.data.bioStatus ?? existing.bio_status;
    const nextShow = parsed.data.showLastSeen !== undefined ? (parsed.data.showLastSeen ? 1 : 0) : existing.show_last_seen;

    db.prepare('UPDATE users SET display_name = ?, bio_status = ?, show_last_seen = ? WHERE id = ?').run(
      nextDisplayName,
      nextBio,
      nextShow,
      req.user.id
    );

    const payload = {
      userId: req.user.id,
      displayName: nextDisplayName,
      bioStatus: nextBio,
      showLastSeen: Boolean(nextShow),
      isOnline: nextShow ? Boolean(existing.is_online) : false,
      lastSeenAt: nextShow ? existing.last_seen_at : null
    };

    if (io) io.emit('profile:updated', payload);
    res.json({ profile: payload });
  });

  return router;
}
