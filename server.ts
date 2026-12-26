import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';

const execFileAsync = promisify(execFile);
import { eq } from 'drizzle-orm';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer, type WebSocket } from 'ws';
import { db } from './src/db/index.ts';
import { episodes, mediaItems, uploadJobs } from './src/db/schema.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { optionalAuth, requireAdmin, requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  countMediaItemsForServer,
  createCollectionRecord,
  createMediaItemRecord,
  createMediaServerRecord,
  createSeasonAndEpisode,
  createUploadJobRecord,
  deleteCollectionRecord,
  deleteEpisodeRecord,
  deleteMediaItemRecord,
  deleteMediaServerRecord,
  deleteSubtitleTrackRecord,
  getAccessibleEpisode,
  getAccessibleMediaItem,
  getAdminOverview,
  getConversationMessages,
  getExistingExternalIdsForServer,
  getFollowList,
  getOrCreateUser,
  getOwnedEpisode,
  getOwnedMediaItem,
  getOwnedServerRecord,
  getPublicUserProfile,
  getUserLibraryPayload,
  listActiveYouTubeServers,
  listUserConversations,
  logAudit,
  logStreamSession,
  markConversationRead,
  searchUsersAndMedia,
  sendDirectMessage,
  toggleCollectionItem,
  toggleFavoriteRecord,
  toggleUserFollow,
  updateMediaItemRecord,
  updateServerStatus,
  updateUserProfileRecord,
  upsertSubtitleTrackRecord,
  upsertWatchProgress,
} from './src/db/repository.ts';
import {
  ALLOWED_AUDIO_EXTENSIONS,
  ALLOWED_IMAGE_EXTENSIONS,
  ALLOWED_SUBTITLE_EXTENSIONS,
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
import { fetchImdbMetadata } from './src/lib/imdb.ts';
import { fetchYouTubeVideoMetadata } from './src/lib/youtube.ts';
import {
  isYouTubeApiConfigured,
  parseYouTubeChannelInput,
  parseYouTubeSyncPrefs,
  syncYouTubeChannelVideos,
} from './src/lib/youtube-channel-sync.ts';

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

async function resolveKdriveDirectUrl(
  driveId: string,
  shareToken: string,
  fileId?: string,
): Promise<{ url: string; fileName?: string } | { error: string }> {
  if (!/^\d{1,20}$/.test(driveId) || !/^[A-Za-z0-9-]{8,64}$/.test(shareToken)) {
    return { error: 'Invalid Infomaniak kDrive share link format.' };
  }
  if (fileId && !/^\d{1,20}$/.test(fileId)) {
    return { error: 'Invalid Infomaniak kDrive file ID.' };
  }

  const base = `https://kdrive.infomaniak.com/2/app/${encodeURIComponent(driveId)}/share/${encodeURIComponent(shareToken)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    let targetFileId = fileId;
    let fileName: string | undefined;

    if (!targetFileId) {
      const metaRes = await fetch(`${base}/files`, { signal: controller.signal });
      if (!metaRes.ok) {
        return {
          error:
            metaRes.status === 401 || metaRes.status === 403
              ? 'This kDrive share link requires a password or has expired. Remove the password or connect kDrive via WebDAV in Profile > My Servers.'
              : 'Could not reach this Infomaniak kDrive share link. Confirm the link is still active.',
        };
      }
      const metaJson = (await metaRes.json()) as {
        result?: string;
        data?: { id?: number | string; type?: string; name?: string; extension_type?: string };
      };
      if (metaJson.result !== 'success' || !metaJson.data) {
        return { error: 'Infomaniak kDrive did not return file details for this share link.' };
      }
      if (metaJson.data.type === 'dir') {
        return {
          error: 'This kDrive link points to a folder. Paste a share link to a single video file instead.',
        };
      }
      if (metaJson.data.id === undefined || metaJson.data.id === null) {
        return { error: 'Unable to determine the kDrive video file ID from this link.' };
      }
      const candidateId = String(metaJson.data.id);
      if (!/^\d{1,20}$/.test(candidateId)) {
        return { error: 'Unexpected kDrive file identifier returned.' };
      }
      targetFileId = candidateId;
      fileName = metaJson.data.name;
    }

    const downloadEndpoint = `${base}/files/${encodeURIComponent(targetFileId)}/download`;
    let dlRes = await fetch(downloadEndpoint, {
      method: 'HEAD',
      redirect: 'manual',
      signal: controller.signal,
    });
    if (dlRes.status === 405) {
      dlRes = await fetch(downloadEndpoint, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
      });
      dlRes.body?.cancel().catch(() => {});
    }

    const location = dlRes.headers.get('location');
    if (dlRes.status >= 300 && dlRes.status < 400 && location) {
      if (!isSafeMediaUrl(location)) {
        return { error: 'kDrive returned an unsupported download URL.' };
      }
      const locHost = new URL(location).hostname.toLowerCase();
      if (
        !locHost.endsWith('.infomaniakusercontent.com') &&
        locHost !== 'infomaniakusercontent.com' &&
        !locHost.endsWith('.infomaniak.com') &&
        locHost !== 'infomaniak.com'
      ) {
        return { error: 'kDrive returned an unexpected stream host.' };
      }
      return { url: location, fileName };
    }

    return {
      error:
        'Could not obtain a direct video stream from Infomaniak kDrive. Verify the link allows downloads, is not password-protected, or connect kDrive via WebDAV in Profile > My Servers.',
    };
  } catch {
    return { error: 'Timed out while resolving the Infomaniak kDrive share link.' };
  } finally {
    clearTimeout(timeout);
  }
}

function formatVideoResolution(width?: number, height?: number): string | null {
  if (!width && !height) return null;
  const w = width ?? 0;
  const h = height ?? 0;
  if (w >= 3800 || h >= 2000) return '4K';
  if (w >= 1900 || h >= 1000) return '1080p';
  if (w >= 1200 || h >= 700) return '720p';
  return h > 0 ? `${h}p` : null;
}

interface ProbedMediaInfo {
  durationSeconds: number | null;
  durationMinutes: number | null;
  resolution: string | null;
  videoCodec: string | null;
  audioCodec: string | null;
}

async function probeVideoMetadata(targetPathOrUrl: string, timeoutMs = 8000): Promise<ProbedMediaInfo> {
  const empty: ProbedMediaInfo = {
    durationSeconds: null,
    durationMinutes: null,
    resolution: null,
    videoCodec: null,
    audioCodec: null,
  };
  try {
    const isRemote = targetPathOrUrl.startsWith('http://') || targetPathOrUrl.startsWith('https://');
    if (isRemote && !sanitizeBaseUrl(targetPathOrUrl, 'webdav').valid) {
      return empty;
    }
    const args = isRemote
      ? [
          '-v',
          'quiet',
          '-rw_timeout',
          String(timeoutMs * 1000),
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          targetPathOrUrl,
        ]
      : [
          '-v',
          'quiet',
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          targetPathOrUrl,
        ];

    const { stdout } = await execFileAsync('ffprobe', args, {
      timeout: timeoutMs,
      maxBuffer: 2 * 1024 * 1024,
    });
    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string | number };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        duration?: string | number;
      }>;
    };
    const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
    const audioStream = parsed.streams?.find((s) => s.codec_type === 'audio');
    const rawDuration =
      parsed.format?.duration !== undefined
        ? Number(parsed.format.duration)
        : videoStream?.duration !== undefined
          ? Number(videoStream.duration)
          : NaN;
    const durationSeconds = Number.isFinite(rawDuration) && rawDuration > 0 ? Math.round(rawDuration) : null;
    const durationMinutes =
      durationSeconds !== null ? Math.max(1, Math.round(durationSeconds / 60)) : null;

    return {
      durationSeconds,
      durationMinutes,
      resolution: formatVideoResolution(videoStream?.width, videoStream?.height),
      videoCodec: videoStream?.codec_name ? videoStream.codec_name.toUpperCase().slice(0, 24) : null,
      audioCodec: audioStream?.codec_name ? audioStream.codec_name.toUpperCase().slice(0, 24) : null,
    };
  } catch {
    return empty;
  }
}

async function extractPosterFrame(videoPath: string, durationSeconds: number | null): Promise<string | null> {
  const filename = `${crypto.randomUUID()}.jpg`;
  const target = path.resolve(POSTER_DIR, filename);
  if (!target.startsWith(POSTER_DIR + path.sep)) return null;
  const seekSec = durationSeconds && durationSeconds > 6 ? '3' : '0';
  try {
    await execFileAsync(
      'ffmpeg',
      ['-y', '-ss', seekSec, '-i', videoPath, '-frames:v', '1', '-q:v', '4', target],
      { timeout: 10000 },
    );
    if (fs.existsSync(target) && fs.statSync(target).size > 0) {
      return `/api/posters/${filename}`;
    }
  } catch {
    if (fs.existsSync(target)) {
      try {
        fs.unlinkSync(target);
      } catch {
        // Ignore cleanup failure
      }
    }
  }
  return null;
}

interface ResolvedStreamMetadata {
  thumbnailUrl: string | null;
  suggestedTitle?: string | null;
  overview?: string | null;
  releaseYear?: number | null;
  genres?: string[];
  authorName?: string | null;
  durationMinutes?: number | null;
  resolution?: string | null;
  videoCodec?: string | null;
  audioCodec?: string | null;
}

async function resolveStreamMetadata(rawUrl: string): Promise<ResolvedStreamMetadata> {
  const parsed = parseCloudStreamLink(rawUrl);
  if (!parsed.valid) return { thumbnailUrl: null };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);

  try {
    if (parsed.provider === 'youtube' && parsed.fileId) {
      const yt = await fetchYouTubeVideoMetadata(parsed.fileId);
      return {
        thumbnailUrl:
          yt.thumbnailUrl ??
          parsed.thumbnailUrl ??
          `https://i.ytimg.com/vi/${encodeURIComponent(parsed.fileId)}/hqdefault.jpg`,
        suggestedTitle: yt.title,
        overview: yt.overview,
        releaseYear: yt.releaseYear,
        genres: yt.genres,
        authorName: yt.authorName,
        durationMinutes: yt.durationMinutes,
        resolution: yt.resolution,
      };
    }

    if (parsed.provider === 'vimeo' && parsed.fileId) {
      const oembedUrl = `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(`https://vimeo.com/${parsed.fileId}`)}`;
      const res = await fetch(oembedUrl, { signal: controller.signal });
      if (res.ok) {
        const data = (await res.json()) as {
          thumbnail_url?: string;
          title?: string;
          description?: string;
          upload_date?: string;
          author_name?: string;
          duration?: number;
          width?: number;
          height?: number;
        };
        const thumb = data.thumbnail_url && isSafeMediaUrl(data.thumbnail_url) ? data.thumbnail_url : null;
        const durationMinutes =
          typeof data.duration === 'number' && data.duration > 0
            ? Math.max(1, Math.round(data.duration / 60))
            : null;
        const yearMatch = data.upload_date?.match(/^(\d{4})/);
        const releaseYear = yearMatch?.[1] ? Number.parseInt(yearMatch[1], 10) : null;
        return {
          thumbnailUrl: thumb,
          suggestedTitle: data.title ?? null,
          overview: data.description?.trim().slice(0, 1500) || null,
          releaseYear,
          authorName: data.author_name ?? null,
          durationMinutes,
          resolution: formatVideoResolution(data.width, data.height),
        };
      }
      return { thumbnailUrl: null };
    }

    if (parsed.provider === 'kdrive' && parsed.kdriveDriveId && parsed.kdriveShareToken) {
      let targetFileId = parsed.fileId;
      let suggestedTitle: string | undefined;
      let hasThumbnail = true;
      const base = `https://kdrive.infomaniak.com/2/app/${encodeURIComponent(parsed.kdriveDriveId)}/share/${encodeURIComponent(parsed.kdriveShareToken)}`;
      if (!targetFileId) {
        const metaRes = await fetch(`${base}/files`, { signal: controller.signal });
        if (metaRes.ok) {
          const metaJson = (await metaRes.json()) as {
            result?: string;
            data?: { id?: number | string; type?: string; name?: string; has_thumbnail?: boolean };
          };
          if (metaJson.result === 'success' && metaJson.data && metaJson.data.type !== 'dir') {
            if (metaJson.data.id !== undefined && metaJson.data.id !== null) {
              const candidateId = String(metaJson.data.id);
              if (/^\d{1,20}$/.test(candidateId)) targetFileId = candidateId;
            }
            if (metaJson.data.name) {
              suggestedTitle = metaJson.data.name.replace(/\.[^.]+$/, '');
            }
            if (metaJson.data.has_thumbnail === false) {
              hasThumbnail = false;
            }
          }
        }
      }
      let probed: ProbedMediaInfo = {
        durationSeconds: null,
        durationMinutes: null,
        resolution: null,
        videoCodec: null,
        audioCodec: null,
      };
      const resolvedKdrive = await resolveKdriveDirectUrl(
        parsed.kdriveDriveId,
        parsed.kdriveShareToken,
        targetFileId,
      );
      if ('url' in resolvedKdrive) {
        probed = await probeVideoMetadata(resolvedKdrive.url, 4500);
      }
      return {
        thumbnailUrl:
          hasThumbnail && targetFileId
            ? `${base}/files/${encodeURIComponent(targetFileId)}/thumbnail`
            : null,
        suggestedTitle,
        durationMinutes: probed.durationMinutes,
        resolution: probed.resolution,
        videoCodec: probed.videoCodec,
        audioCodec: probed.audioCodec,
      };
    }

    if (parsed.provider === 'pcloud' && parsed.fileId && parsed.needsServerResolve) {
      const directUrl = await resolvePcloudDirectUrl(parsed.fileId, parsed.pcloudRegion);
      if (directUrl) {
        const probed = await probeVideoMetadata(directUrl, 4500);
        return {
          thumbnailUrl: null,
          durationMinutes: probed.durationMinutes,
          resolution: probed.resolution,
          videoCodec: probed.videoCodec,
          audioCodec: probed.audioCodec,
        };
      }
    }

    if (parsed.renderMode === 'video' || parsed.renderMode === 'hls') {
      const probed = await probeVideoMetadata(parsed.playbackUrl, 4500);
      return {
        thumbnailUrl: parsed.thumbnailUrl && isSafeMediaUrl(parsed.thumbnailUrl) ? parsed.thumbnailUrl : null,
        durationMinutes: probed.durationMinutes,
        resolution: probed.resolution,
        videoCodec: probed.videoCodec,
        audioCodec: probed.audioCodec,
      };
    }

    if (parsed.thumbnailUrl && isSafeMediaUrl(parsed.thumbnailUrl)) {
      return { thumbnailUrl: parsed.thumbnailUrl };
    }

    return { thumbnailUrl: null };
  } catch {
    return {
      thumbnailUrl: parsed.thumbnailUrl && isSafeMediaUrl(parsed.thumbnailUrl) ? parsed.thumbnailUrl : null,
    };
  } finally {
    clearTimeout(timeout);
  }
}

const PORT = Number(process.env['PORT'] || 3000);
const UPLOAD_DIR = path.resolve(process.cwd(), 'uploads');
const POSTER_DIR = path.resolve(UPLOAD_DIR, 'posters');
const SUBTITLE_DIR = path.resolve(UPLOAD_DIR, 'subtitles');
const isProd = process.env['NODE_ENV'] === 'production';

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(POSTER_DIR, { recursive: true });
fs.mkdirSync(SUBTITLE_DIR, { recursive: true });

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
      cb(
        new Error(
          'Unsupported media format. Allowed: MP4, WebM, MOV, MKV, MP3, M4A, AAC, OGG, WAV, OPUS, M3U8, MPD.',
        ),
      );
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

const uploadSubtitle = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_SUBTITLE_EXTENSIONS.has(ext)) {
      cb(new Error('Unsupported subtitle format. Please upload a .vtt or .srt file.'));
      return;
    }
    cb(null, true);
  },
});

const SUBTITLE_LANG_LABELS: Record<string, string> = {
  en: 'English',
  fr: 'Français',
  es: 'Español',
};

function srtToVtt(raw: string): string {
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (normalized.startsWith('WEBVTT')) {
    return `${normalized}\n`;
  }
  const converted = normalized.replace(
    /(\d{2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}),(\d{3})/g,
    '$1.$2 --> $3.$4',
  );
  return `WEBVTT\n\n${converted}\n`;
}

function removeLocalSubtitleFile(trackRef?: string | null) {
  if (!trackRef || !trackRef.startsWith('/api/subtitles/')) return;
  const filename = trackRef.slice('/api/subtitles/'.length);
  const safePath = resolveSafeUploadPath(SUBTITLE_DIR, filename);
  if (safePath && fs.existsSync(safePath)) {
    fs.unlinkSync(safePath);
  }
}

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
    case '.mp3':
      return 'audio/mpeg';
    case '.m4a':
      return 'audio/mp4';
    case '.aac':
      return 'audio/aac';
    case '.ogg':
      return 'audio/ogg';
    case '.wav':
      return 'audio/wav';
    case '.opus':
      return 'audio/opus';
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
  mediaType: z.enum(['movie', 'series', 'anime', 'kids', 'podcast', 'clip', 'personal']).default('movie'),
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
  isPublic: z.boolean().optional(),
  seasonNumber: z.number().int().min(1).max(100).optional(),
  episodeNumber: z.number().int().min(1).max(500).optional(),
  episodeTitle: z.string().trim().max(200).optional(),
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
  stillUrl: z.string().max(1000).nullable().optional(),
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
  serverType: z.enum(['plex', 'jellyfin', 'emby', 'webdav', 's3', 'local_upload', 'youtube']),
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
      defaultMediaType: z.enum(['movie', 'series', 'anime', 'kids', 'podcast', 'clip', 'personal']).optional(),
      autoShortsAsClips: z.enum(['true', 'false']).optional(),
      makePublic: z.enum(['true', 'false']).optional(),
    })
    .optional(),
});

const YOUTUBE_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;
let isYouTubeBackgroundSyncRunning = false;

async function runYouTubeServerSync(
  server: {
    id: string;
    userId: string;
    baseUrl: string;
    encryptedCredentials: string | null;
    authIv: string | null;
    authTag: string | null;
  },
  options: { maxPages: number; stopAfterConsecutiveExisting: number; fullHistoryIfEmpty?: boolean },
): Promise<{
  importedCount: number;
  skippedExisting: number;
  skippedUnavailable: number;
  totalCount: number;
  hasMore?: boolean;
  channelTitle?: string;
  error?: string;
}> {
  let rawPrefs: Record<string, string | undefined> = {};
  if (server.encryptedCredentials && server.authIv && server.authTag) {
    try {
      rawPrefs = decryptCredentials({
        ciphertext: server.encryptedCredentials,
        iv: server.authIv,
        authTag: server.authTag,
      });
    } catch {
      rawPrefs = {};
    }
  }
  const prefs = parseYouTubeSyncPrefs(rawPrefs);
  const existingExternalIds = await getExistingExternalIdsForServer(server.userId, server.id);

  const isEmptyInitial = Boolean(options.fullHistoryIfEmpty && existingExternalIds.size === 0);
  const result = await syncYouTubeChannelVideos(server.baseUrl, {
    existingExternalIds,
    prefs,
    maxPages: isEmptyInitial ? 100 : options.maxPages,
    stopAfterConsecutiveExisting: isEmptyInitial ? 0 : options.stopAfterConsecutiveExisting,
  });

  if (result.error && result.videos.length === 0) {
    await updateServerStatus(server.id, 'error', result.error);
    const totalCount = await countMediaItemsForServer(server.id);
    return {
      importedCount: 0,
      skippedExisting: result.skippedExisting,
      skippedUnavailable: result.skippedUnavailable,
      totalCount,
      hasMore: result.hasMore,
      error: result.error,
    };
  }

  let importedCount = 0;
  for (const video of result.videos) {
    if (existingExternalIds.has(video.externalId)) continue;
    await createMediaItemRecord({
      userId: server.userId,
      serverId: server.id,
      externalId: video.externalId,
      mediaType: video.mediaType,
      title: video.title,
      overview: video.overview,
      releaseYear: video.releaseYear,
      runtimeMinutes: video.runtimeMinutes,
      genres: video.genres,
      posterUrl: video.posterUrl,
      backdropUrl: video.backdropUrl,
      resolution: video.resolution,
      containerFormat: 'stream',
      storageKey: video.storageKey,
      isPublic: prefs.makePublic,
      metadataSource: 'youtube',
    });
    existingExternalIds.add(video.externalId);
    importedCount += 1;
  }

  const totalCount = await countMediaItemsForServer(server.id);
  await updateServerStatus(server.id, result.error ? 'error' : 'connected', result.error ?? null, totalCount);
  return {
    importedCount,
    skippedExisting: result.skippedExisting,
    skippedUnavailable: result.skippedUnavailable,
    totalCount,
    hasMore: result.hasMore,
    channelTitle: result.channel?.title,
    error: result.error,
  };
}

async function runScheduledYouTubeSync() {
  if (!isYouTubeApiConfigured() || isYouTubeBackgroundSyncRunning) return;
  isYouTubeBackgroundSyncRunning = true;
  try {
    const channels = await listActiveYouTubeServers();
    for (const ch of channels) {
      try {
        const summary = await runYouTubeServerSync(ch, {
          maxPages: 5,
          stopAfterConsecutiveExisting: 25,
          fullHistoryIfEmpty: true,
        });
        if (summary.importedCount > 0) {
          console.log(`YouTube auto-sync imported ${summary.importedCount} video(s) for "${ch.name}".`);
        }
      } catch (err) {
        console.error(`YouTube auto-sync failed for server ${ch.id}:`, err);
      }
    }
  } finally {
    isYouTubeBackgroundSyncRunning = false;
  }
}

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
    const data = await getUserLibraryPayload(req.dbUser!.id, req.dbUser!.role === 'admin');
    res.json(data);
  } catch {
    res.status(500).json({ error: 'Unable to load your media library.' });
  }
});

// Instagram-style global search for users, movies, clips, shows, and podcasts
app.get('/api/search', optionalAuth, async (req: AuthRequest, res: Response) => {
  const parsed = z
    .object({
      q: z.string().max(100).optional().default(''),
      type: z
        .enum(['all', 'movie', 'clip', 'podcast', 'series', 'anime', 'kids', 'personal'])
        .optional()
        .default('all'),
    })
    .safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid search query.' });
    return;
  }
  try {
    const result = await searchUsersAndMedia({
      query: parsed.data.q,
      viewerUserId: req.dbUser?.id ?? null,
      isAdmin: req.dbUser?.role === 'admin',
      mediaType: parsed.data.type,
    });
    res.json(result);
  } catch {
    res.status(500).json({ error: 'Search failed. Please try again.' });
  }
});

// Creator public profile & shared library
app.get('/api/users/:id/profile', optionalAuth, async (req: AuthRequest, res: Response) => {
  const targetUserId = req.params['id'] ?? '';
  if (!z.string().uuid().safeParse(targetUserId).success) {
    res.status(400).json({ error: 'Invalid user identifier.' });
    return;
  }
  try {
    const profile = await getPublicUserProfile({
      targetUserId,
      viewerUserId: req.dbUser?.id ?? null,
      isAdmin: req.dbUser?.role === 'admin',
    });
    if (!profile) {
      res.status(404).json({ error: 'User profile not found.' });
      return;
    }
    res.json(profile);
  } catch {
    res.status(500).json({ error: 'Unable to load user profile.' });
  }
});

// Active WebSocket connections mapped by database user ID
const wsClientsByUserId = new Map<string, Set<WebSocket>>();

function pushWsEvent(userId: string, payload: Record<string, unknown>) {
  const clients = wsClientsByUserId.get(userId);
  if (!clients || clients.size === 0) return;
  const serialized = JSON.stringify(payload);
  for (const sock of clients) {
    if (sock.readyState === sock.OPEN) {
      sock.send(serialized);
    }
  }
}

// Follow / Unfollow a user
app.post('/api/users/:id/follow', requireAuth, async (req: AuthRequest, res: Response) => {
  const targetUserId = req.params['id'] ?? '';
  if (!z.string().uuid().safeParse(targetUserId).success) {
    res.status(400).json({ error: 'Invalid user identifier.' });
    return;
  }
  try {
    const result = await toggleUserFollow(req.dbUser!.id, targetUserId);
    if ('error' in result) {
      res.status(400).json({ error: result.error });
      return;
    }
    if ('notFound' in result) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    res.json(result);
  } catch {
    res.status(500).json({ error: 'Failed to update follow status.' });
  }
});

// Followers / Following lists
app.get('/api/users/:id/follows', optionalAuth, async (req: AuthRequest, res: Response) => {
  const targetUserId = req.params['id'] ?? '';
  if (!z.string().uuid().safeParse(targetUserId).success) {
    res.status(400).json({ error: 'Invalid user identifier.' });
    return;
  }
  const kind = req.query['kind'] === 'following' ? 'following' : 'followers';
  try {
    const list = await getFollowList({
      targetUserId,
      kind,
      viewerUserId: req.dbUser?.id ?? null,
    });
    res.json({ users: list });
  } catch {
    res.status(500).json({ error: 'Unable to load follow list.' });
  }
});

// Direct Messages: list conversation threads + total unread count
app.get('/api/messages/threads', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const data = await listUserConversations(req.dbUser!.id);
    res.json(data);
  } catch {
    res.status(500).json({ error: 'Unable to load direct messages.' });
  }
});

// Direct Messages: fetch thread with a specific user and mark incoming messages read
app.get('/api/messages/:partnerId', requireAuth, async (req: AuthRequest, res: Response) => {
  const partnerId = req.params['partnerId'] ?? '';
  if (!z.string().uuid().safeParse(partnerId).success) {
    res.status(400).json({ error: 'Invalid recipient identifier.' });
    return;
  }
  try {
    const data = await getConversationMessages(req.dbUser!.id, partnerId);
    if (!data) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    pushWsEvent(partnerId, {
      type: 'dm:read',
      byUserId: req.dbUser!.id,
    });
    res.json(data);
  } catch {
    res.status(500).json({ error: 'Unable to load conversation.' });
  }
});

// Direct Messages: send a private message to a user
app.post('/api/messages/:partnerId', requireAuth, async (req: AuthRequest, res: Response) => {
  const partnerId = req.params['partnerId'] ?? '';
  if (!z.string().uuid().safeParse(partnerId).success) {
    res.status(400).json({ error: 'Invalid recipient identifier.' });
    return;
  }
  const parsed = z
    .object({
      body: z.string().trim().min(1).max(2000),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Message text must be between 1 and 2000 characters.' });
    return;
  }
  try {
    const result = await sendDirectMessage(req.dbUser!.id, partnerId, parsed.data.body);
    if ('error' in result) {
      res.status(400).json({ error: result.error });
      return;
    }
    if ('notFound' in result) {
      res.status(404).json({ error: 'Recipient user not found.' });
      return;
    }
    pushWsEvent(partnerId, { type: 'dm:message', message: result.message });
    pushWsEvent(req.dbUser!.id, { type: 'dm:message', message: result.message });
    res.status(201).json({ message: result.message });
  } catch {
    res.status(500).json({ error: 'Failed to send private message.' });
  }
});

// Direct Messages: mark incoming messages in thread as read
app.post('/api/messages/:partnerId/read', requireAuth, async (req: AuthRequest, res: Response) => {
  const partnerId = req.params['partnerId'] ?? '';
  if (!z.string().uuid().safeParse(partnerId).success) {
    res.status(400).json({ error: 'Invalid recipient identifier.' });
    return;
  }
  try {
    await markConversationRead(req.dbUser!.id, partnerId);
    pushWsEvent(partnerId, {
      type: 'dm:read',
      byUserId: req.dbUser!.id,
    });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to mark messages read.' });
  }
});

// Resolve cloud/stream link metadata & preview image
app.post('/api/links/preview', requireAuth, async (req: AuthRequest, res: Response) => {
  const url = String((req.body as { url?: string })?.url ?? '').trim();
  const parsed = parseCloudStreamLink(url);
  if (!parsed.valid) {
    res.status(400).json({ error: parsed.error || 'Enter a valid stream link.' });
    return;
  }
  const resolved = await resolveStreamMetadata(url);
  res.json({
    provider: parsed.provider,
    providerLabel: parsed.providerLabel,
    renderMode: parsed.renderMode,
    hint: parsed.hint,
    thumbnailUrl: resolved.thumbnailUrl,
    suggestedTitle: resolved.suggestedTitle ?? null,
    overview: resolved.overview ?? null,
    releaseYear: resolved.releaseYear ?? null,
    genres: resolved.genres ?? [],
    authorName: resolved.authorName ?? null,
    durationMinutes: resolved.durationMinutes ?? null,
    resolution: resolved.resolution ?? null,
    videoCodec: resolved.videoCodec ?? null,
    audioCodec: resolved.audioCodec ?? null,
  });
});

// Lookup movie / TV show cover & missing metadata from IMDb (URL, ttID, or title)
app.post(
  '/api/metadata/imdb',
  requireAuth,
  serverProbeLimiter,
  async (req: AuthRequest, res: Response) => {
    const parsed = z
      .object({
        query: z.string().trim().min(1).max(400),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Paste an IMDb, TVMaze, TMDb, Letterboxd, Wikipedia, or AlloCiné URL — or enter a title.' });
      return;
    }
    const result = await fetchImdbMetadata(parsed.data.query);
    if (!result.match) {
      res.status(404).json({
        error: result.error || 'No matching metadata found.',
        candidates: result.candidates,
      });
      return;
    }
    res.json(result);
  },
);

// Media CRUD
app.post('/api/media', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = createMediaSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide valid media metadata (title is required).' });
    return;
  }
  const d = parsed.data;
  const cleanedGenres = (d.genres ?? []).map((g) => g.trim()).filter(Boolean);
  if (cleanedGenres.length === 0) {
    res.status(400).json({ error: 'Please select or enter at least one genre.' });
    return;
  }
  if (d.streamUrl && !isSafeMediaUrl(d.streamUrl)) {
    res.status(400).json({ error: 'Stream URL must use HTTPS or HTTP.' });
    return;
  }
  if (d.posterUrl && !isSafeMediaUrl(d.posterUrl)) {
    res.status(400).json({ error: 'Poster URL must be a valid HTTP/HTTPS or relative image path.' });
    return;
  }
  try {
    let resolvedPosterUrl = d.posterUrl ?? null;
    let resolvedRuntimeMinutes = d.runtimeMinutes ?? null;
    let resolvedResolution = d.resolution ?? null;
    let resolvedVideoCodec = d.videoCodec ?? null;
    let resolvedAudioCodec: string | null = null;

    if (d.mediaType === 'clip' && d.runtimeMinutes && d.runtimeMinutes > 5) {
      res.status(400).json({ error: 'Clips must be 5 minutes or shorter.' });
      return;
    }

    if (d.streamUrl && (!resolvedPosterUrl || !resolvedRuntimeMinutes || !resolvedResolution || !resolvedVideoCodec)) {
      const meta = await resolveStreamMetadata(d.streamUrl);
      if (!resolvedPosterUrl) resolvedPosterUrl = meta.thumbnailUrl;
      if (!resolvedRuntimeMinutes && meta.durationMinutes) resolvedRuntimeMinutes = meta.durationMinutes;
      if (!resolvedResolution && meta.resolution) resolvedResolution = meta.resolution;
      if (!resolvedVideoCodec && meta.videoCodec) resolvedVideoCodec = meta.videoCodec;
      if (meta.audioCodec) resolvedAudioCodec = meta.audioCodec;
    }

    if (d.mediaType === 'clip' && resolvedRuntimeMinutes && resolvedRuntimeMinutes > 5) {
      res.status(400).json({ error: 'Clips must be 5 minutes or shorter.' });
      return;
    }

    const item = await createMediaItemRecord({
      userId: req.dbUser!.id,
      mediaType: d.mediaType,
      title: d.title,
      overview: d.overview,
      releaseYear: d.releaseYear ?? null,
      runtimeMinutes: resolvedRuntimeMinutes,
      rating: d.rating ?? null,
      contentRating: d.contentRating ?? null,
      genres: cleanedGenres,
      language: d.language,
      posterUrl: resolvedPosterUrl,
      backdropUrl: d.backdropUrl ?? resolvedPosterUrl ?? null,
      resolution: resolvedResolution,
      videoCodec: resolvedVideoCodec,
      audioCodec: resolvedAudioCodec,
      containerFormat: d.containerFormat ?? null,
      storageKey: d.streamUrl ? `url:${d.streamUrl}` : null,
      isFeatured: d.isFeatured,
      isPublic: Boolean(d.isPublic),
      metadataSource: 'manual',
    });

    if (
      d.streamUrl &&
      (d.mediaType === 'series' ||
        ((d.mediaType === 'personal' ||
          d.mediaType === 'anime' ||
          d.mediaType === 'kids' ||
          d.mediaType === 'podcast') &&
          (d.seasonNumber || d.episodeNumber)))
    ) {
      await createSeasonAndEpisode({
        userId: req.dbUser!.id,
        isAdmin: req.dbUser!.role === 'admin',
        seriesId: item.id,
        seasonNumber: d.seasonNumber ?? 1,
        episodeNumber: d.episodeNumber ?? 1,
        episodeTitle: d.episodeTitle?.trim() || `${d.title} · Episode ${d.episodeNumber ?? 1}`,
        overview: d.overview,
        runtimeMinutes: resolvedRuntimeMinutes,
        resolution: resolvedResolution,
        stillUrl: resolvedPosterUrl,
        containerFormat: d.containerFormat ?? 'mp4',
        storageKey: `url:${d.streamUrl}`,
      });
    }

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
  if (d.genres !== undefined && d.genres.map((g) => g.trim()).filter(Boolean).length === 0) {
    res.status(400).json({ error: 'Please include at least one genre.' });
    return;
  }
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
      if (d.streamUrl && (!d.runtimeMinutes || !d.resolution)) {
        const meta = await resolveStreamMetadata(d.streamUrl);
        if (!d.runtimeMinutes && meta.durationMinutes) updates['runtimeMinutes'] = meta.durationMinutes;
        if (!d.resolution && meta.resolution) updates['resolution'] = meta.resolution;
        if (meta.videoCodec) updates['videoCodec'] = meta.videoCodec;
      }
    }
    if (d.posterUrl !== undefined && d.backdropUrl === undefined) {
      updates['backdropUrl'] = d.posterUrl;
    }
    const existing = await getOwnedMediaItem(req.dbUser!.id, itemId, req.dbUser!.role === 'admin');
    if (!existing) {
      res.status(404).json({ error: 'Media item not found.' });
      return;
    }

    const effectiveType = d.mediaType ?? existing.mediaType;
    const effectiveRuntime =
      d.runtimeMinutes !== undefined
        ? d.runtimeMinutes
        : (updates['runtimeMinutes'] as number | null | undefined) ?? existing.runtimeMinutes;
    if (effectiveType === 'clip' && effectiveRuntime && effectiveRuntime > 5) {
      res.status(400).json({ error: 'Clips must be 5 minutes or shorter.' });
      return;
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
    if (d.isPublic !== undefined) {
      await logAudit({
        actorUserId: req.dbUser!.id,
        action: 'media.visibility',
        targetType: 'media_item',
        targetId: updated.id,
        details: { title: updated.title, isPublic: updated.isPublic },
      });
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
  if (d.stillUrl && !isSafeMediaUrl(d.stillUrl)) {
    res.status(400).json({ error: 'Episode preview image URL must be valid.' });
    return;
  }
  try {
    let resolvedStillUrl = d.stillUrl ?? null;
    let resolvedRuntimeMinutes = d.runtimeMinutes ?? null;
    let resolvedResolution = d.resolution ?? null;
    if (d.streamUrl && (!resolvedStillUrl || !resolvedRuntimeMinutes || !resolvedResolution)) {
      const meta = await resolveStreamMetadata(d.streamUrl);
      if (!resolvedStillUrl) resolvedStillUrl = meta.thumbnailUrl;
      if (!resolvedRuntimeMinutes && meta.durationMinutes) resolvedRuntimeMinutes = meta.durationMinutes;
      if (!resolvedResolution && meta.resolution) resolvedResolution = meta.resolution;
    }
    const created = await createSeasonAndEpisode({
      userId: req.dbUser!.id,
      isAdmin: req.dbUser!.role === 'admin',
      seriesId,
      seasonNumber: d.seasonNumber,
      seasonTitle: d.seasonTitle,
      episodeNumber: d.episodeNumber,
      episodeTitle: d.episodeTitle,
      overview: d.overview,
      runtimeMinutes: resolvedRuntimeMinutes,
      resolution: resolvedResolution,
      stillUrl: resolvedStillUrl,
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

app.delete('/api/media/:id/episodes/:episodeId', requireAuth, async (req: AuthRequest, res: Response) => {
  const seriesId = req.params['id'] ?? '';
  const episodeId = req.params['episodeId'] ?? '';
  if (!z.string().uuid().safeParse(seriesId).success || !z.string().uuid().safeParse(episodeId).success) {
    res.status(400).json({ error: 'Invalid series or episode ID.' });
    return;
  }
  try {
    const deleted = await deleteEpisodeRecord(
      req.dbUser!.id,
      seriesId,
      episodeId,
      req.dbUser!.role === 'admin',
    );
    if (!deleted) {
      res.status(404).json({ error: 'Episode not found.' });
      return;
    }
    if (deleted.storageKey && deleted.storageKey.startsWith('local:')) {
      const filename = deleted.storageKey.slice('local:'.length);
      const safePath = resolveSafeUploadPath(UPLOAD_DIR, filename);
      if (safePath && fs.existsSync(safePath)) {
        fs.unlinkSync(safePath);
      }
    }
    res.json({ deleted: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete episode.' });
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

// Serve safely confined subtitle WebVTT files
app.get('/api/subtitles/:filename', (req: Request, res: Response) => {
  const filename = req.params['filename'] ?? '';
  const safePath = resolveSafeUploadPath(SUBTITLE_DIR, filename);
  if (!safePath || !fs.existsSync(safePath)) {
    res.status(404).json({ error: 'Subtitle track not found.' });
    return;
  }
  res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.sendFile(safePath);
});

// Add or replace a subtitle track (file upload .vtt/.srt OR external URL)
app.post(
  '/api/media/:id/subtitles',
  requireAuth,
  uploadLimiter,
  (req: AuthRequest, res: Response, next) => {
    if (req.is('multipart/form-data')) {
      uploadSubtitle.single('subtitle')(req, res, (err: unknown) => {
        if (err) {
          const message = err instanceof Error ? err.message : 'Invalid subtitle file.';
          res.status(400).json({ error: message });
          return;
        }
        next();
      });
      return;
    }
    next();
  },
  async (req: AuthRequest, res: Response) => {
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

      const body = req.body as Record<string, string | boolean | undefined>;
      const rawLang = String(body['language'] ?? '').trim().toLowerCase();
      if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,4})?$/.test(rawLang)) {
        res.status(400).json({ error: 'Choose a valid subtitle language (e.g., English, French, or Spanish).' });
        return;
      }

      const labelInput = String(body['label'] ?? '').trim().slice(0, 60);
      const label = labelInput || SUBTITLE_LANG_LABELS[rawLang] || rawLang.toUpperCase();
      const rawEpisodeId = body['episodeId'] ? String(body['episodeId']).trim() : null;
      if (rawEpisodeId && !z.string().uuid().safeParse(rawEpisodeId).success) {
        res.status(400).json({ error: 'Invalid episode ID.' });
        return;
      }
      if (rawEpisodeId) {
        const ownedEp = await getOwnedEpisode(req.dbUser!.id, rawEpisodeId, req.dbUser!.role === 'admin');
        if (!ownedEp || ownedEp.seriesId !== itemId) {
          res.status(404).json({ error: 'Episode not found for this series.' });
          return;
        }
      }
      const isDefault = body['isDefault'] === true || body['isDefault'] === 'true';

      let trackRef = '';
      let format = 'vtt';

      if (req.file) {
        const ext = path.extname(req.file.originalname).toLowerCase();
        const text = req.file.buffer.toString('utf8');
        if (!text.trim()) {
          res.status(400).json({ error: 'Uploaded subtitle file is empty.' });
          return;
        }
        const vttContent = srtToVtt(text);
        const filename = `${crypto.randomUUID()}.vtt`;
        const target = path.resolve(SUBTITLE_DIR, filename);
        if (!target.startsWith(SUBTITLE_DIR + path.sep)) {
          res.status(400).json({ error: 'Invalid subtitle destination.' });
          return;
        }
        fs.writeFileSync(target, vttContent, 'utf8');
        trackRef = `/api/subtitles/${filename}`;
        format = ext === '.srt' ? 'srt→vtt' : 'vtt';
      } else {
        const subtitleUrl = String(body['subtitleUrl'] ?? '').trim();
        if (!subtitleUrl || !isSafeMediaUrl(subtitleUrl)) {
          res.status(400).json({ error: 'Upload a .vtt / .srt subtitle file or enter a valid HTTPS subtitle URL.' });
          return;
        }
        trackRef = subtitleUrl;
        format = subtitleUrl.toLowerCase().includes('.srt') ? 'srt' : 'vtt';
      }

      const { track, previousRef } = await upsertSubtitleTrackRecord({
        mediaItemId: itemId,
        episodeId: rawEpisodeId,
        language: rawLang,
        label,
        format,
        trackRef,
        isDefault,
      });

      if (previousRef && previousRef !== trackRef) {
        removeLocalSubtitleFile(previousRef);
      }

      await logAudit({
        actorUserId: req.dbUser!.id,
        action: 'subtitle.upsert',
        targetType: 'media_item',
        targetId: itemId,
        details: { language: rawLang, label, format, episodeId: rawEpisodeId },
      });

      res.status(201).json({ track });
    } catch {
      res.status(500).json({ error: 'Failed to save subtitle track.' });
    }
  },
);

// Delete a subtitle track
app.delete('/api/media/:id/subtitles/:trackId', requireAuth, async (req: AuthRequest, res: Response) => {
  const itemId = req.params['id'] ?? '';
  const trackId = req.params['trackId'] ?? '';
  if (!z.string().uuid().safeParse(itemId).success || !z.string().uuid().safeParse(trackId).success) {
    res.status(400).json({ error: 'Invalid media or subtitle ID.' });
    return;
  }
  try {
    const owned = await getOwnedMediaItem(req.dbUser!.id, itemId, req.dbUser!.role === 'admin');
    if (!owned) {
      res.status(404).json({ error: 'Media item not found.' });
      return;
    }
    const deleted = await deleteSubtitleTrackRecord(itemId, trackId);
    if (!deleted) {
      res.status(404).json({ error: 'Subtitle track not found.' });
      return;
    }
    removeLocalSubtitleFile(deleted.trackRef);
    res.json({ deleted: true });
  } catch {
    res.status(500).json({ error: 'Failed to remove subtitle track.' });
  }
});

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
        body['mediaType'] === 'series' ||
        body['mediaType'] === 'anime' ||
        body['mediaType'] === 'kids' ||
        body['mediaType'] === 'podcast' ||
        body['mediaType'] === 'clip' ||
        body['mediaType'] === 'personal'
          ? body['mediaType']
          : 'movie';
      const overview = (body['overview'] || '').slice(0, 2000);
      const releaseYear = body['releaseYear'] ? Number.parseInt(body['releaseYear'], 10) : null;
      const clientRuntimeMinutes = body['runtimeMinutes'] ? Number.parseInt(body['runtimeMinutes'], 10) : null;
      const clientResolution = body['resolution']?.slice(0, 24) || null;
      const genres = body['genres']
        ? body['genres']
            .split(',')
            .map((g) => g.trim())
            .filter(Boolean)
            .slice(0, 10)
        : [];
      const attachToItemId = body['attachToItemId'];
      const attachToEpisodeId = body['attachToEpisodeId'];
      const parentSeriesId = body['parentSeriesId'];

      const isStandaloneCreate =
        !(parentSeriesId && z.string().uuid().safeParse(parentSeriesId).success) &&
        !(attachToEpisodeId && z.string().uuid().safeParse(attachToEpisodeId).success) &&
        !(attachToItemId && z.string().uuid().safeParse(attachToItemId).success);

      if (isStandaloneCreate && genres.length === 0) {
        if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        res.status(400).json({ error: 'Please select or enter at least one genre.' });
        return;
      }

      // Always probe uploaded video on the server so duration, resolution, and codecs are automatic
      const probed = await probeVideoMetadata(req.file.path);
      const runtimeMinutes =
        probed.durationMinutes ??
        (Number.isFinite(clientRuntimeMinutes) && clientRuntimeMinutes ? clientRuntimeMinutes : null);
      const resolution = probed.resolution ?? clientResolution;
      const videoCodec = probed.videoCodec;
      const audioCodec = probed.audioCodec;

      if (
        mediaType === 'clip' &&
        ((probed.durationSeconds !== null && probed.durationSeconds > 300) ||
          (runtimeMinutes !== null && runtimeMinutes > 5))
      ) {
        if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        res.status(400).json({ error: 'Clips must be 5 minutes (300 seconds) or shorter.' });
        return;
      }

      const isAudioFile = ALLOWED_AUDIO_EXTENSIONS.has(`.${ext}`);
      const customPosterUrl = body['posterUrl'] && isSafeMediaUrl(body['posterUrl']) ? body['posterUrl'] : null;
      let savedPoster = customPosterUrl ?? saveDataUrlPoster(body['thumbnailDataUrl']);
      if (!savedPoster && !isAudioFile) {
        savedPoster = await extractPosterFrame(req.file.path, probed.durationSeconds);
      }

      if (parentSeriesId && z.string().uuid().safeParse(parentSeriesId).success) {
        const seasonNumber = Math.max(1, Number.parseInt(body['seasonNumber'] || '1', 10) || 1);
        const episodeNumber = Math.max(1, Number.parseInt(body['episodeNumber'] || '1', 10) || 1);
        const created = await createSeasonAndEpisode({
          userId: req.dbUser!.id,
          isAdmin: req.dbUser!.role === 'admin',
          seriesId: parentSeriesId,
          seasonNumber,
          episodeNumber,
          episodeTitle: title,
          overview,
          runtimeMinutes,
          resolution,
          stillUrl: savedPoster,
          storageKey: `local:${req.file.filename}`,
          containerFormat: ext,
          fileSizeBytes: req.file.size,
        });
        if (!created) {
          res.status(404).json({ error: 'Parent TV Show or Personal series not found.' });
          return;
        }
        const job = await createUploadJobRecord({
          userId: req.dbUser!.id,
          mediaItemId: parentSeriesId,
          filename: req.file.originalname,
          containerFormat: ext,
          mimeType: req.file.mimetype || getMimeFromExt(req.file.filename),
          fileSizeBytes: req.file.size,
          bytesUploaded: req.file.size,
          status: 'ready',
        });
        await logAudit({
          actorUserId: req.dbUser!.id,
          action: 'upload.episode',
          targetType: 'media_item',
          targetId: parentSeriesId,
          details: { filename: req.file.originalname, seasonNumber, episodeNumber },
        });
        res.status(201).json({ episode: created.episode, job });
        return;
      }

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
            videoCodec: videoCodec ?? ownedEp.videoCodec,
            runtimeMinutes: runtimeMinutes ?? ownedEp.runtimeMinutes,
            stillUrl: customPosterUrl ?? ownedEp.stillUrl ?? savedPoster,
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
        if (
          ownedItem.mediaType === 'clip' &&
          ((probed.durationSeconds !== null && probed.durationSeconds > 300) ||
            (runtimeMinutes !== null && runtimeMinutes > 5))
        ) {
          if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
          res.status(400).json({ error: 'Clips must be 5 minutes (300 seconds) or shorter.' });
          return;
        }
        const [updated] = await db
          .update(mediaItems)
          .set({
            storageKey: `local:${req.file.filename}`,
            containerFormat: ext,
            fileSizeBytes: req.file.size,
            resolution: resolution ?? ownedItem.resolution,
            videoCodec: videoCodec ?? ownedItem.videoCodec,
            audioCodec: audioCodec ?? ownedItem.audioCodec,
            runtimeMinutes: runtimeMinutes ?? ownedItem.runtimeMinutes,
            posterUrl: customPosterUrl ?? ownedItem.posterUrl ?? savedPoster,
            backdropUrl: customPosterUrl ?? ownedItem.backdropUrl ?? savedPoster,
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

      const rawRating = body['rating']?.trim() || null;
      const safeRating = rawRating && /^\d{1,2}(?:\.\d)?$/.test(rawRating) ? rawRating : null;

      const item = await createMediaItemRecord({
        userId: req.dbUser!.id,
        mediaType,
        title,
        overview,
        releaseYear: Number.isFinite(releaseYear) ? releaseYear : null,
        runtimeMinutes,
        rating: safeRating,
        genres,
        posterUrl: savedPoster,
        backdropUrl: savedPoster,
        resolution,
        videoCodec,
        audioCodec,
        containerFormat: ext,
        fileSizeBytes: req.file.size,
        storageKey: `local:${req.file.filename}`,
        isPublic: body['isPublic'] === 'true',
        metadataSource: 'upload',
      });

      const initialSeason = body['seasonNumber'] ? Math.max(1, Number.parseInt(body['seasonNumber'], 10) || 1) : null;
      const initialEp = body['episodeNumber'] ? Math.max(1, Number.parseInt(body['episodeNumber'], 10) || 1) : null;
      if (
        mediaType === 'series' ||
        ((mediaType === 'personal' ||
          mediaType === 'anime' ||
          mediaType === 'kids' ||
          mediaType === 'podcast') &&
          (initialSeason || initialEp))
      ) {
        const sNum = initialSeason ?? 1;
        const eNum = initialEp ?? 1;
        const epTitle = (body['episodeTitle'] || '').trim() || `${title} · Episode ${eNum}`;
        await createSeasonAndEpisode({
          userId: req.dbUser!.id,
          isAdmin: req.dbUser!.role === 'admin',
          seriesId: item.id,
          seasonNumber: sNum,
          episodeNumber: eNum,
          episodeTitle: epTitle,
          overview,
          runtimeMinutes,
          resolution,
          stillUrl: savedPoster,
          storageKey: `local:${req.file.filename}`,
          containerFormat: ext,
          fileSizeBytes: req.file.size,
        });
      }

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
    const accessible = await getAccessibleMediaItem(req.dbUser!.id, itemId, req.dbUser!.role === 'admin');
    if (!accessible) {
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
    const isAdmin = req.dbUser!.role === 'admin';
    if (parsed.data.episodeId) {
      const ep = await getAccessibleEpisode(req.dbUser!.id, parsed.data.episodeId, isAdmin);
      if (!ep) {
        res.status(404).json({ error: 'Episode not found.' });
        return;
      }
    } else if (parsed.data.mediaItemId) {
      const item = await getAccessibleMediaItem(req.dbUser!.id, parsed.data.mediaItemId, isAdmin);
      if (!item) {
        res.status(404).json({ error: 'Media item not found.' });
        return;
      }
    }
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
    const accessible = await getAccessibleMediaItem(req.dbUser!.id, mediaItemId, req.dbUser!.role === 'admin');
    if (!accessible) {
      res.status(404).json({ error: 'Media item not found.' });
      return;
    }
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
      const ep = await getAccessibleEpisode(req.dbUser!.id, episodeId, isAdmin);
      if (!ep) {
        res.status(404).json({ error: 'Episode not found.' });
        return;
      }
      storageKey = ep.storageKey;
      resourceType = 'episode';
      resourceId = ep.id;
    } else {
      const item = await getAccessibleMediaItem(req.dbUser!.id, itemId, isAdmin);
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

    if (storageKey.startsWith('asset:')) {
      const assetPath = storageKey.slice('asset:'.length);
      if (!isSafeMediaUrl(assetPath)) {
        res.status(400).json({ error: 'Stored clip path is invalid.' });
        return;
      }
      await logStreamSession({
        userId: req.dbUser!.id,
        mediaItemId: itemId,
        episodeId,
        serverId,
        deviceLabel: String(req.headers['user-agent'] || 'Web Browser').slice(0, 80),
        playbackMode: 'direct',
      });
      res.json({
        mode: 'direct',
        streamUrl: assetPath,
        originalUrl: assetPath,
        provider: 'direct',
        providerLabel: 'Clips',
      });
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

      if (
        parsed.provider === 'kdrive' &&
        parsed.needsServerResolve &&
        parsed.kdriveDriveId &&
        parsed.kdriveShareToken
      ) {
        const kdriveResult = await resolveKdriveDirectUrl(
          parsed.kdriveDriveId,
          parsed.kdriveShareToken,
          parsed.fileId,
        );
        if ('error' in kdriveResult) {
          res.status(400).json({ error: kdriveResult.error });
          return;
        }
        resolvedUrl = kdriveResult.url;
        resolvedMode = 'direct';
        hint = 'Streaming directly from Infomaniak kDrive with seeking and resume support.';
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

// YouTube Data API v3 configuration status (boolean only — never exposes key)
app.get('/api/youtube/status', requireAuth, (_req: AuthRequest, res: Response) => {
  res.json({
    configured: isYouTubeApiConfigured(),
    syncIntervalHours: YOUTUBE_SYNC_INTERVAL_MS / (60 * 60 * 1000),
  });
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

  let normalizedBaseUrl =
    parsed.data.serverType === 'local_upload' ? 'https://local-vault.invalid' : parsed.data.baseUrl;
  let storedCreds: Record<string, string | undefined> | undefined = parsed.data.credentials as
    | Record<string, string | undefined>
    | undefined;

  if (parsed.data.serverType === 'youtube') {
    const channelRef = parseYouTubeChannelInput(parsed.data.baseUrl);
    if (!channelRef) {
      res.status(400).json({
        error: 'Enter a valid YouTube channel URL (e.g. https://www.youtube.com/@GameRaxOfficial) or @handle.',
      });
      return;
    }
    normalizedBaseUrl = channelRef.canonicalUrl;
    const prefs = parseYouTubeSyncPrefs({
      defaultMediaType: parsed.data.credentials?.defaultMediaType,
      autoShortsAsClips: parsed.data.credentials?.autoShortsAsClips,
      makePublic: parsed.data.credentials?.makePublic,
    });
    // Never accept or store a client-supplied YouTube API key; it is read exclusively from process.env.
    storedCreds = {
      defaultMediaType: prefs.defaultMediaType,
      autoShortsAsClips: prefs.autoShortsAsClips ? 'true' : 'false',
      makePublic: prefs.makePublic ? 'true' : 'false',
    };
  }

  try {
    let encPayload: { ciphertext: string; iv: string; authTag: string } | null = null;
    if (storedCreds && Object.values(storedCreds).some(Boolean)) {
      encPayload = encryptCredentials(storedCreds);
    }

    const server = await createMediaServerRecord({
      userId: req.dbUser!.id,
      name: parsed.data.name,
      serverType: parsed.data.serverType,
      baseUrl: normalizedBaseUrl,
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
    if (server.serverType !== 'youtube' && server.encryptedCredentials && server.authIv && server.authTag) {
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

    if (server.serverType === 'youtube') {
      const summary = await runYouTubeServerSync(server, {
        maxPages: 100,
        stopAfterConsecutiveExisting: 0,
      });
      if (summary.error && summary.importedCount === 0) {
        res.status(400).json({ error: summary.error });
        return;
      }
      await logAudit({
        actorUserId: req.dbUser!.id,
        action: 'server.sync',
        targetType: 'media_server',
        targetId: server.id,
        details: {
          serverType: 'youtube',
          importedCount: summary.importedCount,
          skippedExisting: summary.skippedExisting,
          skippedUnavailable: summary.skippedUnavailable,
          hasMore: Boolean(summary.hasMore),
        },
      });
      res.json(summary);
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

    const existingExternalIds = await getExistingExternalIdsForServer(server.userId, server.id);
    let importedCount = 0;
    for (const discovered of syncResult.items) {
      if (discovered.externalId && existingExternalIds.has(discovered.externalId)) continue;
      await createMediaItemRecord({
        userId: server.userId,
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
      if (discovered.externalId) existingExternalIds.add(discovered.externalId);
      importedCount += 1;
    }

    const totalCount = await countMediaItemsForServer(server.id);
    await updateServerStatus(server.id, 'connected', null, totalCount);
    await logAudit({
      actorUserId: req.dbUser!.id,
      action: 'server.sync',
      targetType: 'media_server',
      targetId: server.id,
      details: { importedCount },
    });
    res.json({ importedCount, totalCount });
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
  const server = http.createServer(app);
  const dmWss = new WebSocketServer({ noServer: true });

  dmWss.on('connection', (ws) => {
    let authedUserId: string | null = null;
    const authTimeout = setTimeout(() => {
      if (!authedUserId && ws.readyState === ws.OPEN) {
        ws.close(4001, 'Authentication timeout');
      }
    }, 6000);

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as { type?: string; token?: string };
        if (msg.type === 'auth' && typeof msg.token === 'string' && msg.token.trim()) {
          const decoded = await adminAuth.verifyIdToken(msg.token.trim());
          const dbUser = await getOrCreateUser({
            uid: decoded.uid,
            email: decoded.email ?? `${decoded.uid}@mogu.local`,
            displayName: decoded.name || (decoded.email ? decoded.email.split('@')[0] : 'MOGU User'),
            avatarUrl: decoded.picture ?? null,
          });
          authedUserId = dbUser.id;
          clearTimeout(authTimeout);
          let set = wsClientsByUserId.get(dbUser.id);
          if (!set) {
            set = new Set();
            wsClientsByUserId.set(dbUser.id, set);
          }
          set.add(ws);
          if (ws.readyState === ws.OPEN) {
            ws.send(JSON.stringify({ type: 'auth:ok', userId: dbUser.id }));
          }
        }
      } catch {
        if (ws.readyState === ws.OPEN) {
          ws.close(4003, 'Invalid authentication token');
        }
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (authedUserId) {
        const set = wsClientsByUserId.get(authedUserId);
        if (set) {
          set.delete(ws);
          if (set.size === 0) {
            wsClientsByUserId.delete(authedUserId);
          }
        }
      }
    });
  });

  server.on('upgrade', (request, socket, head) => {
    try {
      const host = request.headers.host ?? 'localhost:3000';
      const parsedUrl = new URL(request.url ?? '/', `http://${host}`);
      if (parsedUrl.pathname === '/ws/messages') {
        dmWss.handleUpgrade(request, socket, head, (ws) => {
          dmWss.emit('connection', ws, request);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: { server },
        allowedHosts: true,
        hmr: false,
        ws: { server },
      },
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

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`MOGU server listening on http://0.0.0.0:${PORT}`);
    if (isYouTubeApiConfigured()) {
      setTimeout(() => {
        void runScheduledYouTubeSync();
      }, 30_000).unref();
      setInterval(() => {
        void runScheduledYouTubeSync();
      }, YOUTUBE_SYNC_INTERVAL_MS).unref();
    }
  });
}

start().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});

// Keep references used for clean ESM typing
export { uploadJobs };
