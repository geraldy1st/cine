import type { MediaType } from '../db/schema.ts';

const YOUTUBE_API_BASE = 'https://www.googleapis.com/youtube/v3';
const REQUEST_TIMEOUT_MS = 10_000;

export interface YouTubeChannelSyncPrefs {
  defaultMediaType: MediaType;
  autoShortsAsClips: boolean;
  makePublic: boolean;
}

export interface ParsedYouTubeChannelRef {
  kind: 'handle' | 'id' | 'username' | 'custom';
  value: string;
  canonicalUrl: string;
}

export interface YouTubeChannelInfo {
  channelId: string;
  title: string;
  uploadsPlaylistId: string;
  videoCount: number | null;
  thumbnailUrl: string | null;
  canonicalUrl: string;
}

export interface SyncedYouTubeVideo {
  videoId: string;
  externalId: string;
  mediaType: MediaType;
  title: string;
  overview: string;
  releaseYear: number | null;
  runtimeMinutes: number | null;
  genres: string[];
  posterUrl: string | null;
  backdropUrl: string | null;
  resolution: string | null;
  storageKey: string;
  publishedAt: string | null;
}

export interface YouTubeSyncResult {
  channel: YouTubeChannelInfo | null;
  videos: SyncedYouTubeVideo[];
  skippedExisting: number;
  skippedUnavailable: number;
  hasMore?: boolean;
  error?: string;
}

export const DEFAULT_YOUTUBE_SYNC_PREFS: YouTubeChannelSyncPrefs = {
  defaultMediaType: 'movie',
  autoShortsAsClips: true,
  makePublic: false,
};

export function getYouTubeApiKey(): string | null {
  const key = process.env['YOUTUBE_API_KEY'];
  if (!key) return null;
  const trimmed = key.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function isYouTubeApiConfigured(): boolean {
  return Boolean(getYouTubeApiKey());
}

export function parseYouTubeSyncPrefs(raw?: Record<string, string | undefined> | null): YouTubeChannelSyncPrefs {
  const allowedTypes: MediaType[] = ['movie', 'series', 'anime', 'kids', 'podcast', 'clip', 'personal'];
  const requestedType = raw?.['defaultMediaType'] as MediaType | undefined;
  return {
    defaultMediaType: requestedType && allowedTypes.includes(requestedType) ? requestedType : 'movie',
    autoShortsAsClips: raw?.['autoShortsAsClips'] !== 'false',
    makePublic: raw?.['makePublic'] === 'true',
  };
}

export function parseYouTubeChannelInput(rawInput: string): ParsedYouTubeChannelRef | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (/^@[A-Za-z0-9._-]{3,50}$/.test(trimmed)) {
    const handle = trimmed.slice(1);
    return {
      kind: 'handle',
      value: handle,
      canonicalUrl: `https://www.youtube.com/@${handle}`,
    };
  }

  if (/^UC[A-Za-z0-9_-]{20,26}$/.test(trimmed)) {
    return {
      kind: 'id',
      value: trimmed,
      canonicalUrl: `https://www.youtube.com/channel/${trimmed}`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (
    parsed.protocol !== 'https:' ||
    (host !== 'youtube.com' && host !== 'www.youtube.com' && host !== 'm.youtube.com')
  ) {
    return null;
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  const first = segments[0];
  const second = segments[1];

  if (first && first.startsWith('@') && /^@[A-Za-z0-9._-]{3,50}$/.test(first)) {
    const handle = first.slice(1);
    return {
      kind: 'handle',
      value: handle,
      canonicalUrl: `https://www.youtube.com/@${handle}`,
    };
  }

  if (first === 'channel' && second && /^UC[A-Za-z0-9_-]{20,26}$/.test(second)) {
    return {
      kind: 'id',
      value: second,
      canonicalUrl: `https://www.youtube.com/channel/${second}`,
    };
  }

  if (first === 'user' && second && /^[A-Za-z0-9._-]{2,50}$/.test(second)) {
    return {
      kind: 'username',
      value: second,
      canonicalUrl: `https://www.youtube.com/user/${second}`,
    };
  }

  if (first === 'c' && second && /^[A-Za-z0-9._-]{2,50}$/.test(second)) {
    return {
      kind: 'custom',
      value: second,
      canonicalUrl: `https://www.youtube.com/c/${second}`,
    };
  }

  return null;
}

async function fetchYouTubeJson<T>(endpoint: string, params: Record<string, string>): Promise<{
  ok: true;
  data: T;
} | {
  ok: false;
  error: string;
  status: number;
}> {
  const apiKey = getYouTubeApiKey();
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error: 'YouTube Data API v3 is not configured on the server yet. Add YOUTUBE_API_KEY in Settings -> Secrets.',
    };
  }

  const url = new URL(`${YOUTUBE_API_BASE}/${endpoint}`);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  url.searchParams.set('key', apiKey);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as {
        error?: { message?: string; errors?: Array<{ reason?: string }> };
      };
      const reason = errBody.error?.errors?.[0]?.reason;
      if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') {
        return { ok: false, status: res.status, error: 'YouTube Data API daily quota exceeded. Try again after quota reset.' };
      }
      if (reason === 'keyInvalid' || reason === 'accessNotConfigured') {
        return {
          ok: false,
          status: res.status,
          error: 'Invalid or disabled YouTube Data API v3 key. Enable YouTube Data API v3 in Google Cloud and verify YOUTUBE_API_KEY.',
        };
      }
      return {
        ok: false,
        status: res.status,
        error: `YouTube API request failed (HTTP ${res.status}).`,
      };
    }

    const data = (await res.json()) as T;
    return { ok: true, data };
  } catch (err) {
    const msg =
      err instanceof Error && err.name === 'AbortError'
        ? 'YouTube API request timed out. Please try again.'
        : 'Unable to reach YouTube Data API v3 right now.';
    return { ok: false, status: 502, error: msg };
  } finally {
    clearTimeout(timeout);
  }
}

interface YouTubeThumbnailMap {
  maxres?: { url?: string };
  standard?: { url?: string };
  high?: { url?: string };
  medium?: { url?: string };
  default?: { url?: string };
}

function pickBestThumbnail(thumbs?: YouTubeThumbnailMap): { url: string | null; resolution: string | null } {
  const candidates: Array<{ url?: string; res: string }> = [
    { url: thumbs?.maxres?.url, res: '1080p' },
    { url: thumbs?.standard?.url, res: '720p' },
    { url: thumbs?.high?.url, res: '480p' },
    { url: thumbs?.medium?.url, res: '360p' },
    { url: thumbs?.default?.url, res: '240p' },
  ];
  for (const c of candidates) {
    if (c.url && /^https:\/\//i.test(c.url)) {
      return { url: c.url, resolution: c.res };
    }
  }
  return { url: null, resolution: null };
}

function parseIsoDurationSeconds(raw?: string | null): number {
  if (!raw) return 0;
  const match = raw.trim().match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return 0;
  const days = Number.parseInt(match[1] ?? '0', 10) || 0;
  const hours = Number.parseInt(match[2] ?? '0', 10) || 0;
  const mins = Number.parseInt(match[3] ?? '0', 10) || 0;
  const secs = Number.parseInt(match[4] ?? '0', 10) || 0;
  return days * 86400 + hours * 3600 + mins * 60 + secs;
}

const YOUTUBE_CATEGORY_MAP: Record<string, string> = {
  '1': 'Drama',
  '2': 'Action',
  '10': 'Music',
  '15': 'Personal',
  '17': 'Documentary',
  '19': 'Adventure',
  '20': 'Gaming',
  '22': 'Personal',
  '23': 'Comedy',
  '24': 'Entertainment',
  '25': 'Documentary',
  '26': 'Personal',
  '27': 'Documentary',
  '28': 'Sci-Fi',
};

function buildGenres(categoryId?: string, title?: string, description?: string): string[] {
  const genres: string[] = [];
  const primary = categoryId ? YOUTUBE_CATEGORY_MAP[categoryId] : undefined;
  if (primary) genres.push(primary);
  const combined = `${title ?? ''} ${description ?? ''}`.toLowerCase();
  if (/\bgam(ing|eplay|er|es)\b|\bwalkthrough\b|\bplaythrough\b|\btrailer\b/.test(combined) && !genres.includes('Gaming')) {
    genres.push('Gaming');
  }
  if (/\banime\b|\bmanga\b/.test(combined) && !genres.includes('Anime')) {
    genres.push('Anime');
  }
  if (/\bpodcast\b|\bepisode\b/.test(combined) && !genres.includes('Podcast')) {
    genres.push('Podcast');
  }
  if (genres.length === 0) genres.push('YouTube');
  return genres.slice(0, 4);
}

interface ChannelsListResponse {
  items?: Array<{
    id?: string;
    snippet?: {
      title?: string;
      customUrl?: string;
      thumbnails?: YouTubeThumbnailMap;
    };
    contentDetails?: {
      relatedPlaylists?: {
        uploads?: string;
      };
    };
    statistics?: {
      videoCount?: string;
    };
  }>;
}

export async function resolveYouTubeChannel(rawInput: string): Promise<{
  ok: true;
  channel: YouTubeChannelInfo;
} | {
  ok: false;
  error: string;
}> {
  const ref = parseYouTubeChannelInput(rawInput);
  if (!ref) {
    return {
      ok: false,
      error: 'Enter a valid YouTube channel URL (e.g. https://www.youtube.com/@GameRaxOfficial) or @handle.',
    };
  }

  let params: Record<string, string> | null = null;
  if (ref.kind === 'handle') {
    params = { part: 'snippet,contentDetails,statistics', forHandle: `@${ref.value}` };
  } else if (ref.kind === 'id') {
    params = { part: 'snippet,contentDetails,statistics', id: ref.value };
  } else if (ref.kind === 'username') {
    params = { part: 'snippet,contentDetails,statistics', forUsername: ref.value };
  }

  let foundItem: NonNullable<ChannelsListResponse['items']>[number] | undefined;

  if (params) {
    const res = await fetchYouTubeJson<ChannelsListResponse>('channels', params);
    if (!res.ok) return { ok: false, error: res.error };
    foundItem = res.data.items?.[0];
  }

  // Fallback for legacy /c/ custom URLs using search API
  if (!foundItem && ref.kind === 'custom') {
    const searchRes = await fetchYouTubeJson<{ items?: Array<{ id?: { channelId?: string } }> }>('search', {
      part: 'snippet',
      type: 'channel',
      q: ref.value,
      maxResults: '1',
    });
    if (!searchRes.ok) return { ok: false, error: searchRes.error };
    const matchedId = searchRes.data.items?.[0]?.id?.channelId;
    if (matchedId) {
      const chRes = await fetchYouTubeJson<ChannelsListResponse>('channels', {
        part: 'snippet,contentDetails,statistics',
        id: matchedId,
      });
      if (!chRes.ok) return { ok: false, error: chRes.error };
      foundItem = chRes.data.items?.[0];
    }
  }

  const channelId = foundItem?.id;
  const uploadsPlaylistId = foundItem?.contentDetails?.relatedPlaylists?.uploads;
  if (!channelId || !uploadsPlaylistId) {
    return {
      ok: false,
      error: 'Could not find a public YouTube channel for that URL or handle.',
    };
  }

  const parsedCount = foundItem?.statistics?.videoCount
    ? Number.parseInt(foundItem.statistics.videoCount, 10)
    : NaN;

  return {
    ok: true,
    channel: {
      channelId,
      title: foundItem?.snippet?.title?.trim() || ref.value,
      uploadsPlaylistId,
      videoCount: Number.isFinite(parsedCount) ? parsedCount : null,
      thumbnailUrl: pickBestThumbnail(foundItem?.snippet?.thumbnails).url,
      canonicalUrl: ref.canonicalUrl,
    },
  };
}

export async function testYouTubeChannelConnection(rawInput: string): Promise<{
  connected: boolean;
  statusText: string;
  serverName?: string;
  error?: string;
}> {
  if (!isYouTubeApiConfigured()) {
    return {
      connected: false,
      statusText: 'API Key Missing',
      error: 'Add YOUTUBE_API_KEY in Settings -> Secrets to connect and sync YouTube channels.',
    };
  }
  const resolved = await resolveYouTubeChannel(rawInput);
  if (!resolved.ok) {
    return {
      connected: false,
      statusText: 'Channel Lookup Failed',
      error: resolved.error,
    };
  }
  const countLabel =
    resolved.channel.videoCount !== null
      ? ` (${resolved.channel.videoCount.toLocaleString()} public videos)`
      : '';
  return {
    connected: true,
    statusText: `Connected to ${resolved.channel.title}${countLabel}`,
    serverName: resolved.channel.title,
  };
}

interface PlaylistItemsResponse {
  nextPageToken?: string;
  items?: Array<{
    contentDetails?: {
      videoId?: string;
      videoPublishedAt?: string;
    };
    snippet?: {
      title?: string;
      description?: string;
      publishedAt?: string;
      thumbnails?: YouTubeThumbnailMap;
    };
  }>;
}

interface VideosListResponse {
  items?: Array<{
    id?: string;
    snippet?: {
      title?: string;
      description?: string;
      publishedAt?: string;
      categoryId?: string;
      thumbnails?: YouTubeThumbnailMap;
    };
    contentDetails?: {
      duration?: string;
    };
    status?: {
      embeddable?: boolean;
      privacyStatus?: string;
    };
  }>;
}

export async function syncYouTubeChannelVideos(
  rawInput: string,
  options: {
    existingExternalIds: Set<string>;
    prefs: YouTubeChannelSyncPrefs;
    maxPages?: number;
    stopAfterConsecutiveExisting?: number;
  },
): Promise<YouTubeSyncResult> {
  const resolved = await resolveYouTubeChannel(rawInput);
  if (!resolved.ok) {
    return {
      channel: null,
      videos: [],
      skippedExisting: 0,
      skippedUnavailable: 0,
      error: resolved.error,
    };
  }

  const maxPages = Math.min(Math.max(options.maxPages ?? 100, 1), 100);
  const stopAfterExisting = options.stopAfterConsecutiveExisting ?? 0;

  const candidateIds: string[] = [];
  const seenIds = new Set<string>();
  let skippedExisting = 0;
  let consecutiveExisting = 0;
  let pageToken: string | undefined;
  let hasMore = false;

  for (let page = 0; page < maxPages; page++) {
    const params: Record<string, string> = {
      part: 'snippet,contentDetails',
      playlistId: resolved.channel.uploadsPlaylistId,
      maxResults: '50',
    };
    if (pageToken) params['pageToken'] = pageToken;

    const listRes = await fetchYouTubeJson<PlaylistItemsResponse>('playlistItems', params);
    if (!listRes.ok) {
      return {
        channel: resolved.channel,
        videos: [],
        skippedExisting,
        skippedUnavailable: 0,
        error: listRes.error,
      };
    }

    const items = listRes.data.items ?? [];
    if (items.length === 0) break;

    let hitStopThreshold = false;
    for (const entry of items) {
      const videoId = entry.contentDetails?.videoId?.trim();
      if (!videoId || !/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) continue;
      if (seenIds.has(videoId)) continue;
      seenIds.add(videoId);

      const extId = `youtube:${videoId}`;
      if (options.existingExternalIds.has(extId)) {
        skippedExisting += 1;
        consecutiveExisting += 1;
        if (stopAfterExisting > 0 && consecutiveExisting >= stopAfterExisting) {
          hitStopThreshold = true;
          break;
        }
        continue;
      }

      consecutiveExisting = 0;
      candidateIds.push(videoId);
    }

    if (hitStopThreshold || !listRes.data.nextPageToken) {
      hasMore = false;
      break;
    }
    pageToken = listRes.data.nextPageToken;
    if (page === maxPages - 1) {
      hasMore = true;
    }
  }

  if (candidateIds.length === 0) {
    return {
      channel: resolved.channel,
      videos: [],
      skippedExisting,
      skippedUnavailable: 0,
      hasMore,
    };
  }

  // Reverse so oldest uploads are fetched and inserted first (from the very first video)
  candidateIds.reverse();

  const syncedVideos: SyncedYouTubeVideo[] = [];
  let skippedUnavailable = 0;

  for (let i = 0; i < candidateIds.length; i += 50) {
    const chunk = candidateIds.slice(i, i + 50);
    const detailsRes = await fetchYouTubeJson<VideosListResponse>('videos', {
      part: 'snippet,contentDetails,status',
      id: chunk.join(','),
      maxResults: '50',
    });
    if (!detailsRes.ok) {
      return {
        channel: resolved.channel,
        videos: syncedVideos,
        skippedExisting,
        skippedUnavailable,
        error: detailsRes.error,
      };
    }

    const foundSet = new Set<string>();
    for (const v of detailsRes.data.items ?? []) {
      const videoId = v.id?.trim();
      if (!videoId || !/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) continue;
      foundSet.add(videoId);

      if (v.status?.privacyStatus && v.status.privacyStatus !== 'public') {
        skippedUnavailable += 1;
        continue;
      }
      if (v.status?.embeddable === false) {
        skippedUnavailable += 1;
        continue;
      }

      const title = v.snippet?.title?.trim();
      if (!title || title === 'Deleted video' || title === 'Private video') {
        skippedUnavailable += 1;
        continue;
      }

      const description = (v.snippet?.description ?? '').replace(/\r\n/g, '\n').trim().slice(0, 1500);
      const durationSec = parseIsoDurationSeconds(v.contentDetails?.duration);
      const runtimeMinutes = durationSec > 0 ? Math.max(1, Math.round(durationSec / 60)) : null;

      let releaseYear: number | null = null;
      const publishedAt = v.snippet?.publishedAt;
      if (publishedAt) {
        const yearMatch = publishedAt.match(/^(\d{4})/);
        if (yearMatch?.[1]) {
          const y = Number.parseInt(yearMatch[1], 10);
          if (y >= 2005 && y <= 2100) releaseYear = y;
        }
      }

      const looksLikeShort =
        (durationSec > 0 && durationSec <= 60) || /#shorts\b/i.test(`${title} ${description}`);
      const mediaType: MediaType =
        options.prefs.autoShortsAsClips && looksLikeShort ? 'clip' : options.prefs.defaultMediaType;

      const thumb = pickBestThumbnail(v.snippet?.thumbnails);

      syncedVideos.push({
        videoId,
        externalId: `youtube:${videoId}`,
        mediaType,
        title: title.slice(0, 200),
        overview: description || `Published by ${resolved.channel.title} on YouTube.`,
        releaseYear,
        runtimeMinutes,
        genres: buildGenres(v.snippet?.categoryId, title, description),
        posterUrl: thumb.url,
        backdropUrl: thumb.url,
        resolution: thumb.resolution,
        storageKey: `url:https://www.youtube.com/watch?v=${videoId}`,
        publishedAt: publishedAt ?? null,
      });
    }

    for (const id of chunk) {
      if (!foundSet.has(id)) skippedUnavailable += 1;
    }
  }

  // Guarantee chronological oldest-first order (from video #1 to latest)
  syncedVideos.sort((a, b) => {
    const tA = a.publishedAt ? Date.parse(a.publishedAt) : 0;
    const tB = b.publishedAt ? Date.parse(b.publishedAt) : 0;
    return tA - tB;
  });

  return {
    channel: resolved.channel,
    videos: syncedVideos,
    skippedExisting,
    skippedUnavailable,
    hasMore,
  };
}
