export interface YouTubeVideoMetadata {
  videoId: string;
  title: string | null;
  overview: string | null;
  releaseYear: number | null;
  durationMinutes: number | null;
  genres: string[];
  resolution: string | null;
  thumbnailUrl: string | null;
  authorName: string | null;
}

export function extractYouTubeVideoIdFromUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    if (
      host !== 'youtube.com' &&
      host !== 'www.youtube.com' &&
      host !== 'm.youtube.com' &&
      host !== 'youtu.be' &&
      host !== 'music.youtube.com'
    ) {
      return null;
    }
    let vid: string | null = null;
    if (host === 'youtu.be') {
      vid = parsed.pathname.split('/').filter(Boolean)[0] ?? null;
    } else if (parsed.pathname.startsWith('/shorts/')) {
      vid = parsed.pathname.split('/')[2] ?? null;
    } else if (parsed.pathname.startsWith('/embed/')) {
      vid = parsed.pathname.split('/')[2] ?? null;
    } else if (parsed.pathname.startsWith('/live/')) {
      vid = parsed.pathname.split('/')[2] ?? null;
    } else {
      vid = parsed.searchParams.get('v');
    }
    if (vid && /^[a-zA-Z0-9_-]{6,20}$/.test(vid)) {
      return vid;
    }
    return null;
  } catch {
    return null;
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&#039;|&#x27;/gi, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, code) => {
      const n = Number.parseInt(code, 10);
      return Number.isFinite(n) && n > 0 && n < 65535 ? String.fromCharCode(n) : '';
    })
    .trim();
}

function extractMetaTag(html: string, nameOrProperty: string): string | null {
  const escaped = nameOrProperty.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `<meta[^>]+(?:name|property|itemprop)=["']${escaped}["'][^>]+content=["']([^"']*)["'][^>]*>` +
      `|<meta[^>]+content=["']([^"']*)["'][^>]+(?:name|property|itemprop)=["']${escaped}["'][^>]*>`,
    'i',
  );
  const match = html.match(pattern);
  const val = match?.[1] ?? match?.[2];
  return val ? decodeHtmlEntities(val) : null;
}

function extractBalancedJsonObject(html: string, marker: string): Record<string, unknown> | null {
  const idx = html.indexOf(marker);
  if (idx === -1) return null;
  const start = html.indexOf('{', idx + marker.length);
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escape = false;
  const limit = Math.min(html.length, start + 350_000);

  for (let i = start; i < limit; i++) {
    const ch = html[i];
    if (inString) {
      if (escape) {
        escape = false;
      } else if (ch === '\\') {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        const slice = html.slice(start, i + 1);
        try {
          return JSON.parse(slice) as Record<string, unknown>;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function parseIsoDurationMinutes(raw?: string | null): number | null {
  if (!raw) return null;
  const match = raw.trim().match(/^P(?:\d+D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return null;
  const hours = Number.parseInt(match[1] ?? '0', 10) || 0;
  const mins = Number.parseInt(match[2] ?? '0', 10) || 0;
  const secs = Number.parseInt(match[3] ?? '0', 10) || 0;
  const totalSec = hours * 3600 + mins * 60 + secs;
  return totalSec > 0 ? Math.max(1, Math.round(totalSec / 60)) : null;
}

function mapYouTubeCategoryToGenres(
  category?: string | null,
  title?: string | null,
  description?: string | null,
  keywords?: string[],
): string[] {
  const genres: string[] = [];
  const combined = `${title ?? ''} ${description ?? ''} ${(keywords ?? []).join(' ')}`.toLowerCase();

  if (/\banime\b|\bmanga\b|\bcrunchyroll\b/.test(combined)) {
    genres.push('Anime');
  }
  if (/\bkids\b|\bchildren\b|\bcartoon\b|\bnursery\b|\bfamily friendly\b/.test(combined)) {
    genres.push('Kids');
  }

  const cat = (category ?? '').trim().toLowerCase();
  if (cat === 'film & animation') {
    if (/\banimat|cartoon|pixar|disney|anime\b/.test(combined)) {
      if (!genres.includes('Animation')) genres.push('Animation');
    } else {
      genres.push('Drama');
    }
  } else if (cat === 'comedy') {
    genres.push('Comedy');
  } else if (cat === 'education' || cat === 'news & politics') {
    genres.push('Documentary');
  } else if (cat === 'science & technology') {
    genres.push('Documentary');
  } else if (cat === 'entertainment') {
    genres.push('Comedy');
  } else if (cat === 'people & blogs' || cat === 'howto & style') {
    genres.push('Personal');
  } else if (cat === 'music') {
    genres.push('Music');
  } else if (cat === 'gaming') {
    genres.push('Action');
  } else if (cat === 'sports') {
    genres.push('Documentary');
  } else if (cat === 'travel & events') {
    genres.push('Adventure');
  } else if (category && category.trim()) {
    genres.push(category.trim());
  }

  return Array.from(new Set(genres)).slice(0, 4);
}

export async function fetchYouTubeVideoMetadata(videoId: string): Promise<YouTubeVideoMetadata> {
  const safeId = encodeURIComponent(videoId);
  const watchUrl = `https://www.youtube.com/watch?v=${safeId}`;
  const maxRes = `https://i.ytimg.com/vi/${safeId}/maxresdefault.jpg`;
  const sdRes = `https://i.ytimg.com/vi/${safeId}/sddefault.jpg`;
  const hqRes = `https://i.ytimg.com/vi/${safeId}/hqdefault.jpg`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6500);

  let thumbnailUrl: string | null = hqRes;
  let resolution: string | null = null;
  let title: string | null = null;
  let overview: string | null = null;
  let releaseYear: number | null = null;
  let durationMinutes: number | null = null;
  let authorName: string | null = null;
  let category: string | null = null;
  let keywords: string[] = [];

  try {
    const [headMax, headSd, oembedRes, watchRes] = await Promise.allSettled([
      fetch(maxRes, { method: 'HEAD', signal: controller.signal }),
      fetch(sdRes, { method: 'HEAD', signal: controller.signal }),
      fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`, {
        signal: controller.signal,
      }),
      fetch(`${watchUrl}&hl=en`, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
          Cookie: 'CONSENT=YES+cb.20210328-17-p0.en+FX+999',
        },
        signal: controller.signal,
      }),
    ]);

    if (headMax.status === 'fulfilled' && headMax.value.ok) {
      thumbnailUrl = maxRes;
      resolution = '1080p';
    } else if (headSd.status === 'fulfilled' && headSd.value.ok) {
      thumbnailUrl = sdRes;
      resolution = '720p';
    }

    if (oembedRes.status === 'fulfilled' && oembedRes.value.ok) {
      try {
        const oembed = (await oembedRes.value.json()) as {
          title?: string;
          author_name?: string;
          thumbnail_url?: string;
        };
        if (oembed.title?.trim()) title = oembed.title.trim();
        if (oembed.author_name?.trim()) authorName = oembed.author_name.trim();
        if (!thumbnailUrl && oembed.thumbnail_url) thumbnailUrl = oembed.thumbnail_url;
      } catch {
        // Ignore oEmbed JSON parse failure
      }
    }

    if (watchRes.status === 'fulfilled' && watchRes.value.ok) {
      const html = await watchRes.value.text();
      const playerResp =
        extractBalancedJsonObject(html, 'var ytInitialPlayerResponse =') ??
        extractBalancedJsonObject(html, 'ytInitialPlayerResponse =');

      const videoDetails = playerResp?.['videoDetails'] as
        | {
            title?: string;
            shortDescription?: string;
            lengthSeconds?: string;
            author?: string;
            keywords?: string[];
          }
        | undefined;

      const microformat = (
        playerResp?.['microformat'] as
          | {
              playerMicroformatRenderer?: {
                title?: { simpleText?: string };
                description?: { simpleText?: string };
                publishDate?: string;
                uploadDate?: string;
                category?: string;
                lengthSeconds?: string;
              };
            }
          | undefined
      )?.playerMicroformatRenderer;

      if (!title) {
        title =
          videoDetails?.title?.trim() ||
          microformat?.title?.simpleText?.trim() ||
          extractMetaTag(html, 'og:title') ||
          extractMetaTag(html, 'title');
      }
      if (!title) {
        const titleTag = html.match(/<title>([^<]+)<\/title>/i)?.[1];
        if (titleTag) {
          title = decodeHtmlEntities(titleTag).replace(/\s*-\s*YouTube\s*$/i, '').trim() || null;
        }
      }

      if (!authorName && videoDetails?.author?.trim()) {
        authorName = videoDetails.author.trim();
      }

      if (Array.isArray(videoDetails?.keywords)) {
        keywords = videoDetails.keywords.filter((k): k is string => typeof k === 'string').slice(0, 15);
      }

      const rawDesc =
        videoDetails?.shortDescription?.trim() ||
        microformat?.description?.simpleText?.trim() ||
        extractMetaTag(html, 'og:description') ||
        extractMetaTag(html, 'description');
      if (rawDesc) {
        overview = rawDesc.replace(/\r\n/g, '\n').trim().slice(0, 1500);
      }

      const rawLen = videoDetails?.lengthSeconds ?? microformat?.lengthSeconds;
      if (rawLen) {
        const sec = Number.parseInt(String(rawLen), 10);
        if (Number.isFinite(sec) && sec > 0) {
          durationMinutes = Math.max(1, Math.round(sec / 60));
        }
      }
      if (!durationMinutes) {
        const lenMatch = html.match(/"lengthSeconds":"(\d+)"/) ?? html.match(/"approxDurationMs":"(\d+)"/);
        if (lenMatch?.[1]) {
          const rawVal = Number.parseInt(lenMatch[1], 10);
          const sec = lenMatch[0].includes('approxDurationMs') ? rawVal / 1000 : rawVal;
          if (Number.isFinite(sec) && sec > 0) {
            durationMinutes = Math.max(1, Math.round(sec / 60));
          }
        }
      }
      if (!durationMinutes) {
        durationMinutes = parseIsoDurationMinutes(extractMetaTag(html, 'duration'));
      }

      const rawDate =
        microformat?.publishDate ||
        microformat?.uploadDate ||
        extractMetaTag(html, 'datePublished') ||
        extractMetaTag(html, 'uploadDate');
      if (rawDate) {
        const ym = rawDate.match(/^(\d{4})/);
        if (ym?.[1]) {
          const y = Number.parseInt(ym[1], 10);
          if (y >= 1990 && y <= 2100) releaseYear = y;
        }
      }

      category = microformat?.category?.trim() || extractMetaTag(html, 'genre');
    }
  } catch {
    // Return best-effort metadata gathered so far
  } finally {
    clearTimeout(timeout);
  }

  if (!overview && authorName) {
    overview = `Published by ${authorName} on YouTube.`;
  }

  const genres = mapYouTubeCategoryToGenres(category, title, overview, keywords);

  return {
    videoId,
    title,
    overview,
    releaseYear,
    durationMinutes,
    genres,
    resolution,
    thumbnailUrl,
    authorName,
  };
}
