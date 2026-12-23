import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { createServer as createViteServer } from 'vite';
import { db } from './src/db/index.ts';
import { episodes, mediaItems, uploadJobs } from './src/db/schema.ts';
import { requireAdmin, requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  createCollectionRecord,
  createMediaItemRecord,
  createMediaServerRecord,
  createSeasonAndEpisode,
  createUploadJobRecord,
  deleteCollectionRecord,
  deleteMediaItemRecord,
  deleteMediaServerRecord,
  getAdminOverview,
  getOwnedEpisode,
  getOwnedMediaItem,
  getOwnedServerRecord,
  getUserLibraryPayload,
  logAudit,
  logStreamSession,
  toggleCollectionItem,
  toggleFavoriteRecord,
  updateMediaItemRecord,
  updateServerStatus,
  updateUserProfileRecord,
  upsertWatchProgress,
} from './src/db/repository.ts';
import {
  ALLOWED_IMAGE_EXTENSIONS,
  ALLOWED_VIDEO_EXTENSIONS,
  decryptCredentials,
  encryptCredentials,
  isSafeMediaUrl,
  resolveSafeUploadPath,
  sanitizeBaseUrl,
  signStreamToken,
  verifyStreamToken,
} from './src/lib/security.ts';
import { syncServerLibrary, testServerConnection, type ServerCredentials } from './src/lib/server-connectors.ts';
import { parseCloudStreamLink } from './src/lib/cloud-links.ts';

async function resolvePcloudDirectUrl(
  code: string,
  region: 'us' | 'eu' = 'us',
): Promise<string | null> {
  if (!/^[A-Za-z0-9]+$/.test(code)) return null;
  const apiHost = region === 'eu' ? 'https://eapi.pcloud.com' : 'https://api.pcloud.com';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(
      `${apiHost}/getpublinkdownload?code=${encodeURIComponent(code)}`,
      { signal: controller.signal },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { result?: number; hosts?: string[]; path?: string };
    if (data.result === 0 && Array.isArray(data.hosts) && data.hosts[0] && data.path) {
      const candidate = `https://${data.hosts[0]}${data.path}`;
      return isSafeMediaUrl(candidate) ? candidate : null;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

const PORT = Number(process.env['PORT'] || 3000);
const UPLOAD_DIR = path.resolve(process.cwd(), 'uploads');
const POSTER_DIR = path.resolve(UPLOAD_DIR, 'posters');
const isProd = process.env['NODE_ENV'] === 'production';

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(POSTER_DIR, { recursive: true });

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '6mb' }));

// Global baseline security headers (intentionally omitting X-Frame-Options for preview iframe compatibility)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Rate limiters
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 180,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests. Please wait a moment and try again.' },
});

const serverProbeLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Server connection checks are rate-limited. Please try again shortly.' },
});

const uploadLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Upload limit reached. Please wait a few minutes before uploading more files.' },
});

app.use('/api', apiLimiter);

// Safe Multer storage with UUID filenames and strict extension filtering
const videoStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ALLOWED_VIDEO_EXTENSIONS.has(ext) ? ext : '.mp4';
    cb(null, `${crypto.randomUUID()}${safeExt}`);
  },
});

const uploadVideo = multer({
  storage: videoStorage,
  limits: { fileSize: 500 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_VIDEO_EXTENSIONS.has(ext)) {
      cb(new Error('Unsupported video format. Allowed formats: MP4, WebM, MOV, MKV, M3U8, MPD.'));
      return;
    }
    cb(null, true);
  },
});

const posterStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, POSTER_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ALLOWED_IMAGE_EXTENSIONS.has(ext) ? ext : '.jpg';
    cb(null, `${crypto.randomUUID()}${safeExt}`);
  },
});

const uploadPoster = multer({
  storage: posterStorage,
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
      cb(new Error('Unsupported image format. Allowed: JPG, PNG, WebP.'));
      return;
    }
    cb(null, true);
  },
});

function saveDataUrlPoster(dataUrl?: string | null): string | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > 4 * 1024 * 1024) return null;
  const filename = `${crypto.randomUUID()}.${ext}`;
  const target = path.resolve(POSTER_DIR, filename);
  if (!target.startsWith(POSTER_DIR + path.sep)) return null;
  fs.writeFileSync(target, buffer);
  return `/api/posters/${filename}`;
}

function getMimeFromExt(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case '.mp4':
    case '.mov':
      return 'video/mp4';
    case '.webm':
      return 'video/webm';
    case '.mkv':
      return 'video/x-matroska';
    case '.m3u8':
      return 'application/vnd.apple.mpegurl';
    case '.mpd':
      return 'application/dash+xml';
    default:
      return 'application/octet-stream';
  }
}

// Zod validation schemas
const preferencesSchema = z.object({
  defaultSubtitleLang: z.string().max(24).default('off'),
  autoplayNextEpisode: z.boolean().default(true),
  defaultPlaybackSpeed: z.number().min(0.5).max(2).default(1),
  streamingQuality: z.enum(['auto', '4k', '1080p', '720p']).default('auto'),
});

const createMediaSchema = z.object({
  mediaType: z.enum(['movie', 'series', 'personal']).default('movie'),
  title: z.string().trim().min(1).max(200),
  overview: z.string().max(2000).optional(),
  releaseYear: z.number().int().min(1888).max(2100).nullable().optional(),
  runtimeMinutes: z.number().int().min(1).max(2000).nullable().optional(),
  rating: z.string().max(8).nullable().optional(),
  contentRating: z.string().max(16).nullable().optional(),
  genres: z.array(z.string().trim().min(1).max(32)).max(12).optional(),
  language: z.string().max(40).optional(),
  posterUrl: z.string().max(1000).nullable().optional(),
  backdropUrl: z.string().max(1000).nullable().optional(),
  resolution: z.string().max(24).nullable().optional(),
  videoCodec: z.string().max(24).nullable().optional(),
  containerFormat: z.string().max(16).nullable().optional(),
  streamUrl: z.string().max(1500).nullable().optional(),
  isFeatured: z.boolean().optional(),
});

const updateMediaSchema = createMediaSchema.partial();

const episodeSchema = z.object({
  seasonNumber: z.number().int().min(1).max(100),
  seasonTitle: z.string().max(120).optional(),
  episodeNumber: z.number().int().min(1).max(500),
  episodeTitle: z.string().trim().min(1).max(200),
  overview: z.string().max(1500).optional(),
  runtimeMinutes: z.number().int().min(1).max(600).nullable().optional(),
  streamUrl: z.string().max(1500).nullable().optional(),
  resolution: z.string().max(24).nullable().optional(),
});

const progressSchema = z.object({
  mediaItemId: z.string().uuid().nullable().optional(),
  episodeId: z.string().uuid().nullable().optional(),
  positionSeconds: z.number().min(0),
  durationSeconds: z.number().min(1),
});

const collectionSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().max(400).default(''),
});

const serverSchema = z.object({
  name: z.string().trim().min(1).max(120),
  serverType: z.enum(['plex', 'jellyfin', 'emby', 'webdav', 's3', 'local_upload']),
  baseUrl: z.string().trim().min(1).max(500),
  credentials: z
    .object({
      token: z.string().max(500).optional(),
      apiKey: z.string().max(500).optional(),
      username: z.string().max(200).optional(),
      password: z.string().max(500).optional(),
      accessKeyId: z.string().max(200).optional(),
      secretAccessKey: z.string().max(500).optional(),
      bucket: z.string().max(200).optional(),
      region: z.string().max(80).optional(),
    })
    .optional(),
});

// Serve safely confined uploaded poster images
app.get('/api/posters/:filename', (req: Request, res: Response) => {
  const filename = req.params['filename'] ?? '';
  const safePath = resolveSafeUploadPath(POSTER_DIR, filename);
  if (!safePath || !fs.existsSync(safePath)) {
    res.status(404).json({ error: 'Poster not found.' });
    return;
  }
  res.sendFile(safePath);
});

// Auth profile routes
app.get('/api/me', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.dbUser!;
  res.json({
    user: {
      id: user.id,
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      role: user.role,
      preferences: user.preferences,
      createdAt: user.createdAt.toISOString(),
    },
  });
});

app.patch('/api/me', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = z
    .object({
      displayName: z.string().trim().min(1).max(80).optional(),
      preferences: preferencesSchema.optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile settings payload.' });
    return;
  }
  try {
    const updated = await updateUserProfileRecord(req.dbUser!.id, parsed.data);
    if (!updated) {
      res.status(404).json({ error: 'Profile not found.' });
      return;
    }
    res.json({
      user: {
        id: updated.id,
        uid: updated.uid,
        email: updated.email,
        displayName: updated.displayName,
        avatarUrl: updated.avatarUrl,
        role: updated.role,
        preferences: updated.preferences,
        createdAt: updated.createdAt.toISOString(),
      },
    });
  } catch {
    res.status(500).json({ error: 'Failed to update profile.' });
  }
});

// Full library payload for current user
app.get('/api/library', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const data = await getUserLibraryPayload(req.dbUser!.id);
    res.json(data);
  } catch {
    res.status(500).json({ error: 'Unable to load your media library.' });
  }
});

// Media CRUD
app.post('/api/media', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = createMediaSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide valid media metadata (title is required).' });
    return;
  }
  const d = parsed.data;
  if (d.streamUrl && !isSafeMediaUrl(d.streamUrl)) {
    res.status(400).json({ error: 'Stream URL must use HTTPS or HTTP.' });
    return;
  }
  if (d.posterUrl && !isSafeMediaUrl(d.posterUrl)) {
    res.status(400).json({ error: 'Poster URL must be a valid HTTP/HTTPS or relative image path.' });
    return;
  }
  try {
    const item = await createMediaItemRecord({
      userId: req.dbUser!.id,
      mediaType: d.mediaType,
      title: d.title,
      overview: d.overview,
      releaseYear: d.releaseYear ?? null,
      runtimeMinutes: d.runtimeMinutes ?? null,
      rating: d.rating ?? null,
      contentRating: d.contentRating ?? null,
      genres: d.genres ?? [],
      language: d.language,
      posterUrl: d.posterUrl ?? null,
      backdropUrl: d.backdropUrl ?? d.posterUrl ?? null,
      resolution: d.resolution ?? null,
      videoCodec: d.videoCodec ?? null,
      containerFormat: d.containerFormat ?? null,
      storageKey: d.streamUrl ? `url:${d.streamUrl}` : null,
      isFeatured: d.isFeatured,
      metadataSource: 'manual',
    });
    await logAudit({
      actorUserId: req.dbUser!.id,
      action: 'media.create',
      targetType: 'media_item',
      targetId: item.id,
      details: { title: item.title, mediaType: item.mediaType },
    });
    res.status(201).json({ item });
  } catch {
    res.status(500).json({ error: 'Failed to save media item.' });
  }
});

app.patch('/api/media/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const itemId = req.params['id'] ?? '';
  if (!z.string().uuid().safeParse(itemId).success) {
    res.status(400).json({ error: 'Invalid media ID.' });
    return;
  }
  const parsed = updateMediaSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid media metadata fields.' });
    return;
  }
  const d = parsed.data;
  if (d.streamUrl && !isSafeMediaUrl(d.streamUrl)) {
    res.status(400).json({ error: 'Stream URL must use HTTPS or HTTP.' });
    return;
  }
  if (d.posterUrl && !isSafeMediaUrl(d.posterUrl)) {
    res.status(400).json({ error: 'Poster URL must be valid.' });
    return;
  }

  try {
    const updates: Record<string, unknown> = { ...d };
    delete updates['streamUrl'];
    if (d.streamUrl !== undefined) {
      updates['storageKey'] = d.streamUrl ? `url:${d.streamUrl}` : null;
    }
    const updated = await updateMediaItemRecord(
      req.dbUser!.id,
      itemId,
      req.dbUser!.role === 'admin',
      updates,
    );
    if (!updated) {
      res.status(404).json({ error: 'Media item not found.' });
      return;
    }
    res.json({ item: updated });
  } catch {
    res.status(500).json({ error: 'Failed to update media metadata.' });
  }
});

app.delete('/api/media/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const itemId = req.params['id'] ?? '';
  if (!z.string().uuid().safeParse(itemId).success) {
    res.status(400).json({ error: 'Invalid media ID.' });
    return;
  }
  try {
    const deleted = await deleteMediaItemRecord(req.dbUser!.id, itemId, req.dbUser!.role === 'admin');
    if (!deleted) {
      res.status(404).json({ error: 'Media item not found.' });
      return;
    }
    if (deleted.storageKey && deleted.storageKey.startsWith('local:')) {
      const filename = deleted.storageKey.slice('local:'.length);
      const safePath = resolveSafeUploadPath(UPLOAD_DIR, filename);
      if (safePath && fs.existsSync(safePath)) {
        fs.unlinkSync(safePath);
      }
    }
    await logAudit({
      actorUserId: req.dbUser!.id,
      action: 'media.delete',
      targetType: 'media_item',
      targetId: deleted.id,
      details: { title: deleted.title },
    });
    res.json({ deleted: true });
  } catch {
    res.status(500).json({ error: 'Failed to remove media item.' });
  }
});

app.post('/api/media/:id/episodes', requireAuth, async (req: AuthRequest, res: Response) => {
  const seriesId = req.params['id'] ?? '';
  if (!z.string().uuid().safeParse(seriesId).success) {
    res.status(400).json({ error: 'Invalid series ID.' });
    return;
  }
  const parsed = episodeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide valid season and episode details.' });
    return;
  }
  const d = parsed.data;
  if (d.streamUrl && !isSafeMediaUrl(d.streamUrl)) {
    res.status(400).json({ error: 'Episode stream URL must use HTTPS or HTTP.' });
    return;
  }
  try {
    const created = await createSeasonAndEpisode({
      userId: req.dbUser!.id,
      seriesId,
      seasonNumber: d.seasonNumber,
      seasonTitle: d.seasonTitle,
      episodeNumber: d.episodeNumber,
      episodeTitle: d.episodeTitle,
      overview: d.overview,
      runtimeMinutes: d.runtimeMinutes ?? null,
      resolution: d.resolution ?? null,
      storageKey: d.streamUrl ? `url:${d.streamUrl}` : null,
    });
    if (!created) {
      res.status(404).json({ error: 'Series not found.' });
      return;
    }
    res.status(201).json(created);
  } catch {
    res.status(500).json({ error: 'Failed to add episode.' });
  }
});

// Upload poster image standalone
app.post(
  '/api/uploads/poster',
  requireAuth,
  uploadLimiter,
  uploadPoster.single('poster'),
  (req: AuthRequest, res: Response) => {
    if (!req.file) {
      res.status(400).json({ error: 'No image file provided.' });
      return;
    }
    res.status(201).json({ posterUrl: `/api/posters/${req.file.filename}` });
  },
);

// Upload video file with metadata and optional generated thumbnail frame
app.post(
  '/api/uploads/video',
  requireAuth,
  uploadLimiter,
  (req: AuthRequest, res: Response, next) => {
    uploadVideo.single('video')(req, res, (err: unknown) => {
      if (err) {
        const message = err instanceof Error ? err.message : 'Invalid video upload.';
        res.status(400).json({ error: message });
        return;
      }
      next();
    });
  },
  async (req: AuthRequest, res: Response) => {
    if (!req.file) {
      res.status(400).json({ error: 'Please select a video file to upload.' });
      return;
    }
    try {
      const body = req.body as Record<string, string | undefined>;
      const ext = path.extname(req.file.originalname).toLowerCase().replace('.', '') || 'mp4';
      const title = (body['title'] || req.file.originalname.replace(/\.[^.]+$/, '')).trim().slice(0, 200);
      const mediaType =
        body['mediaType'] === 'series' || body['mediaType'] === 'personal' ? body['mediaType'] : 'movie';
      const overview = (body['overview'] || '').slice(0, 2000);
      const releaseYear = body['releaseYear'] ? Number.parseInt(body['releaseYear'], 10) : null;
      const runtimeMinutes = body['runtimeMinutes'] ? Number.parseInt(body['runtimeMinutes'], 10) : null;
      const resolution = body['resolution']?.slice(0, 24) || null;
      const genres = body['genres']
        ? body['genres']
            .split(',')
            .map((g) => g.trim())
            .filter(Boolean)
            .slice(0, 10)
        : [];
      const attachToItemId = body['attachToItemId'];
      const attachToEpisodeId = body['attachToEpisodeId'];
      const savedPoster = saveDataUrlPoster(body['thumbnailDataUrl']);

      if (attachToEpisodeId && z.string().uuid().safeParse(attachToEpisodeId).success) {
        const ownedEp = await getOwnedEpisode(req.dbUser!.id, attachToEpisodeId, req.dbUser!.role === 'admin');
        if (!ownedEp) {
          res.status(404).json({ error: 'Episode not found.' });
          return;
        }
        await db
          .update(episodes)
          .set({
            storageKey: `local:${req.file.filename}`,
            containerFormat: ext,
            fileSizeBytes: req.file.size,
            resolution: resolution ?? ownedEp.resolution,
            runtimeMinutes: Number.isFinite(runtimeMinutes) && runtimeMinutes ? runtimeMinutes : ownedEp.runtimeMinutes,
            stillUrl: savedPoster ?? ownedEp.stillUrl,
          })
          .where(eq(episodes.id, ownedEp.id));

        const job = await createUploadJobRecord({
          userId: req.dbUser!.id,
          mediaItemId: ownedEp.seriesId,
          filename: req.file.originalname,
          containerFormat: ext,
          mimeType: req.file.mimetype || getMimeFromExt(req.file.filename),
          fileSizeBytes: req.file.size,
          bytesUploaded: req.file.size,
          status: 'ready',
        });
        res.status(201).json({ job, storageKey: `local:${req.file.filename}` });
        return;
      }

      if (attachToItemId && z.string().uuid().safeParse(attachToItemId).success) {
        const ownedItem = await getOwnedMediaItem(req.dbUser!.id, attachToItemId, req.dbUser!.role === 'admin');
        if (!ownedItem) {
          res.status(404).json({ error: 'Media item not found.' });
          return;
        }
        const [updated] = await db
          .update(mediaItems)
          .set({
            storageKey: `local:${req.file.filename}`,
            containerFormat: ext,
            fileSizeBytes: req.file.size,
            resolution: resolution ?? ownedItem.resolution,
            runtimeMinutes:
              Number.isFinite(runtimeMinutes) && runtimeMinutes ? runtimeMinutes : ownedItem.runtimeMinutes,
            posterUrl: ownedItem.posterUrl ?? savedPoster,
            backdropUrl: ownedItem.backdropUrl ?? savedPoster,
            updatedAt: new Date(),
          })
          .where(eq(mediaItems.id, ownedItem.id))
          .returning();

        const job = await createUploadJobRecord({
          userId: req.dbUser!.id,
          mediaItemId: ownedItem.id,
          filename: req.file.originalname,
          containerFormat: ext,
          mimeType: req.file.mimetype || getMimeFromExt(req.file.filename),
          fileSizeBytes: req.file.size,
          bytesUploaded: req.file.size,
          status: 'ready',
        });
        await logAudit({
          actorUserId: req.dbUser!.id,
          action: 'upload.attach',
          targetType: 'media_item',
          targetId: ownedItem.id,
          details: { filename: req.file.originalname, sizeBytes: req.file.size },
        });
        res.status(201).json({ item: updated, job });
        return;
      }

      const item = await createMediaItemRecord({
        userId: req.dbUser!.id,
        mediaType,
        title,
        overview,
        releaseYear: Number.isFinite(releaseYear) ? releaseYear : null,
        runtimeMinutes: Number.isFinite(runtimeMinutes) ? runtimeMinutes : null,
        genres,
        posterUrl: savedPoster,
        backdropUrl: savedPoster,
        resolution,
        containerFormat: ext,
        fileSizeBytes: req.file.size,
        storageKey: `local:${req.file.filename}`,
        metadataSource: 'upload',
      });

      const job = await createUploadJobRecord({
        userId: req.dbUser!.id,
        mediaItemId: item.id,
        filename: req.file.originalname,
        containerFormat: ext,
        mimeType: req.file.mimetype || getMimeFromExt(req.file.filename),
        fileSizeBytes: req.file.size,
        bytesUploaded: req.file.size,
        status: 'ready',
      });

      await logAudit({
        actorUserId: req.dbUser!.id,
        action: 'upload.video',
        targetType: 'media_item',
        targetId: item.id,
        details: { filename: req.file.originalname, sizeBytes: req.file.size },
      });

      res.status(201).json({ item, job });
    } catch (error) {
      console.error('Upload handling error:', error);
      res.status(500).json({ error: 'Upload failed while saving media metadata.' });
    }
  },
);

// Favorites & watch progress
app.post('/api/media/:id/favorite', requireAuth, async (req: AuthRequest, res: Response) => {
  const itemId = req.params['id'] ?? '';
  if (!z.string().uuid().safeParse(itemId).success) {
    res.status(400).json({ error: 'Invalid media ID.' });
    return;
  }
  try {
    const owned = await getOwnedMediaItem(req.dbUser!.id, itemId, req.dbUser!.role === 'admin');
    if (!owned) {
      res.status(404).json({ error: 'Media item not found.' });
      return;
    }
    const isFavorite = await toggleFavoriteRecord(req.dbUser!.id, itemId);
    res.json({ isFavorite });
  } catch {
    res.status(500).json({ error: 'Failed to update favorites.' });
  }
});

app.post('/api/progress', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = progressSchema.safeParse(req.body);
  if (!parsed.success || (!parsed.data.mediaItemId && !parsed.data.episodeId)) {
    res.status(400).json({ error: 'Valid playback progress payload is required.' });
    return;
  }
  try {
    const progress = await upsertWatchProgress({
      userId: req.dbUser!.id,
      mediaItemId: parsed.data.mediaItemId ?? null,
      episodeId: parsed.data.episodeId ?? null,
      positionSeconds: parsed.data.positionSeconds,
      durationSeconds: parsed.data.durationSeconds,
    });
    res.json({ progress });
  } catch {
    res.status(500).json({ error: 'Failed to save playback position.' });
  }
});

// Collections
app.post('/api/collections', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = collectionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Collection name is required.' });
    return;
  }
  try {
    const collection = await createCollectionRecord(req.dbUser!.id, parsed.data.name, parsed.data.description);
    res.status(201).json({ collection });
  } catch {
    res.status(500).json({ error: 'Failed to create collection.' });
  }
});

app.delete('/api/collections/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const id = req.params['id'] ?? '';
  if (!z.string().uuid().safeParse(id).success) {
    res.status(400).json({ error: 'Invalid collection ID.' });
    return;
  }
  try {
    const deleted = await deleteCollectionRecord(req.dbUser!.id, id);
    if (!deleted) {
      res.status(404).json({ error: 'Collection not found.' });
      return;
    }
    res.json({ deleted: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete collection.' });
  }
});

app.post('/api/collections/:id/items', requireAuth, async (req: AuthRequest, res: Response) => {
  const collectionId = req.params['id'] ?? '';
  const mediaItemId = (req.body as { mediaItemId?: string })?.mediaItemId ?? '';
  if (!z.string().uuid().safeParse(collectionId).success || !z.string().uuid().safeParse(mediaItemId).success) {
    res.status(400).json({ error: 'Invalid collection or media ID.' });
    return;
  }
  try {
    const result = await toggleCollectionItem(req.dbUser!.id, collectionId, mediaItemId);
    if (!result) {
      res.status(404).json({ error: 'Collection not found.' });
      return;
    }
    res.json(result);
  } catch {
    res.status(500).json({ error: 'Failed to update collection.' });
  }
});

// Signed stream token issuer + secure Range-capable stream endpoint
app.post('/api/media/:id/stream-token', requireAuth, async (req: AuthRequest, res: Response) => {
  const itemId = req.params['id'] ?? '';
  const episodeId = (req.body as { episodeId?: string | null })?.episodeId ?? null;
  if (!z.string().uuid().safeParse(itemId).success) {
    res.status(400).json({ error: 'Invalid media ID.' });
    return;
  }
  try {
    const isAdmin = req.dbUser!.role === 'admin';
    let storageKey: string | null = null;
    let serverId: string | null = null;
    let resourceType: 'item' | 'episode' = 'item';
    let resourceId = itemId;

    if (episodeId && z.string().uuid().safeParse(episodeId).success) {
      const ep = await getOwnedEpisode(req.dbUser!.id, episodeId, isAdmin);
      if (!ep) {
        res.status(404).json({ error: 'Episode not found.' });
        return;
      }
      storageKey = ep.storageKey;
      resourceType = 'episode';
      resourceId = ep.id;
    } else {
      const item = await getOwnedMediaItem(req.dbUser!.id, itemId, isAdmin);
      if (!item) {
        res.status(404).json({ error: 'Media item not found.' });
        return;
      }
      storageKey = item.storageKey;
      serverId = item.serverId;
    }

    if (!storageKey) {
      await logStreamSession({
        userId: req.dbUser!.id,
        mediaItemId: itemId,
        episodeId,
        serverId,
        deviceLabel: String(req.headers['user-agent'] || 'Web Browser').slice(0, 80),
        playbackMode: 'preview',
      });
      res.json({ mode: 'preview', streamUrl: null });
      return;
    }

    if (storageKey.startsWith('url:')) {
      const rawUrl = storageKey.slice('url:'.length);
      if (!isSafeMediaUrl(rawUrl)) {
        res.status(400).json({ error: 'Stored stream URL is invalid.' });
        return;
      }

      const parsed = parseCloudStreamLink(rawUrl);
      if (!parsed.valid) {
        res.status(400).json({ error: parsed.error || 'Unsupported stream URL.' });
        return;
      }

      let resolvedUrl = parsed.playbackUrl;
      let resolvedMode: 'direct' | 'hls' | 'dash' | 'proxy' | 'embed' =
        parsed.renderMode === 'embed'
          ? 'embed'
          : parsed.renderMode === 'hls'
            ? 'hls'
            : parsed.renderMode === 'dash'
              ? 'dash'
              : 'direct';
      let hint = parsed.hint;

      if (parsed.provider === 'pcloud' && parsed.needsServerResolve && parsed.fileId) {
        const directMp4 = await resolvePcloudDirectUrl(parsed.fileId, parsed.pcloudRegion);
        if (directMp4) {
          resolvedUrl = directMp4;
          resolvedMode = 'direct';
        } else {
          resolvedMode = 'embed';
          hint = 'Direct pCloud link could not be fetched; opening pCloud viewer instead.';
        }
      }

      await logStreamSession({
        userId: req.dbUser!.id,
        mediaItemId: itemId,
        episodeId,
        serverId,
        deviceLabel: String(req.headers['user-agent'] || 'Web Browser').slice(0, 80),
        playbackMode: resolvedMode,
      });

      res.json({
        mode: resolvedMode,
        streamUrl: resolvedUrl,
        originalUrl: rawUrl,
        provider: parsed.provider,
        providerLabel: parsed.providerLabel,
        hint,
      });
      return;
    }

    const playbackMode = storageKey.toLowerCase().includes('.m3u8')
      ? 'hls'
      : storageKey.toLowerCase().includes('.mpd')
        ? 'dash'
        : storageKey.startsWith('local:')
          ? 'direct'
          : 'proxy';

    await logStreamSession({
      userId: req.dbUser!.id,
      mediaItemId: itemId,
      episodeId,
      serverId,
      deviceLabel: String(req.headers['user-agent'] || 'Web Browser').slice(0, 80),
      playbackMode,
    });

    const token = signStreamToken(req.dbUser!.id, resourceType, resourceId);
    res.json({
      mode: playbackMode,
      streamUrl: `/api/stream?token=${encodeURIComponent(token)}`,
      providerLabel: 'Upload Vault',
    });
  } catch {
    res.status(500).json({ error: 'Unable to authorize stream playback.' });
  }
});

app.get('/api/stream', async (req: Request, res: Response) => {
  const token = typeof req.query['token'] === 'string' ? req.query['token'] : '';
  const claims = verifyStreamToken(token);
  if (!claims) {
    res.status(401).json({ error: 'Stream link expired or unauthorized.' });
    return;
  }

  try {
    let storageKey: string | null = null;
    if (claims.resourceType === 'episode') {
      const ep = await getOwnedEpisode(claims.userId, claims.resourceId, true);
      storageKey = ep?.storageKey ?? null;
    } else {
      const item = await getOwnedMediaItem(claims.userId, claims.resourceId, true);
      storageKey = item?.storageKey ?? null;
    }

    if (!storageKey) {
      res.status(404).json({ error: 'Video source is not attached.' });
      return;
    }

    if (storageKey.startsWith('local:')) {
      const filename = storageKey.slice('local:'.length);
      const safePath = resolveSafeUploadPath(UPLOAD_DIR, filename);
      if (!safePath || !fs.existsSync(safePath)) {
        res.status(404).json({ error: 'Uploaded video file not found.' });
        return;
      }

      const stat = fs.statSync(safePath);
      const fileSize = stat.size;
      const mimeType = getMimeFromExt(filename);
      const range = req.headers.range;

      if (range) {
        const match = range.match(/bytes=(\d+)-(\d*)/);
        if (!match) {
          res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
          return;
        }
        const start = Number.parseInt(match[1], 10);
        const end = match[2] ? Math.min(Number.parseInt(match[2], 10), fileSize - 1) : Math.min(start + 4 * 1024 * 1024, fileSize - 1);
        if (start >= fileSize || start > end) {
          res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
          return;
        }
        const chunkSize = end - start + 1;
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': chunkSize,
          'Content-Type': mimeType,
        });
        fs.createReadStream(safePath, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          'Content-Length': fileSize,
          'Accept-Ranges': 'bytes',
          'Content-Type': mimeType,
        });
        fs.createReadStream(safePath).pipe(res);
      }
      return;
    }

    if (storageKey.startsWith('url:')) {
      const directUrl = storageKey.slice('url:'.length);
      if (!isSafeMediaUrl(directUrl)) {
        res.status(400).json({ error: 'Invalid external stream URL.' });
        return;
      }
      res.redirect(302, directUrl);
      return;
    }

    res.status(404).json({ error: 'External server direct stream path is not configured for this item.' });
  } catch {
    res.status(500).json({ error: 'Failed to stream media.' });
  }
});

// Personal Media Server routes
app.post('/api/servers/test', requireAuth, serverProbeLimiter, async (req: AuthRequest, res: Response) => {
  const parsed = serverSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid server name, type, and HTTPS URL.' });
    return;
  }
  const result = await testServerConnection(
    parsed.data.serverType,
    parsed.data.baseUrl,
    (parsed.data.credentials ?? {}) as ServerCredentials,
  );
  res.json(result);
});

app.post('/api/servers', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = serverSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please complete server name, type, and endpoint URL.' });
    return;
  }
  const check = sanitizeBaseUrl(parsed.data.baseUrl, parsed.data.serverType);
  if (!check.valid) {
    res.status(400).json({ error: check.error });
    return;
  }

  try {
    let encPayload: { ciphertext: string; iv: string; authTag: string } | null = null;
    if (parsed.data.credentials && Object.values(parsed.data.credentials).some(Boolean)) {
      encPayload = encryptCredentials(parsed.data.credentials as Record<string, string | undefined>);
    }

    const server = await createMediaServerRecord({
      userId: req.dbUser!.id,
      name: parsed.data.name,
      serverType: parsed.data.serverType,
      baseUrl: parsed.data.serverType === 'local_upload' ? 'https://local-vault.invalid' : parsed.data.baseUrl,
      encryptedCredentials: encPayload?.ciphertext ?? null,
      authIv: encPayload?.iv ?? null,
      authTag: encPayload?.authTag ?? null,
      lastStatus: parsed.data.serverType === 'local_upload' ? 'connected' : 'untested',
    });

    await logAudit({
      actorUserId: req.dbUser!.id,
      action: 'server.create',
      targetType: 'media_server',
      targetId: server.id,
      details: { name: server.name, serverType: server.serverType },
    });

    res.status(201).json({
      server: {
        id: server.id,
        name: server.name,
        serverType: server.serverType,
        baseUrl: server.baseUrl,
        hasCredentials: Boolean(server.encryptedCredentials),
        isActive: server.isActive,
        lastStatus: server.lastStatus,
        lastError: server.lastError,
        lastSyncAt: server.lastSyncAt ? server.lastSyncAt.toISOString() : null,
        libraryCount: server.libraryCount,
        createdAt: server.createdAt.toISOString(),
      },
    });
  } catch {
    res.status(500).json({ error: 'Failed to save media server configuration.' });
  }
});

app.post('/api/servers/:id/test', requireAuth, serverProbeLimiter, async (req: AuthRequest, res: Response) => {
  const serverId = req.params['id'] ?? '';
  if (!z.string().uuid().safeParse(serverId).success) {
    res.status(400).json({ error: 'Invalid server ID.' });
    return;
  }
  try {
    const server = await getOwnedServerRecord(req.dbUser!.id, serverId, req.dbUser!.role === 'admin');
    if (!server) {
      res.status(404).json({ error: 'Server not found.' });
      return;
    }
    let creds: ServerCredentials = {};
    if (server.encryptedCredentials && server.authIv && server.authTag) {
      try {
        creds = decryptCredentials({
          ciphertext: server.encryptedCredentials,
          iv: server.authIv,
          authTag: server.authTag,
        });
      } catch {
        await updateServerStatus(server.id, 'error', 'Stored credentials could not be decrypted. Please re-enter them.');
        res.json({
          connected: false,
          statusText: 'Credential Error',
          error: 'Stored credentials could not be decrypted. Remove and re-add this server.',
        });
        return;
      }
    }
    const result = await testServerConnection(server.serverType, server.baseUrl, creds);
    await updateServerStatus(server.id, result.connected ? 'connected' : 'error', result.error ?? null);
    res.json(result);
  } catch {
    res.status(500).json({ error: 'Failed to test server connection.' });
  }
});

app.post('/api/servers/:id/sync', requireAuth, serverProbeLimiter, async (req: AuthRequest, res: Response) => {
  const serverId = req.params['id'] ?? '';
  if (!z.string().uuid().safeParse(serverId).success) {
    res.status(400).json({ error: 'Invalid server ID.' });
    return;
  }
  try {
    const server = await getOwnedServerRecord(req.dbUser!.id, serverId, req.dbUser!.role === 'admin');
    if (!server) {
      res.status(404).json({ error: 'Server not found.' });
      return;
    }
    let creds: ServerCredentials = {};
    if (server.encryptedCredentials && server.authIv && server.authTag) {
      try {
        creds = decryptCredentials({
          ciphertext: server.encryptedCredentials,
          iv: server.authIv,
          authTag: server.authTag,
        });
      } catch {
        res.status(400).json({ error: 'Stored credentials could not be decrypted. Please re-add this server.' });
        return;
      }
    }

    const syncResult = await syncServerLibrary(server.serverType, server.baseUrl, creds);
    if (syncResult.error) {
      await updateServerStatus(server.id, 'error', syncResult.error);
      res.status(400).json({ error: syncResult.error });
      return;
    }

    let importedCount = 0;
    for (const discovered of syncResult.items) {
      await createMediaItemRecord({
        userId: req.dbUser!.id,
        serverId: server.id,
        externalId: discovered.externalId,
        mediaType: discovered.mediaType,
        title: discovered.title,
        overview: discovered.overview,
        releaseYear: discovered.releaseYear,
        runtimeMinutes: discovered.runtimeMinutes,
        genres: discovered.genres,
        resolution: discovered.resolution,
        containerFormat: discovered.containerFormat,
        storageKey: discovered.storageKey,
        metadataSource:
          server.serverType === 'local_upload' ? 'upload' : server.serverType,
      });
      importedCount += 1;
    }

    await updateServerStatus(server.id, 'connected', null, server.libraryCount + importedCount);
    await logAudit({
      actorUserId: req.dbUser!.id,
      action: 'server.sync',
      targetType: 'media_server',
      targetId: server.id,
      details: { importedCount },
    });
    res.json({ importedCount });
  } catch {
    res.status(500).json({ error: 'Failed to sync media server library.' });
  }
});

app.delete('/api/servers/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const serverId = req.params['id'] ?? '';
  if (!z.string().uuid().safeParse(serverId).success) {
    res.status(400).json({ error: 'Invalid server ID.' });
    return;
  }
  try {
    const deleted = await deleteMediaServerRecord(req.dbUser!.id, serverId);
    if (!deleted) {
      res.status(404).json({ error: 'Server not found.' });
      return;
    }
    await logAudit({
      actorUserId: req.dbUser!.id,
      action: 'server.delete',
      targetType: 'media_server',
      targetId: serverId,
      details: { name: deleted.name },
    });
    res.json({ deleted: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete media server.' });
  }
});

// Administration routes
app.get('/api/admin/overview', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const overview = await getAdminOverview();
    res.json(overview);
  } catch {
    res.status(500).json({ error: 'Failed to load administration overview.' });
  }
});

app.patch('/api/admin/users/:id/role', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
  res.status(403).json({
    error: 'Admin access is strictly locked to the authorized owner accounts.',
  });
});

// Health endpoint (non-DB check to keep Cloud SQL Auth Proxy free of idle probes)
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

async function start() {
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.use('/src/assets', express.static(path.resolve(distDir, 'src/assets')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CINEVAULT server listening on http://0.0.0.0:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});

// Keep references used for clean ESM typing
export { uploadJobs };
