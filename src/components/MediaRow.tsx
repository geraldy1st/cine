import React, { useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { MediaItemDTO } from '../types/media.ts';
import { MediaCard } from './MediaCard.tsx';

interface MediaRowProps {
  title: string;
  subtitle?: string;
  items: MediaItemDTO[];
  wide?: boolean;
  onSelect: (item: MediaItemDTO) => void;
  onPlay?: (item: MediaItemDTO) => void;
  onToggleFavorite?: (item: MediaItemDTO) => void;
  action?: React.ReactNode;
}

export function MediaRow({
  title,
  subtitle,
  items,
  wide = false,
  onSelect,
  onPlay,
  onToggleFavorite,
  action,
}: MediaRowProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);

  if (items.length === 0) return null;

  const scrollBy = (delta: number) => {
    scrollerRef.current?.scrollBy({ left: delta, behavior: 'smooth' });
  };

  return (
    <section className="relative group/row py-4">
      <div className="flex items-end justify-between gap-4 mb-4 px-5 md:px-10 max-w-[1440px] mx-auto">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold tracking-tight text-[#F4F4F5]">
            {title}
          </h2>
          {subtitle && <p className="text-xs text-[#A1A1AA] mt-0.5">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {action}
          <div className="hidden sm:flex items-center gap-1">
            <button
              type="button"
              onClick={() => scrollBy(-520)}
              aria-label={`Scroll ${title} left`}
              className="p-1.5 rounded-lg bg-white/5 hover:bg-white/12 text-[#D4D4D8] hover:text-white transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => scrollBy(520)}
              aria-label={`Scroll ${title} right`}
              className="p-1.5 rounded-lg bg-white/5 hover:bg-white/12 text-[#D4D4D8] hover:text-white transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      <div
        ref={scrollerRef}
        className="flex gap-4 sm:gap-5 overflow-x-auto scrollbar-none px-5 md:px-10 pb-2 max-w-[1440px] mx-auto"
      >
        {items.map((item) => (
          <MediaCard
            key={item.id}
            item={item}
            wide={wide}
            onSelect={onSelect}
            onPlay={onPlay}
            onToggleFavorite={onToggleFavorite}
          />
        ))}
      </div>
    </section>
  );
}
