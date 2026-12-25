import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ArrowLeft,
  Check,
  ExternalLink,
  Film,
  Headphones,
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
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const AUDIO_EXTENSIONS = ['.mp3', '.m4a', '.aac', '.ogg', '.wav', '.opus'];

function isAudioFileSource(url: string | null | undefined, containerFormat?: string | null): boolean {
  const fmt = (containerFormat || '').toLowerCase().trim();
  if (['mp3', 'm4a', 'aac', 'ogg', 'wav', 'opus'].includes(fmt)) return true;
  if (!url) return false;
  const cleanUrl = url.split('?')[0]?.split('#')[0]?.toLowerCase() ?? '';
  return AUDIO_EXTENSIONS.some((ext) => cleanUrl.endsWith(ext));
}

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
}: VideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const lastSavedRef = useRef<number>(0);

  const isEmbed = streamMode === 'embed' && Boolean(streamUrl);
  const isPreview = !isEmbed && (streamMode === 'preview' || !streamUrl);
  const fallbackDuration = (episode?.runtimeMinutes ?? item.runtimeMinutes ?? 120) * 60;
  const initialPosition = episode?.progress?.positionSeconds ?? item.progress?.positionSeconds ?? 0;

  const isAudioFile = useMemo(
    () =>
      isAudioFileSource(streamUrl, episode?.containerFormat || item.containerFormat) ||
      isAudioFileSource(originalUrl),
    [streamUrl, originalUrl, episode?.containerFormat, item.containerFormat],
  );

  const [audioOnlyMode, setAudioOnlyMode] = useState<boolean>(isAudioFile);
  const resumePositionRef = useRef<number>(initialPosition > 5 ? initialPosition : 0);

  const subtitleTracks = useMemo(
    () =>
      (item.tracks ?? []).filter(
        (t) =>
          t.trackType === 'subtitle' &&
          (episode ? t.episodeId === episode.id || !t.episodeId : !t.episodeId),
      ),
    [item.tracks, episode],
  );

  const initialSubtitleLang = useMemo(() => {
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

  const playingRef = useRef(playing);
  const speedRef = useRef(speed);
  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);
  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  useEffect(() => {
    resumePositionRef.current = initialPosition > 5 ? initialPosition : 0;
    setCurrentTime(initialPosition > 5 ? initialPosition : 0);
    setDuration(fallbackDuration);
    setAudioOnlyMode(isAudioFile);
    setNextCountdown(null);
    setPlaying(true);
  }, [item.id, episode?.id, streamUrl, initialPosition, fallbackDuration, isAudioFile]);

  useEffect(() => {
    setSubtitleLang(initialSubtitleLang);
  }, [initialSubtitleLang]);

  const episodeSeasonNumber = episode
    ? item.seasons?.find((s) => s.id === episode.seasonId)?.seasonNumber ?? 1
    : null;

  const { previousEpisode, nextEpisode } = useMemo(() => {
    if (!episode || !item.seasons) return { previousEpisode: null, nextEpisode: null };
    const allEps = item.seasons.flatMap((s) => s.episodes);
    const idx = allEps.findIndex((e) => e.id === episode.id);
    return {
      previousEpisode: idx > 0 ? allEps[idx - 1] ?? null : null,
      nextEpisode: idx >= 0 && idx < allEps.length - 1 ? allEps[idx + 1] ?? null : null,
    };
  }, [episode, item.seasons]);

  const getActiveMedia = useCallback((): HTMLMediaElement | null => {
    return audioOnlyMode ? audioRef.current : videoRef.current;
  }, [audioOnlyMode]);

  const resetHideTimer = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    if (audioOnlyMode) return;
    hideTimerRef.current = window.setTimeout(() => {
      if (playing && !showSpeedMenu && !showSubtitleMenu) setControlsVisible(false);
    }, 3200);
  }, [audioOnlyMode, playing, showSpeedMenu, showSubtitleMenu]);

  useEffect(() => {
    if (audioOnlyMode) setControlsVisible(true);
  }, [audioOnlyMode]);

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

  const updateMediaSessionPosition = useCallback(
    (pos: number, durValue: number) => {
      if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
      if (typeof navigator.mediaSession.setPositionState !== 'function') return;
      const validDur = Number.isFinite(durValue) && durValue > 0 ? durValue : duration;
      if (!Number.isFinite(validDur) || validDur <= 0) return;
      try {
        navigator.mediaSession.setPositionState({
          duration: validDur,
          playbackRate: speedRef.current,
          position: Math.max(0, Math.min(validDur, pos)),
        });
      } catch {
        // Some browsers reject position updates during initial buffering
      }
    },
    [duration],
  );

  // Attach real HLS or progressive stream to <audio> (screen-off mode) or <video>
  useEffect(() => {
    const mediaEl = audioOnlyMode ? audioRef.current : videoRef.current;
    if (isPreview || isEmbed || !mediaEl || !streamUrl) return;
    setStreamError(null);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const seekStart = resumePositionRef.current;
    const isHls = streamMode === 'hls' || streamUrl.toLowerCase().includes('.m3u8');

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true });
      hlsRef.current = hls;
      hls.loadSource(streamUrl);
      hls.attachMedia(mediaEl);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        const targetDur = mediaEl.duration || fallbackDuration;
        if (seekStart > 5 && seekStart < targetDur - 10) {
          mediaEl.currentTime = seekStart;
        }
        mediaEl.playbackRate = speedRef.current;
        if (playingRef.current) {
          mediaEl.play().catch(() => setPlaying(false));
        }
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (data.fatal) {
          setStreamError('Unable to load adaptive HLS stream. Check source URL and CORS settings.');
        }
      });
    } else {
      mediaEl.src = streamUrl;
      mediaEl.onloadedmetadata = () => {
        const resolvedDur =
          Number.isFinite(mediaEl.duration) && mediaEl.duration > 0
            ? mediaEl.duration
            : fallbackDuration;
        setDuration(resolvedDur);
        if (seekStart > 5 && seekStart < resolvedDur - 10) {
          mediaEl.currentTime = seekStart;
        }
        mediaEl.playbackRate = speedRef.current;
        if (!audioOnlyMode) {
          applySubtitleSelection(subtitleLang);
        }
        updateMediaSessionPosition(mediaEl.currentTime, resolvedDur);
        if (playingRef.current) {
          mediaEl.play().catch(() => setPlaying(false));
        }
      };
      mediaEl.onerror = () => {
        setStreamError(
          audioOnlyMode
            ? 'This browser could not play this file in Screen-Off Audio mode.'
            : 'This browser could not decode the selected file or URL (MKV may require MP4/WebM or HLS).',
        );
      };
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      mediaEl.pause();
      mediaEl.removeAttribute('src');
      mediaEl.load();
    };
  }, [
    streamUrl,
    streamMode,
    isPreview,
    isEmbed,
    audioOnlyMode,
    fallbackDuration,
    applySubtitleSelection,
    subtitleLang,
    updateMediaSessionPosition,
  ]);

  // Simulated smooth playback timer only when in Preview mode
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

  // Sync volume & speed onto active media element
  useEffect(() => {
    const mediaEl = getActiveMedia();
    if (!mediaEl) return;
    mediaEl.volume = muted ? 0 : volume;
    mediaEl.muted = muted;
    mediaEl.playbackRate = speed;
    updateMediaSessionPosition(mediaEl.currentTime, mediaEl.duration || duration);
  }, [volume, muted, speed, getActiveMedia, duration, updateMediaSessionPosition]);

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
    const mediaEl = getActiveMedia();
    if (!mediaEl) return;
    if (mediaEl.paused) {
      mediaEl.play().catch(() => {});
      setPlaying(true);
    } else {
      mediaEl.pause();
      setPlaying(false);
      onSaveProgress(mediaEl.currentTime, mediaEl.duration || duration);
    }
    resetHideTimer();
  }, [isPreview, getActiveMedia, resetHideTimer, onSaveProgress, duration]);

  const seek = useCallback(
    (targetSeconds: number) => {
      const clamped = Math.max(0, Math.min(duration, targetSeconds));
      resumePositionRef.current = clamped;
      setCurrentTime(clamped);
      const mediaEl = getActiveMedia();
      if (mediaEl && !isPreview) {
        mediaEl.currentTime = clamped;
        updateMediaSessionPosition(clamped, mediaEl.duration || duration);
      }
      resetHideTimer();
    },
    [duration, isPreview, getActiveMedia, resetHideTimer, updateMediaSessionPosition],
  );

  const toggleAudioBackgroundMode = useCallback(() => {
    if (isPreview || isEmbed || isAudioFile) return;
    const mediaEl = getActiveMedia();
    if (mediaEl) {
      resumePositionRef.current = mediaEl.currentTime || currentTime;
      if (!mediaEl.paused) {
        playingRef.current = true;
      }
    } else {
      resumePositionRef.current = currentTime;
    }
    setShowSpeedMenu(false);
    setShowSubtitleMenu(false);
    setAudioOnlyMode((prev) => !prev);
  }, [isPreview, isEmbed, isAudioFile, getActiveMedia, currentTime]);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  const togglePiP = useCallback(async () => {
    const video = videoRef.current;
    if (!video || audioOnlyMode || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      // Ignore unsupported PiP errors
    }
  }, [audioOnlyMode]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // Wire OS lock-screen / Bluetooth Media Session controls
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (isPreview || isEmbed || !streamUrl) return;

    const rawArtwork = episode?.stillUrl || item.posterUrl || item.backdropUrl || '';
    let resolvedArtwork = '';
    if (rawArtwork) {
      try {
        resolvedArtwork = new URL(rawArtwork, window.location.origin).href;
      } catch {
        resolvedArtwork = rawArtwork;
      }
    }

    if (typeof window.MediaMetadata === 'function') {
      try {
        navigator.mediaSession.metadata = new window.MediaMetadata({
          title: episode ? episode.title : item.title,
          artist: episode
            ? item.title
            : item.mediaType === 'podcast'
              ? 'Podcast'
              : 'CINEVAULT',
          album:
            episode && episodeSeasonNumber
              ? `${item.title} · Season ${episodeSeasonNumber}`
              : item.title,
          artwork: resolvedArtwork ? [{ src: resolvedArtwork, sizes: '512x512' }] : [],
        });
      } catch {
        // Ignore MediaMetadata errors on older browsers
      }
    }

    const actions: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      [
        'play',
        () => {
          const el = getActiveMedia();
          if (el) {
            el.play().catch(() => {});
            setPlaying(true);
          }
        },
      ],
      [
        'pause',
        () => {
          const el = getActiveMedia();
          if (el) {
            el.pause();
            setPlaying(false);
            onSaveProgress(el.currentTime, el.duration || duration);
          }
        },
      ],
      [
        'seekbackward',
        (details) => {
          const el = getActiveMedia();
          const cur = el ? el.currentTime : currentTime;
          seek(cur - (details.seekOffset ?? 15));
        },
      ],
      [
        'seekforward',
        (details) => {
          const el = getActiveMedia();
          const cur = el ? el.currentTime : currentTime;
          seek(cur + (details.seekOffset ?? 15));
        },
      ],
      [
        'seekto',
        (details) => {
          if (typeof details.seekTime === 'number') {
            seek(details.seekTime);
          }
        },
      ],
      [
        'previoustrack',
        () => {
          if (previousEpisode && onNextEpisode) {
            onNextEpisode(previousEpisode);
          } else {
            seek(0);
          }
        },
      ],
      [
        'nexttrack',
        () => {
          if (nextEpisode && onNextEpisode) {
            onNextEpisode(nextEpisode);
          }
        },
      ],
    ];

    for (const [action, handler] of actions) {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        // Ignore unsupported action names
      }
    }

    return () => {
      for (const [action] of actions) {
        try {
          navigator.mediaSession.setActionHandler(action, null);
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, [
    isPreview,
    isEmbed,
    streamUrl,
    item.title,
    item.mediaType,
    item.posterUrl,
    item.backdropUrl,
    episode,
    episodeSeasonNumber,
    getActiveMedia,
    onSaveProgress,
    duration,
    seek,
    currentTime,
    previousEpisode,
    nextEpisode,
    onNextEpisode,
  ]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (isPreview || isEmbed) return;
    try {
      navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
    } catch {
      // Ignore unsupported playbackState
    }
  }, [playing, isPreview, isEmbed]);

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
          if (!audioOnlyMode) toggleFullscreen();
          break;
        case 'c': {
          if (audioOnlyMode) break;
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
  }, [
    togglePlay,
    seek,
    currentTime,
    duration,
    toggleFullscreen,
    onSaveProgress,
    onClose,
    subtitleLang,
    subtitleTracks,
    audioOnlyMode,
  ]);

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const stageArtwork = episode?.stillUrl || item.posterUrl || item.backdropUrl || '';
  const skipStepSeconds = item.mediaType === 'podcast' || audioOnlyMode ? 15 : 10;

  if (isEmbed && streamUrl) {
    const isYouTubeEmbed = providerLabel?.toLowerCase() === 'youtube';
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
            <button
              type="button"
              onClick={() => {
                onSaveProgress(duration, duration);
                onClose();
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/18 text-xs font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              Mark {item.mediaType === 'podcast' ? 'Listened' : 'Watched'}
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

        {(streamHint || isYouTubeEmbed || item.mediaType === 'podcast') && (
          <div className="px-5 py-2.5 bg-[#09090B] border-t border-white/8 text-[11px] text-[#A1A1AA] flex flex-wrap items-center justify-between gap-2 shrink-0">
            <span className="truncate">{streamHint || 'External embedded player'}</span>
            <span className="text-[#A1A1AA]">
              {isYouTubeEmbed
                ? 'YouTube embeds pause when a mobile screen locks. Upload MP3/MP4 or link Dropbox, pCloud, kDrive, or HLS for screen-off playback.'
                : 'If playback stays blank, check file sharing permissions or click Open Source.'}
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
      className="fixed inset-0 z-[60] bg-[#09090B] flex items-center justify-center select-none overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={`Playing ${item.title}`}
    >
      {/* Preview / Audio Stage / Video Canvas */}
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
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-black/60" />
          <div className="relative z-10 text-center px-6 max-w-lg">
            <p className="font-mono text-xs tracking-wider text-[#F4F4F5]/75 mb-2 uppercase">
              {item.mediaType === 'podcast'
                ? 'Podcast Preview · No Audio Attached'
                : 'Preview Player · No Video File Attached'}
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
              {item.title}
              {episode ? ` · E${episode.episodeNumber}` : ''}
            </h2>
            <p className="mt-2 text-sm text-[#D4D4D8]">
              {item.mediaType === 'podcast'
                ? 'Attach an MP3, M4A, MP4, or HLS audio stream to listen with your phone screen turned off and lock-screen controls.'
                : 'Attach an MP4/WebM/HLS file to stream directly with HTTP Range seeking and Screen-Off Audio support.'}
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
                {item.mediaType === 'podcast' ? 'Attach Audio or Video' : 'Attach Video File'}
              </button>
            )}
          </div>
        </div>
      ) : audioOnlyMode ? (
        <div className="relative w-full h-full flex flex-col items-center justify-center px-6 pb-28 pt-16 overflow-y-auto">
          {stageArtwork && (
            <img
              src={stageArtwork}
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover opacity-20 blur-3xl scale-110 pointer-events-none"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-b from-[#09090B]/70 via-[#09090B]/80 to-[#09090B] pointer-events-none" />

          <audio
            ref={audioRef}
            playsInline
            preload="auto"
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onTimeUpdate={(e) => {
              const el = e.currentTarget;
              resumePositionRef.current = el.currentTime;
              setCurrentTime(el.currentTime);
              updateMediaSessionPosition(el.currentTime, el.duration || duration);
              if (Math.abs(el.currentTime - lastSavedRef.current) >= 10) {
                lastSavedRef.current = el.currentTime;
                onSaveProgress(el.currentTime, el.duration || duration);
              }
            }}
            onEnded={() => {
              setPlaying(false);
              onSaveProgress(duration, duration);
              if (nextEpisode && autoplayNext) setNextCountdown(8);
            }}
          />

          <div className="relative z-10 w-full max-w-md flex flex-col items-center text-center">
            <div className="w-48 h-48 sm:w-64 sm:h-64 rounded-2xl overflow-hidden bg-[#121215] border border-white/15 shadow-2xl">
              {stageArtwork ? (
                <img
                  src={stageArtwork}
                  alt={item.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-[#18181C]">
                  <Headphones className="w-16 h-16 text-[#A1A1AA]" />
                </div>
              )}
            </div>

            <div className="mt-6 flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-emerald-400">
              <Headphones className="w-3.5 h-3.5" />
              <span>Screen-Off Audio Mode · Lock-Screen Active</span>
            </div>

            <h2 className="mt-2 font-display text-xl sm:text-2xl font-bold text-white leading-tight line-clamp-2">
              {episode ? episode.title : item.title}
            </h2>
            <p className="mt-1 text-sm text-[#A1A1AA]">
              {episode
                ? `${item.title} · S${episodeSeasonNumber} E${episode.episodeNumber}`
                : item.mediaType === 'podcast'
                  ? 'Podcast Episode'
                  : 'Background Audio Playback'}
            </p>
            <p className="mt-3 text-xs text-[#71717A] max-w-sm">
              You can lock your phone screen or switch apps—playback continues in the background with lock-screen controls.
            </p>

            {!isAudioFile && (
              <button
                type="button"
                onClick={toggleAudioBackgroundMode}
                className="mt-4 inline-flex items-center gap-2 min-h-[40px] px-4 py-2 rounded-lg bg-white/10 hover:bg-white/16 border border-white/12 text-xs font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
              >
                <Film className="w-3.5 h-3.5" />
                Switch Back to Video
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
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            resumePositionRef.current = v.currentTime;
            setCurrentTime(v.currentTime);
            updateMediaSessionPosition(v.currentTime, v.duration || duration);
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
        className={`absolute top-0 left-0 right-0 z-20 flex items-center justify-between gap-3 px-4 sm:px-5 py-4 bg-gradient-to-b from-black/85 to-transparent transition-opacity duration-200 ${
          controlsVisible || audioOnlyMode ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            onSaveProgress(currentTime, duration);
            onClose();
          }}
          className="flex items-center gap-2 min-h-[40px] text-sm font-medium text-white hover:text-[#E4E4E7] transition-colors cursor-pointer min-w-0"
        >
          <ArrowLeft className="w-5 h-5 shrink-0" />
          <span className="truncate max-w-[200px] sm:max-w-md">
            {item.title}
            {episode ? ` — S${episodeSeasonNumber} · E${episode.episodeNumber}: ${episode.title}` : ''}
          </span>
        </button>

        <div className="flex items-center gap-2.5 shrink-0">
          {!isPreview && !isAudioFile && (
            <button
              type="button"
              onClick={toggleAudioBackgroundMode}
              title="Switch to audio stream so playback continues when mobile screen turns off"
              className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                audioOnlyMode
                  ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-300'
                  : 'bg-white/12 hover:bg-white/20 text-white border border-white/10'
              }`}
            >
              {audioOnlyMode ? (
                <>
                  <Film className="w-3.5 h-3.5" />
                  <span>Video Mode</span>
                </>
              ) : (
                <>
                  <Headphones className="w-3.5 h-3.5" />
                  <span>Screen-Off Audio</span>
                </>
              )}
            </button>
          )}
          <span className="font-mono text-xs text-[#D4D4D8] uppercase hidden md:inline whitespace-nowrap">
            {providerLabel ||
              (audioOnlyMode
                ? 'Background Audio'
                : streamMode === 'hls'
                  ? 'HLS Adaptive'
                  : streamMode === 'dash'
                    ? 'MPEG-DASH'
                    : isPreview
                      ? 'Preview'
                      : 'Direct Stream')}
          </span>
        </div>
      </div>

      {/* Bottom Controls */}
      <div
        className={`absolute bottom-0 left-0 right-0 z-20 px-4 sm:px-5 pt-10 pb-5 bg-gradient-to-t from-black/92 via-black/60 to-transparent transition-opacity duration-200 ${
          controlsVisible || audioOnlyMode ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Scrubbing Bar */}
        <div className="mb-3 flex items-center gap-3">
          <span className="font-mono tabular-nums text-xs text-[#E4E4E7] w-14 text-right">
            {formatTimecode(currentTime)}
          </span>
          <div className="relative flex-1 flex items-center group/seek">
            <div className="w-full h-1.5 group-hover/seek:h-2 bg-white/25 rounded-full overflow-hidden transition-all">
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
              className="absolute inset-0 w-full h-7 opacity-0 cursor-pointer"
            />
          </div>
          <span className="font-mono tabular-nums text-xs text-[#A1A1AA] w-14">
            {formatTimecode(duration)}
          </span>
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 sm:gap-3">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? 'Pause' : 'Play'}
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-white hover:bg-white/12 transition-colors cursor-pointer"
            >
              {playing ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current" />}
            </button>
            <button
              type="button"
              onClick={() => seek(currentTime - skipStepSeconds)}
              aria-label={`Back ${skipStepSeconds} seconds`}
              className="min-w-[40px] min-h-[40px] px-2 flex items-center justify-center gap-1 rounded-lg text-[#D4D4D8] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <SkipBack className="w-4 h-4" />
              {audioOnlyMode && <span className="font-mono text-[10px]">-{skipStepSeconds}s</span>}
            </button>
            <button
              type="button"
              onClick={() => seek(currentTime + skipStepSeconds)}
              aria-label={`Forward ${skipStepSeconds} seconds`}
              className="min-w-[40px] min-h-[40px] px-2 flex items-center justify-center gap-1 rounded-lg text-[#D4D4D8] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <SkipForward className="w-4 h-4" />
              {audioOnlyMode && <span className="font-mono text-[10px]">+{skipStepSeconds}s</span>}
            </button>

            <div className="flex items-center gap-1.5 ml-1">
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                aria-label={muted ? 'Unmute' : 'Mute'}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#D4D4D8] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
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
            {!audioOnlyMode && (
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
            )}

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowSpeedMenu((v) => !v);
                  setShowSubtitleMenu(false);
                }}
                className="min-h-[40px] px-2.5 py-1.5 rounded-lg font-mono text-xs text-[#E4E4E7] hover:bg-white/12 transition-colors cursor-pointer"
              >
                {speed}×
              </button>
              {showSpeedMenu && (
                <div className="absolute bottom-11 right-0 w-24 rounded-xl bg-[#18181C] border border-white/10 py-1 shadow-xl">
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

            {!isPreview &&
              !audioOnlyMode &&
              typeof document !== 'undefined' &&
              document.pictureInPictureEnabled && (
                <button
                  type="button"
                  onClick={togglePiP}
                  aria-label="Picture in Picture"
                  className="p-2 rounded-lg text-[#D4D4D8] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <PictureInPicture2 className="w-4 h-4" />
                </button>
              )}

            {!audioOnlyMode && (
              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                className="p-2 rounded-lg text-[#D4D4D8] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
