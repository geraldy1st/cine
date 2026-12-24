import React, { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ArrowLeft,
  Check,
  ExternalLink,
  Languages,
  Maximize2,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  SkipBack,
  SkipForward,
  Subtitles,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { EpisodeDTO, MediaItemDTO, PlaybackMode } from '../types/media.ts';
import { formatTimecode } from '../data/showcaseCatalog.ts';

interface VideoPlayerProps {
  item: MediaItemDTO;
  episode?: EpisodeDTO | null;
  streamUrl: string | null;
  originalUrl?: string | null;
  streamMode: PlaybackMode;
  providerLabel?: string | null;
  streamHint?: string | null;
  defaultSpeed?: number;
  defaultSubtitleLang?: string;
  autoplayNext?: boolean;
  onClose: () => void;
  onSaveProgress: (positionSeconds: number, durationSeconds: number) => void;
  onNextEpisode?: (episode: EpisodeDTO) => void;
  onAttachVideo?: () => void;
  onOpenLiveTranslate?: () => void;
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export function VideoPlayer({
  item,
  episode,
  streamUrl,
  originalUrl,
  streamMode,
  providerLabel,
  streamHint,
  defaultSpeed = 1,
  defaultSubtitleLang = 'off',
  autoplayNext = true,
  onClose,
  onSaveProgress,
  onNextEpisode,
  onAttachVideo,
  onOpenLiveTranslate,
}: VideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const lastSavedRef = useRef<number>(0);

  const isEmbed = streamMode === 'embed' && Boolean(streamUrl);
  const isPreview = !isEmbed && (streamMode === 'preview' || !streamUrl);
  const fallbackDuration = (episode?.runtimeMinutes ?? item.runtimeMinutes ?? 120) * 60;
  const initialPosition = episode?.progress?.positionSeconds ?? item.progress?.positionSeconds ?? 0;

  const subtitleTracks = React.useMemo(
    () =>
      (item.tracks ?? []).filter(
        (t) =>
          t.trackType === 'subtitle' &&
          (episode ? t.episodeId === episode.id || !t.episodeId : !t.episodeId),
      ),
    [item.tracks, episode],
  );

  const initialSubtitleLang = React.useMemo(() => {
    if (defaultSubtitleLang && defaultSubtitleLang !== 'off') {
      const preferred = subtitleTracks.find(
        (t) => t.language.toLowerCase() === defaultSubtitleLang.toLowerCase(),
      );
      if (preferred) return preferred.language;
    }
    const markedDefault = subtitleTracks.find((t) => t.isDefault);
    return markedDefault ? markedDefault.language : 'off';
  }, [defaultSubtitleLang, subtitleTracks]);

  const [playing, setPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(initialPosition > 5 ? initialPosition : 0);
  const [duration, setDuration] = useState(fallbackDuration);
  const [volume, setVolume] = useState(0.85);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(defaultSpeed);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [subtitleLang, setSubtitleLang] = useState<string>(initialSubtitleLang);
  const [showSubtitleMenu, setShowSubtitleMenu] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [nextCountdown, setNextCountdown] = useState<number | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);

  useEffect(() => {
    setSubtitleLang(initialSubtitleLang);
  }, [initialSubtitleLang]);

  // Locate current season number and next episode for auto-advance
  const episodeSeasonNumber = episode
    ? item.seasons?.find((s) => s.id === episode.seasonId)?.seasonNumber ?? 1
    : null;

  const nextEpisode = (() => {
    if (!episode || !item.seasons) return null;
    const allEps = item.seasons.flatMap((s) => s.episodes);
    const idx = allEps.findIndex((e) => e.id === episode.id);
    return idx >= 0 && idx < allEps.length - 1 ? allEps[idx + 1] : null;
  })();

  const resetHideTimer = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      if (playing && !showSpeedMenu && !showSubtitleMenu) setControlsVisible(false);
    }, 3200);
  }, [playing, showSpeedMenu, showSubtitleMenu]);

  const applySubtitleSelection = useCallback((lang: string) => {
    const video = videoRef.current;
    if (!video || !video.textTracks) return;
    for (let i = 0; i < video.textTracks.length; i += 1) {
      const track = video.textTracks[i];
      if (!track) continue;
      const trackLang = (track.language || '').toLowerCase();
      track.mode = lang !== 'off' && trackLang === lang.toLowerCase() ? 'showing' : 'hidden';
    }
  }, []);

  useEffect(() => {
    applySubtitleSelection(subtitleLang);
  }, [subtitleLang, subtitleTracks, applySubtitleSelection]);

  // Attach real HLS or progressive media stream
  useEffect(() => {
    const video = videoRef.current;
    if (isPreview || !video || !streamUrl) return;
    setStreamError(null);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const isHls = streamMode === 'hls' || streamUrl.toLowerCase().includes('.m3u8');
    if (isHls && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true });
      hlsRef.current = hls;
      hls.loadSource(streamUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (initialPosition > 5 && initialPosition < (video.duration || fallbackDuration) - 10) {
          video.currentTime = initialPosition;
        }
        video.playbackRate = speed;
        video.play().catch(() => setPlaying(false));
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (data.fatal) {
          setStreamError('Unable to load adaptive HLS stream. Check source URL and CORS settings.');
        }
      });
    } else {
      video.src = streamUrl;
      video.onloadedmetadata = () => {
        setDuration(video.duration || fallbackDuration);
        if (initialPosition > 5 && initialPosition < video.duration - 10) {
          video.currentTime = initialPosition;
        }
        video.playbackRate = speed;
        applySubtitleSelection(subtitleLang);
        video.play().catch(() => setPlaying(false));
      };
      video.onerror = () => {
        setStreamError('This browser could not decode the selected video file or URL (MKV may require MP4/WebM or HLS).');
      };
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [streamUrl, streamMode, isPreview]);

  // Simulated smooth playback timer only when in honest Preview mode
  useEffect(() => {
    if (!isPreview || !playing) return;
    const interval = window.setInterval(() => {
      setCurrentTime((prev) => {
        const next = prev + speed;
        if (next >= duration) {
          setPlaying(false);
          if (nextEpisode && autoplayNext) setNextCountdown(8);
          return duration;
        }
        if (Math.abs(next - lastSavedRef.current) >= 12) {
          lastSavedRef.current = next;
          onSaveProgress(next, duration);
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isPreview, playing, speed, duration, nextEpisode, autoplayNext, onSaveProgress]);

  // Sync volume & speed onto real video element
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = muted ? 0 : volume;
    video.muted = muted;
    video.playbackRate = speed;
  }, [volume, muted, speed]);

  // Next-episode countdown
  useEffect(() => {
    if (nextCountdown === null || !nextEpisode || !onNextEpisode) return;
    if (nextCountdown <= 0) {
      setNextCountdown(null);
      onNextEpisode(nextEpisode);
      return;
    }
    const timer = window.setTimeout(() => setNextCountdown((c) => (c !== null ? c - 1 : null)), 1000);
    return () => window.clearTimeout(timer);
  }, [nextCountdown, nextEpisode, onNextEpisode]);

  const togglePlay = useCallback(() => {
    if (isPreview) {
      setPlaying((p) => !p);
      resetHideTimer();
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {});
      setPlaying(true);
    } else {
      video.pause();
      setPlaying(false);
      onSaveProgress(video.currentTime, video.duration || duration);
    }
    resetHideTimer();
  }, [isPreview, resetHideTimer, onSaveProgress, duration]);

  const seek = useCallback(
    (targetSeconds: number) => {
      const clamped = Math.max(0, Math.min(duration, targetSeconds));
      setCurrentTime(clamped);
      if (videoRef.current && !isPreview) {
        videoRef.current.currentTime = clamped;
      }
      resetHideTimer();
    },
    [duration, isPreview, resetHideTimer],
  );

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  const togglePiP = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      // Ignore unsupported PiP errors
    }
  }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      switch (e.key.toLowerCase()) {
        case ' ':
        case 'k':
          e.preventDefault();
          togglePlay();
          break;
        case 'arrowleft':
          e.preventDefault();
          seek(currentTime - 10);
          break;
        case 'arrowright':
          e.preventDefault();
          seek(currentTime + 10);
          break;
        case 'arrowup':
          e.preventDefault();
          setVolume((v) => Math.min(1, Number((v + 0.1).toFixed(2))));
          setMuted(false);
          break;
        case 'arrowdown':
          e.preventDefault();
          setVolume((v) => Math.max(0, Number((v - 0.1).toFixed(2))));
          break;
        case 'm':
          setMuted((m) => !m);
          break;
        case 'f':
          toggleFullscreen();
          break;
        case 'c': {
          const cycle = ['off', ...subtitleTracks.map((t) => t.language)];
          if (cycle.length > 1) {
            const curIdx = cycle.findIndex((c) => c.toLowerCase() === subtitleLang.toLowerCase());
            const nextLang = cycle[(curIdx + 1) % cycle.length] ?? 'off';
            setSubtitleLang(nextLang);
          } else {
            setShowSubtitleMenu((v) => !v);
          }
          break;
        }
        case 'escape':
          if (!document.fullscreenElement) {
            onSaveProgress(currentTime, duration);
            onClose();
          }
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay, seek, currentTime, duration, toggleFullscreen, onSaveProgress, onClose, subtitleLang, subtitleTracks]);

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  if (isEmbed && streamUrl) {
    return (
      <div
        ref={containerRef}
        className="fixed inset-0 z-[60] bg-black flex flex-col overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label={`Playing ${item.title}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 bg-[#09090B] border-b border-white/10 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-2 text-sm font-medium text-white hover:text-[#E4E4E7] transition-colors cursor-pointer min-w-0"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span className="truncate max-w-[240px] sm:max-w-md">
              {item.title}
              {episode ? ` — S${episodeSeasonNumber} · E${episode.episodeNumber}: ${episode.title}` : ''}
            </span>
          </button>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {providerLabel && (
              <span className="hidden sm:inline text-xs font-mono text-[#A1A1AA]">
                {providerLabel}
              </span>
            )}
            {onOpenLiveTranslate && (
              <button
                type="button"
                onClick={onOpenLiveTranslate}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/18 text-xs font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
              >
                <Languages className="w-3.5 h-3.5 text-[#E11D48]" />
                <span className="hidden sm:inline">Live Translate</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onSaveProgress(duration, duration);
                onClose();
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/18 text-xs font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              Mark Watched
            </button>
            {nextEpisode && onNextEpisode && (
              <button
                type="button"
                onClick={() => onNextEpisode(nextEpisode)}
                className="px-3 py-1.5 rounded-lg bg-[#F4F4F5] hover:bg-white text-[#09090B] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                Next Ep
              </button>
            )}
            {(originalUrl || streamUrl) && (
              <a
                href={originalUrl || streamUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/6 hover:bg-white/12 text-xs text-[#D4D4D8] hover:text-white transition-colors whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Open Source</span>
              </a>
            )}
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              className="p-1.5 rounded-lg text-[#D4D4D8] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <div className="relative flex-1 bg-black">
          <iframe
            src={streamUrl}
            title={item.title}
            className="w-full h-full border-0"
            allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            sandbox="allow-scripts allow-same-origin allow-presentation allow-forms allow-popups"
          />
        </div>

        {streamHint && (
          <div className="px-5 py-2 bg-[#09090B] border-t border-white/8 text-[11px] text-[#A1A1AA] flex items-center justify-between gap-4 shrink-0">
            <span className="truncate">{streamHint}</span>
            <span className="hidden sm:inline text-[#71717A] whitespace-nowrap">
              If video stays blank, check file sharing permissions or click Open Source.
            </span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onMouseMove={resetHideTimer}
      className="fixed inset-0 z-[60] bg-black flex items-center justify-center select-none overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={`Playing ${item.title}`}
    >
      {/* Video or Preview Canvas */}
      {isPreview ? (
        <div
          className="relative w-full h-full flex items-center justify-center cursor-pointer"
          onClick={togglePlay}
        >
          {(episode?.stillUrl || item.backdropUrl || item.posterUrl) && (
            <img
              src={episode?.stillUrl || item.backdropUrl || item.posterUrl || ''}
              alt={item.title}
              referrerPolicy="no-referrer"
              className={`w-full h-full object-cover transition-transform duration-1000 ${
                playing ? 'scale-105' : 'scale-100 opacity-75'
              }`}
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-black/55" />
          <div className="relative z-10 text-center px-6 max-w-lg">
            <p className="font-mono text-xs tracking-wider text-[#F4F4F5]/75 mb-2 uppercase">
              Preview Player · No Video File Attached
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
              {item.title}
              {episode ? ` · E${episode.episodeNumber}` : ''}
            </h2>
            <p className="mt-2 text-sm text-[#D4D4D8]">
              Attach an MP4/WebM/HLS file to this title to stream directly with hardware decoding and HTTP Range seeking.
            </p>
            {onAttachVideo && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onClose();
                  onAttachVideo();
                }}
                className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#F4F4F5] hover:bg-white text-[#09090B] text-sm font-semibold transition-colors cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                Attach Video File
              </button>
            )}
          </div>
        </div>
      ) : (
        <video
          ref={videoRef}
          className="w-full h-full object-contain bg-black cursor-pointer"
          playsInline
          onClick={togglePlay}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            setCurrentTime(v.currentTime);
            if (Math.abs(v.currentTime - lastSavedRef.current) >= 10) {
              lastSavedRef.current = v.currentTime;
              onSaveProgress(v.currentTime, v.duration || duration);
            }
          }}
          onEnded={() => {
            setPlaying(false);
            onSaveProgress(duration, duration);
            if (nextEpisode && autoplayNext) setNextCountdown(8);
          }}
        >
          {subtitleTracks.map((t) => (
            <track
              key={t.id}
              kind="subtitles"
              src={t.trackRef}
              srcLang={t.language}
              label={t.label}
              default={subtitleLang !== 'off' && t.language.toLowerCase() === subtitleLang.toLowerCase()}
            />
          ))}
        </video>
      )}

      {/* Subtle subtitle indicator when enabled in preview */}
      {subtitleLang !== 'off' && isPreview && (
        <div className="pointer-events-none absolute bottom-24 left-1/2 -translate-x-1/2 px-4 py-1.5 rounded bg-black/70 text-sm text-white text-center max-w-xl">
          Subtitles ({subtitleTracks.find((t) => t.language === subtitleLang)?.label || subtitleLang.toUpperCase()}) · Attach a video file to display captions.
        </div>
      )}

      {/* Stream Error Banner */}
      {streamError && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 z-30 max-w-md px-4 py-3 rounded-xl bg-[#18181C]/95 border border-[#E11D48]/50 text-xs text-[#FDA4AF] text-center">
          {streamError}
        </div>
      )}

      {/* Auto Next Episode Card */}
      {nextCountdown !== null && nextEpisode && onNextEpisode && (
        <div className="absolute bottom-24 right-6 z-30 w-72 p-4 rounded-xl bg-[#121215]/95 border border-white/15 shadow-2xl">
          <p className="text-xs text-[#A1A1AA]">Next episode in {nextCountdown}s</p>
          <p className="font-display text-sm font-semibold text-white mt-1 truncate">
            E{nextEpisode.episodeNumber}. {nextEpisode.title}
          </p>
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNextEpisode(nextEpisode)}
              className="flex-1 py-2 rounded-lg bg-[#F4F4F5] text-[#09090B] text-xs font-semibold cursor-pointer"
            >
              Play Next
            </button>
            <button
              type="button"
              onClick={() => setNextCountdown(null)}
              className="px-3 py-2 rounded-lg bg-white/10 text-white text-xs cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Top Overlay Bar */}
      <div
        className={`absolute top-0 left-0 right-0 z-20 flex items-center justify-between gap-4 px-5 py-4 bg-gradient-to-b from-black/85 to-transparent transition-opacity duration-200 ${
          controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            onSaveProgress(currentTime, duration);
            onClose();
          }}
          className="flex items-center gap-2 text-sm font-medium text-white hover:text-[#E4E4E7] transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-5 h-5" />
          <span className="truncate max-w-[260px] sm:max-w-md">
            {item.title}
            {episode ? ` — S${episodeSeasonNumber} · E${episode.episodeNumber}: ${episode.title}` : ''}
          </span>
        </button>

        <span className="font-mono text-xs text-[#D4D4D8] uppercase hidden sm:inline">
          {providerLabel || (streamMode === 'hls' ? 'HLS Adaptive' : streamMode === 'dash' ? 'MPEG-DASH' : isPreview ? 'Preview' : 'Direct Stream')}
        </span>
      </div>

      {/* Bottom Controls */}
      <div
        className={`absolute bottom-0 left-0 right-0 z-20 px-5 pt-10 pb-5 bg-gradient-to-t from-black/92 via-black/60 to-transparent transition-opacity duration-200 ${
          controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Scrubbing Bar */}
        <div className="mb-3 flex items-center gap-3">
          <span className="font-mono tabular-nums text-xs text-[#E4E4E7] w-14 text-right">
            {formatTimecode(currentTime)}
          </span>
          <div className="relative flex-1 flex items-center group/seek">
            <div className="w-full h-1 group-hover/seek:h-1.5 bg-white/25 rounded-full overflow-hidden transition-all">
              <div className="h-full bg-[#E11D48]" style={{ width: `${progressPct}%` }} />
            </div>
            <input
              type="range"
              aria-label="Seek timeline"
              min={0}
              max={duration}
              step={1}
              value={Math.min(duration, currentTime)}
              onChange={(e) => seek(Number(e.target.value))}
              className="absolute inset-0 w-full h-6 opacity-0 cursor-pointer"
            />
          </div>
          <span className="font-mono tabular-nums text-xs text-[#A1A1AA] w-14">
            {formatTimecode(duration)}
          </span>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? 'Pause' : 'Play'}
              className="p-2 rounded-lg text-white hover:bg-white/12 transition-colors cursor-pointer"
            >
              {playing ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current" />}
            </button>
            <button
              type="button"
              onClick={() => seek(currentTime - 10)}
              aria-label="Back 10 seconds"
              className="p-2 rounded-lg text-[#D4D4D8] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <SkipBack className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => seek(currentTime + 10)}
              aria-label="Forward 10 seconds"
              className="p-2 rounded-lg text-[#D4D4D8] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <SkipForward className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1.5 ml-1">
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                aria-label={muted ? 'Unmute' : 'Mute'}
                className="p-2 rounded-lg text-[#D4D4D8] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <input
                type="range"
                aria-label="Volume"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={(e) => {
                  setVolume(Number(e.target.value));
                  setMuted(false);
                }}
                className="hidden sm:block w-20 accent-[#E11D48] cursor-pointer"
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            {onOpenLiveTranslate && (
              <button
                type="button"
                onClick={onOpenLiveTranslate}
                aria-label="Live Translate"
                title="Live Translate"
                className="flex items-center gap-1 px-2 py-2 rounded-lg text-[#D4D4D8] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <Languages className="w-4 h-4 text-[#E11D48]" />
              </button>
            )}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowSubtitleMenu((v) => !v);
                  setShowSpeedMenu(false);
                }}
                aria-label="Subtitles"
                title="Subtitles (C)"
                className={`flex items-center gap-1 px-2 py-2 rounded-lg transition-colors cursor-pointer ${
                  subtitleLang !== 'off'
                    ? 'bg-white/18 text-white'
                    : 'text-[#D4D4D8] hover:text-white hover:bg-white/10'
                }`}
              >
                <Subtitles className="w-4 h-4" />
                {subtitleLang !== 'off' && (
                  <span className="hidden sm:inline font-mono text-[10px] uppercase">
                    {subtitleLang}
                  </span>
                )}
              </button>
              {showSubtitleMenu && (
                <div className="absolute bottom-11 right-0 w-52 rounded-xl bg-[#18181C] border border-white/10 py-1.5 shadow-2xl">
                  <div className="px-3 py-1 text-[10px] font-mono uppercase tracking-wider text-[#71717A]">
                    Subtitles
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSubtitleLang('off');
                      setShowSubtitleMenu(false);
                    }}
                    className={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between transition-colors cursor-pointer ${
                      subtitleLang === 'off' ? 'text-[#E11D48] bg-white/6' : 'text-[#E4E4E7] hover:bg-white/10'
                    }`}
                  >
                    <span>Off</span>
                    {subtitleLang === 'off' && <Check className="w-3.5 h-3.5" />}
                  </button>
                  {subtitleTracks.map((t) => {
                    const active = subtitleLang.toLowerCase() === t.language.toLowerCase();
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setSubtitleLang(t.language);
                          setShowSubtitleMenu(false);
                        }}
                        className={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between transition-colors cursor-pointer ${
                          active ? 'text-[#E11D48] bg-white/6' : 'text-[#E4E4E7] hover:bg-white/10'
                        }`}
                      >
                        <span className="truncate">
                          {t.label}{' '}
                          <span className="font-mono text-[10px] text-[#71717A] uppercase ml-1">
                            {t.language}
                          </span>
                        </span>
                        {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                  {subtitleTracks.length === 0 && (
                    <p className="px-3 py-2 text-[11px] text-[#71717A] leading-snug border-t border-white/8 mt-1">
                      No subtitle tracks yet. Add English, French, or Spanish (.vtt / .srt) inside title details.
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowSpeedMenu((v) => !v);
                  setShowSubtitleMenu(false);
                }}
                className="px-2.5 py-1.5 rounded-lg font-mono text-xs text-[#E4E4E7] hover:bg-white/12 transition-colors cursor-pointer"
              >
                {speed}×
              </button>
              {showSpeedMenu && (
                <div className="absolute bottom-10 right-0 w-24 rounded-xl bg-[#18181C] border border-white/10 py-1 shadow-xl">
                  {SPEEDS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        setSpeed(s);
                        setShowSpeedMenu(false);
                      }}
                      className={`w-full px-3 py-1.5 text-left font-mono text-xs transition-colors cursor-pointer ${
                        speed === s ? 'text-[#E11D48] bg-white/6' : 'text-[#E4E4E7] hover:bg-white/10'
                      }`}
                    >
                      {s}×
                    </button>
                  ))}
                </div>
              )}
            </div>

            {!isPreview && typeof document !== 'undefined' && document.pictureInPictureEnabled && (
              <button
                type="button"
                onClick={togglePiP}
                aria-label="Picture in Picture"
                className="p-2 rounded-lg text-[#D4D4D8] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <PictureInPicture2 className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              className="p-2 rounded-lg text-[#D4D4D8] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
