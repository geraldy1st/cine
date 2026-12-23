import React, { useRef, useState } from 'react';
import { CheckCircle2, AlertCircle, Film, Link as LinkIcon, Loader2, Upload, X } from 'lucide-react';
import { getAuthToken, authFetch } from '../lib/firebase.ts';
import { parseCloudStreamLink, SUPPORTED_CLOUD_PROVIDERS } from '../lib/cloud-links.ts';
import type { EpisodeDTO, MediaItemDTO, MediaType } from '../types/media.ts';
import { formatBytes } from '../data/showcaseCatalog.ts';

interface UploadModalProps {
  open: boolean;
  attachItem?: MediaItemDTO | null;
  attachEpisode?: EpisodeDTO | null;
  onClose: () => void;
  onUploaded: () => Promise<void>;
}

function detectResolution(width: number, height: number): string {
  if (width >= 3800 || height >= 2000) return '4K';
  if (width >= 1900 || height >= 1000) return '1080p';
  if (width >= 1200 || height >= 700) return '720p';
  return height > 0 ? `${height}p` : 'SD';
}

export function UploadModal({ open, attachItem, attachEpisode, onClose, onUploaded }: UploadModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<'file' | 'url'>('file');
  const [dragging, setDragging] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [thumbnailDataUrl, setThumbnailDataUrl] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [mediaType, setMediaType] = useState<MediaType>('movie');
  const [overview, setOverview] = useState('');
  const [releaseYear, setReleaseYear] = useState(String(new Date().getFullYear()));
  const [runtimeMinutes, setRuntimeMinutes] = useState('');
  const [genres, setGenres] = useState('');
  const [resolution, setResolution] = useState('');
  const [containerFormat, setContainerFormat] = useState('');
  const [streamUrl, setStreamUrl] = useState('');
  const [progress, setProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const inspectVideoFile = (selected: File) => {
    setError(null);
    setFile(selected);
    const ext = selected.name.split('.').pop()?.toLowerCase() ?? 'mp4';
    setContainerFormat(ext);
    if (!title && !attachItem) {
      setTitle(selected.name.replace(/\.[^.]+$/, '').replace(/[._-]+/g, ' ').trim());
    }

    // Attempt client-side duration, resolution & thumbnail frame extraction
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
      URL.revokeObjectURL(objectUrl);
    };
  };

  const handleUploadFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError('Please select or drop a video file first.');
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
      if (genres) formData.append('genres', genres);
      if (resolution) formData.append('resolution', resolution);
      if (thumbnailDataUrl) formData.append('thumbnailDataUrl', thumbnailDataUrl);
      if (attachEpisode) {
        formData.append('attachToEpisodeId', attachEpisode.id);
      } else if (attachItem) {
        formData.append('attachToItemId', attachItem.id);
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
      setFile(null);
      setThumbnailDataUrl(null);
      setTitle('');
      setOverview('');
      setProgress(0);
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
    setError(null);
    setUploading(true);
    try {
      if (attachItem && !attachEpisode) {
        const res = await authFetch(`/api/media/${attachItem.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            streamUrl: detected.originalUrl,
            containerFormat: detected.provider === 'direct' ? attachItem.containerFormat : detected.provider,
            resolution: resolution || attachItem.resolution,
          }),
        });
        if (!res.ok) {
          const d = (await res.json()) as { error?: string };
          throw new Error(d.error || 'Failed to attach stream URL.');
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
            genres: genres
              .split(',')
              .map((g) => g.trim())
              .filter(Boolean),
            resolution: resolution || null,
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
      setStreamUrl('');
      setTitle('');
      setOverview('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save stream.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/82 backdrop-blur-sm overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-title"
    >
      <div className="relative w-full max-w-xl rounded-2xl bg-[#121215] border border-white/10 p-6 sm:p-7 shadow-2xl my-auto">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close upload modal"
          className="absolute top-4 right-4 p-2 rounded-lg text-[#A1A1AA] hover:text-white hover:bg-white/8 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <h2 id="upload-title" className="font-display text-xl font-bold text-white">
          {attachEpisode
            ? `Attach Video · E${attachEpisode.episodeNumber}: ${attachEpisode.title}`
            : attachItem
              ? `Attach Video · ${attachItem.title}`
              : 'Add Media to Library'}
        </h2>
        <p className="text-xs text-[#A1A1AA] mt-1">
          Upload video files or paste a share link from Google Drive, Dropbox, MEGA, pCloud, OneDrive, or any HTTPS/HLS stream.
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
              className={`border border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors ${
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
                  {thumbnailDataUrl ? (
                    <img
                      src={thumbnailDataUrl}
                      alt="Extracted frame preview"
                      className="w-24 aspect-video rounded-lg object-cover shrink-0 bg-black"
                    />
                  ) : (
                    <div className="w-24 aspect-video rounded-lg bg-[#101014] flex items-center justify-center shrink-0">
                      <Film className="w-5 h-5 text-[#71717A]" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-white truncate">{file.name}</p>
                    <p className="font-mono text-xs text-[#A1A1AA] mt-0.5 tabular-nums">
                      {containerFormat.toUpperCase()} · {formatBytes(file.size)}
                      {resolution ? ` · ${resolution}` : ''}
                      {runtimeMinutes ? ` · ${runtimeMinutes}m` : ''}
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

            {!attachItem && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs text-[#A1A1AA] mb-1">Title</label>
                  <input
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Movie or video title"
                    className="w-full px-3 py-2 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#A1A1AA] mb-1">Category</label>
                  <select
                    value={mediaType}
                    onChange={(e) => setMediaType(e.target.value as MediaType)}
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
                <div className="sm:col-span-2">
                  <label className="block text-xs text-[#A1A1AA] mb-1">Genres (comma separated)</label>
                  <input
                    value={genres}
                    onChange={(e) => setGenres(e.target.value)}
                    placeholder="Documentary, Travel, Sci-Fi"
                    className="w-full px-3 py-2 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
                  />
                </div>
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
                disabled={uploading || !file}
                className="flex items-center gap-2 px-5 py-2 rounded-lg bg-[#E11D48] hover:bg-[#F43F5E] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {uploading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {uploading ? 'Uploading...' : 'Upload Video'}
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
                placeholder="https://drive.google.com/file/d/... or Dropbox / MEGA / pCloud / .m3u8"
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

            {!attachItem && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs text-[#A1A1AA] mb-1">Title</label>
                  <input
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Stream title"
                    className="w-full px-3 py-2 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#A1A1AA] mb-1">Category</label>
                  <select
                    value={mediaType}
                    onChange={(e) => setMediaType(e.target.value as MediaType)}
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
                disabled={uploading}
                className="flex items-center gap-2 px-5 py-2 rounded-lg bg-[#F4F4F5] hover:bg-white text-[#09090B] text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {uploading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Save Stream
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
