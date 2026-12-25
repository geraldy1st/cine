import React, { useEffect, useMemo, useState } from 'react';
import { FolderPlus, Search, Trash2, Upload } from 'lucide-react';
import type { CollectionDTO, MediaItemDTO, UploadJobDTO } from '../types/media.ts';
import { MediaCard } from './MediaCard.tsx';
import { formatBytes } from '../data/showcaseCatalog.ts';

type LibraryFilter = 'all' | 'movie' | 'series' | 'anime' | 'kids' | 'podcast' | 'clip' | 'personal' | 'public' | 'favorites';

interface LibraryViewProps {
  items: MediaItemDTO[];
  collections: CollectionDTO[];
  uploads: UploadJobDTO[];
  isAuthenticated: boolean;
  initialFilter?: LibraryFilter;
  heading?: string;
  onSelect: (item: MediaItemDTO) => void;
  onPlay: (item: MediaItemDTO) => void;
  onToggleFavorite: (item: MediaItemDTO) => void;
  onOpenUpload: () => void;
  onCreateCollection: (name: string, description: string) => Promise<void>;
  onDeleteCollection: (id: string) => Promise<void>;
  onOpenAuth: () => void;
}

export function LibraryView({
  items,
  collections,
  uploads,
  isAuthenticated,
  initialFilter = 'all',
  heading = 'My Library',
  onSelect,
  onPlay,
  onToggleFavorite,
  onOpenUpload,
  onCreateCollection,
  onDeleteCollection,
  onOpenAuth,
}: LibraryViewProps) {
  const [filter, setFilter] = useState<LibraryFilter>(initialFilter);
  const [query, setQuery] = useState('');
  const [selectedGenre, setSelectedGenre] = useState<string>('all');
  const [showNewCollection, setShowNewCollection] = useState(false);
  const [colName, setColName] = useState('');
  const [colDesc, setColDesc] = useState('');

  useEffect(() => {
    setFilter(initialFilter);
  }, [initialFilter]);

  const allGenres = useMemo(() => {
    const set = new Set<string>();
    items.forEach((i) => i.genres.forEach((g) => set.add(g)));
    return [...set].sort();
  }, [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (filter === 'movie' && item.mediaType !== 'movie') return false;
      if (filter === 'series' && item.mediaType !== 'series') return false;
      if (filter === 'anime' && item.mediaType !== 'anime') return false;
      if (filter === 'kids' && item.mediaType !== 'kids') return false;
      if (filter === 'podcast' && item.mediaType !== 'podcast') return false;
      if (filter === 'clip' && item.mediaType !== 'clip') return false;
      if (filter === 'personal' && item.mediaType !== 'personal') return false;
      if (filter === 'public' && !item.isPublic) return false;
      if (filter === 'favorites' && !item.isFavorite) return false;
      if (selectedGenre !== 'all' && !item.genres.includes(selectedGenre)) return false;
      if (q) {
        const hay = `${item.title} ${item.overview} ${item.genres.join(' ')} ${item.releaseYear ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, filter, query, selectedGenre]);

  const handleCreateCol = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!colName.trim()) return;
    await onCreateCollection(colName.trim(), colDesc.trim());
    setColName('');
    setColDesc('');
    setShowNewCollection(false);
  };

  return (
    <div className="max-w-[1440px] mx-auto px-5 md:px-10 pt-24 pb-28 space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/8 pb-6">
        <div>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
            {heading}
          </h1>
          <p className="mt-1.5 text-sm text-[#A1A1AA] font-mono tabular-nums">
            {filtered.length} {filtered.length === 1 ? 'title' : 'titles'}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {heading === 'My Library' && (
            <button
              type="button"
              onClick={() => (isAuthenticated ? setShowNewCollection((v) => !v) : onOpenAuth())}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-white/10 hover:bg-white/18 text-sm font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <FolderPlus className="w-4 h-4" />
              New Collection
            </button>
          )}
          <button
            type="button"
            onClick={() => (isAuthenticated ? onOpenUpload() : onOpenAuth())}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#F4F4F5] hover:bg-white text-[#09090B] text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-4 h-4" />
            Upload Video
          </button>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#121215] border border-white/8 overflow-x-auto scrollbar-none w-fit max-w-full">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'movie', label: 'Movies' },
              { id: 'series', label: 'TV Shows' },
              { id: 'anime', label: 'Anime' },
              { id: 'kids', label: 'Kids' },
              { id: 'podcast', label: 'Podcasts' },
              { id: 'clip', label: 'Clips' },
              { id: 'personal', label: 'Personal' },
              { id: 'public', label: 'Public' },
              { id: 'favorites', label: 'Wish List' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filter === tab.id ? 'bg-white/14 text-white' : 'text-[#A1A1AA] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {allGenres.length > 0 && (
            <select
              aria-label="Filter by genre"
              value={selectedGenre}
              onChange={(e) => setSelectedGenre(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#121215] border border-white/10 text-xs text-[#E4E4E7] focus:outline-none focus:border-[#E11D48]"
            >
              <option value="all">All genres</option>
              {allGenres.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          )}
          <div className="relative">
            <Search className="w-4 h-4 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search titles, genres..."
              className="pl-9 pr-3.5 py-2 rounded-lg bg-[#121215] border border-white/10 text-sm text-white placeholder-[#71717A] w-60 focus:outline-none focus:border-[#E11D48]"
            />
          </div>
        </div>
      </div>

      {/* Create Collection Inline Form */}
      {showNewCollection && (
        <form
          onSubmit={handleCreateCol}
          className="p-5 rounded-2xl bg-[#121215] border border-white/10 flex flex-col sm:flex-row gap-3 items-end"
        >
          <div className="flex-1 w-full">
            <label className="block text-xs text-[#A1A1AA] mb-1">Collection name</label>
            <input
              required
              value={colName}
              onChange={(e) => setColName(e.target.value)}
              placeholder="Weekend Classics"
              className="w-full px-3 py-2 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
            />
          </div>
          <div className="flex-1 w-full">
            <label className="block text-xs text-[#A1A1AA] mb-1">Description</label>
            <input
              value={colDesc}
              onChange={(e) => setColDesc(e.target.value)}
              placeholder="Optional description"
              className="w-full px-3 py-2 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#E11D48] hover:bg-[#F43F5E] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            Create
          </button>
        </form>
      )}

      {/* Grid */}
      {filtered.length === 0 ? (
        <div className="py-16 text-center rounded-2xl bg-[#121215] border border-white/8">
          <p className="text-base font-medium text-white">No titles match your current filter</p>
          <p className="text-xs text-[#A1A1AA] mt-1">
            Upload a video file, link an HTTPS/HLS stream, or adjust your search query.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5">
          {filtered.map((item) => (
            <div key={item.id} className="[&>article]:w-full">
              <MediaCard
                item={item}
                onSelect={onSelect}
                onPlay={onPlay}
                onToggleFavorite={onToggleFavorite}
              />
            </div>
          ))}
        </div>
      )}

      {/* Personal Collections */}
      {heading === 'My Library' && collections.length > 0 && (
        <section className="pt-6 border-t border-white/8 space-y-4">
          <h2 className="font-display text-lg font-bold text-white">Personal Collections</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {collections.map((col) => (
              <div
                key={col.id}
                className="p-4 rounded-xl bg-[#121215] border border-white/8 flex items-start justify-between gap-3"
              >
                <div className="min-w-0">
                  <h3 className="font-display text-sm font-bold text-white truncate">{col.name}</h3>
                  {col.description && (
                    <p className="text-xs text-[#A1A1AA] mt-1 line-clamp-2">{col.description}</p>
                  )}
                  <p className="font-mono text-xs text-[#71717A] mt-2 tabular-nums">
                    {col.itemIds.length} {col.itemIds.length === 1 ? 'title' : 'titles'}
                  </p>
                </div>
                {isAuthenticated && !col.id.startsWith('showcase-') && (
                  <button
                    type="button"
                    onClick={() => onDeleteCollection(col.id)}
                    aria-label={`Delete ${col.name}`}
                    className="p-1.5 rounded-lg text-[#71717A] hover:text-[#FDA4AF] cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Recent Upload Jobs */}
      {heading === 'My Library' && isAuthenticated && uploads.length > 0 && (
        <section className="pt-6 border-t border-white/8 space-y-4">
          <h2 className="font-display text-lg font-bold text-white">Recent Uploads</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-[#71717A]">
                  <th className="py-2.5 pr-4 font-medium">File</th>
                  <th className="py-2.5 pr-4 font-medium">Format</th>
                  <th className="py-2.5 pr-4 font-medium text-right">Size</th>
                  <th className="py-2.5 font-medium text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6">
                {uploads.map((job) => (
                  <tr key={job.id}>
                    <td className="py-3 pr-4 text-[#E4E4E7] max-w-[260px] truncate">{job.filename}</td>
                    <td className="py-3 pr-4 font-mono uppercase text-[#A1A1AA]">{job.containerFormat}</td>
                    <td className="py-3 pr-4 font-mono tabular-nums text-right text-[#A1A1AA]">
                      {formatBytes(job.fileSizeBytes)}
                    </td>
                    <td className="py-3 text-right capitalize text-emerald-400">{job.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
