import { sanitizeBaseUrl } from './security.ts';
import type { ServerType } from '../db/schema.ts';
import { testYouTubeChannelConnection } from './youtube-channel-sync.ts';

export interface ServerCredentials {
  token?: string;
  apiKey?: string;
  username?: string;
  password?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  bucket?: string;
  region?: string;
}

export interface ConnectorResult {
  connected: boolean;
  statusText: string;
  serverName?: string;
  version?: string;
  error?: string;
}

export interface DiscoveredMedia {
  externalId: string;
  mediaType: 'movie' | 'series' | 'personal';
  title: string;
  overview: string;
  releaseYear: number | null;
  runtimeMinutes: number | null;
  genres: string[];
  resolution: string | null;
  containerFormat: string | null;
  storageKey: string;
}

const REQUEST_TIMEOUT_MS = 8000;

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

export async function testServerConnection(
  serverType: ServerType,
  baseUrl: string,
  credentials: ServerCredentials,
): Promise<ConnectorResult> {
  if (serverType === 'local_upload') {
    return {
      connected: true,
      statusText: 'Built-in upload vault is active and ready.',
      serverName: 'Local Upload Vault',
    };
  }
  if (serverType === 'youtube') {
    return testYouTubeChannelConnection(baseUrl);
  }

  const check = sanitizeBaseUrl(baseUrl, serverType);
  if (!check.valid) {
    return { connected: false, statusText: 'Blocked URL', error: check.error };
  }

  const origin = check.url.origin;
  const cleanBase = baseUrl.replace(/\/+$/, '');

  try {
    if (serverType === 'plex') {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (credentials.token) headers['X-Plex-Token'] = credentials.token;
      const res = await fetchWithTimeout(`${origin}/identity`, { headers });
      if (!res.ok) {
        return {
          connected: false,
          statusText: `HTTP ${res.status}`,
          error: `Plex server responded with status ${res.status}. Verify your URL and X-Plex-Token.`,
        };
      }
      const data = (await res.json().catch(() => ({}))) as { MediaContainer?: { version?: string } };
      return {
        connected: true,
        statusText: 'Connected to Plex Media Server',
        version: data.MediaContainer?.version,
      };
    }

    if (serverType === 'jellyfin' || serverType === 'emby') {
      const headers: Record<string, string> = { Accept: 'application/json' };
      const key = credentials.apiKey || credentials.token;
      if (key) {
        headers['X-Emby-Token'] = key;
        headers['Authorization'] = `MediaBrowser Token="${key}"`;
      }
      const res = await fetchWithTimeout(`${cleanBase}/System/Info`, { headers });
      if (!res.ok) {
        const label = serverType === 'jellyfin' ? 'Jellyfin' : 'Emby';
        return {
          connected: false,
          statusText: `HTTP ${res.status}`,
          error: `${label} responded with status ${res.status}. Check your API key and HTTPS endpoint.`,
        };
      }
      const data = (await res.json().catch(() => ({}))) as { ServerName?: string; Version?: string };
      return {
        connected: true,
        statusText: `Connected to ${data.ServerName || serverType}`,
        serverName: data.ServerName,
        version: data.Version,
      };
    }

    if (serverType === 'webdav') {
      const headers: Record<string, string> = { Depth: '0' };
      if (credentials.username) {
        const encoded = Buffer.from(`${credentials.username}:${credentials.password ?? ''}`).toString('base64');
        headers['Authorization'] = `Basic ${encoded}`;
      }
      const res = await fetchWithTimeout(cleanBase, { method: 'PROPFIND', headers });
      if (res.status >= 200 && res.status < 300) {
        return {
          connected: true,
          statusText: 'WebDAV share reachable',
        };
      }
      if (res.status === 207) {
        return {
          connected: true,
          statusText: 'WebDAV Multi-Status confirmed',
        };
      }
      return {
        connected: false,
        statusText: `HTTP ${res.status}`,
        error: `WebDAV endpoint returned ${res.status}. Verify credentials and folder permissions.`,
      };
    }

    if (serverType === 's3') {
      const target = credentials.bucket
        ? `${cleanBase}/${encodeURIComponent(credentials.bucket)}`
        : cleanBase;
      const res = await fetchWithTimeout(target, { method: 'HEAD' });
      if (res.status === 200 || res.status === 403 || res.status === 401) {
        return {
          connected: res.status === 200,
          statusText:
            res.status === 200
              ? 'S3-compatible endpoint reachable'
              : 'Endpoint reachable (signed access required)',
          error:
            res.status === 200
              ? undefined
              : 'Bucket responded with restricted access; configure valid S3 signing keys or a public-read prefix.',
        };
      }
      return {
        connected: false,
        statusText: `HTTP ${res.status}`,
        error: `S3 endpoint returned status ${res.status}. Verify endpoint URL and bucket name.`,
      };
    }

    return { connected: false, statusText: 'Unsupported server type', error: 'Unsupported server type.' };
  } catch (err) {
    const message =
      err instanceof Error && err.name === 'AbortError'
        ? 'Connection timed out after 8 seconds. Confirm the server is online and publicly reachable via HTTPS.'
        : 'Unable to reach media server endpoint. Check DNS, TLS certificate, and firewall rules.';
    return { connected: false, statusText: 'Unreachable', error: message };
  }
}

export async function syncServerLibrary(
  serverType: ServerType,
  baseUrl: string,
  credentials: ServerCredentials,
): Promise<{ items: DiscoveredMedia[]; error?: string }> {
  if (serverType === 'local_upload') {
    return { items: [] };
  }
  const check = sanitizeBaseUrl(baseUrl, serverType);
  if (!check.valid) {
    return { items: [], error: check.error };
  }

  const cleanBase = baseUrl.replace(/\/+$/, '');

  try {
    if (serverType === 'jellyfin' || serverType === 'emby') {
      const headers: Record<string, string> = { Accept: 'application/json' };
      const key = credentials.apiKey || credentials.token;
      if (key) {
        headers['X-Emby-Token'] = key;
      }
      const res = await fetchWithTimeout(
        `${cleanBase}/Items?Recursive=true&IncludeItemTypes=Movie,Series&Fields=Overview,Genres,RunTimeTicks,ProductionYear&Limit=50`,
        { headers },
      );
      if (!res.ok) {
        return { items: [], error: `Library sync failed with HTTP ${res.status}.` };
      }
      const data = (await res.json()) as {
        Items?: Array<{
          Id: string;
          Name: string;
          Type: string;
          Overview?: string;
          ProductionYear?: number;
          RunTimeTicks?: number;
          Genres?: string[];
        }>;
      };
      const items: DiscoveredMedia[] = (data.Items ?? []).map((entry) => ({
        externalId: entry.Id,
        mediaType: entry.Type === 'Series' ? 'series' : 'movie',
        title: entry.Name,
        overview: entry.Overview ?? '',
        releaseYear: entry.ProductionYear ?? null,
        runtimeMinutes: entry.RunTimeTicks ? Math.round(entry.RunTimeTicks / 600_000_000) : null,
        genres: entry.Genres ?? [],
        resolution: '1080p',
        containerFormat: 'stream',
        storageKey: `${serverType}:${entry.Id}`,
      }));
      return { items };
    }

    if (serverType === 'plex') {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (credentials.token) headers['X-Plex-Token'] = credentials.token;
      const sectionsRes = await fetchWithTimeout(`${check.url.origin}/library/sections`, { headers });
      if (!sectionsRes.ok) {
        return { items: [], error: `Plex sections request failed with HTTP ${sectionsRes.status}.` };
      }
      const sectionsData = (await sectionsRes.json()) as {
        MediaContainer?: { Directory?: Array<{ key: string; type: string }> };
      };
      const directories = sectionsData.MediaContainer?.Directory ?? [];
      const items: DiscoveredMedia[] = [];
      for (const dir of directories.slice(0, 4)) {
        if (dir.type !== 'movie' && dir.type !== 'show') continue;
        const listRes = await fetchWithTimeout(`${check.url.origin}/library/sections/${encodeURIComponent(dir.key)}/all`, {
          headers,
        });
        if (!listRes.ok) continue;
        const listData = (await listRes.json()) as {
          MediaContainer?: {
            Metadata?: Array<{
              ratingKey: string;
              title: string;
              summary?: string;
              year?: number;
              duration?: number;
              Genre?: Array<{ tag: string }>;
            }>;
          };
        };
        for (const meta of (listData.MediaContainer?.Metadata ?? []).slice(0, 25)) {
          items.push({
            externalId: String(meta.ratingKey),
            mediaType: dir.type === 'show' ? 'series' : 'movie',
            title: meta.title,
            overview: meta.summary ?? '',
            releaseYear: meta.year ?? null,
            runtimeMinutes: meta.duration ? Math.round(meta.duration / 60000) : null,
            genres: (meta.Genre ?? []).map((g) => g.tag),
            resolution: '1080p',
            containerFormat: 'stream',
            storageKey: `plex:${meta.ratingKey}`,
          });
        }
      }
      return { items };
    }

    if (serverType === 'webdav') {
      const headers: Record<string, string> = { Depth: '1' };
      if (credentials.username) {
        const encoded = Buffer.from(`${credentials.username}:${credentials.password ?? ''}`).toString('base64');
        headers['Authorization'] = `Basic ${encoded}`;
      }
      const res = await fetchWithTimeout(cleanBase, { method: 'PROPFIND', headers });
      if (!res.ok && res.status !== 207) {
        return { items: [], error: `WebDAV PROPFIND returned HTTP ${res.status}.` };
      }
      const xml = await res.text();
      const hrefMatches = [...xml.matchAll(/<[^:>]*:?href[^>]*>([^<]+)<\/[^:>]*:?href>/gi)];
      const items: DiscoveredMedia[] = [];
      for (const match of hrefMatches) {
        const rawHref = decodeURIComponent(match[1] ?? '').trim();
        const extMatch = rawHref.match(/\.(mp4|webm|mov|mkv|m3u8)$/i);
        if (!extMatch) continue;
        const filename = rawHref.split('/').pop() || rawHref;
        const title = filename.replace(/\.[^.]+$/, '').replace(/[._-]+/g, ' ').trim();
        items.push({
          externalId: rawHref,
          mediaType: 'movie',
          title: title || filename,
          overview: `Indexed from WebDAV storage (${filename}).`,
          releaseYear: null,
          runtimeMinutes: null,
          genres: ['WebDAV'],
          resolution: null,
          containerFormat: extMatch[1].toLowerCase(),
          storageKey: `webdav:${rawHref}`,
        });
      }
      return { items };
    }

    return { items: [], error: 'Automatic library scanning is supported for Plex, Jellyfin, Emby, and WebDAV sources.' };
  } catch {
    return { items: [], error: 'Sync request failed. Verify network reachability and credentials.' };
  }
}
