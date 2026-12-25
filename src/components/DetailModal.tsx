import React, { useEffect, useState } from 'react';
import {
  Check,
  Edit3,
  FolderPlus,
  Globe,
  Heart,
  Image as ImageIcon,
  Loader2,
  Lock,
  Play,
  Plus,
  Search,
  Subtitles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { CollectionDTO, EpisodeDTO, MediaItemDTO, MediaType } from '../types/media.ts';
import { formatBytes, formatRuntime } from '../data/showcaseCatalog.ts';
import { parseCloudStreamLink } from '../lib/cloud-links.ts';
import { authFetch } from '../lib/firebase.ts';
import type { ImdbCandidateDTO, ImdbMetadataDTO } from '../lib/imdb.ts';

interface DetailModalProps {
  item: MediaItemDTO | null;
  collections: CollectionDTO[];
  isAuthenticated: boolean;
  allowManage?: boolean;
  onClose: () => void;
  onPlay: (item: MediaItemDTO, episode?: EpisodeDTO | null) => void;
  onToggleFavorite: (item: MediaItemDTO) => void;
  onAttachMedia: (item: MediaItemDTO, episode?: EpisodeDTO | null) => void;
  onEditMetadata: (itemId: string, updates: {
    title: string;
    overview: string;
    releaseYear: number | null;
    runtimeMinutes: number | null;
    genres: string[];
    resolution: string | null;
    streamUrl?: string | null;
    posterUrl?: string | null;
    backdropUrl?: string | null;
    rating?: string | null;
    mediaType: MediaType;
    isPublic?: boolean;
  }) => Promise<void>;
  onToggleVisibility: (itemId: string, isPublic: boolean) => Promise<void>;
  onDelete: (item: MediaItemDTO) => Promise<void>;
  onToggleCollection: (collectionId: string, itemId: string) => Promise<void>;
  onAddEpisode: (seriesId: string, payload: {
    seasonNumber: number;
    episodeNumber: number;
    episodeTitle: string;
    overview: string;
    runtimeMinutes: number | null;
    streamUrl?: string | null;
    stillUrl?: string | null;
  }) => Promise<void>;
  onDeleteEpisode: (seriesId: string, episodeId: string) => Promise<void>;
  onUploadPoster: (itemId: string, file: File) => Promise<void>;
  onAddSubtitle: (itemId: string, payload: {
    language: string;
    label: string;
    file?: File | null;
    subtitleUrl?: string;
    isDefault?: boolean;
  }) => Promise<boolean>;
  onDeleteSubtitle: (itemId: string, trackId: string) => Promise<void>;
}

const SUBTITLE_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'fr', label: 'Français' },
  { code: 'es', label: 'Español' },
];

export function DetailModal({
  item,
  collections,
  isAuthenticated,
  allowManage = false,
  onClose,
  onPlay,
  onToggleFavorite,
  onAttachMedia,
  onEditMetadata,
  onToggleVisibility,
  onDelete,
  onToggleCollection,
  onAddEpisode,
  onDeleteEpisode,
  onUploadPoster,
  onAddSubtitle,
  onDeleteSubtitle,
}: DetailModalProps) {
  const posterFileRef = React.useRef<HTMLInputElement>(null);
  const [selectedSeasonNum, setSelectedSeasonNum] = useState(1);
  const [editing, setEditing] = useState(false);
  const [showCollections, setShowCollections] = useState(false);
  const [showAddEpisode, setShowAddEpisode] = useState(false);
  const [showAddSubtitle, setShowAddSubtitle] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [posterUploading, setPosterUploading] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Subtitle form
  const [subLang, setSubLang] = useState('en');
  const [subMode, setSubMode] = useState<'file' | 'url'>('file');
  const [subFile, setSubFile] = useState<File | null>(null);
  const [subUrl, setSubUrl] = useState('');
  const [subDefault, setSubDefault] = useState(false);
  const [subBusy, setSubBusy] = useState(false);

  // Edit form
  const [editTitle, setEditTitle] = useState('');
  const [editOverview, setEditOverview] = useState('');
  const [editYear, setEditYear] = useState('');
  const [editRuntime, setEditRuntime] = useState('');
  const [editGenres, setEditGenres] = useState('');
  const [editResolution, setEditResolution] = useState('');
  const [editStreamUrl, setEditStreamUrl] = useState('');
  const [editPosterUrl, setEditPosterUrl] = useState('');
  const [editRating, setEditRating] = useState('');
  const [editType, setEditType] = useState<MediaType>('movie');
  const [editIsPublic, setEditIsPublic] = useState(false);
  const [togglingVisibility, setTogglingVisibility] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  // Metadata URL parser inside Edit form
  const [imdbQuery, setImdbQuery] = useState('');
  const [imdbLoading, setImdbLoading] = useState(false);
  const [imdbNotice, setImdbNotice] = useState<string | null>(null);
  const [imdbCandidates, setImdbCandidates] = useState<ImdbCandidateDTO[]>([]);
  const [onlyFillMissing, setOnlyFillMissing] = useState(false);

  // Episode form
  const [epSeason, setEpSeason] = useState('1');
  const [epNumber, setEpNumber] = useState('1');
  const [epTitle, setEpTitle] = useState('');
  const [epOverview, setEpOverview] = useState('');
  const [epRuntime, setEpRuntime] = useState('');
  const [epUrl, setEpUrl] = useState('');
  const [epStillUrl, setEpStillUrl] = useState('');

  useEffect(() => {
    if (!item) return;
    setEditing(false);
    setConfirmDelete(false);
    setShowCollections(false);
    setShowAddEpisode(false);
    setShowAddSubtitle(false);
    setEditError(null);
    setSubFile(null);
    setSubUrl('');
    setSubDefault(false);
    setEpRuntime('');
    setEpStillUrl('');
    setSelectedSeasonNum(item.seasons?.[0]?.seasonNumber ?? 1);
    setEditTitle(item.title);
    setEditOverview(item.overview);
    setEditYear(item.releaseYear ? String(item.releaseYear) : '');
    setEditRuntime(item.runtimeMinutes ? String(item.runtimeMinutes) : '');
    setEditGenres(item.genres.join(', '));
    setEditResolution(item.resolution ?? '');
    setEditStreamUrl(item.storageKey?.startsWith('url:') ? item.storageKey.slice(4) : '');
    setEditPosterUrl(item.posterUrl ?? item.backdropUrl ?? '');
    setEditRating(item.rating ?? '');
    setEditType(item.mediaType);
    setEditIsPublic(Boolean(item.isPublic));
    setHeroImgFailed(false);
    setImdbQuery('');
    setImdbLoading(false);
    setImdbNotice(null);
    setImdbCandidates([]);
    setOnlyFillMissing(false);
  }, [item]);

  useEffect(() => {
    setHeroImgFailed(false);
  }, [item?.id, item?.backdropUrl, item?.posterUrl]);

  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item, onClose]);

  if (!item) return null;

  const isShowcase = item.id.startsWith('showcase-');
  const canEdit = isAuthenticated && !isShowcase && item.canEdit !== false;
  const canManage = canEdit && allowManage;
  const activeSeason = item.seasons?.find((s) => s.seasonNumber === selectedSeasonNum) ?? item.seasons?.[0];
  const progress = item.progress;
  const canResume = Boolean(progress && progress.percentComplete > 1 && progress.percentComplete < 92);

  const totalEpisodes = (item.seasons ?? []).reduce((sum, s) => sum + s.episodes.length, 0);

  const metaParts = [
    item.releaseYear ? String(item.releaseYear) : null,
    item.contentRating ?? null,
    item.genres.length > 0 ? item.genres.join(', ') : null,
    item.mediaType === 'series' ||
    ((item.mediaType === 'personal' ||
      item.mediaType === 'anime' ||
      item.mediaType === 'kids' ||
      item.mediaType === 'podcast') &&
      totalEpisodes > 0)
      ? `${item.seasons?.length ?? 0} Season${(item.seasons?.length ?? 0) === 1 ? '' : 's'} · ${totalEpisodes} Episode${totalEpisodes === 1 ? '' : 's'}`
      : formatRuntime(item.runtimeMinutes) || null,
    item.resolution ?? null,
    !isShowcase
      ? item.isPublic
        ? item.ownerName && item.ownerName !== 'You'
          ? `Public · Shared by ${item.ownerName}`
          : 'Public'
        : 'Private'
      : null,
  ].filter(Boolean);

  const handleFetchImdbForEdit = async (overrideQuery?: string, preserveExistingOverride?: boolean) => {
    const q = (overrideQuery ?? imdbQuery).trim() || editTitle.trim() || item.title;
    if (!q) {
      setEditError('Paste an IMDb, TVMaze, TMDb, Letterboxd, Wikipedia, or AlloCiné URL — or enter a title.');
      return;
    }
    const keepExisting = preserveExistingOverride ?? onlyFillMissing;
    setEditError(null);
    setImdbNotice(null);
    setImdbLoading(true);
    try {
      const res = await authFetch('/api/metadata/imdb', {
        method: 'POST',
        body: JSON.stringify({ query: q }),
      });
      const data = (await res.json()) as {
        match?: ImdbMetadataDTO | null;
        candidates?: ImdbCandidateDTO[];
        error?: string;
      };
      if (!res.ok || !data.match) {
        setImdbCandidates(data.candidates ?? []);
        setEditError(data.error || 'No matching title details found.');
        return;
      }
      const match = data.match;
      setImdbCandidates(data.candidates ?? []);
      if (match.posterUrl && (!keepExisting || !editPosterUrl.trim())) {
        setEditPosterUrl(match.posterUrl);
      }
      if (match.title && (!keepExisting || !editTitle.trim())) setEditTitle(match.title);
      if (editType === 'movie' || editType === 'series') setEditType(match.mediaType);
      if (match.overview && (!keepExisting || !editOverview.trim())) setEditOverview(match.overview);
      if (match.releaseYear && (!keepExisting || !editYear.trim())) setEditYear(String(match.releaseYear));
      if (match.runtimeMinutes && (!keepExisting || !editRuntime.trim())) setEditRuntime(String(match.runtimeMinutes));
      if (match.genres.length > 0 && (!keepExisting || !editGenres.trim())) setEditGenres(match.genres.join(', '));
      if (match.rating && (!keepExisting || !editRating.trim())) setEditRating(match.rating);

      const parts = [
        match.posterUrl ? 'cover' : null,
        match.overview ? 'overview' : null,
        match.releaseYear ? String(match.releaseYear) : null,
        match.runtimeMinutes ? `${match.runtimeMinutes}m` : null,
        match.genres.length > 0 ? match.genres.join(', ') : null,
      ].filter(Boolean);
      const sourceText = match.sourceLabel ? `${match.sourceLabel}` : 'IMDb';
      setImdbNotice(`Parsed via ${sourceText} (${match.title}): ${parts.join(' · ')}. Click Save Changes to keep.`);
    } catch {
      setEditError('Failed to fetch metadata from that page.');
    } finally {
      setImdbLoading(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedGenres = editGenres
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean);
    if (cleanedGenres.length === 0) {
      setEditError('Please enter at least one genre.');
      return;
    }
    const parsedRuntime = editRuntime ? Number.parseInt(editRuntime, 10) : null;
    if (editType === 'clip' && parsedRuntime !== null && parsedRuntime > 5) {
      setEditError('Clips must be 5 minutes or shorter.');
      return;
    }
    setEditError(null);
    setSaving(true);
    try {
      const nextPoster = editPosterUrl.trim() || null;
      await onEditMetadata(item.id, {
        title: editTitle.trim() || item.title,
        overview: editOverview.trim(),
        releaseYear: editYear ? Number.parseInt(editYear, 10) : null,
        runtimeMinutes: parsedRuntime,
        genres: cleanedGenres,
        resolution: editResolution.trim() || null,
        streamUrl: editStreamUrl.trim() || undefined,
        posterUrl: nextPoster,
        backdropUrl: nextPoster,
        rating: editRating.trim() || null,
        mediaType: editType,
        isPublic: editIsPublic,
      });
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  const handleAddEp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!epTitle.trim()) return;
    setSaving(true);
    try {
      await onAddEpisode(item.id, {
        seasonNumber: Number.parseInt(epSeason, 10) || 1,
        episodeNumber: Number.parseInt(epNumber, 10) || 1,
        episodeTitle: epTitle.trim(),
        overview: epOverview.trim(),
        runtimeMinutes: epRuntime ? Number.parseInt(epRuntime, 10) : null,
        streamUrl: epUrl.trim() || undefined,
        stillUrl: epStillUrl.trim() || undefined,
      });
      setEpTitle('');
      setEpOverview('');
      setEpRuntime('');
      setEpUrl('');
      setEpStillUrl('');
      setShowAddEpisode(false);
    } finally {
      setSaving(false);
    }
  };

  const subtitleTracks = (item.tracks ?? []).filter((t) => t.trackType === 'subtitle');

  const handleSaveSubtitle = async (e: React.FormEvent) => {
    e.preventDefault();
    const langMeta = SUBTITLE_LANGUAGES.find((l) => l.code === subLang) ?? SUBTITLE_LANGUAGES[0]!;
    setSubBusy(true);
    try {
      const ok = await onAddSubtitle(item.id, {
        language: langMeta.code,
        label: langMeta.label,
        file: subMode === 'file' ? subFile : null,
        subtitleUrl: subMode === 'url' ? subUrl.trim() : undefined,
        isDefault: subDefault,
      });
      if (ok) {
        setSubFile(null);
        setSubUrl('');
        setSubDefault(false);
        setShowAddSubtitle(false);
      }
    } finally {
      setSubBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/82 backdrop-blur-sm flex items-start justify-center p-0 sm:p-6 md:p-10"
      role="dialog"
      aria-modal="true"
      aria-labelledby="detail-title"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-4xl bg-[#101014] sm:rounded-2xl overflow-hidden border border-white/10 shadow-2xl my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="fixed sm:absolute top-4 right-4 z-20 p-2 rounded-full bg-black/60 hover:bg-black/80 text-white transition-colors cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Backdrop header */}
        <div className="relative h-64 sm:h-80 md:h-[360px] bg-[#18181C]">
          {(item.backdropUrl || item.posterUrl) && !heroImgFailed ? (
            <img
              src={item.backdropUrl || item.posterUrl || ''}
              alt={item.title}
              referrerPolicy="no-referrer"
              onError={() => setHeroImgFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#1C1C22] via-[#121216] to-[#0A0A0D]">
              <ImageIcon className="w-12 h-12 text-[#3F3F46]" />
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#101014] via-[#101014]/55 to-transparent" />
          <div className="absolute bottom-0 left-0 right-0 p-6 sm:p-8">
            <h2
              id="detail-title"
              className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white text-balance"
            >
              {item.title}
            </h2>
            {metaParts.length > 0 && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs sm:text-sm text-[#D4D4D8]">
                {metaParts.map((part, idx) => (
                  <React.Fragment key={idx}>
                    {idx > 0 && <span aria-hidden="true">·</span>}
                    <span>{part}</span>
                  </React.Fragment>
                ))}
                {item.rating && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-[#F4F4F5]">{item.rating} / 10</span>
                  </>
                )}
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => onPlay(item, activeSeason?.episodes?.[0] ?? null)}
                className="flex items-center gap-2 px-6 py-2.5 rounded-lg bg-[#F4F4F5] hover:bg-white text-[#09090B] text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                <Play className="w-4 h-4 fill-current" />
                {canResume ? 'Resume Playback' : item.mediaType === 'podcast' ? 'Listen' : 'Play'}
              </button>

              <button
                type="button"
                onClick={() => onToggleFavorite(item)}
                aria-label="Wish List"
                className={`flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  item.isFavorite
                    ? 'bg-[#E11D48] text-white'
                    : 'bg-white/12 text-white hover:bg-white/20'
                }`}
              >
                <Heart className={`w-4 h-4 ${item.isFavorite ? 'fill-current' : ''}`} />
                {item.isFavorite ? 'In Wish List' : 'Wish List'}
              </button>

              {canManage && (
                <button
                  type="button"
                  onClick={() => setShowCollections((v) => !v)}
                  className="p-2.5 rounded-lg bg-white/10 hover:bg-white/18 text-white transition-colors cursor-pointer"
                  aria-label="Manage collections"
                  title="Collections"
                >
                  <FolderPlus className="w-4 h-4" />
                </button>
              )}

              {canEdit && (
                <button
                  type="button"
                  disabled={togglingVisibility}
                  onClick={async () => {
                    setTogglingVisibility(true);
                    try {
                      await onToggleVisibility(item.id, !item.isPublic);
                    } finally {
                      setTogglingVisibility(false);
                    }
                  }}
                  className={`flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                    item.isPublic
                      ? 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-400/30'
                      : 'bg-white/10 hover:bg-white/18 text-white'
                  }`}
                  title={item.isPublic ? 'Click to make Private' : 'Click to make Public'}
                >
                  {item.isPublic ? <Globe className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
                  {item.isPublic ? 'Public' : 'Private'}
                </button>
              )}

              {canManage && (
                <>
                  <button
                    type="button"
                    onClick={() => onAttachMedia(item)}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-white/10 hover:bg-white/18 text-sm font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Upload className="w-4 h-4" />
                    {item.hasPlayableSource ? 'Replace File' : 'Attach Video'}
                  </button>
                  <input
                    ref={posterFileRef}
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={async (e) => {
                      const img = e.target.files?.[0];
                      e.target.value = '';
                      if (!img) return;
                      setPosterUploading(true);
                      try {
                        await onUploadPoster(item.id, img);
                      } finally {
                        setPosterUploading(false);
                      }
                    }}
                  />
                  <button
                    type="button"
                    disabled={posterUploading}
                    onClick={() => posterFileRef.current?.click()}
                    className="p-2.5 rounded-lg bg-white/10 hover:bg-white/18 text-white transition-colors cursor-pointer disabled:opacity-50"
                    aria-label="Upload preview image"
                    title="Change preview image"
                  >
                    <ImageIcon className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditing((v) => !v)}
                    className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-white/10 hover:bg-white/18 text-xs font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
                    aria-label="Edit metadata"
                    title="Edit metadata &amp; parse IMDb URL"
                  >
                    <Edit3 className="w-4 h-4" />
                    Edit
                  </button>
                  {(!(item.backdropUrl || item.posterUrl) || heroImgFailed) && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(true);
                        void handleFetchImdbForEdit(item.title, true);
                      }}
                      className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-[#E11D48] hover:bg-[#F43F5E] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Search className="w-3.5 h-3.5" />
                      Restore Cover (IMDb)
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 sm:p-8 space-y-6">
          {canManage && showCollections && (
            <div className="p-4 rounded-xl bg-[#18181C] border border-white/10">
              <p className="text-xs font-medium text-[#A1A1AA] mb-3">Assign to personal collections</p>
              {collections.length === 0 ? (
                <p className="text-sm text-[#71717A]">Create a collection inside My Library first.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {collections.map((col) => {
                    const included = col.itemIds.includes(item.id);
                    return (
                      <button
                        key={col.id}
                        type="button"
                        onClick={() => onToggleCollection(col.id, item.id)}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                          included
                            ? 'bg-[#E11D48] text-white'
                            : 'bg-white/8 text-[#D4D4D8] hover:bg-white/15'
                        }`}
                      >
                        {included && <Check className="w-3.5 h-3.5" />}
                        {col.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {canManage && editing ? (
            <form onSubmit={handleSaveEdit} className="space-y-4 p-5 rounded-xl bg-[#18181C] border border-white/10">
              <div className="p-3.5 rounded-xl bg-[#101014] border border-white/10 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">Parse URL from IMDb, YouTube or Similar Sites</span>
                  <span className="text-[11px] text-[#71717A]">IMDb · YouTube · TVMaze · TMDb · Letterboxd · Wikipedia · AlloCiné</span>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    value={imdbQuery}
                    onChange={(e) => setImdbQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleFetchImdbForEdit();
                      }
                    }}
                    placeholder={`https://www.imdb.com/title/tt0373732/ (or Letterboxd / TVMaze / TMDb / AlloCiné / "${editTitle || item.title}")`}
                    className="flex-1 px-3 py-2 rounded-lg bg-[#18181C] border border-white/10 text-xs text-white focus:outline-none focus:border-[#E11D48]"
                  />
                  <button
                    type="button"
                    disabled={imdbLoading}
                    onClick={() => void handleFetchImdbForEdit()}
                    className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#E11D48] hover:bg-[#F43F5E] text-xs font-semibold text-white transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    {imdbLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                    Parse &amp; Fill
                  </button>
                </div>
                <label className="inline-flex items-center gap-2 text-[11px] text-[#A1A1AA] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={onlyFillMissing}
                    onChange={(e) => setOnlyFillMissing(e.target.checked)}
                    className="rounded border-white/20 bg-[#18181C] accent-[#E11D48]"
                  />
                  Only fill empty fields (keep my existing values)
                </label>
                {imdbNotice && <p className="text-[11px] text-emerald-400">{imdbNotice}</p>}
                {imdbCandidates.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="text-[11px] text-[#71717A]">Matches:</span>
                    {imdbCandidates.slice(0, 4).map((cand) => (
                      <button
                        key={cand.imdbId}
                        type="button"
                        disabled={imdbLoading}
                        onClick={() => {
                          setImdbQuery(cand.imdbUrl);
                          void handleFetchImdbForEdit(cand.imdbId);
                        }}
                        className="px-2 py-0.5 rounded bg-[#18181C] hover:bg-white/12 border border-white/10 text-[11px] text-[#D4D4D8] cursor-pointer"
                      >
                        {cand.title}
                        {cand.releaseYear ? ` (${cand.releaseYear})` : ''}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-[#A1A1AA] mb-1">Title</label>
                  <input
                    required
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#A1A1AA] mb-1">Category</label>
                  <select
                    value={editType}
                    onChange={(e) => setEditType(e.target.value as MediaType)}
                    className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
                  >
                    <option value="movie">Movie</option>
                    <option value="clip">Clip (Short ≤ 5 min)</option>
                    <option value="series">TV Show</option>
                    <option value="anime">Anime</option>
                    <option value="kids">Kids</option>
                    <option value="podcast">Podcast</option>
                    <option value="personal">Personal Video</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[#A1A1AA] mb-1">Release year</label>
                  <input
                    type="number"
                    value={editYear}
                    onChange={(e) => setEditYear(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-sm text-white font-mono tabular-nums focus:outline-none focus:border-[#E11D48]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#A1A1AA] mb-1">Duration (minutes)</label>
                  <input
                    type="number"
                    value={editRuntime}
                    onChange={(e) => setEditRuntime(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-sm text-white font-mono tabular-nums focus:outline-none focus:border-[#E11D48]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#A1A1AA] mb-1">
                    Genres (comma separated) <span className="text-[#E11D48]">*</span>
                  </label>
                  <input
                    required
                    value={editGenres}
                    onChange={(e) => {
                      setEditGenres(e.target.value);
                      setEditError(null);
                    }}
                    placeholder="Sci-Fi, Thriller"
                    className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#A1A1AA] mb-1">Resolution</label>
                  <input
                    value={editResolution}
                    onChange={(e) => setEditResolution(e.target.value)}
                    placeholder="4K HDR"
                    className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs text-[#A1A1AA] mb-1">Cover / Poster Image URL</label>
                  <div className="flex items-center gap-3">
                    {editPosterUrl && (
                      <img
                        key={editPosterUrl}
                        src={editPosterUrl}
                        alt="Cover preview"
                        referrerPolicy="no-referrer"
                        className="w-11 h-16 rounded object-cover bg-[#101014] border border-white/10 shrink-0"
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).style.display = 'none';
                        }}
                      />
                    )}
                    <input
                      value={editPosterUrl}
                      onChange={(e) => setEditPosterUrl(e.target.value)}
                      placeholder="https://m.media-amazon.com/... (auto-filled by Fetch IMDb)"
                      className="flex-1 px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-xs text-white font-mono focus:outline-none focus:border-[#E11D48]"
                    />
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs text-[#A1A1AA] mb-1">Visibility</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setEditIsPublic(false)}
                      className={`flex items-center justify-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                        !editIsPublic
                          ? 'bg-white/12 border-[#E11D48] text-white'
                          : 'bg-[#101014] border-white/10 text-[#A1A1AA] hover:text-white'
                      }`}
                    >
                      <Lock className="w-3.5 h-3.5" />
                      Private (Only you)
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditIsPublic(true)}
                      className={`flex items-center justify-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                        editIsPublic
                          ? 'bg-white/12 border-[#E11D48] text-white'
                          : 'bg-[#101014] border-white/10 text-[#A1A1AA] hover:text-white'
                      }`}
                    >
                      <Globe className="w-3.5 h-3.5" />
                      Public (All users)
                    </button>
                  </div>
                </div>
              </div>
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <label className="block text-xs text-[#A1A1AA]">
                    Cloud Share Link / Stream URL (YouTube, Vimeo, Google Drive, Dropbox, MEGA, pCloud, HLS, MP4)
                  </label>
                  {editStreamUrl.trim() && /youtube\.com|youtu\.be|vimeo\.com/i.test(editStreamUrl) && (
                    <button
                      type="button"
                      disabled={imdbLoading}
                      onClick={() => void handleFetchImdbForEdit(editStreamUrl.trim(), false)}
                      className="text-[11px] font-medium text-[#FDA4AF] hover:text-white transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {imdbLoading ? 'Fetching info...' : 'Fetch video info'}
                    </button>
                  )}
                </div>
                <input
                  value={editStreamUrl}
                  onChange={(e) => setEditStreamUrl(e.target.value)}
                  placeholder="https://youtube.com/watch?v=... or Drive / Dropbox / MEGA / pCloud / .m3u8"
                  className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#E11D48]"
                />
                {editStreamUrl.trim() && (() => {
                  const detected = parseCloudStreamLink(editStreamUrl);
                  return (
                    <p className={`mt-1 text-[11px] ${detected.valid ? 'text-emerald-400' : 'text-[#FDA4AF]'}`}>
                      {detected.valid
                        ? `${detected.providerLabel} · ${detected.hint}`
                        : detected.error}
                    </p>
                  );
                })()}
              </div>
              <div>
                <label className="block text-xs text-[#A1A1AA] mb-1">Description</label>
                <textarea
                  rows={3}
                  value={editOverview}
                  onChange={(e) => setEditOverview(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
                />
              </div>
              {editError && (
                <div className="p-2.5 rounded-lg bg-[#E11D48]/10 border border-[#E11D48]/30 text-xs text-[#FDA4AF]">
                  {editError}
                </div>
              )}
              <div className="flex items-center justify-between pt-2">
                <div>
                  {confirmDelete ? (
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-[#FDA4AF]">Remove permanently?</span>
                      <button
                        type="button"
                        onClick={() => onDelete(item)}
                        className="px-3 py-1.5 rounded-lg bg-[#E11D48] text-white text-xs font-semibold cursor-pointer"
                      >
                        Confirm Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="px-2 py-1.5 text-xs text-[#A1A1AA] hover:text-white cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="flex items-center gap-1.5 text-xs text-[#A1A1AA] hover:text-[#FDA4AF] transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete title
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="px-4 py-2 rounded-lg text-xs text-[#A1A1AA] hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded-lg bg-[#F4F4F5] text-[#09090B] text-xs font-semibold hover:bg-white cursor-pointer disabled:opacity-60"
                  >
                    {saving ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="md:col-span-2">
                <p className="text-sm sm:text-[15px] leading-relaxed text-[#E4E4E7]">
                  {item.overview || 'No description added yet. Edit metadata to add a synopsis.'}
                </p>
                {!item.hasPlayableSource && item.mediaType !== 'series' && totalEpisodes === 0 && (
                  <p className="mt-4 text-xs text-[#A1A1AA]">
                    Preview entry · Attach a video file or HTTPS/HLS stream URL to stream directly.
                  </p>
                )}
              </div>
              <dl className="space-y-2 text-xs border-t md:border-t-0 md:border-l border-white/8 pt-4 md:pt-0 md:pl-6">
                <div className="flex justify-between gap-2">
                  <dt className="text-[#71717A]">Source</dt>
                  <dd className="text-[#E4E4E7] capitalize truncate">{item.serverName || item.metadataSource}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#71717A]">Container</dt>
                  <dd className="font-mono text-[#E4E4E7] uppercase">{item.containerFormat || '—'}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#71717A]">Codec</dt>
                  <dd className="font-mono text-[#E4E4E7]">{item.videoCodec || '—'}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#71717A]">Audio</dt>
                  <dd className="font-mono text-[#E4E4E7]">{item.audioCodec || '—'}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#71717A]">File size</dt>
                  <dd className="font-mono tabular-nums text-[#E4E4E7]">
                    {item.fileSizeBytes ? formatBytes(item.fileSizeBytes) : 'External / Preview'}
                  </dd>
                </div>
              </dl>
            </div>
          )}

          {/* Subtitles (English / French / Spanish) */}
          {canManage && (
            <div className="pt-4 border-t border-white/8 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Subtitles className="w-4 h-4 text-[#A1A1AA]" />
                  <h3 className="font-display text-sm font-bold text-white">Subtitles</h3>
                  <span className="text-xs text-[#71717A] font-mono">
                    {subtitleTracks.length > 0
                      ? subtitleTracks.map((t) => t.label).join(' · ')
                      : 'None attached'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddSubtitle((v) => !v)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 text-xs font-medium text-white transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Subtitle
                </button>
              </div>

              {subtitleTracks.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {subtitleTracks.map((track) => (
                    <div
                      key={track.id}
                      className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#18181C] border border-white/10 text-xs text-[#E4E4E7]"
                    >
                      <span className="font-medium">{track.label}</span>
                      <span className="font-mono text-[10px] text-[#71717A] uppercase">
                        {track.language} · {track.format}
                      </span>
                      {track.isDefault && (
                        <span className="text-[10px] text-[#FDA4AF]">Default</span>
                      )}
                      <button
                        type="button"
                        onClick={() => onDeleteSubtitle(item.id, track.id)}
                        aria-label={`Remove ${track.label} subtitle`}
                        className="text-[#71717A] hover:text-[#FDA4AF] transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {showAddSubtitle && (
                <form
                  onSubmit={handleSaveSubtitle}
                  className="p-4 rounded-xl bg-[#18181C] border border-white/10 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-[#A1A1AA] mb-1">Language</label>
                      <select
                        value={subLang}
                        onChange={(e) => setSubLang(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-xs text-white focus:outline-none focus:border-[#E11D48]"
                      >
                        {SUBTITLE_LANGUAGES.map((l) => (
                          <option key={l.code} value={l.code}>
                            {l.label} ({l.code.toUpperCase()})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-[#A1A1AA] mb-1">Source</label>
                      <div className="flex items-center gap-1 p-1 rounded-lg bg-[#101014] border border-white/10">
                        <button
                          type="button"
                          onClick={() => setSubMode('file')}
                          className={`flex-1 py-1.5 rounded text-xs font-medium cursor-pointer transition-colors ${
                            subMode === 'file' ? 'bg-white/12 text-white' : 'text-[#A1A1AA] hover:text-white'
                          }`}
                        >
                          Upload .vtt / .srt
                        </button>
                        <button
                          type="button"
                          onClick={() => setSubMode('url')}
                          className={`flex-1 py-1.5 rounded text-xs font-medium cursor-pointer transition-colors ${
                            subMode === 'url' ? 'bg-white/12 text-white' : 'text-[#A1A1AA] hover:text-white'
                          }`}
                        >
                          Subtitle URL
                        </button>
                      </div>
                    </div>
                  </div>

                  {subMode === 'file' ? (
                    <div>
                      <label className="block text-xs text-[#A1A1AA] mb-1">
                        Subtitle file (.srt is automatically converted to WebVTT)
                      </label>
                      <input
                        type="file"
                        accept=".vtt,.srt,text/vtt"
                        onChange={(e) => setSubFile(e.target.files?.[0] ?? null)}
                        className="w-full text-xs text-[#D4D4D8] file:mr-3 file:px-3 file:py-1.5 file:rounded-md file:border-0 file:bg-white/10 file:text-xs file:font-medium file:text-white hover:file:bg-white/20 cursor-pointer"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs text-[#A1A1AA] mb-1">HTTPS subtitle URL (.vtt)</label>
                      <input
                        type="url"
                        value={subUrl}
                        onChange={(e) => setSubUrl(e.target.value)}
                        placeholder="https://example.com/movie-fr.vtt"
                        className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-xs text-white font-mono focus:outline-none focus:border-[#E11D48]"
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={subDefault}
                        onChange={(e) => setSubDefault(e.target.checked)}
                        className="w-3.5 h-3.5 accent-[#E11D48]"
                      />
                      Set as default subtitle track
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowAddSubtitle(false)}
                        className="px-3 py-1.5 text-xs text-[#A1A1AA] hover:text-white cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={subBusy || (subMode === 'file' ? !subFile : !subUrl.trim())}
                        className="px-4 py-1.5 rounded-lg bg-[#F4F4F5] hover:bg-white text-[#09090B] text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {subBusy ? 'Saving...' : 'Save Subtitle'}
                      </button>
                    </div>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* Seasons & Episodes (Parent -> Child for TV Shows, Personal, Anime & Kids Series) */}
          {(item.mediaType === 'series' || item.mediaType === 'personal' || totalEpisodes > 0) && (
            <div className="pt-4 border-t border-white/8">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-display text-lg font-bold text-white mr-1">
                    Seasons & Episodes
                  </h3>
                  {(item.seasons ?? []).map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSelectedSeasonNum(s.seasonNumber)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        activeSeason?.seasonNumber === s.seasonNumber
                          ? 'bg-white/15 text-white'
                          : 'text-[#A1A1AA] hover:text-white hover:bg-white/6'
                      }`}
                    >
                      Season {s.seasonNumber} ({s.episodes.length} {s.episodes.length === 1 ? 'Ep' : 'Eps'})
                    </button>
                  ))}
                </div>
                {canManage && (
                  <button
                    type="button"
                    onClick={() => setShowAddEpisode((v) => !v)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 text-xs font-medium text-white transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Episode
                  </button>
                )}
              </div>

              {canManage && showAddEpisode && (
                <form
                  onSubmit={handleAddEp}
                  className="mb-4 p-4 rounded-xl bg-[#18181C] border border-white/10 grid grid-cols-1 sm:grid-cols-3 gap-3"
                >
                  <div>
                    <label className="block text-[11px] text-[#A1A1AA] mb-1">Season #</label>
                    <input
                      type="number"
                      min={1}
                      value={epSeason}
                      onChange={(e) => setEpSeason(e.target.value)}
                      placeholder="1"
                      className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-xs text-white font-mono focus:outline-none focus:border-[#E11D48]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#A1A1AA] mb-1">Episode #</label>
                    <input
                      type="number"
                      min={1}
                      value={epNumber}
                      onChange={(e) => setEpNumber(e.target.value)}
                      placeholder="1"
                      className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-xs text-white font-mono focus:outline-none focus:border-[#E11D48]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#A1A1AA] mb-1">
                      Duration (min · auto if blank)
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={epRuntime}
                      onChange={(e) => setEpRuntime(e.target.value)}
                      placeholder="Auto"
                      className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-xs text-white font-mono focus:outline-none focus:border-[#E11D48]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-[#A1A1AA] mb-1">
                      Episode Title <span className="text-[#E11D48]">*</span>
                    </label>
                    <input
                      required
                      value={epTitle}
                      onChange={(e) => setEpTitle(e.target.value)}
                      placeholder="Episode title"
                      className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-xs text-white focus:outline-none focus:border-[#E11D48]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#A1A1AA] mb-1">Stream URL (optional)</label>
                    <input
                      value={epUrl}
                      onChange={(e) => setEpUrl(e.target.value)}
                      placeholder="YouTube, Drive, etc."
                      className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-xs text-white font-mono focus:outline-none focus:border-[#E11D48]"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] text-[#A1A1AA] mb-1">
                      Preview Image URL (optional — auto-fetched for YouTube/Vimeo/kDrive)
                    </label>
                    <input
                      value={epStillUrl}
                      onChange={(e) => setEpStillUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-xs text-white font-mono focus:outline-none focus:border-[#E11D48]"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] text-[#A1A1AA] mb-1">Episode Summary</label>
                    <textarea
                      rows={2}
                      value={epOverview}
                      onChange={(e) => setEpOverview(e.target.value)}
                      placeholder="Episode summary"
                      className="w-full px-3 py-2 rounded-lg bg-[#101014] border border-white/10 text-xs text-white focus:outline-none focus:border-[#E11D48]"
                    />
                  </div>
                  <div className="sm:col-span-3 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddEpisode(false)}
                      className="px-3 py-1.5 text-xs text-[#A1A1AA] hover:text-white cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-4 py-1.5 rounded-lg bg-[#F4F4F5] text-[#09090B] text-xs font-semibold cursor-pointer"
                    >
                      Save Episode
                    </button>
                  </div>
                </form>
              )}

              <div className="divide-y divide-white/8">
                {(activeSeason?.episodes ?? []).length === 0 ? (
                  <p className="py-6 text-sm text-[#71717A]">
                    No episodes added yet. Click Add Episode above to set Season #, Episode #, and video source.
                  </p>
                ) : (
                  (activeSeason?.episodes ?? []).map((ep) => (
                    <div
                      key={ep.id}
                      className="py-3.5 flex items-center gap-4 group/ep hover:bg-white/[0.03] px-2 rounded-lg transition-colors"
                    >
                      <span className="font-mono tabular-nums text-xs text-[#A1A1AA] w-16 shrink-0">
                        S{String(activeSeason?.seasonNumber ?? 1).padStart(2, '0')} · E{String(ep.episodeNumber).padStart(2, '0')}
                      </span>
                      <button
                        type="button"
                        onClick={() => onPlay(item, ep)}
                        className="relative w-28 sm:w-36 aspect-video rounded-lg overflow-hidden bg-[#18181C] shrink-0 cursor-pointer"
                      >
                        {(ep.stillUrl || item.backdropUrl || item.posterUrl) && (
                          <img
                            src={ep.stillUrl || item.backdropUrl || item.posterUrl || ''}
                            alt={ep.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        )}
                        <div className="absolute inset-0 bg-black/35 group-hover/ep:bg-black/50 flex items-center justify-center transition-colors">
                          <Play className="w-5 h-5 text-white fill-white" />
                        </div>
                        {ep.progress && ep.progress.percentComplete > 1 && (
                          <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/20">
                            <div
                              className="h-full bg-[#E11D48]"
                              style={{ width: `${Math.min(100, ep.progress.percentComplete)}%` }}
                            />
                          </div>
                        )}
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onPlay(item, ep)}
                            className="text-left font-medium text-sm text-white hover:underline truncate cursor-pointer"
                          >
                            {ep.title}
                          </button>
                          {ep.runtimeMinutes && (
                            <span className="font-mono tabular-nums text-xs text-[#A1A1AA] shrink-0">
                              {ep.runtimeMinutes}m
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#A1A1AA] line-clamp-2 mt-1">{ep.overview}</p>
                      </div>
                      {canManage && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => onAttachMedia(item, ep)}
                            title="Upload episode video"
                            aria-label={`Upload video for ${ep.title}`}
                            className="p-2 rounded-lg text-[#71717A] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                          >
                            <Upload className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteEpisode(item.id, ep.id)}
                            title="Remove episode"
                            aria-label={`Remove ${ep.title}`}
                            className="p-2 rounded-lg text-[#71717A] hover:text-[#FDA4AF] hover:bg-white/10 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
