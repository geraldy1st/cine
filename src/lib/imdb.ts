import { extractYouTubeVideoIdFromUrl, fetchYouTubeVideoMetadata } from './youtube.ts';

export interface ImdbCandidateDTO {
  imdbId: string;
  imdbUrl: string;
  title: string;
  mediaType: 'movie' | 'series';
  releaseYear: number | null;
  posterUrl: string | null;
  cast: string | null;
}

export interface ImdbMetadataDTO {
  imdbId: string;
  imdbUrl: string;
  sourceLabel?: string;
  title: string;
  mediaType: 'movie' | 'series';
  overview: string;
  releaseYear: number | null;
  runtimeMinutes: number | null;
  genres: string[];
  rating: string | null;
  posterUrl: string | null;
  cast: string | null;
}

export interface ImdbLookupResult {
  match: ImdbMetadataDTO | null;
  candidates: ImdbCandidateDTO[];
  error?: string;
}

interface ImdbSuggestionItem {
  id?: string;
  l?: string;
  q?: string;
  qid?: string;
  y?: number;
  s?: string;
  i?: {
    imageUrl?: string;
    width?: number;
    height?: number;
  };
}

interface TvMazeShow {
  id?: number;
  url?: string;
  name?: string;
  type?: string;
  genres?: string[];
  runtime?: number | null;
  averageRuntime?: number | null;
  premiered?: string | null;
  rating?: { average?: number | null };
  image?: { medium?: string; original?: string };
  summary?: string | null;
  externals?: { imdb?: string | null };
}

const IMDB_ID_PATTERN = /^tt\d{6,10}$/;
const WIKIDATA_QID_PATTERN = /^Q\d{1,12}$/;

export type ParsedMetadataSource =
  | { kind: 'imdb_id'; imdbId: string }
  | { kind: 'tvmaze_id'; showId: string; sourceUrl: string }
  | { kind: 'tmdb_slug'; query: string; preferredType: 'movie' | 'series' }
  | { kind: 'wikipedia'; lang: 'en' | 'fr'; pageTitle: string; sourceUrl: string }
  | { kind: 'letterboxd'; slug: string; sourceUrl: string }
  | { kind: 'allocine'; allocinePath: string; mediaType: 'movie' | 'series'; sourceUrl: string }
  | { kind: 'youtube'; videoId: string; sourceUrl: string }
  | { kind: 'vimeo'; videoId: string; sourceUrl: string }
  | { kind: 'search'; query: string; preferredType?: 'movie' | 'series' }
  | { kind: 'error'; error: string };

function isValidHttpsImageUrl(rawUrl?: string | null): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.protocol === 'http:') {
      parsed.protocol = 'https:';
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function stripHtmlToPlainText(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .trim();
}

function parseIsoDurationMinutes(raw?: string | null): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const match = raw.trim().match(/^P(?:\d+D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return null;
  const hours = Number.parseInt(match[1] ?? '0', 10) || 0;
  const mins = Number.parseInt(match[2] ?? '0', 10) || 0;
  const secs = Number.parseInt(match[3] ?? '0', 10) || 0;
  const total = hours * 60 + mins + (secs >= 30 ? 1 : 0);
  return total > 0 && total < 2000 ? total : null;
}

function mapImdbKind(qid?: string, q?: string): 'movie' | 'series' {
  const normalizedQid = (qid ?? '').toLowerCase();
  const normalizedQ = (q ?? '').toLowerCase();
  if (
    normalizedQid === 'tvseries' ||
    normalizedQid === 'tvminiseries' ||
    normalizedQid === 'tvspecial' ||
    normalizedQid === 'tvepisode' ||
    normalizedQ.includes('tv series') ||
    normalizedQ.includes('tv mini')
  ) {
    return 'series';
  }
  return 'movie';
}

function normalizeGenreLabel(raw: string): string {
  const cleaned = raw
    .replace(/\s+(film|television series|tv series|animated series|series|movie)$/i, '')
    .trim();
  if (!cleaned) return '';
  const lower = cleaned.toLowerCase();
  if (lower === 'science fiction' || lower === 'sci fi' || lower === 'science-fiction') return 'Sci-Fi';
  if (lower === 'animated' || lower === 'adult animation' || lower === 'cartoon' || lower === 'animation') {
    return 'Animation';
  }
  if (lower === 'comedy drama' || lower === 'comedy-drama' || lower === 'comédie') return 'Comedy';
  if (lower === 'drame') return 'Drama';
  if (lower === 'action adventure') return 'Action';
  if (lower === 'horreur' || lower === 'epouvante-horreur') return 'Horror';
  if (lower === 'aventure') return 'Adventure';
  if (lower === 'fantastique') return 'Fantasy';
  if (lower === 'documentaire') return 'Documentary';
  if (lower === 'famille') return 'Family';
  return cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function parseMetadataSourceInput(rawInput: string): ParsedMetadataSource {
  const trimmed = rawInput.trim().slice(0, 400);
  if (!trimmed) {
    return {
      kind: 'error',
      error: 'Paste an IMDb, TVMaze, TMDb, Letterboxd, Wikipedia, or AlloCiné URL — or enter a title.',
    };
  }

  if (/^https?:\/\//i.test(trimmed)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return { kind: 'error', error: 'Please enter a valid URL or title.' };
    }
    const host = parsed.hostname.toLowerCase();

    // 1. IMDb
    if (host === 'imdb.com' || host.endsWith('.imdb.com')) {
      const idMatch = parsed.pathname.match(/\/(tt\d{6,10})(?:\/|$)/i);
      if (!idMatch?.[1]) {
        return { kind: 'error', error: 'Could not find a title ID (tt...) in that IMDb URL.' };
      }
      return { kind: 'imdb_id', imdbId: idMatch[1].toLowerCase() };
    }

    // 2. TVMaze
    if (host === 'tvmaze.com' || host.endsWith('.tvmaze.com')) {
      const showMatch = parsed.pathname.match(/^\/shows\/(\d{1,10})(?:\/|$)/i);
      if (!showMatch?.[1]) {
        return { kind: 'error', error: 'Could not find a TVMaze show ID in that URL.' };
      }
      return {
        kind: 'tvmaze_id',
        showId: showMatch[1],
        sourceUrl: `https://www.tvmaze.com/shows/${showMatch[1]}`,
      };
    }

    // 3. TMDb (parsed locally into media type + title slug to avoid WAF blocks)
    if (host === 'themoviedb.org' || host.endsWith('.themoviedb.org')) {
      const tmdbMatch = parsed.pathname.match(/^\/(movie|tv)\/(\d+)(?:-([a-z0-9-]+))?/i);
      if (!tmdbMatch) {
        return { kind: 'error', error: 'Enter a TMDb movie or TV show URL (themoviedb.org/movie/... or /tv/...).' };
      }
      const preferredType: 'movie' | 'series' = tmdbMatch[1]!.toLowerCase() === 'tv' ? 'series' : 'movie';
      const slug = (tmdbMatch[3] ?? '').replace(/-/g, ' ').trim();
      if (!slug) {
        return {
          kind: 'error',
          error: 'Please include the title slug in the TMDb URL (e.g. /tv/2518-the-boondocks) or search by title.',
        };
      }
      return { kind: 'tmdb_slug', query: slug, preferredType };
    }

    // 4. Wikipedia (en / fr)
    if (host === 'en.wikipedia.org' || host === 'fr.wikipedia.org') {
      const wikiMatch = parsed.pathname.match(/^\/wiki\/([^#?]+)$/i);
      if (!wikiMatch?.[1]) {
        return { kind: 'error', error: 'Enter a Wikipedia article URL (e.g. en.wikipedia.org/wiki/...).' };
      }
      const lang: 'en' | 'fr' = host.startsWith('fr.') ? 'fr' : 'en';
      const decodedTitle = decodeURIComponent(wikiMatch[1]).slice(0, 180);
      return {
        kind: 'wikipedia',
        lang,
        pageTitle: decodedTitle,
        sourceUrl: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(decodedTitle)}`,
      };
    }

    // 5. Letterboxd
    if (host === 'letterboxd.com' || host === 'www.letterboxd.com') {
      const lbMatch = parsed.pathname.match(/^\/film\/([a-z0-9-]+)\/?$/i);
      if (!lbMatch?.[1]) {
        return { kind: 'error', error: 'Enter a Letterboxd film URL (e.g. letterboxd.com/film/the-matrix/).' };
      }
      const slug = lbMatch[1].toLowerCase();
      return {
        kind: 'letterboxd',
        slug,
        sourceUrl: `https://letterboxd.com/film/${slug}/`,
      };
    }

    // 6. AlloCiné
    if (host === 'allocine.fr' || host === 'www.allocine.fr') {
      const filmMatch = parsed.pathname.match(/^\/film\/fichefilm_gen_cfilm=(\d{1,10})\.html$/i);
      if (filmMatch?.[1]) {
        const cleanPath = `/film/fichefilm_gen_cfilm=${filmMatch[1]}.html`;
        return {
          kind: 'allocine',
          allocinePath: cleanPath,
          mediaType: 'movie',
          sourceUrl: `https://www.allocine.fr${cleanPath}`,
        };
      }
      const seriesMatch = parsed.pathname.match(/^\/series\/ficheserie_gen_cserie=(\d{1,10})\.html$/i);
      if (seriesMatch?.[1]) {
        const cleanPath = `/series/ficheserie_gen_cserie=${seriesMatch[1]}.html`;
        return {
          kind: 'allocine',
          allocinePath: cleanPath,
          mediaType: 'series',
          sourceUrl: `https://www.allocine.fr${cleanPath}`,
        };
      }
      return {
        kind: 'error',
        error: 'Enter an AlloCiné movie or series page URL (fichefilm_gen_cfilm=... or ficheserie_gen_cserie=...).',
      };
    }

    // 7. YouTube
    const ytId = extractYouTubeVideoIdFromUrl(trimmed);
    if (ytId) {
      return {
        kind: 'youtube',
        videoId: ytId,
        sourceUrl: `https://www.youtube.com/watch?v=${ytId}`,
      };
    }

    // 8. Vimeo
    if (host === 'vimeo.com' || host.endsWith('.vimeo.com')) {
      const vimMatch = parsed.pathname.match(/(?:\/video)?\/(\d{4,15})(?:\/|$)/);
      if (vimMatch?.[1]) {
        return {
          kind: 'vimeo',
          videoId: vimMatch[1],
          sourceUrl: `https://vimeo.com/${vimMatch[1]}`,
        };
      }
    }

    return {
      kind: 'error',
      error:
        'Unsupported website. Supported URLs: IMDb, YouTube, Vimeo, TVMaze, TMDb, Letterboxd, Wikipedia, AlloCiné — or enter a title.',
    };
  }

  // Bare IMDb ID (e.g. tt0373732)
  const bareIdMatch = trimmed.match(/\b(tt\d{6,10})\b/i);
  if (bareIdMatch?.[1]) {
    return { kind: 'imdb_id', imdbId: bareIdMatch[1].toLowerCase() };
  }

  const safeQuery = trimmed
    .replace(/[^\p{L}\p{N}\s:'&.,!-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  if (!safeQuery) {
    return { kind: 'error', error: 'Enter a valid title or URL.' };
  }
  return { kind: 'search', query: safeQuery };
}

async function fetchJsonWithTimeout<T>(url: string, headers: Record<string, string> = {}, timeoutMs = 6500): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'error',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'CineVaultMetadataBot/1.0 (+https://cinevault.local)',
        ...headers,
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchHtmlWithTimeout(url: string, timeoutMs = 7000): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'error',
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      },
    });
    if (!res.ok) return null;
    const text = await res.text();
    return text.slice(0, 600_000);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function queryImdbSuggestion(searchTerm: string): Promise<ImdbSuggestionItem[]> {
  const alnumMatch = searchTerm.toLowerCase().match(/[a-z0-9]/);
  if (!alnumMatch) return [];
  const bucket = alnumMatch[0];
  const url = `https://v3.sg.media-imdb.com/suggestion/${bucket}/${encodeURIComponent(searchTerm.toLowerCase())}.json`;
  const payload = await fetchJsonWithTimeout<{ d?: ImdbSuggestionItem[] }>(url);
  if (!Array.isArray(payload?.d)) return [];
  return payload.d.filter((entry) => Boolean(entry.id && IMDB_ID_PATTERN.test(entry.id)));
}

function parseTvMazeShowPayload(show: TvMazeShow): Partial<ImdbMetadataDTO> {
  const genres: string[] = Array.isArray(show.genres)
    ? show.genres.map((g) => g.trim()).filter(Boolean)
    : [];
  if (show.type?.toLowerCase() === 'animation' && !genres.some((g) => g.toLowerCase() === 'animation')) {
    genres.push('Animation');
  }
  const runtime =
    typeof show.averageRuntime === 'number' && show.averageRuntime > 0
      ? Math.round(show.averageRuntime)
      : typeof show.runtime === 'number' && show.runtime > 0
        ? Math.round(show.runtime)
        : null;
  const rating =
    typeof show.rating?.average === 'number' && Number.isFinite(show.rating.average)
      ? show.rating.average.toFixed(1)
      : null;
  const releaseYear =
    show.premiered && /^\d{4}/.test(show.premiered)
      ? Number.parseInt(show.premiered.slice(0, 4), 10)
      : null;
  const overview = stripHtmlToPlainText(show.summary);
  const posterUrl = isValidHttpsImageUrl(show.image?.original || show.image?.medium);

  return {
    title: show.name?.trim() || undefined,
    overview: overview || undefined,
    genres: genres.length > 0 ? genres.slice(0, 5) : undefined,
    runtimeMinutes: runtime ?? undefined,
    rating: rating ?? undefined,
    releaseYear: releaseYear ?? undefined,
    posterUrl: posterUrl ?? undefined,
  };
}

async function enrichFromTvMaze(imdbId: string): Promise<Partial<ImdbMetadataDTO> | null> {
  if (!IMDB_ID_PATTERN.test(imdbId)) return null;
  const url = `https://api.tvmaze.com/lookup/shows?imdb=${encodeURIComponent(imdbId)}`;
  // api.tvmaze.com/lookup returns 302 redirect to /shows/:id; allow redirect on fixed host
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'CineVaultMetadataBot/1.0 (+https://cinevault.local)',
      },
    });
    if (!res.ok) return null;
    const show = (await res.json()) as TvMazeShow;
    return parseTvMazeShowPayload(show);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface WikidataSparqlResponse {
  results?: {
    bindings?: Array<{
      duration?: { value?: string };
      genreLabel?: { value?: string };
      desc?: { value?: string };
      wikiTitle?: { value?: string };
    }>;
  };
}

async function enrichFromWikidataAndWiki(imdbId: string): Promise<Partial<ImdbMetadataDTO> | null> {
  if (!IMDB_ID_PATTERN.test(imdbId)) return null;

  const sparql = `
SELECT ?duration ?genreLabel ?desc ?wikiTitle WHERE {
  ?item wdt:P345 "${imdbId}" .
  OPTIONAL { ?item wdt:P2047 ?duration . }
  OPTIONAL {
    ?item wdt:P136 ?genre .
    ?genre rdfs:label ?genreLabel .
    FILTER(LANG(?genreLabel) = "en")
  }
  OPTIONAL {
    ?item schema:description ?desc .
    FILTER(LANG(?desc) = "en")
  }
  OPTIONAL {
    ?article schema:about ?item ;
             schema:isPartOf <https://en.wikipedia.org/> ;
             schema:name ?wikiTitle .
  }
}
LIMIT 20
`.trim();

  const sparqlUrl = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`;
  const data = await fetchJsonWithTimeout<WikidataSparqlResponse>(sparqlUrl, {
    Accept: 'application/sparql-results+json',
  });
  const bindings = data?.results?.bindings ?? [];
  if (bindings.length === 0) return null;

  let runtimeMinutes: number | null = null;
  let fallbackDesc = '';
  let wikiTitle = '';
  const genreSet = new Set<string>();

  for (const row of bindings) {
    if (!runtimeMinutes && row.duration?.value) {
      const parsed = Number.parseFloat(row.duration.value);
      if (Number.isFinite(parsed) && parsed > 0 && parsed < 2000) {
        runtimeMinutes = Math.round(parsed);
      }
    }
    if (!fallbackDesc && row.desc?.value) {
      fallbackDesc = row.desc.value.trim();
    }
    if (!wikiTitle && row.wikiTitle?.value) {
      wikiTitle = row.wikiTitle.value.trim();
    }
    if (row.genreLabel?.value) {
      const normalized = normalizeGenreLabel(row.genreLabel.value);
      if (normalized) genreSet.add(normalized);
    }
  }

  let overview = '';
  if (wikiTitle) {
    const wikiUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(wikiTitle.replace(/ /g, '_'))}`;
    const wiki = await fetchJsonWithTimeout<{ extract?: string }>(wikiUrl);
    if (wiki?.extract) {
      overview = wiki.extract.trim().slice(0, 1500);
    }
  }
  if (!overview && fallbackDesc) {
    overview = fallbackDesc;
  }

  return {
    overview: overview || undefined,
    runtimeMinutes: runtimeMinutes ?? undefined,
    genres: genreSet.size > 0 ? Array.from(genreSet).slice(0, 5) : undefined,
  };
}

async function resolveByImdbIdOrQuery(
  mode: 'id' | 'search',
  value: string,
  preferredType?: 'movie' | 'series',
  sourceLabel = 'IMDb',
): Promise<ImdbLookupResult> {
  const suggestions = await queryImdbSuggestion(value);
  if (suggestions.length === 0) {
    return {
      match: null,
      candidates: [],
      error: 'No matching title found on IMDb. Try another title or paste an IMDb/TVMaze/Letterboxd URL.',
    };
  }

  const candidates: ImdbCandidateDTO[] = suggestions.slice(0, 6).map((entry) => {
    const id = entry.id!;
    return {
      imdbId: id,
      imdbUrl: `https://www.imdb.com/title/${id}/`,
      title: entry.l?.trim() || id,
      mediaType: mapImdbKind(entry.qid, entry.q),
      releaseYear: typeof entry.y === 'number' && entry.y >= 1888 ? entry.y : null,
      posterUrl: isValidHttpsImageUrl(entry.i?.imageUrl),
      cast: entry.s?.trim() || null,
    };
  });

  const primary =
    mode === 'id'
      ? candidates.find((c) => c.imdbId === value) ?? candidates[0]!
      : preferredType
        ? candidates.find((c) => c.mediaType === preferredType) ?? candidates[0]!
        : candidates[0]!;

  let overview = '';
  let runtimeMinutes: number | null = null;
  let genres: string[] = [];
  let rating: string | null = null;
  let releaseYear = primary.releaseYear;
  let posterUrl = primary.posterUrl;

  if (primary.mediaType === 'series') {
    const tvMaze = await enrichFromTvMaze(primary.imdbId);
    if (tvMaze) {
      if (tvMaze.overview) overview = tvMaze.overview;
      if (tvMaze.runtimeMinutes) runtimeMinutes = tvMaze.runtimeMinutes;
      if (tvMaze.genres?.length) genres = tvMaze.genres;
      if (tvMaze.rating) rating = tvMaze.rating;
      if (!releaseYear && tvMaze.releaseYear) releaseYear = tvMaze.releaseYear;
      if (!posterUrl && tvMaze.posterUrl) posterUrl = tvMaze.posterUrl;
    }
  }

  if (!overview || !runtimeMinutes || genres.length === 0) {
    const wikiData = await enrichFromWikidataAndWiki(primary.imdbId);
    if (wikiData) {
      if (!overview && wikiData.overview) overview = wikiData.overview;
      if (!runtimeMinutes && wikiData.runtimeMinutes) runtimeMinutes = wikiData.runtimeMinutes;
      if (genres.length === 0 && wikiData.genres?.length) genres = wikiData.genres;
    }
  }

  return {
    match: {
      imdbId: primary.imdbId,
      imdbUrl: primary.imdbUrl,
      sourceLabel,
      title: primary.title,
      mediaType: primary.mediaType,
      overview,
      releaseYear,
      runtimeMinutes,
      genres,
      rating,
      posterUrl,
      cast: primary.cast,
    },
    candidates,
  };
}

function extractJsonLdObjects(html: string): Record<string, unknown>[] {
  const results: Record<string, unknown>[] = [];
  const regex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(html)) !== null) {
    const raw = (m[1] ?? '')
      .replace(/^\s*\/\*\s*<!\[CDATA\[\s*\*\/\s*/i, '')
      .replace(/\s*\/\*\s*\]\]>\s*\*\/\s*$/i, '')
      .trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === 'object') results.push(item as Record<string, unknown>);
        }
      } else if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        if (Array.isArray(obj['@graph'])) {
          for (const g of obj['@graph']) {
            if (g && typeof g === 'object') results.push(g as Record<string, unknown>);
          }
        } else {
          results.push(obj);
        }
      }
    } catch {
      // Skip malformed LD block
    }
  }
  return results;
}

function extractMetaTag(html: string, key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']|<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`,
    'i',
  );
  const match = html.match(pattern);
  const val = match?.[1] ?? match?.[2];
  return val ? stripHtmlToPlainText(val) : null;
}

async function resolveFromTvMazeUrl(showId: string, sourceUrl: string): Promise<ImdbLookupResult> {
  if (!/^\d{1,10}$/.test(showId)) {
    return { match: null, candidates: [], error: 'Invalid TVMaze show ID.' };
  }
  const show = await fetchJsonWithTimeout<TvMazeShow>(`https://api.tvmaze.com/shows/${showId}`);
  if (!show || !show.name) {
    return { match: null, candidates: [], error: 'Could not find that show on TVMaze.' };
  }
  const parsed = parseTvMazeShowPayload(show);
  const imdbId = show.externals?.imdb && IMDB_ID_PATTERN.test(show.externals.imdb) ? show.externals.imdb : null;

  let posterUrl = parsed.posterUrl ?? null;
  if (imdbId) {
    const imdbSuggestions = await queryImdbSuggestion(imdbId);
    const imdbPoster = isValidHttpsImageUrl(imdbSuggestions[0]?.i?.imageUrl);
    if (imdbPoster) posterUrl = imdbPoster;
  }

  return {
    match: {
      imdbId: imdbId ?? `tvmaze-${showId}`,
      imdbUrl: sourceUrl,
      sourceLabel: 'TVMaze',
      title: parsed.title ?? show.name,
      mediaType: 'series',
      overview: parsed.overview ?? '',
      releaseYear: parsed.releaseYear ?? null,
      runtimeMinutes: parsed.runtimeMinutes ?? null,
      genres: parsed.genres ?? [],
      rating: parsed.rating ?? null,
      posterUrl,
      cast: null,
    },
    candidates: [],
  };
}

async function resolveFromWikipediaUrl(
  lang: 'en' | 'fr',
  pageTitle: string,
  sourceUrl: string,
): Promise<ImdbLookupResult> {
  const apiUrl = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(pageTitle)}`;
  const summary = await fetchJsonWithTimeout<{
    title?: string;
    extract?: string;
    description?: string;
    wikibase_item?: string;
    originalimage?: { source?: string };
    thumbnail?: { source?: string };
  }>(apiUrl);

  if (!summary || !summary.title) {
    return { match: null, candidates: [], error: 'Could not load that Wikipedia article.' };
  }

  const qid = summary.wikibase_item && WIKIDATA_QID_PATTERN.test(summary.wikibase_item) ? summary.wikibase_item : null;
  let imdbId: string | null = null;
  let duration: number | null = null;
  let year: number | null = null;
  const genres = new Set<string>();

  if (qid) {
    const sparql = `
SELECT ?imdb ?duration ?pubDate ?genreLabel WHERE {
  OPTIONAL { wd:${qid} wdt:P345 ?imdb . }
  OPTIONAL { wd:${qid} wdt:P2047 ?duration . }
  OPTIONAL { wd:${qid} wdt:P577 ?pubDate . }
  OPTIONAL {
    wd:${qid} wdt:P136 ?genre .
    ?genre rdfs:label ?genreLabel .
    FILTER(LANG(?genreLabel) = "en")
  }
}
LIMIT 15
`.trim();
    const wd = await fetchJsonWithTimeout<{
      results?: {
        bindings?: Array<{
          imdb?: { value?: string };
          duration?: { value?: string };
          pubDate?: { value?: string };
          genreLabel?: { value?: string };
        }>;
      };
    }>(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`, {
      Accept: 'application/sparql-results+json',
    });

    for (const row of wd?.results?.bindings ?? []) {
      if (!imdbId && row.imdb?.value && IMDB_ID_PATTERN.test(row.imdb.value)) {
        imdbId = row.imdb.value;
      }
      if (!duration && row.duration?.value) {
        const d = Number.parseFloat(row.duration.value);
        if (Number.isFinite(d) && d > 0 && d < 2000) duration = Math.round(d);
      }
      if (!year && row.pubDate?.value) {
        const ym = row.pubDate.value.match(/^(\d{4})/);
        if (ym?.[1]) year = Number.parseInt(ym[1], 10);
      }
      if (row.genreLabel?.value) {
        const g = normalizeGenreLabel(row.genreLabel.value);
        if (g) genres.add(g);
      }
    }
  }

  if (imdbId) {
    const enriched = await resolveByImdbIdOrQuery('id', imdbId, undefined, 'Wikipedia + IMDb');
    if (enriched.match) {
      return {
        ...enriched,
        match: {
          ...enriched.match,
          overview: summary.extract?.trim() || enriched.match.overview,
          posterUrl:
            enriched.match.posterUrl ||
            isValidHttpsImageUrl(summary.originalimage?.source || summary.thumbnail?.source),
        },
      };
    }
  }

  const desc = (summary.description ?? '').toLowerCase();
  const isSeries = desc.includes('series') || desc.includes('série') || desc.includes('show');
  const cleanTitle = summary.title.replace(/\s*\([^)]+\)\s*$/, '').trim();
  const poster = isValidHttpsImageUrl(summary.originalimage?.source || summary.thumbnail?.source);

  return {
    match: {
      imdbId: qid ?? 'wikipedia',
      imdbUrl: sourceUrl,
      sourceLabel: 'Wikipedia',
      title: cleanTitle,
      mediaType: isSeries ? 'series' : 'movie',
      overview: (summary.extract ?? '').trim().slice(0, 1500),
      releaseYear: year,
      runtimeMinutes: duration,
      genres: Array.from(genres).slice(0, 5),
      rating: null,
      posterUrl: poster,
      cast: null,
    },
    candidates: [],
  };
}

async function resolveFromLetterboxdUrl(slug: string, sourceUrl: string): Promise<ImdbLookupResult> {
  const html = await fetchHtmlWithTimeout(`https://letterboxd.com/film/${encodeURIComponent(slug)}/`);
  if (!html) {
    return resolveByImdbIdOrQuery('search', slug.replace(/-/g, ' '), 'movie', 'Letterboxd');
  }

  const ldObjects = extractJsonLdObjects(html);
  const movieLd = ldObjects.find((o) => o['@type'] === 'Movie') ?? ldObjects[0];
  const imdbMatch = html.match(/imdb\.com\/title\/(tt\d{6,10})/i);
  const imdbId = imdbMatch?.[1]?.toLowerCase() ?? null;

  const ogTitle = extractMetaTag(html, 'og:title');
  const titleYearMatch = ogTitle?.match(/^(.*?)\s*\((\d{4})\)$/);
  const ldTitle = typeof movieLd?.['name'] === 'string' ? movieLd['name'].trim() : null;
  const title = ldTitle || titleYearMatch?.[1]?.trim() || ogTitle || slug.replace(/-/g, ' ');
  const year = titleYearMatch?.[2] ? Number.parseInt(titleYearMatch[2], 10) : null;
  const overview =
    (typeof movieLd?.['description'] === 'string' ? stripHtmlToPlainText(movieLd['description']) : null) ||
    extractMetaTag(html, 'og:description') ||
    '';

  const genres = Array.isArray(movieLd?.['genre'])
    ? (movieLd['genre'] as unknown[])
        .map((g) => (typeof g === 'string' ? normalizeGenreLabel(g) : ''))
        .filter(Boolean)
        .slice(0, 5)
    : [];

  const aggRating = movieLd?.['aggregateRating'] as { ratingValue?: number | string } | undefined;
  const rating =
    aggRating?.ratingValue != null && Number.isFinite(Number(aggRating.ratingValue))
      ? (Number(aggRating.ratingValue) * 2).toFixed(1)
      : null;

  const ldImage = typeof movieLd?.['image'] === 'string' ? isValidHttpsImageUrl(movieLd['image']) : null;
  const ogImage = isValidHttpsImageUrl(extractMetaTag(html, 'og:image'));
  const letterboxdPoster = ldImage || ogImage;

  if (imdbId) {
    const enriched = await resolveByImdbIdOrQuery('id', imdbId, 'movie', 'Letterboxd');
    if (enriched.match) {
      return {
        ...enriched,
        match: {
          ...enriched.match,
          imdbUrl: sourceUrl,
          sourceLabel: 'Letterboxd + IMDb',
          title: title || enriched.match.title,
          overview: overview || enriched.match.overview,
          releaseYear: year ?? enriched.match.releaseYear,
          genres: genres.length > 0 ? genres : enriched.match.genres,
          rating: rating ?? enriched.match.rating,
          posterUrl: letterboxdPoster || enriched.match.posterUrl,
        },
      };
    }
  }

  return {
    match: {
      imdbId: imdbId ?? `lb-${slug}`,
      imdbUrl: sourceUrl,
      sourceLabel: 'Letterboxd',
      title,
      mediaType: 'movie',
      overview,
      releaseYear: year,
      runtimeMinutes: null,
      genres,
      rating,
      posterUrl: letterboxdPoster,
      cast: null,
    },
    candidates: [],
  };
}

async function resolveFromAllocineUrl(
  allocinePath: string,
  mediaType: 'movie' | 'series',
  sourceUrl: string,
): Promise<ImdbLookupResult> {
  const html = await fetchHtmlWithTimeout(`https://www.allocine.fr${allocinePath}`);
  if (!html) {
    return { match: null, candidates: [], error: 'Could not load that AlloCiné page.' };
  }

  const ldObjects = extractJsonLdObjects(html);
  const mediaLd = ldObjects.find((o) => o['@type'] === 'Movie' || o['@type'] === 'TVSeries');
  const title =
    (typeof mediaLd?.['name'] === 'string' ? stripHtmlToPlainText(mediaLd['name']) : null) ||
    extractMetaTag(html, 'og:title') ||
    '';
  if (!title) {
    return { match: null, candidates: [], error: 'Could not extract title details from that AlloCiné page.' };
  }

  const overview =
    (typeof mediaLd?.['description'] === 'string' ? stripHtmlToPlainText(mediaLd['description']) : null) ||
    extractMetaTag(html, 'og:description') ||
    '';

  const imageObj = mediaLd?.['image'] as { url?: string } | string | undefined;
  const rawImage = typeof imageObj === 'string' ? imageObj : imageObj?.url;
  const posterUrl = isValidHttpsImageUrl(rawImage) || isValidHttpsImageUrl(extractMetaTag(html, 'og:image'));

  const rawGenres = mediaLd?.['genre'];
  const genres = (Array.isArray(rawGenres) ? rawGenres : typeof rawGenres === 'string' ? [rawGenres] : [])
    .map((g) => (typeof g === 'string' ? normalizeGenreLabel(g) : ''))
    .filter(Boolean)
    .slice(0, 5);

  let releaseYear: number | null = null;
  if (typeof mediaLd?.['datePublished'] === 'string') {
    const ym = mediaLd['datePublished'].match(/(\d{4})/);
    if (ym?.[1]) releaseYear = Number.parseInt(ym[1], 10);
  }
  if (!releaseYear) {
    const pageTitle = extractMetaTag(html, 'og:title') || '';
    const titleTagMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] ?? '';
    const ym = (pageTitle + ' ' + titleTagMatch).match(/\b(19\d{2}|20\d{2})\b/);
    if (ym?.[1]) releaseYear = Number.parseInt(ym[1], 10);
  }

  const runtimeMinutes =
    typeof mediaLd?.['duration'] === 'string' ? parseIsoDurationMinutes(mediaLd['duration']) : null;

  const aggRating = mediaLd?.['aggregateRating'] as { ratingValue?: number | string } | undefined;
  const rating =
    aggRating?.ratingValue != null && Number.isFinite(Number(aggRating.ratingValue))
      ? (Number(aggRating.ratingValue) * 2).toFixed(1)
      : null;

  // Enrich missing runtime/year/cover via IMDb suggestion if needed
  let enrichedRuntime = runtimeMinutes;
  let enrichedYear = releaseYear;
  let enrichedPoster = posterUrl;
  if (!enrichedRuntime || !enrichedYear || !enrichedPoster) {
    const fallback = await resolveByImdbIdOrQuery('search', title, mediaType, 'AlloCiné');
    if (fallback.match) {
      if (!enrichedRuntime) enrichedRuntime = fallback.match.runtimeMinutes;
      if (!enrichedYear) enrichedYear = fallback.match.releaseYear;
      if (!enrichedPoster) enrichedPoster = fallback.match.posterUrl;
    }
  }

  return {
    match: {
      imdbId: allocinePath,
      imdbUrl: sourceUrl,
      sourceLabel: 'AlloCiné',
      title,
      mediaType,
      overview,
      releaseYear: enrichedYear,
      runtimeMinutes: enrichedRuntime,
      genres,
      rating,
      posterUrl: enrichedPoster,
      cast: null,
    },
    candidates: [],
  };
}

async function resolveFromYouTubeUrl(videoId: string, sourceUrl: string): Promise<ImdbLookupResult> {
  const yt = await fetchYouTubeVideoMetadata(videoId);
  if (!yt.title && !yt.overview && !yt.thumbnailUrl) {
    return { match: null, candidates: [], error: 'Could not read metadata from that YouTube video.' };
  }
  return {
    match: {
      imdbId: `yt-${videoId}`,
      imdbUrl: sourceUrl,
      sourceLabel: 'YouTube',
      title: yt.title || `YouTube Video (${videoId})`,
      mediaType: 'movie',
      overview: yt.overview ?? '',
      releaseYear: yt.releaseYear,
      runtimeMinutes: yt.durationMinutes,
      genres: yt.genres,
      rating: null,
      posterUrl: yt.thumbnailUrl,
      cast: yt.authorName,
    },
    candidates: [],
  };
}

async function resolveFromVimeoUrl(videoId: string, sourceUrl: string): Promise<ImdbLookupResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const oembedUrl = `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(`https://vimeo.com/${videoId}`)}`;
    const res = await fetch(oembedUrl, { signal: controller.signal });
    if (!res.ok) {
      return { match: null, candidates: [], error: 'Could not read metadata from that Vimeo video.' };
    }
    const data = (await res.json()) as {
      title?: string;
      description?: string;
      upload_date?: string;
      author_name?: string;
      duration?: number;
      thumbnail_url?: string;
    };
    const yearMatch = data.upload_date?.match(/^(\d{4})/);
    const releaseYear = yearMatch?.[1] ? Number.parseInt(yearMatch[1], 10) : null;
    const durationMinutes =
      typeof data.duration === 'number' && data.duration > 0 ? Math.max(1, Math.round(data.duration / 60)) : null;
    return {
      match: {
        imdbId: `vimeo-${videoId}`,
        imdbUrl: sourceUrl,
        sourceLabel: 'Vimeo',
        title: data.title?.trim() || `Vimeo Video (${videoId})`,
        mediaType: 'movie',
        overview: data.description?.trim().slice(0, 1500) || '',
        releaseYear,
        runtimeMinutes: durationMinutes,
        genres: [],
        rating: null,
        posterUrl: isValidHttpsImageUrl(data.thumbnail_url),
        cast: data.author_name?.trim() || null,
      },
      candidates: [],
    };
  } catch {
    return { match: null, candidates: [], error: 'Could not read metadata from that Vimeo video.' };
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchImdbMetadata(rawInput: string): Promise<ImdbLookupResult> {
  const parsed = parseMetadataSourceInput(rawInput);
  if (parsed.kind === 'error') {
    return { match: null, candidates: [], error: parsed.error };
  }

  switch (parsed.kind) {
    case 'imdb_id':
      return resolveByImdbIdOrQuery('id', parsed.imdbId, undefined, 'IMDb');
    case 'tvmaze_id':
      return resolveFromTvMazeUrl(parsed.showId, parsed.sourceUrl);
    case 'tmdb_slug':
      return resolveByImdbIdOrQuery('search', parsed.query, parsed.preferredType, 'TMDb + IMDb');
    case 'wikipedia':
      return resolveFromWikipediaUrl(parsed.lang, parsed.pageTitle, parsed.sourceUrl);
    case 'letterboxd':
      return resolveFromLetterboxdUrl(parsed.slug, parsed.sourceUrl);
    case 'allocine':
      return resolveFromAllocineUrl(parsed.allocinePath, parsed.mediaType, parsed.sourceUrl);
    case 'youtube':
      return resolveFromYouTubeUrl(parsed.videoId, parsed.sourceUrl);
    case 'vimeo':
      return resolveFromVimeoUrl(parsed.videoId, parsed.sourceUrl);
    case 'search':
      return resolveByImdbIdOrQuery('search', parsed.query, parsed.preferredType, 'IMDb');
  }
}
