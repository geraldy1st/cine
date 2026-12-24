import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Film,
  Globe,
  Image as ImageIcon,
  Link as LinkIcon,
  Loader2,
  Lock,
  Upload,
  X,
} from 'lucide-react';
import { getAuthToken, authFetch } from '../lib/firebase.ts';
import { parseCloudStreamLink, SUPPORTED_CLOUD_PROVIDERS } from '../lib/cloud-links.ts';
import type { EpisodeDTO, MediaItemDTO, MediaType } from '../types/media.ts';
import { formatBytes } from '../data/showcaseCatalog.ts';

interface UploadModalProps {
  open: boolean;
  attachItem?: MediaItemDTO | null;
  attachEpisode?: EpisodeDTO | null;
  parentCandidates?: MediaItemDTO[];
  onClose: () => void;
  onUploaded: () => Promise<void>;
}

const GENRE_PRESETS = [
  'Action',
  'Adventure',
  'Animation',
  'Comedy',
  'Documentary',
  'Drama',
  'Fantasy',
  'Horror',
  'Sci-Fi',
  'Thriller',
  'Family',
  'Personal',
];

function detectResolution(width: number, height: number): string {
  if (width >= 3800 || height >= 2000) return '4K';
  if (width >= 1900 || height >= 1000) return '1080p';
  if (width >= 1200 || height >= 700) return '720p';
  return height > 0 ? `${height}p` : 'SD';
}

function parseGenreList(selected: string[], customText: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...selected, ...customText.split(',')]) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export function UploadModal({
  open,
  attachItem,
  attachEpisode,
  parentCandidates = [],
  onClose,
  onUploaded,
}: UploadModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const posterInputRef = useRef<HTMLInputElement>(null);

  const [tab, setTab] = useState<'file' | 'url'>('file');
  const [dragging, setDragging] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [thumbnailDataUrl, setThumbnailDataUrl] = useState<string | null>(null);

  // Custom preview image uploaded by the user
  const [customPosterUrl, setCustomPosterUrl] = useState<string | null>(null);
  const [uploadingPoster, setUploadingPoster] = useState(false);

  // Auto-fetched preview image from YouTube / Vimeo / kDrive / Google Drive
  const [linkPreviewUrl, setLinkPreviewUrl] = useState<string | null>(null);
  const [fetchingPreview, setFetchingPreview] = useState(false);

  // Core metadata
  const [title, setTitle] = useState('');
  const [mediaType, setMediaType] = useState<MediaType>('movie');
  const [overview, setOverview] = useState('');
  const [releaseYear, setReleaseYear] = useState(String(new Date().getFullYear()));
  const [runtimeMinutes, setRuntimeMinutes] = useState('');
  const [selectedGenres, setSelectedGenres] = useState<string[]>([]);
  const [customGenres, setCustomGenres] = useState('');
  const [resolution, setResolution] = useState('');
  const [containerFormat, setContainerFormat] = useState('');
  const [streamUrl, setStreamUrl] = useState('');

  // Parent / Child episode mode for TV Shows & Personal videos
  const [hierarchyMode, setHierarchyMode] = useState<'parent' | 'episode'>('parent');
  const [parentSeriesId, setParentSeriesId] = useState('');
  const [seasonNumber, setSeasonNumber] = useState('1');
  const [episodeNumber, setEpisodeNumber] = useState('1');
  const [episodeTitle, setEpisodeTitle] = useState('');
  const [isPublic, setIsPublic] = useState(false);

  const [progress, setProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [probingFile, setProbingFile] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const matchingParents = useMemo(
    () =>
      parentCandidates.filter((p) =>
        mediaType === 'personal' ? p.mediaType === 'personal' : p.mediaType === 'series',
      ),
    [parentCandidates, mediaType],
  );

  // Default selected parent when switching into episode mode
  useEffect(() => {
    if (hierarchyMode !== 'episode') return;
    if (!matchingParents.some((p) => p.id === parentSeriesId)) {
      const first = matchingParents[0];
      setParentSeriesId(first ? first.id : '');
    }
  }, [hierarchyMode, matchingParents, parentSeriesId]);

  // Suggest next episode number automatically for the chosen parent
  useEffect(() => {
    if (hierarchyMode !== 'episode' || !parentSeriesId) return;
    const parent = matchingParents.find((p) => p.id === parentSeriesId);
    if (!parent?.seasons) return;
    const sNum = Math.max(1, Number.parseInt(seasonNumber, 10) || 1);
    const season = parent.seasons.find((s) => s.seasonNumber === sNum);
    const maxEp = (season?.episodes ?? []).reduce((m, e) => Math.max(m, e.episodeNumber), 0);
    setEpisodeNumber(String(maxEp + 1));
  }, [hierarchyMode, parentSeriesId, seasonNumber, matchingParents]);

  // Reset state cleanly when modal opens
  useEffect(() => {
    if (!open) return;
    setError(null);
    setFile(null);
    setThumbnailDataUrl(null);
    setCustomPosterUrl(null);
    setLinkPreviewUrl(null);
    setTitle('');
    setOverview('');
    setSelectedGenres([]);
    setCustomGenres('');
    setRuntimeMinutes('');
    setResolution('');
    setContainerFormat('');
    setStreamUrl('');
    setProbingFile(false);
    setHierarchyMode('parent');
    setSeasonNumber('1');
    setEpisodeNumber('1');
    setEpisodeTitle('');
    setIsPublic(false);
    setProgress(0);
    if (attachItem) {
      setMediaType(attachItem.mediaType);
    } else {
      setMediaType('movie');
    }
  }, [open, attachItem]);

  // Auto-resolve link preview thumbnail (YouTube, Vimeo, kDrive, Google Drive)
  useEffect(() => {
    if (!open || tab !== 'url') return;
    const trimmed = streamUrl.trim();
    if (!trimmed) {
      setLinkPreviewUrl(null);
      setFetchingPreview(false);
      return;
    }
    const parsed = parseCloudStreamLink(trimmed);
    if (!parsed.valid) {
      setLinkPreviewUrl(null);
      setFetchingPreview(false);
      return;
    }
    // Immediate optimistic preview for deterministic providers (YouTube / Google Drive / kDrive w/ fileId)
    if (parsed.thumbnailUrl) {
      setLinkPreviewUrl(parsed.thumbnailUrl);
    } else {
      setLinkPreviewUrl(null);
    }

    const timer = window.setTimeout(async () => {
      setFetchingPreview(true);
      try {
        const res = await authFetch('/api/links/preview', {
          method: 'POST',
          body: JSON.stringify({ url: trimmed }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          thumbnailUrl?: string | null;
          suggestedTitle?: string | null;
          durationMinutes?: number | null;
          resolution?: string | null;
        };
        if (data.thumbnailUrl) {
          setLinkPreviewUrl(data.thumbnailUrl);
        }
        if (data.suggestedTitle && !attachItem) {
          setTitle((cur) => (cur.trim() ? cur : data.suggestedTitle ?? ''));
        }
        if (data.durationMinutes) {
          setRuntimeMinutes(String(data.durationMinutes));
        }
        if (data.resolution) {
          setResolution((cur) => (cur.trim() ? cur : data.resolution ?? ''));
        }
      } catch {
        // Keep optimistic thumbnail if preview lookup fails
      } finally {
        setFetchingPreview(false);
      }
    }, 450);

    return () => window.clearTimeout(timer);
  }, [open, tab, streamUrl, attachItem]);

  if (!open) return null;

  const isAddingChildEpisode =
    !attachItem && !attachEpisode && (mediaType === 'series' || mediaType === 'personal') && hierarchyMode === 'episode';
  const requiresGenres = !attachItem && !attachEpisode && !isAddingChildEpisode;
  const resolvedGenres = parseGenreList(selectedGenres, customGenres);
  const activePreviewImage =
    customPosterUrl || (tab === 'url' ? linkPreviewUrl : thumbnailDataUrl) || null;

  const toggleGenre = (genre: string) => {
    setSelectedGenres((prev) =>
      prev.includes(genre) ? prev.filter((g) => g !== genre) : [...prev, genre],
    );
    setError(null);
  };

  const handlePosterSelect = async (selected: File) => {
    setError(null);
    setUploadingPoster(true);
    try {
      const token = await getAuthToken();
      if (!token) throw new Error('Please sign in to upload a preview image.');
      const formData = new FormData();
      formData.append('poster', selected);
      const res = await fetch('/api/uploads/poster', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const data = (await res.json()) as { posterUrl?: string; error?: string };
      if (!res.ok || !data.posterUrl) {
        throw new Error(data.error || 'Could not upload preview image.');
      }
      setCustomPosterUrl(data.posterUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview image upload failed.');
    } finally {
      setUploadingPoster(false);
    }
  };

  const inspectVideoFile = (selected: File) => {
    setError(null);
    setFile(selected);
    setRuntimeMinutes('');
    setResolution('');
    setThumbnailDataUrl(null);
    setProbingFile(true);
    const ext = selected.name.split('.').pop()?.toLowerCase() ?? 'mp4';
    setContainerFormat(ext);
    if (!title && !attachItem) {
      setTitle(selected.name.replace(/\.[^.]+$/, '').replace(/[._-]+/g, ' ').trim());
    }

    const objectUrl = URL.createObjectURL(selected);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.src = objectUrl;
    video.onloadedmetadata = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        setRuntimeMinutes(String(Math.max(1, Math.round(video.duration / 60))));
      }
      if (video.videoWidth && video.videoHeight) {
        setResolution(detectResolution(video.videoWidth, video.videoHeight));
      }
      setProbingFile(false);
      video.currentTime = Math.min(2, (video.duration || 4) * 0.15);
    };
    video.onseeked = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = Math.round((video.videoHeight / Math.max(1, video.videoWidth)) * 640) || 360;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          setThumbnailDataUrl(canvas.toDataURL('image/jpeg', 0.82));
        }
      } catch {
        // Skip thumbnail extraction if browser cannot decode container
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    video.onerror = () => {
      setProbingFile(false);
      URL.revokeObjectURL(objectUrl);
    };
  };

  const handleUploadFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError('Please select or drop a video file first.');
      return;
    }
    if (isAddingChildEpisode && !parentSeriesId) {
      setError(
        `Create a parent ${mediaType === 'personal' ? 'Personal' : 'TV Show'} title first before adding episodes.`,
      );
      return;
    }
    if (requiresGenres && resolvedGenres.length === 0) {
      setError('Please select or enter at least one genre.');
      return;
    }
    setError(null);
    setUploading(true);
    setProgress(0);
    try {
      const token = await getAuthToken();
      if (!token) throw new Error('Please sign in to upload videos.');

      const formData = new FormData();
      formData.append('video', file);
      formData.append('title', attachItem?.title ?? (title.trim() || file.name));
      formData.append('mediaType', attachItem?.mediaType ?? mediaType);
      formData.append('overview', overview.trim());
      if (releaseYear) formData.append('releaseYear', releaseYear);
      if (runtimeMinutes) formData.append('runtimeMinutes', runtimeMinutes);
      if (resolvedGenres.length > 0) formData.append('genres', resolvedGenres.join(','));
      if (resolution) formData.append('resolution', resolution);
      if (!attachItem && !attachEpisode && !isAddingChildEpisode) {
        formData.append('isPublic', String(isPublic));
      }
      if (customPosterUrl) {
        formData.append('posterUrl', customPosterUrl);
      } else if (thumbnailDataUrl) {
        formData.append('thumbnailDataUrl', thumbnailDataUrl);
      }
      if (attachEpisode) {
        formData.append('attachToEpisodeId', attachEpisode.id);
      } else if (attachItem) {
        formData.append('attachToItemId', attachItem.id);
      } else if (isAddingChildEpisode) {
        formData.append('parentSeriesId', parentSeriesId);
        formData.append('seasonNumber', seasonNumber || '1');
        formData.append('episodeNumber', episodeNumber || '1');
      } else if (mediaType === 'series' || mediaType === 'personal') {
        formData.append('seasonNumber', seasonNumber || '1');
        formData.append('episodeNumber', episodeNumber || '1');
        if (episodeTitle.trim()) formData.append('episodeTitle', episodeTitle.trim());
      }

      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/uploads/video');
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        xhr.upload.onprogress = (evt) => {
          if (evt.lengthComputable) {
            setProgress(Math.round((evt.loaded / evt.total) * 100));
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve();
          } else {
            try {
              const data = JSON.parse(xhr.responseText) as { error?: string };
              reject(new Error(data.error || 'Upload failed.'));
            } catch {
              reject(new Error('Upload failed. Please verify file format and size.'));
            }
          }
        };
        xhr.onerror = () => reject(new Error('Network error while uploading video.'));
        xhr.send(formData);
      });

      await onUploaded();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleLinkUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const detected = parseCloudStreamLink(streamUrl);
    if (!detected.valid) {
      setError(detected.error || 'Enter a valid cloud share link or direct stream URL.');
      return;
    }
    if (isAddingChildEpisode && !parentSeriesId) {
      setError(
        `Create a parent ${mediaType === 'personal' ? 'Personal' : 'TV Show'} title first before adding episodes.`,
      );
      return;
    }
    if (requiresGenres && resolvedGenres.length === 0) {
      setError('Please select or enter at least one genre.');
      return;
    }

    setError(null);
    setUploading(true);
    try {
      const chosenPoster = customPosterUrl || linkPreviewUrl || detected.thumbnailUrl || null;

      if (attachItem && !attachEpisode) {
        const res = await authFetch(`/api/media/${attachItem.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            streamUrl: detected.originalUrl,
            containerFormat: detected.provider === 'direct' ? attachItem.containerFormat : detected.provider,
            resolution: resolution || attachItem.resolution,
            posterUrl: customPosterUrl || attachItem.posterUrl || chosenPoster,
          }),
        });
        if (!res.ok) {
          const d = (await res.json()) as { error?: string };
          throw new Error(d.error || 'Failed to attach stream URL.');
        }
      } else if (isAddingChildEpisode) {
        const res = await authFetch(`/api/media/${parentSeriesId}/episodes`, {
          method: 'POST',
          body: JSON.stringify({
            seasonNumber: Math.max(1, Number.parseInt(seasonNumber, 10) || 1),
            episodeNumber: Math.max(1, Number.parseInt(episodeNumber, 10) || 1),
            episodeTitle: title.trim() || 'Untitled Episode',
            overview: overview.trim(),
            runtimeMinutes: runtimeMinutes ? Number.parseInt(runtimeMinutes, 10) : null,
            resolution: resolution || null,
            streamUrl: detected.originalUrl,
            stillUrl: chosenPoster,
          }),
        });
        if (!res.ok) {
          const d = (await res.json()) as { error?: string };
          throw new Error(d.error || 'Failed to add episode.');
        }
      } else {
        const res = await authFetch('/api/media', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim() || 'Untitled Stream',
            mediaType,
            overview: overview.trim(),
            releaseYear: releaseYear ? Number.parseInt(releaseYear, 10) : null,
            runtimeMinutes: runtimeMinutes ? Number.parseInt(runtimeMinutes, 10) : null,
            genres: resolvedGenres,
            resolution: resolution || null,
            posterUrl: chosenPoster,
            backdropUrl: chosenPoster,
            isPublic,
            seasonNumber:
              mediaType === 'series' || mediaType === 'personal'
                ? Math.max(1, Number.parseInt(seasonNumber, 10) || 1)
                : undefined,
            episodeNumber:
              mediaType === 'series' || mediaType === 'personal'
                ? Math.max(1, Number.parseInt(episodeNumber, 10) || 1)
                : undefined,
            episodeTitle:
              (mediaType === 'series' || mediaType === 'personal') && episodeTitle.trim()
                ? episodeTitle.trim()
                : undefined,
            containerFormat:
              detected.provider === 'hls'
                ? 'hls'
                : detected.provider === 'dash'
                  ? 'dash'
                  : detected.provider === 'direct'
                    ? 'mp4'
                    : detected.provider,
            streamUrl: detected.originalUrl,
          }),
        });
        if (!res.ok) {
          const d = (await res.json()) as { error?: string };
          throw new Error(d.error || 'Failed to add stream.');
        }
      }
      await onUploaded();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save stream.');
    } finally {
      setUploading(false);
    }
  };

  const renderPreviewImageSection = () => (
    <div className="p-3.5 rounded-xl bg-[#18181C]/80 border border-white/10">
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <span className="text-xs font-medium text-[#D4D4D8]">Preview Image</span>
        <div className="flex items-center gap-2">
          {customPosterUrl && (
            <button
              type="button"
              onClick={() => setCustomPosterUrl(null)}
              className="text-[11px] text-[#A1A1AA] hover:text-white cursor-pointer"
            >
              Use Auto
            </button>
          )}
          <input
            ref={posterInputRef}
            type="file"
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              const img = e.target.files?.[0];
              if (img) void handlePosterSelect(img);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={uploadingPoster}
            onClick={() => posterInputRef.current?.click()}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/18 text-[11px] font-medium text-white transition-colors cursor-pointer disabled:opacity-50"
          >
            {uploadingPoster ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <ImageIcon className="w-3 h-3" />
            )}
            {customPosterUrl ? 'Replace Image' : 'Upload Preview Image'}
          </button>
        </div>
      </div>

      <div className="flex items-center gap-3.5">
        <div className="w-32 aspect-video rounded-lg overflow-hidden bg-[#101014] border border-white/8 shrink-0 flex items-center justify-center relative">
          {activePreviewImage ? (
            <img
              src={activePreviewImage}
              alt="Preview thumbnail"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = 'none';
              }}
            />
          ) : fetchingPreview ? (
            <Loader2 className="w-4 h-4 text-[#71717A] animate-spin" />
          ) : (
            <ImageIcon className="w-5 h-5 text-[#52525B]" />
          )}
        </div>
        <p className="text-[11px] text-[#A1A1AA] leading-relaxed">
          {customPosterUrl
            ? 'Using your custom uploaded preview image.'
            : activePreviewImage
              ? tab === 'url'
                ? 'Automatically fetched from your video link. Upload an image above to override it.'
                : 'Auto-extracted frame from your video file. Upload an image above to override it.'
              : tab === 'url'
                ? 'Preview images load automatically for YouTube, Vimeo, kDrive, and Google Drive links—or upload your own JPG, PNG, or WebP.'
                : 'Upload a custom JPG, PNG, or WebP preview image (or drop a video file to auto-extract a frame).'}
        </p>
      </div>
    </div>
  );

  const renderParentChildSelector = () => {
    if (attachItem || attachEpisode || (mediaType !== 'series' && mediaType !== 'personal')) {
      return null;
    }
    const kindLabel = mediaType === 'personal' ? 'Personal Series' : 'TV Show';
    return (
      <div className="space-y-3 p-3.5 rounded-xl bg-[#18181C]/70 border border-white/8">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-[#D4D4D8]">Organization</span>
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#101014] border border-white/10">
            <button
              type="button"
              onClick={() => setHierarchyMode('parent')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                hierarchyMode === 'parent'
                  ? 'bg-white/14 text-white'
                  : 'text-[#A1A1AA] hover:text-white'
              }`}
            >
              New Parent {kindLabel}
            </button>
            <button
              type="button"
              onClick={() => setHierarchyMode('episode')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                hierarchyMode === 'episode'
                  ? 'bg-white/14 text-white'
                  : 'text-[#A1A1AA] hover:text-white'
              }`}
            >
              Episode of Existing
            </button>
          </div>
        </div>

        {hierarchyMode === 'parent' ? (
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <div>
              <label className="block text-[11px] text-[#A1A1AA] mb-1">First Season #</label>
              <input
                type="number"
                min={1}
                value={seasonNumber}
                onChange={(e) => setSeasonNumber(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-xs text-white font-mono tabular-nums focus:outline-none focus:border-[#E11D48]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#A1A1AA] mb-1">First Episode #</label>
              <input
                type="number"
                min={1}
                value={episodeNumber}
                onChange={(e) => setEpisodeNumber(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-xs text-white font-mono tabular-nums focus:outline-none focus:border-[#E11D48]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-[#A1A1AA] mb-1">First Episode Title (optional)</label>
              <input
                value={episodeTitle}
                onChange={(e) => setEpisodeTitle(e.target.value)}
                placeholder="e.g. Pilot"
                className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-xs text-white focus:outline-none focus:border-[#E11D48]"
              />
            </div>
          </div>
        ) : matchingParents.length === 0 ? (
          <p className="text-[11px] text-[#FDA4AF]">
            No parent {kindLabel} exists yet. Create a New Parent {kindLabel} first, then add episodes underneath it.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-[#A1A1AA] mb-1">Parent {kindLabel}</label>
              <select
                value={parentSeriesId}
                onChange={(e) => setParentSeriesId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-xs text-white focus:outline-none focus:border-[#E11D48]"
              >
                {matchingParents.map((p) => {
                  const sCount = p.seasons?.length ?? 0;
                  const eCount = (p.seasons ?? []).reduce((sum, s) => sum + s.episodes.length, 0);
                  return (
                    <option key={p.id} value={p.id}>
                      {p.title} ({sCount}S · {eCount}E)
                    </option>
                  );
                })}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#A1A1AA] mb-1">Season #</label>
              <input
                type="number"
                min={1}
                value={seasonNumber}
                onChange={(e) => setSeasonNumber(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-xs text-white font-mono tabular-nums focus:outline-none focus:border-[#E11D48]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#A1A1AA] mb-1">Episode #</label>
              <input
                type="number"
                min={1}
                value={episodeNumber}
                onChange={(e) => setEpisodeNumber(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-xs text-white font-mono tabular-nums focus:outline-none focus:border-[#E11D48]"
              />
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderGenreField = () => {
    if (!requiresGenres) return null;
    return (
      <div className="sm:col-span-2 space-y-2">
        <div className="flex items-center justify-between">
          <label className="block text-xs text-[#A1A1AA]">
            Genres <span className="text-[#E11D48]">*</span>
          </label>
          <span className="text-[11px] text-[#71717A]">
            {resolvedGenres.length > 0
              ? `${resolvedGenres.length} selected`
              : 'Required — pick at least one'}
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {GENRE_PRESETS.map((genre) => {
            const active = selectedGenres.includes(genre);
            return (
              <button
                key={genre}
                type="button"
                onClick={() => toggleGenre(genre)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer border ${
                  active
                    ? 'bg-[#E11D48] border-[#E11D48] text-white'
                    : 'bg-[#18181C] border-white/10 text-[#D4D4D8] hover:border-white/25 hover:text-white'
                }`}
              >
                {genre}
              </button>
            );
          })}
        </div>
        <input
          value={customGenres}
          onChange={(e) => {
            setCustomGenres(e.target.value);
            setError(null);
          }}
          placeholder="Add custom genres (comma separated)"
          className="w-full px-3 py-2 rounded-lg bg-[#18181C] border border-white/10 text-xs text-white focus:outline-none focus:border-[#E11D48]"
        />
      </div>
    );
  };

  const renderVisibilityField = () => {
    if (!requiresGenres) return null;
    return (
      <div className="sm:col-span-2 p-3.5 rounded-xl bg-[#18181C]/70 border border-white/8 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[#D4D4D8]">Visibility</span>
          <span className="text-[11px] text-[#71717A]">You can change this anytime later</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setIsPublic(false)}
            className={`flex items-start gap-2.5 p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
              !isPublic
                ? 'bg-white/10 border-[#E11D48] text-white'
                : 'bg-[#101014] border-white/10 text-[#A1A1AA] hover:text-white'
            }`}
          >
            <Lock className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-semibold">Private</div>
              <div className="text-[11px] text-[#71717A]">Only you can see and stream</div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => setIsPublic(true)}
            className={`flex items-start gap-2.5 p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
              isPublic
                ? 'bg-white/10 border-[#E11D48] text-white'
                : 'bg-[#101014] border-white/10 text-[#A1A1AA] hover:text-white'
            }`}
          >
            <Globe className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-semibold">Public</div>
              <div className="text-[11px] text-[#71717A]">All signed-in users can watch</div>
            </div>
          </button>
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/82 backdrop-blur-sm overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-title"
    >
      <div className="relative w-full max-w-2xl rounded-2xl bg-[#121215] border border-white/10 p-6 sm:p-7 shadow-2xl my-auto max-h-[92vh] overflow-y-auto">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close upload modal"
          className="absolute top-4 right-4 p-2 rounded-lg text-[#A1A1AA] hover:text-white hover:bg-white/8 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <h2 id="upload-title" className="font-display text-xl font-bold text-white pr-8">
          {attachEpisode
            ? `Attach Video · E${attachEpisode.episodeNumber}: ${attachEpisode.title}`
            : attachItem
              ? `Attach Video · ${attachItem.title}`
              : 'Add Media to Library'}
        </h2>
        <p className="text-xs text-[#A1A1AA] mt-1">
          Upload video files or paste a share link from YouTube, Vimeo, Google Drive, Dropbox, MEGA, pCloud, Infomaniak kDrive, or any HTTPS/HLS stream.
        </p>

        <div className="mt-5 flex items-center gap-1 p-1 rounded-lg bg-[#18181C] w-fit">
          <button
            type="button"
            onClick={() => setTab('file')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              tab === 'file' ? 'bg-white/12 text-white' : 'text-[#A1A1AA] hover:text-white'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            Upload File
          </button>
          <button
            type="button"
            onClick={() => setTab('url')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              tab === 'url' ? 'bg-white/12 text-white' : 'text-[#A1A1AA] hover:text-white'
            }`}
          >
            <LinkIcon className="w-3.5 h-3.5" />
            Cloud / Stream Link
          </button>
        </div>

        {tab === 'file' ? (
          <form onSubmit={handleUploadFile} className="mt-5 space-y-4">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) inspectVideoFile(dropped);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`border border-dashed rounded-xl p-5 text-center cursor-pointer transition-colors ${
                dragging
                  ? 'border-[#E11D48] bg-[#E11D48]/10'
                  : 'border-white/15 bg-[#18181C]/60 hover:border-white/30'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".mp4,.webm,.mov,.mkv,video/*"
                className="hidden"
                onChange={(e) => {
                  const selected = e.target.files?.[0];
                  if (selected) inspectVideoFile(selected);
                }}
              />
              {file ? (
                <div className="flex items-center gap-4 text-left">
                  <div className="w-20 aspect-video rounded-lg bg-[#101014] flex items-center justify-center shrink-0 overflow-hidden">
                    {activePreviewImage ? (
                      <img
                        src={activePreviewImage}
                        alt="Video preview"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Film className="w-5 h-5 text-[#71717A]" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-white truncate">{file.name}</p>
                    <p className="font-mono text-xs text-[#A1A1AA] mt-0.5 tabular-nums">
                      {containerFormat.toUpperCase()} · {formatBytes(file.size)}
                      {resolution ? ` · ${resolution}` : ''}
                      {runtimeMinutes
                        ? ` · ${runtimeMinutes}m`
                        : probingFile
                          ? ' · Detecting duration...'
                          : ' · Duration auto-detected on upload'}
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  <Upload className="w-7 h-7 text-[#71717A] mx-auto mb-2" />
                  <p className="text-sm font-medium text-[#E4E4E7]">Drop a video file or click to browse</p>
                  <p className="text-xs text-[#71717A] mt-1">
                    MP4, WebM, MOV, MKV · Auto-detects format, duration & thumbnail
                  </p>
                </>
              )}
            </div>

            {renderPreviewImageSection()}

            {!attachItem && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[#A1A1AA] mb-1">Category</label>
                    <select
                      value={mediaType}
                      onChange={(e) => {
                        const next = e.target.value as MediaType;
                        setMediaType(next);
                        if (next === 'movie') setHierarchyMode('parent');
                      }}
                      className="w-full px-3 py-2 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
                    >
                      <option value="movie">Movie</option>
                      <option value="series">TV Show</option>
                      <option value="personal">Personal Video</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-[#A1A1AA] mb-1">Release year</label>
                    <input
                      type="number"
                      value={releaseYear}
                      onChange={(e) => setReleaseYear(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white font-mono tabular-nums focus:outline-none focus:border-[#E11D48]"
                    />
                  </div>
                </div>

                {renderParentChildSelector()}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs text-[#A1A1AA] mb-1">
                      {isAddingChildEpisode ? 'Episode Title' : 'Title'} <span className="text-[#E11D48]">*</span>
                    </label>
                    <input
                      required
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder={isAddingChildEpisode ? 'Episode title' : 'Movie, show, or personal series title'}
                      className="w-full px-3 py-2 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
                    />
                  </div>
                  {renderGenreField()}
                  {renderVisibilityField()}
                  <div className="sm:col-span-2">
                    <label className="block text-xs text-[#A1A1AA] mb-1">Description</label>
                    <textarea
                      rows={2}
                      value={overview}
                      onChange={(e) => setOverview(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
                    />
                  </div>
                </div>
              </div>
            )}

            {uploading && (
              <div>
                <div className="flex justify-between text-xs text-[#D4D4D8] mb-1.5 font-mono tabular-nums">
                  <span>Uploading media...</span>
                  <span>{progress}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-[#E11D48] transition-all duration-150"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            )}

            {error && (
              <div className="p-3 rounded-lg bg-[#E11D48]/10 border border-[#E11D48]/30 text-xs text-[#FDA4AF]">
                {error}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg text-xs text-[#A1A1AA] hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={uploading || !file || uploadingPoster}
                className="flex items-center gap-2 px-5 py-2 rounded-lg bg-[#E11D48] hover:bg-[#F43F5E] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {uploading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {uploading ? 'Uploading...' : isAddingChildEpisode ? 'Upload Episode' : 'Upload Video'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleLinkUrl} className="mt-5 space-y-4">
            <div>
              <label className="block text-xs text-[#A1A1AA] mb-1">
                Cloud share link or direct stream URL
              </label>
              <input
                required
                value={streamUrl}
                onChange={(e) => {
                  setStreamUrl(e.target.value);
                  setError(null);
                }}
                placeholder="https://youtube.com/watch?v=... or Vimeo / Google Drive / Dropbox / MEGA / pCloud / kDrive"
                className="w-full px-3 py-2.5 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#E11D48]"
              />
              {streamUrl.trim() ? (() => {
                const detected = parseCloudStreamLink(streamUrl);
                return detected.valid ? (
                  <div className="mt-2 p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-300 flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold">{detected.providerLabel}</span>
                      <span aria-hidden="true"> · </span>
                      <span>
                        {detected.renderMode === 'embed'
                          ? 'Embedded player'
                          : detected.renderMode === 'hls'
                            ? 'Adaptive HLS player'
                            : 'Direct CINEVAULT player'}
                        {runtimeMinutes ? ` · ${runtimeMinutes}m` : fetchingPreview ? ' · Detecting duration...' : ''}
                      </span>
                      <p className="text-[11px] text-emerald-200/80 mt-0.5">{detected.hint}</p>
                    </div>
                  </div>
                ) : (
                  <div className="mt-2 p-2.5 rounded-lg bg-[#E11D48]/10 border border-[#E11D48]/30 text-xs text-[#FDA4AF] flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{detected.error}</span>
                  </div>
                );
              })() : (
                <p className="mt-2 text-[11px] text-[#71717A] leading-relaxed">
                  Supported: {SUPPORTED_CLOUD_PROVIDERS.map((p) => p.label).join(' · ')}
                </p>
              )}
            </div>

            {renderPreviewImageSection()}

            {!attachItem && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[#A1A1AA] mb-1">Category</label>
                    <select
                      value={mediaType}
                      onChange={(e) => {
                        const next = e.target.value as MediaType;
                        setMediaType(next);
                        if (next === 'movie') setHierarchyMode('parent');
                      }}
                      className="w-full px-3 py-2 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
                    >
                      <option value="movie">Movie</option>
                      <option value="series">TV Show</option>
                      <option value="personal">Personal Video</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-[#A1A1AA] mb-1">Resolution</label>
                    <input
                      value={resolution}
                      onChange={(e) => setResolution(e.target.value)}
                      placeholder="4K HDR"
                      className="w-full px-3 py-2 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
                    />
                  </div>
                </div>

                {renderParentChildSelector()}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs text-[#A1A1AA] mb-1">
                      {isAddingChildEpisode ? 'Episode Title' : 'Title'} <span className="text-[#E11D48]">*</span>
                    </label>
                    <input
                      required
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder={isAddingChildEpisode ? 'Episode title' : 'Stream title'}
                      className="w-full px-3 py-2 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
                    />
                  </div>
                  {renderGenreField()}
                  {renderVisibilityField()}
                  <div className="sm:col-span-2">
                    <label className="block text-xs text-[#A1A1AA] mb-1">Description</label>
                    <textarea
                      rows={2}
                      value={overview}
                      onChange={(e) => setOverview(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
                    />
                  </div>
                </div>
              </div>
            )}

            {error && (
              <div className="p-3 rounded-lg bg-[#E11D48]/10 border border-[#E11D48]/30 text-xs text-[#FDA4AF]">
                {error}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg text-xs text-[#A1A1AA] hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={uploading || uploadingPoster}
                className="flex items-center gap-2 px-5 py-2 rounded-lg bg-[#F4F4F5] hover:bg-white text-[#09090B] text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {uploading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {isAddingChildEpisode ? 'Save Episode' : 'Save Stream'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
