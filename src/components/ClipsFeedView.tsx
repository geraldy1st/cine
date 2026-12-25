import React, { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Globe,
  Heart,
  Info,
  Lock,
  Play,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { MediaItemDTO, PlaybackMode } from '../types/media.ts';
import { authFetch } from '../lib/firebase.ts';
import { formatTimecode } from '../data/showcaseCatalog.ts';

interface ResolvedClipStream {
  url: string | null;
  mode: PlaybackMode;
  providerLabel?: string | null;
}

interface ClipsFeedViewProps {
  clips: MediaItemDTO[];
  isAuthenticated: boolean;
  onSelect: (item: MediaItemDTO) => void;
  onToggleFavorite: (item: MediaItemDTO) => void;
  onNavigateLibrary: () => void;
}

interface ClipSlideProps {
  clip: MediaItemDTO;
  index: number;
  isActive: boolean;
  muted: boolean;
  streamInfo?: ResolvedClipStream;
  registerSlideRef: (index: number, el: HTMLDivElement | null) => void;
  onToggleMute: () => void;
  onToggleFavorite: (item: MediaItemDTO) => void;
  onSelect: (item: MediaItemDTO) => void;
}

function ClipSlide({
  clip,
  index,
  isActive,
  muted,
  streamInfo,
  registerSlideRef,
  onToggleMute,
  onToggleFavorite,
  onSelect,
}: ClipSlideProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [userPaused, setUserPaused] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [currentSec, setCurrentSec] = useState(0);
  const [durationSec, setDurationSec] = useState((clip.runtimeMinutes ?? 1) * 60);

  const resolvedUrl =
    streamInfo?.url ??
    (clip.trailerUrl && clip.trailerUrl.startsWith('/clips/') ? clip.trailerUrl : null);
  const resolvedMode: PlaybackMode =
    streamInfo?.mode ?? (resolvedUrl ? 'direct' : 'preview');

  const isEmbed = resolvedMode === 'embed' && Boolean(resolvedUrl);
  const isVideoStream =
    (resolvedMode === 'direct' || resolvedMode === 'hls') && Boolean(resolvedUrl);

  // Reset manual pause when leaving slide
  useEffect(() => {
    if (!isActive) {
      setUserPaused(false);
      setProgressPct(0);
      setCurrentSec(0);
    }
  }, [isActive]);

  // Attach progressive / HLS stream onto <video>
  useEffect(() => {
    const video = videoRef.current;
    if (!isVideoStream || !video || !resolvedUrl) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const isHls = resolvedMode === 'hls' || resolvedUrl.toLowerCase().includes('.m3u8');
    if (isHls && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true });
      hlsRef.current = hls;
      hls.loadSource(resolvedUrl);
      hls.attachMedia(video);
    } else {
      video.src = resolvedUrl;
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [isVideoStream, resolvedMode, resolvedUrl]);

  // Autoplay strictly when this slide is active in viewport
  useEffect(() => {
    const video = videoRef.current;
    if (!isVideoStream || !video) return;
    video.muted = muted;

    if (isActive && !userPaused) {
      const tryPlay = async () => {
        try {
          await video.play();
        } catch {
          // If unmuted autoplay is blocked by mobile browser policy, retry muted
          video.muted = true;
          video.play().catch(() => {});
        }
      };
      void tryPlay();
    } else {
      video.pause();
    }
  }, [isActive, userPaused, muted, isVideoStream, resolvedUrl]);

  const handleTogglePlay = () => {
    if (!isVideoStream) return;
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      setUserPaused(false);
      video.play().catch(() => {});
    } else {
      setUserPaused(true);
      video.pause();
    }
  };

  const poster = clip.posterUrl || clip.backdropUrl || '';
  const isShowcase = clip.id.startsWith('showcase-');

  return (
    <div
      ref={(el) => registerSlideRef(index, el)}
      data-clip-index={index}
      className="snap-start snap-always w-full h-full shrink-0 flex items-center justify-center md:py-4"
    >
      <div className="relative w-full h-full md:w-auto md:h-full md:max-h-[calc(100dvh-6.5rem)] md:aspect-[9/16] md:rounded-2xl overflow-hidden bg-[#101014] md:border md:border-white/12 shadow-2xl">
        {/* Video / Embed / Visual Canvas */}
        {isEmbed && resolvedUrl ? (
          isActive ? (
            <iframe
              src={resolvedUrl}
              title={clip.title}
              className="w-full h-full border-0 bg-black"
              allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              sandbox="allow-scripts allow-same-origin allow-presentation allow-forms allow-popups"
            />
          ) : (
            poster && (
              <img
                src={poster}
                alt={clip.title}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            )
          )
        ) : isVideoStream ? (
          <div className="relative w-full h-full cursor-pointer" onClick={handleTogglePlay}>
            <video
              ref={videoRef}
              poster={poster || undefined}
              playsInline
              loop
              muted={muted}
              preload="metadata"
              className="w-full h-full object-cover bg-black"
              onLoadedMetadata={(e) => {
                const dur = e.currentTarget.duration;
                if (Number.isFinite(dur) && dur > 0) {
                  setDurationSec(dur);
                }
              }}
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : durationSec;
                setCurrentSec(v.currentTime);
                setProgressPct(dur > 0 ? Math.min(100, (v.currentTime / dur) * 100) : 0);
              }}
            />
            {userPaused && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
                <div className="w-16 h-16 rounded-full bg-black/65 border border-white/20 flex items-center justify-center text-white">
                  <Play className="w-7 h-7 fill-current ml-0.5" />
                </div>
              </div>
            )}
          </div>
        ) : (
          <div
            className="relative w-full h-full cursor-pointer"
            onClick={() => onSelect(clip)}
          >
            {poster ? (
              <img
                src={poster}
                alt={clip.title}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-[#18181C]">
                <Clapperboard className="w-10 h-10 text-[#52525B]" />
              </div>
            )}
          </div>
        )}

        {/* Measured Bottom Scrim + Clip Info */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-black/92 via-black/55 to-transparent" />

        <div className="absolute bottom-4 left-4 right-20 z-10 text-left">
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#E4E4E7]/90 font-medium">
            <span>{clip.ownerName || 'CINEVAULT'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {isVideoStream && durationSec > 0
                ? formatTimecode(durationSec)
                : clip.runtimeMinutes
                  ? `${clip.runtimeMinutes}m`
                  : '≤ 5m'}
            </span>
            {!isShowcase && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1">
                  {clip.isPublic ? (
                    <>
                      <Globe className="w-3 h-3 text-emerald-400" />
                      Public
                    </>
                  ) : (
                    <>
                      <Lock className="w-3 h-3 text-[#A1A1AA]" />
                      Private
                    </>
                  )}
                </span>
              </>
            )}
          </div>

          <h2 className="mt-1 font-display text-lg sm:text-xl font-bold text-white leading-snug line-clamp-2">
            {clip.title}
          </h2>

          {clip.overview && (
            <p className="mt-1 text-xs sm:text-sm text-[#D4D4D8] line-clamp-2 leading-relaxed">
              {clip.overview}
            </p>
          )}

          {clip.genres.length > 0 && (
            <p className="mt-1.5 text-[11px] text-[#A1A1AA] truncate">
              {clip.genres.join(' · ')}
            </p>
          )}
        </div>

        {/* Right Thumb-Zone Action Rail (>= 44x44px hitboxes) */}
        <div className="absolute right-3 bottom-5 z-10 flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={() => onToggleFavorite(clip)}
            aria-label={clip.isFavorite ? 'Remove from Wish List' : 'Add to Wish List'}
            className="flex flex-col items-center gap-1 cursor-pointer group"
          >
            <span
              className={`w-11 h-11 rounded-full flex items-center justify-center backdrop-blur-md transition-colors ${
                clip.isFavorite
                  ? 'bg-[#E11D48] text-white'
                  : 'bg-black/55 border border-white/15 text-white group-hover:bg-black/75'
              }`}
            >
              <Heart className={`w-5 h-5 ${clip.isFavorite ? 'fill-current' : ''}`} />
            </span>
            <span className="text-[10px] font-medium text-white drop-shadow whitespace-nowrap">
              {clip.isFavorite ? 'Saved' : 'Wish List'}
            </span>
          </button>

          {!isEmbed && (
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={muted ? 'Unmute clip' : 'Mute clip'}
              className="flex flex-col items-center gap-1 cursor-pointer group"
            >
              <span className="w-11 h-11 rounded-full flex items-center justify-center bg-black/55 border border-white/15 text-white backdrop-blur-md group-hover:bg-black/75 transition-colors">
                {muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
              </span>
              <span className="text-[10px] font-medium text-white drop-shadow whitespace-nowrap">
                {muted ? 'Muted' : 'Sound'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onSelect(clip)}
            aria-label={`Open ${clip.title} details`}
            className="flex flex-col items-center gap-1 cursor-pointer group"
          >
            <span className="w-11 h-11 rounded-full flex items-center justify-center bg-black/55 border border-white/15 text-white backdrop-blur-md group-hover:bg-black/75 transition-colors">
              <Info className="w-5 h-5" />
            </span>
            <span className="text-[10px] font-medium text-white drop-shadow whitespace-nowrap">
              Details
            </span>
          </button>
        </div>

        {/* Bottom Progress Line */}
        {isVideoStream && (
          <div className="pointer-events-none absolute bottom-0 left-0 right-0 z-20 h-1 bg-white/20">
            <div
              className="h-full bg-[#E11D48] transition-[width] duration-150"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        )}
        {isVideoStream && isActive && (
          <span className="pointer-events-none sr-only">{formatTimecode(currentSec)}</span>
        )}
      </div>
    </div>
  );
}

export function ClipsFeedView({
  clips,
  isAuthenticated,
  onSelect,
  onToggleFavorite,
  onNavigateLibrary,
}: ClipsFeedViewProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const slideRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const [activeIndex, setActiveIndex] = useState(0);
  const [muted, setMuted] = useState(true);
  const [resolvedStreams, setResolvedStreams] = useState<Record<string, ResolvedClipStream>>({});
  const requestedIdsRef = useRef<Set<string>>(new Set());

  const registerSlideRef = useCallback((index: number, el: HTMLDivElement | null) => {
    if (el) {
      slideRefs.current.set(index, el);
    } else {
      slideRefs.current.delete(index);
    }
  }, []);

  // Track active centered slide while scrolling
  useEffect(() => {
    const root = scrollerRef.current;
    if (!root || clips.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.65) {
            const idxAttr = entry.target.getAttribute('data-clip-index');
            const idx = idxAttr ? Number.parseInt(idxAttr, 10) : 0;
            if (Number.isFinite(idx)) {
              setActiveIndex(idx);
            }
          }
        }
      },
      { root, threshold: [0.65] },
    );

    slideRefs.current.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [clips]);

  // Resolve playable stream URLs for active clip + next clip ahead
  useEffect(() => {
    const indicesToResolve = [activeIndex, activeIndex + 1].filter(
      (i) => i >= 0 && i < clips.length,
    );

    for (const idx of indicesToResolve) {
      const clip = clips[idx];
      if (!clip) continue;
      if (resolvedStreams[clip.id] || requestedIdsRef.current.has(clip.id)) continue;

      if (clip.id.startsWith('showcase-') || clip.trailerUrl?.startsWith('/clips/')) {
        setResolvedStreams((prev) => ({
          ...prev,
          [clip.id]: {
            url: clip.trailerUrl ?? null,
            mode: clip.trailerUrl ? 'direct' : 'preview',
            providerLabel: 'Clips',
          },
        }));
        continue;
      }

      if (!clip.hasPlayableSource || !isAuthenticated) {
        setResolvedStreams((prev) => ({
          ...prev,
          [clip.id]: { url: null, mode: 'preview' },
        }));
        continue;
      }

      requestedIdsRef.current.add(clip.id);
      authFetch(`/api/media/${clip.id}/stream-token`, {
        method: 'POST',
        body: JSON.stringify({ episodeId: null }),
      })
        .then(async (res) => {
          if (!res.ok) return;
          const data = (await res.json()) as {
            streamUrl?: string | null;
            mode?: PlaybackMode;
            providerLabel?: string | null;
          };
          setResolvedStreams((prev) => ({
            ...prev,
            [clip.id]: {
              url: data.streamUrl ?? null,
              mode: data.mode ?? 'preview',
              providerLabel: data.providerLabel ?? null,
            },
          }));
        })
        .catch(() => {
          requestedIdsRef.current.delete(clip.id);
        });
    }
  }, [activeIndex, clips, isAuthenticated, resolvedStreams]);

  const scrollToSlide = useCallback(
    (targetIdx: number) => {
      const clamped = Math.max(0, Math.min(clips.length - 1, targetIdx));
      const el = slideRefs.current.get(clamped);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [clips.length],
  );

  // Desktop ArrowUp / ArrowDown navigation
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        scrollToSlide(activeIndex + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        scrollToSlide(activeIndex - 1);
      } else if (e.key.toLowerCase() === 'm') {
        setMuted((m) => !m);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeIndex, scrollToSlide]);

  if (clips.length === 0) {
    return (
      <div className="min-h-[calc(100dvh-7rem)] flex flex-col items-center justify-center px-6 text-center pt-16 pb-20">
        <Clapperboard className="w-10 h-10 text-[#71717A] mb-3" />
        <h1 className="font-display text-2xl font-bold text-white">No Clips Yet</h1>
        <p className="mt-2 text-sm text-[#A1A1AA] max-w-sm">
          Short videos up to 5 minutes appear here with vertical swipe autoplay. Add clips from your Library page.
        </p>
        <button
          type="button"
          onClick={onNavigateLibrary}
          className="mt-5 px-5 py-2.5 rounded-lg bg-[#F4F4F5] hover:bg-white text-[#09090B] text-sm font-semibold cursor-pointer"
        >
          Go to Library
        </button>
      </div>
    );
  }

  return (
    <div className="relative w-full h-[calc(100dvh-7rem)] md:h-[calc(100dvh-4rem)] mt-14 md:mt-16 bg-[#09090B] overflow-hidden">
      <div
        ref={scrollerRef}
        className="w-full h-full overflow-y-scroll snap-y snap-mandatory scrollbar-none"
      >
        {clips.map((clip, idx) => (
          <ClipSlide
            key={clip.id}
            clip={clip}
            index={idx}
            isActive={idx === activeIndex}
            muted={muted}
            streamInfo={resolvedStreams[clip.id]}
            registerSlideRef={registerSlideRef}
            onToggleMute={() => setMuted((m) => !m)}
            onToggleFavorite={onToggleFavorite}
            onSelect={onSelect}
          />
        ))}
      </div>

      {/* Desktop Step Controls */}
      {clips.length > 1 && (
        <div className="hidden md:flex fixed right-8 top-1/2 -translate-y-1/2 z-30 flex-col items-center gap-3">
          <button
            type="button"
            disabled={activeIndex <= 0}
            onClick={() => scrollToSlide(activeIndex - 1)}
            aria-label="Previous clip"
            className="w-11 h-11 rounded-full bg-[#18181C]/90 border border-white/12 text-white hover:bg-white/15 disabled:opacity-30 flex items-center justify-center transition-colors cursor-pointer"
          >
            <ChevronUp className="w-5 h-5" />
          </button>
          <span className="font-mono tabular-nums text-xs text-[#A1A1AA]">
            {activeIndex + 1}/{clips.length}
          </span>
          <button
            type="button"
            disabled={activeIndex >= clips.length - 1}
            onClick={() => scrollToSlide(activeIndex + 1)}
            aria-label="Next clip"
            className="w-11 h-11 rounded-full bg-[#18181C]/90 border border-white/12 text-white hover:bg-white/15 disabled:opacity-30 flex items-center justify-center transition-colors cursor-pointer"
          >
            <ChevronDown className="w-5 h-5" />
          </button>
        </div>
      )}
    </div>
  );
}
