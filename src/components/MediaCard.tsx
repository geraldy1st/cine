import React, { useEffect, useState } from 'react';
import { Film, Globe, Heart, Lock, Play } from 'lucide-react';
import type { MediaItemDTO } from '../types/media.ts';
import { formatRuntime } from '../data/showcaseCatalog.ts';

interface MediaCardProps {
  item: MediaItemDTO;
  onSelect: (item: MediaItemDTO) => void;
  onPlay?: (item: MediaItemDTO) => void;
  onToggleFavorite?: (item: MediaItemDTO) => void;
  wide?: boolean;
}

export function MediaCard({ item, onSelect, onPlay, onToggleFavorite, wide = false }: MediaCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const imageSrc = wide ? item.backdropUrl || item.posterUrl : item.posterUrl || item.backdropUrl;
  useEffect(() => {
    setImgFailed(false);
  }, [imageSrc]);
  const percent = item.progress?.percentComplete ?? 0;

  const seasonCount = item.seasons?.length ?? 0;
  const episodeCount = (item.seasons ?? []).reduce((sum, s) => sum + s.episodes.length, 0);
  const seriesLabel =
    seasonCount > 0 || episodeCount > 0
      ? `${seasonCount} Season${seasonCount === 1 ? '' : 's'} · ${episodeCount} Ep${episodeCount === 1 ? '' : 's'}`
      : 'Series';

  const metaParts = [
    item.releaseYear ? String(item.releaseYear) : null,
    item.genres[0] ?? null,
    item.mediaType === 'series' ||
    ((item.mediaType === 'personal' || item.mediaType === 'anime' || item.mediaType === 'kids' || item.mediaType === 'podcast') &&
      (seasonCount > 0 || episodeCount > 0))
      ? seriesLabel
      : formatRuntime(item.runtimeMinutes) || null,
  ].filter(Boolean);

  return (
    <article
      className={`group relative flex flex-col shrink-0 transition-transform duration-200 ease-out hover:-translate-y-1 ${
        wide ? 'w-[280px] sm:w-[320px]' : 'w-[172px] sm:w-[200px] lg:w-[218px]'
      }`}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={() => onSelect(item)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(item);
          }
        }}
        className={`relative w-full overflow-hidden rounded-xl bg-[#18181C] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48] ${
          wide ? 'aspect-video' : 'aspect-[3/4]'
        }`}
      >
        {imageSrc && !imgFailed ? (
          <img
            src={imageSrc}
            alt={item.title}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-105"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center p-4 bg-gradient-to-br from-[#1C1C22] via-[#121216] to-[#0A0A0D] text-center">
            <Film className="w-7 h-7 text-[#52525B] mb-2" />
            <span className="text-sm font-medium text-[#D4D4D8] line-clamp-2">{item.title}</span>
          </div>
        )}

        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex flex-col justify-end p-3.5">
          {item.overview && (
            <p className="text-xs text-[#E4E4E7] line-clamp-2 leading-relaxed mb-3">
              {item.overview}
            </p>
          )}
          <div className="flex items-center gap-2">
            {onPlay && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onPlay(item);
                }}
                aria-label={`Play ${item.title}`}
                className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[#F4F4F5] text-[#09090B] text-xs font-semibold hover:bg-white transition-colors cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                {percent > 1 && percent < 92 ? 'Resume' : item.mediaType === 'podcast' ? 'Listen' : 'Play'}
              </button>
            )}
            {onToggleFavorite && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleFavorite(item);
                }}
                aria-label={item.isFavorite ? `Remove ${item.title} from Wish List` : `Add ${item.title} to Wish List`}
                className={`p-2 rounded-lg transition-colors cursor-pointer ${
                  item.isFavorite
                    ? 'bg-[#E11D48] text-white'
                    : 'bg-white/15 text-white hover:bg-white/25'
                }`}
              >
                <Heart className={`w-3.5 h-3.5 ${item.isFavorite ? 'fill-current' : ''}`} />
              </button>
            )}
          </div>
        </div>

        {percent > 1 && percent < 95 && (
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/20">
            <div className="h-full bg-[#E11D48]" style={{ width: `${Math.min(100, percent)}%` }} />
          </div>
        )}
      </div>

      <div className="mt-2.5 px-0.5">
        <div className="flex items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={() => onSelect(item)}
            className="text-left flex-1 min-w-0 font-display text-sm font-semibold text-[#F4F4F5] group-hover:text-white transition-colors truncate cursor-pointer"
          >
            {item.title}
          </button>
          {!item.id.startsWith('showcase-') && (
            <span
              title={
                item.isPublic
                  ? item.ownerName && item.ownerName !== 'You'
                    ? `Public · Shared by ${item.ownerName}`
                    : 'Public — visible to all users'
                  : 'Private — only visible to you'
              }
              className={`shrink-0 ${item.isPublic ? 'text-emerald-400/90' : 'text-[#71717A]'}`}
            >
              {item.isPublic ? <Globe className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            </span>
          )}
        </div>
        {metaParts.length > 0 && (
          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#A1A1AA] truncate">
            {metaParts.map((part, idx) => (
              <React.Fragment key={`${item.id}-m-${idx}`}>
                {idx > 0 && <span aria-hidden="true">·</span>}
                <span className="truncate">{part}</span>
              </React.Fragment>
            ))}
          </div>
        )}
      </div>
    </article>
  );
}
