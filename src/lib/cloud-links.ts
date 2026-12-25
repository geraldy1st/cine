export type CloudProvider =
  | 'google_drive'
  | 'dropbox'
  | 'mega'
  | 'pcloud'
  | 'kdrive'
  | 'onedrive'
  | 'youtube'
  | 'vimeo'
  | 'hls'
  | 'dash'
  | 'direct';

export type StreamRenderMode = 'video' | 'embed' | 'hls' | 'dash';

export interface ParsedCloudLink {
  valid: boolean;
  provider: CloudProvider;
  providerLabel: string;
  renderMode: StreamRenderMode;
  originalUrl: string;
  playbackUrl: string;
  thumbnailUrl?: string;
  fileId?: string;
  pcloudRegion?: 'us' | 'eu';
  kdriveDriveId?: string;
  kdriveShareToken?: string;
  needsServerResolve?: boolean;
  hint: string;
  error?: string;
}

export const SUPPORTED_CLOUD_PROVIDERS: Array<{ id: CloudProvider; label: string; mode: string }> = [
  { id: 'google_drive', label: 'Google Drive', mode: 'Embedded player' },
  { id: 'dropbox', label: 'Dropbox', mode: 'Direct player' },
  { id: 'mega', label: 'MEGA', mode: 'Encrypted embed' },
  { id: 'pcloud', label: 'pCloud', mode: 'Direct stream' },
  { id: 'kdrive', label: 'Infomaniak kDrive', mode: 'Direct stream' },
  { id: 'onedrive', label: 'OneDrive', mode: 'Embedded player' },
  { id: 'youtube', label: 'YouTube', mode: 'Embedded player' },
  { id: 'vimeo', label: 'Vimeo', mode: 'Embedded player' },
  { id: 'hls', label: 'HLS / MP4 / WebM', mode: 'Adaptive player' },
];

export function parseCloudStreamLink(rawInput: string): ParsedCloudLink {
  const trimmed = rawInput.trim();
  const baseInvalid: ParsedCloudLink = {
    valid: false,
    provider: 'direct',
    providerLabel: 'Stream URL',
    renderMode: 'video',
    originalUrl: trimmed,
    playbackUrl: '',
    hint: '',
  };

  if (!trimmed) {
    return { ...baseInvalid, error: 'Enter a share link or direct video URL.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ...baseInvalid, error: 'Please paste a full URL starting with https://' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ...baseInvalid, error: 'Only HTTP and HTTPS links are supported.' };
  }

  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname;

  // 1. Google Drive
  if (host === 'drive.google.com' || host === 'docs.google.com') {
    const fileMatch = pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    const idParam = parsed.searchParams.get('id');
    const fileId = fileMatch?.[1] || idParam || '';
    if (!fileId) {
      return {
        ...baseInvalid,
        provider: 'google_drive',
        providerLabel: 'Google Drive',
        renderMode: 'embed',
        error: 'Paste a Google Drive file share link (containing /file/d/... or ?id=...). Folder links cannot play directly.',
      };
    }
    return {
      valid: true,
      provider: 'google_drive',
      providerLabel: 'Google Drive',
      renderMode: 'embed',
      originalUrl: trimmed,
      playbackUrl: `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`,
      thumbnailUrl: `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1000`,
      fileId,
      hint: 'Google Drive sharing must be set to "Anyone with the link" (Viewer).',
    };
  }

  // 2. Dropbox
  if (host === 'www.dropbox.com' || host === 'dropbox.com' || host === 'dl.dropboxusercontent.com') {
    const direct = new URL(parsed.toString());
    if (host === 'www.dropbox.com' || host === 'dropbox.com') {
      direct.searchParams.delete('dl');
      direct.searchParams.set('raw', '1');
    }
    const lowerPath = direct.pathname.toLowerCase();
    const isHls = lowerPath.endsWith('.m3u8');
    return {
      valid: true,
      provider: 'dropbox',
      providerLabel: 'Dropbox',
      renderMode: isHls ? 'hls' : 'video',
      originalUrl: trimmed,
      playbackUrl: direct.toString(),
      hint: 'Converted to a direct Dropbox stream (raw=1) for CINEVAULT player controls & resume.',
    };
  }

  // 3. MEGA
  if (host === 'mega.nz' || host === 'www.mega.nz' || host === 'mega.co.nz') {
    if (pathname.startsWith('/folder/')) {
      return {
        ...baseInvalid,
        provider: 'mega',
        providerLabel: 'MEGA',
        renderMode: 'embed',
        error: 'MEGA folder links cannot be streamed directly. Open the folder and copy a single video file link.',
      };
    }

    // Modern format: /file/<id>#<key> or /embed/<id>#<key>
    const modernMatch = pathname.match(/^\/(?:file|embed)\/([A-Za-z0-9_-]+)/);
    const hashKey = parsed.hash.replace(/^#/, '');
    if (modernMatch && hashKey) {
      return {
        valid: true,
        provider: 'mega',
        providerLabel: 'MEGA',
        renderMode: 'embed',
        originalUrl: trimmed,
        playbackUrl: `https://mega.nz/embed/${modernMatch[1]}#${hashKey}`,
        fileId: modernMatch[1],
        hint: 'Plays via MEGA encrypted embed player so decryption happens safely in your browser.',
      };
    }

    // Legacy format: /#!<id>!<key>
    const legacyMatch = parsed.hash.match(/^#!([A-Za-z0-9_-]+)!([A-Za-z0-9_-]+)/);
    if (legacyMatch) {
      return {
        valid: true,
        provider: 'mega',
        providerLabel: 'MEGA',
        renderMode: 'embed',
        originalUrl: trimmed,
        playbackUrl: `https://mega.nz/embed/${legacyMatch[1]}#${legacyMatch[2]}`,
        fileId: legacyMatch[1],
        hint: 'Converted legacy MEGA link to encrypted embed player.',
      };
    }

    return {
      ...baseInvalid,
      provider: 'mega',
      providerLabel: 'MEGA',
      renderMode: 'embed',
      error: 'Include the full MEGA file link including the decryption key after #.',
    };
  }

  // 4. pCloud
  if (host === 'filedn.com' || host.endsWith('.filedn.com')) {
    return {
      valid: true,
      provider: 'pcloud',
      providerLabel: 'pCloud',
      renderMode: pathname.toLowerCase().endsWith('.m3u8') ? 'hls' : 'video',
      originalUrl: trimmed,
      playbackUrl: parsed.toString(),
      hint: 'Direct pCloud CDN link streams natively in CINEVAULT player.',
    };
  }

  if (
    host === 'u.pcloud.link' ||
    host === 'e.pcloud.link' ||
    host === 'my.pcloud.com' ||
    host === 'my.pcloud.eu'
  ) {
    const code = parsed.searchParams.get('code') ?? '';
    if (!code || !/^[A-Za-z0-9]+$/.test(code)) {
      return {
        ...baseInvalid,
        provider: 'pcloud',
        providerLabel: 'pCloud',
        renderMode: 'video',
        error: 'Paste a pCloud public file link containing ?code=...',
      };
    }
    const region: 'us' | 'eu' = host === 'e.pcloud.link' || host === 'my.pcloud.eu' ? 'eu' : 'us';
    return {
      valid: true,
      provider: 'pcloud',
      providerLabel: 'pCloud',
      renderMode: 'video',
      originalUrl: trimmed,
      playbackUrl: parsed.toString(),
      fileId: code,
      pcloudRegion: region,
      needsServerResolve: true,
      hint: 'CINEVAULT resolves the pCloud public link to a direct video stream when playback starts.',
    };
  }

  // 4b. Infomaniak kDrive
  if (
    host === 'kdrive.infomaniak.com' ||
    host === 'drive.infomaniak.com' ||
    (host === 'ksuite.infomaniak.com' && pathname.startsWith('/kdrive/'))
  ) {
    const shareMatch = pathname.match(
      /(?:^\/kdrive)?\/app\/share\/(\d{1,20})\/([A-Za-z0-9-]{8,64})(?:\/(?:preview\/[a-z]+\/|files\/)(\d{1,20}))?\/?$/i,
    );
    if (!shareMatch) {
      return {
        ...baseInvalid,
        provider: 'kdrive',
        providerLabel: 'Infomaniak kDrive',
        renderMode: 'video',
        error:
          'Paste a public kDrive share link (containing /app/share/<drive-id>/<share-id>). Private drive links cannot stream without WebDAV.',
      };
    }
    const driveId = shareMatch[1];
    const shareToken = shareMatch[2];
    const fileId = shareMatch[3] || undefined;
    return {
      valid: true,
      provider: 'kdrive',
      providerLabel: 'Infomaniak kDrive',
      renderMode: 'video',
      originalUrl: trimmed,
      playbackUrl: parsed.toString(),
      thumbnailUrl: fileId
        ? `https://kdrive.infomaniak.com/2/app/${encodeURIComponent(driveId)}/share/${encodeURIComponent(shareToken)}/files/${encodeURIComponent(fileId)}/thumbnail`
        : undefined,
      fileId,
      kdriveDriveId: driveId,
      kdriveShareToken: shareToken,
      needsServerResolve: true,
      hint: 'CINEVAULT resolves the kDrive public link to a direct video stream when playback starts.',
    };
  }

  // 5. OneDrive
  if (host === 'onedrive.live.com' || host === '1drv.ms') {
    if (host === 'onedrive.live.com') {
      const embedUrl = new URL(parsed.toString());
      if (embedUrl.pathname.includes('/redir') || embedUrl.pathname.includes('/download')) {
        embedUrl.pathname = '/embed';
      }
      return {
        valid: true,
        provider: 'onedrive',
        providerLabel: 'OneDrive',
        renderMode: 'embed',
        originalUrl: trimmed,
        playbackUrl: embedUrl.toString(),
        hint: 'Plays via OneDrive embed view. Make sure the file is shared for viewing.',
      };
    }
    return {
      valid: true,
      provider: 'onedrive',
      providerLabel: 'OneDrive',
      renderMode: 'embed',
      originalUrl: trimmed,
      playbackUrl: parsed.toString(),
      hint: 'Tip: If a short 1drv.ms link blocks embedding, copy the Embed URL from OneDrive Share settings.',
    };
  }

  // 6. YouTube
  if (host === 'youtube.com' || host === 'www.youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') {
    let vid = '';
    if (host === 'youtu.be') {
      vid = pathname.replace(/^\//, '').split('/')[0] ?? '';
    } else if (pathname.startsWith('/embed/')) {
      vid = pathname.split('/')[2] ?? '';
    } else if (pathname.startsWith('/shorts/')) {
      vid = pathname.split('/')[2] ?? '';
    } else {
      vid = parsed.searchParams.get('v') ?? '';
    }
    if (vid && /^[A-Za-z0-9_-]{6,20}$/.test(vid)) {
      return {
        valid: true,
        provider: 'youtube',
        providerLabel: 'YouTube',
        renderMode: 'embed',
        originalUrl: trimmed,
        playbackUrl: `https://www.youtube-nocookie.com/embed/${vid}?autoplay=1&rel=0`,
        thumbnailUrl: `https://i.ytimg.com/vi/${encodeURIComponent(vid)}/hqdefault.jpg`,
        fileId: vid,
        hint: 'Plays via YouTube privacy-enhanced embedded player.',
      };
    }
  }

  // 7. Vimeo
  if (host === 'vimeo.com' || host === 'www.vimeo.com' || host === 'player.vimeo.com') {
    const match = pathname.match(/\/(?:video\/)?(\d+)/);
    if (match?.[1]) {
      return {
        valid: true,
        provider: 'vimeo',
        providerLabel: 'Vimeo',
        renderMode: 'embed',
        originalUrl: trimmed,
        playbackUrl: `https://player.vimeo.com/video/${match[1]}?autoplay=1`,
        fileId: match[1],
        hint: 'Plays via Vimeo embedded player.',
      };
    }
  }

  // 8. Adaptive HLS / MPEG-DASH / Direct video
  const lowerUrl = pathname.toLowerCase();
  if (lowerUrl.endsWith('.m3u8')) {
    return {
      valid: true,
      provider: 'hls',
      providerLabel: 'HLS Stream',
      renderMode: 'hls',
      originalUrl: trimmed,
      playbackUrl: parsed.toString(),
      hint: 'Adaptive HLS stream with automatic quality switching in CINEVAULT player.',
    };
  }

  if (lowerUrl.endsWith('.mpd')) {
    return {
      valid: true,
      provider: 'dash',
      providerLabel: 'MPEG-DASH',
      renderMode: 'dash',
      originalUrl: trimmed,
      playbackUrl: parsed.toString(),
      hint: 'MPEG-DASH adaptive stream URL.',
    };
  }

  return {
    valid: true,
    provider: 'direct',
    providerLabel: 'Direct Stream',
    renderMode: 'video',
    originalUrl: trimmed,
    playbackUrl: parsed.toString(),
    hint: 'Direct HTTPS video or podcast audio link (MP4, WebM, MOV, MP3, M4A, S3, R2, or WebDAV URL).',
  };
}
