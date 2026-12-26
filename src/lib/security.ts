import crypto from 'node:crypto';
import path from 'node:path';
import type { ServerType } from '../db/schema.ts';

// Process-level fallback ensures no hardcoded secret exists in source code.
// Set VAULT_ENCRYPTION_KEY and STREAM_SIGNING_SECRET in Settings -> Secrets
// so encrypted server credentials remain decryptable across server restarts.
const FALLBACK_VAULT_KEY = crypto.randomBytes(32);
const FALLBACK_STREAM_SECRET = crypto.randomBytes(32).toString('hex');

function getVaultKey(): Buffer {
  const envKey = process.env['VAULT_ENCRYPTION_KEY'];
  if (envKey && envKey.trim().length > 0) {
    return crypto.createHash('sha256').update(envKey.trim()).digest();
  }
  return FALLBACK_VAULT_KEY;
}

function getStreamSecret(): string {
  const envSecret = process.env['STREAM_SIGNING_SECRET'];
  if (envSecret && envSecret.trim().length > 0) {
    return envSecret.trim();
  }
  return FALLBACK_STREAM_SECRET;
}

export interface EncryptedPayload {
  ciphertext: string;
  iv: string;
  authTag: string;
}

export function encryptCredentials(payload: Record<string, string | undefined>): EncryptedPayload {
  const key = getVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
  };
}

export function decryptCredentials(payload: EncryptedPayload): Record<string, string> {
  const key = getVaultKey();
  const iv = Buffer.from(payload.iv, 'base64');
  const authTag = Buffer.from(payload.authTag, 'base64');
  const ciphertext = Buffer.from(payload.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(decrypted.toString('utf8')) as Record<string, string>;
}

export interface StreamTokenClaims {
  userId: string;
  resourceType: 'item' | 'episode';
  resourceId: string;
  exp: number;
}

export function signStreamToken(
  userId: string,
  resourceType: 'item' | 'episode',
  resourceId: string,
  ttlSeconds = 7200,
): string {
  const claims: StreamTokenClaims = {
    userId,
    resourceType,
    resourceId,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const data = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getStreamSecret())
    .update(data)
    .digest('base64url');
  return `${data}.${sig}`;
}

export function verifyStreamToken(token: string): StreamTokenClaims | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, providedSig] = parts;
  if (!data || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getStreamSecret())
    .update(data)
    .digest('base64url');

  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const claims = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as StreamTokenClaims;
    if (!claims.exp || claims.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}

export function sanitizeBaseUrl(rawUrl: string, serverType: ServerType): { valid: true; url: URL } | { valid: false; error: string } {
  if (serverType === 'local_upload') {
    return { valid: true, url: new URL('https://local-vault.invalid') };
  }
  if (serverType === 'youtube') {
    const trimmed = rawUrl.trim();
    if (/^@[A-Za-z0-9._-]{3,50}$/.test(trimmed)) {
      return { valid: true, url: new URL(`https://www.youtube.com/${trimmed}`) };
    }
    if (/^UC[A-Za-z0-9_-]{20,26}$/.test(trimmed)) {
      return { valid: true, url: new URL(`https://www.youtube.com/channel/${trimmed}`) };
    }
    let ytParsed: URL;
    try {
      ytParsed = new URL(trimmed);
    } catch {
      return {
        valid: false,
        error: 'Enter a valid YouTube channel URL (e.g. https://www.youtube.com/@GameRaxOfficial) or handle.',
      };
    }
    const ytHost = ytParsed.hostname.toLowerCase();
    if (
      ytParsed.protocol !== 'https:' ||
      (ytHost !== 'youtube.com' && ytHost !== 'www.youtube.com' && ytHost !== 'm.youtube.com')
    ) {
      return {
        valid: false,
        error: 'Only https://www.youtube.com/ channel URLs or @handles are allowed.',
      };
    }
    return { valid: true, url: ytParsed };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, error: 'Please enter a valid server URL starting with https:// or http://.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, error: 'Only HTTP and HTTPS server endpoints are allowed.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return {
      valid: false,
      error:
        'Local loopback addresses cannot be reached from the cloud server. Expose your NAS via HTTPS tunnel (Cloudflare Tunnel, Tailscale Funnel, or reverse proxy).',
    };
  }

  // Block private IPv4 and link-local / cloud metadata ranges
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    const isPrivate =
      a === 127 ||
      a === 10 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168);
    if (isPrivate) {
      return {
        valid: false,
        error:
          'Private network IP addresses cannot be reached directly from the cloud host. Use a secure HTTPS tunnel domain instead.',
      };
    }
  }

  return { valid: true, url: parsed };
}

export function isSafeMediaUrl(rawUrl?: string | null): boolean {
  if (!rawUrl) return false;
  if (rawUrl.startsWith('/')) return !rawUrl.startsWith('//');
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function resolveSafeUploadPath(uploadDir: string, storageKey: string): string | null {
  const base = path.basename(storageKey);
  if (!base || base !== storageKey || base.includes('..')) return null;
  const resolvedBase = path.resolve(uploadDir);
  const resolved = path.resolve(resolvedBase, base);
  if (!resolved.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  return resolved;
}

export const ALLOWED_AUDIO_EXTENSIONS = new Set(['.mp3', '.m4a', '.aac', '.ogg', '.wav', '.opus']);
export const ALLOWED_VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.webm',
  '.mov',
  '.mkv',
  '.m3u8',
  '.mpd',
  '.mp3',
  '.m4a',
  '.aac',
  '.ogg',
  '.wav',
  '.opus',
]);
export const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-matroska',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/opus',
  'audio/webm',
  'application/octet-stream',
  'application/vnd.apple.mpegurl',
  'application/x-mpegURL',
  'application/dash+xml',
]);
export const ALLOWED_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
export const ALLOWED_SUBTITLE_EXTENSIONS = new Set(['.vtt', '.srt']);
