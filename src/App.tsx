/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { CheckCircle2, Heart, Info, Play, Search, AlertCircle, X } from 'lucide-react';
import { auth, authFetch, getAuthToken, logOut } from './lib/firebase.ts';
import type {
  AppView,
  CollectionDTO,
  ConversationThreadDTO,
  DirectMessageDTO,
  EpisodeDTO,
  MediaItemDTO,
  MediaServerDTO,
  MediaType,
  PlaybackMode,
  PublicUserSummaryDTO,
  UploadJobDTO,
  UserPreferences,
  UserProfile,
} from './types/media.ts';
import { SHOWCASE_COLLECTIONS, SHOWCASE_ITEMS, formatRuntime } from './data/showcaseCatalog.ts';
import { Navbar } from './components/Navbar.tsx';
import { MediaRow } from './components/MediaRow.tsx';
import { MediaCard } from './components/MediaCard.tsx';
import { ClipsFeedView } from './components/ClipsFeedView.tsx';
import { SearchView } from './components/SearchView.tsx';
import { DetailModal } from './components/DetailModal.tsx';
import { VideoPlayer } from './components/VideoPlayer.tsx';
import { UploadModal } from './components/UploadModal.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { LibraryView } from './components/LibraryView.tsx';
import { ProfileView } from './components/ProfileView.tsx';
import { AdminDashboardView } from './components/AdminDashboardView.tsx';
import { MessagesModal, type WsDmEvent } from './components/MessagesModal.tsx';
import { MoguLogo } from './components/MoguLogo.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';

interface ActivePlayback {
  item: MediaItemDTO;
  episode: EpisodeDTO | null;
  streamUrl: string | null;
  originalUrl?: string | null;
  mode: PlaybackMode;
  providerLabel?: string | null;
  streamHint?: string | null;
}

interface ToastMessage {
  id: number;
  text: string;
  tone: 'ok' | 'error';
}

export default function App() {
  const [activeView, setActiveView] = useState<AppView>('home');
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [items, setItems] = useState<MediaItemDTO[]>(SHOWCASE_ITEMS);
  const [servers, setServers] = useState<MediaServerDTO[]>([]);
  const [collections, setCollections] = useState<CollectionDTO[]>(SHOWCASE_COLLECTIONS);
  const [uploads, setUploads] = useState<UploadJobDTO[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState(false);

  const [selectedItem, setSelectedItem] = useState<MediaItemDTO | null>(null);
  const [playback, setPlayback] = useState<ActivePlayback | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [uploadState, setUploadState] = useState<{
    open: boolean;
    attachItem: MediaItemDTO | null;
    attachEpisode: EpisodeDTO | null;
  }>({ open: false, attachItem: null, attachEpisode: null });
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [homeQuery, setHomeQuery] = useState('');
  const [homeSearchType, setHomeSearchType] = useState<
    'all' | 'movie' | 'clip' | 'podcast' | 'series' | 'anime' | 'kids'
  >('all');
  const [messagesState, setMessagesState] = useState<{
    open: boolean;
    partner: PublicUserSummaryDTO | null;
  }>({ open: false, partner: null });
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [latestWsEvent, setLatestWsEvent] = useState<WsDmEvent | null>(null);
  const [requestedCreator, setRequestedCreator] = useState<PublicUserSummaryDTO | null>(null);

  const messagesOpenRef = useRef(false);
  messagesOpenRef.current = messagesState.open;

  const showToast = useCallback((text: string, tone: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-2), { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  const loadAccountData = useCallback(async () => {
    setLoadingLibrary(true);
    try {
      const [meRes, libRes, dmRes] = await Promise.all([
        authFetch('/api/me'),
        authFetch('/api/library'),
        authFetch('/api/messages/threads'),
      ]);
      if (!meRes.ok || !libRes.ok) {
        throw new Error('Unable to sync your library from the server.');
      }
      const meData = (await meRes.json()) as { user: UserProfile };
      const libData = (await libRes.json()) as {
        items: MediaItemDTO[];
        servers: MediaServerDTO[];
        collections: CollectionDTO[];
        uploads: UploadJobDTO[];
      };
      setUser(meData.user);
      setItems(libData.items);
      setServers(libData.servers);
      setCollections(libData.collections);
      setUploads(libData.uploads);
      if (dmRes.ok) {
        const dmData = (await dmRes.json()) as {
          threads?: ConversationThreadDTO[];
          unreadTotal?: number;
        };
        setUnreadMessages(dmData.unreadTotal ?? 0);
      }
      setSelectedItem((current) =>
        current ? libData.items.find((i) => i.id === current.id) ?? null : null,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Library sync failed.', 'error');
    } finally {
      setLoadingLibrary(false);
    }
  }, [showToast]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        await loadAccountData();
      } else {
        setUser(null);
        setItems(SHOWCASE_ITEMS);
        setServers([]);
        setCollections(SHOWCASE_COLLECTIONS);
        setUploads([]);
        setUnreadMessages(0);
        setMessagesState({ open: false, partner: null });
      }
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, [loadAccountData]);

  // Authenticated WebSocket listener for live private messages & read receipts
  useEffect(() => {
    if (!user) return;
    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(`${proto}//${window.location.host}/ws/messages`);
      ws = socket;

      socket.addEventListener('open', async () => {
        attempt = 0;
        const token = await getAuthToken();
        if (token && socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'auth', token }));
        }
      });

      socket.addEventListener('message', (event) => {
        try {
          const payload = JSON.parse(String(event.data)) as {
            type?: string;
            message?: DirectMessageDTO;
            byUserId?: string;
          };
          if (payload.type === 'dm:message' && payload.message) {
            const msg = payload.message;
            setLatestWsEvent({ type: 'dm:message', message: msg, seq: Date.now() + Math.random() });
            if (msg.senderId !== user.id && !messagesOpenRef.current) {
              setUnreadMessages((prev) => prev + 1);
              showToast('New private message received.');
            }
          } else if (payload.type === 'dm:read' && payload.byUserId) {
            setLatestWsEvent({
              type: 'dm:read',
              byUserId: payload.byUserId,
              seq: Date.now() + Math.random(),
            });
          }
        } catch {
          // Ignore malformed frame
        }
      });

      socket.addEventListener('close', () => {
        if (disposed) return;
        const delay = Math.min(15000, 1200 * Math.pow(1.6, attempt));
        attempt += 1;
        reconnectTimer = window.setTimeout(connect, delay);
      });
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [user, showToast]);

  // Derived Home Rails
  const featured = useMemo(
    () => items.find((i) => i.isFeatured) ?? items[0] ?? null,
    [items],
  );
  const continueWatching = useMemo(
    () => items.filter((i) => i.progress && i.progress.percentComplete > 1 && !i.progress.completed),
    [items],
  );
  const recentlyAdded = useMemo(() => [...items].slice(0, 12), [items]);
  const movies = useMemo(() => items.filter((i) => i.mediaType === 'movie'), [items]);
  const clipItems = useMemo(() => items.filter((i) => i.mediaType === 'clip'), [items]);
  const series = useMemo(() => items.filter((i) => i.mediaType === 'series'), [items]);
  const animeItems = useMemo(() => items.filter((i) => i.mediaType === 'anime'), [items]);
  const kidsItems = useMemo(() => items.filter((i) => i.mediaType === 'kids'), [items]);
  const podcastItems = useMemo(() => items.filter((i) => i.mediaType === 'podcast'), [items]);
  const publicShared = useMemo(
    () => items.filter((i) => !i.id.startsWith('showcase-') && i.isPublic),
    [items],
  );
  const myWishList = useMemo(() => items.filter((i) => i.isFavorite), [items]);
  const recentlyWatched = useMemo(
    () =>
      items
        .filter((i) => i.progress)
        .sort(
          (a, b) =>
            new Date(b.progress!.lastWatchedAt).getTime() -
            new Date(a.progress!.lastWatchedAt).getTime(),
        ),
    [items],
  );
  const recommended = useMemo(
    () => [...items].sort((a, b) => Number(b.rating ?? 0) - Number(a.rating ?? 0)),
    [items],
  );
  const homeSearchResults = useMemo(() => {
    const q = homeQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (homeSearchType !== 'all' && item.mediaType !== homeSearchType) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.overview.toLowerCase().includes(q) ||
        item.genres.some((g) => g.toLowerCase().includes(q)) ||
        item.mediaType.toLowerCase().includes(q) ||
        (item.releaseYear ? String(item.releaseYear).includes(q) : false) ||
        (item.ownerName ? item.ownerName.toLowerCase().includes(q) : false)
      );
    });
  }, [items, homeQuery, homeSearchType]);
  const isHomeSearching = Boolean(homeQuery.trim()) || homeSearchType !== 'all';

  const handlePlay = useCallback(
    async (item: MediaItemDTO, episode?: EpisodeDTO | null) => {
      if (!user || item.id.startsWith('showcase-')) {
        setPlayback({
          item,
          episode: episode ?? null,
          streamUrl: null,
          mode: 'preview',
        });
        return;
      }

      try {
        const res = await authFetch(`/api/media/${item.id}/stream-token`, {
          method: 'POST',
          body: JSON.stringify({ episodeId: episode?.id ?? null }),
        });
        const data = (await res.json()) as {
          mode?: PlaybackMode;
          streamUrl?: string | null;
          originalUrl?: string | null;
          providerLabel?: string | null;
          hint?: string | null;
          error?: string;
        };
        if (!res.ok) throw new Error(data.error || 'Could not start stream.');
        setPlayback({
          item,
          episode: episode ?? null,
          streamUrl: data.streamUrl ?? null,
          originalUrl: data.originalUrl ?? null,
          mode: data.mode ?? 'preview',
          providerLabel: data.providerLabel ?? null,
          streamHint: data.hint ?? null,
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Playback authorization failed.', 'error');
      }
    },
    [user, showToast],
  );

  const handleToggleFavorite = useCallback(
    async (item: MediaItemDTO) => {
      if (!user || item.id.startsWith('showcase-')) {
        setItems((prev) =>
          prev.map((i) => (i.id === item.id ? { ...i, isFavorite: !i.isFavorite } : i)),
        );
        setSelectedItem((cur) =>
          cur && cur.id === item.id ? { ...cur, isFavorite: !cur.isFavorite } : cur,
        );
        return;
      }
      try {
        const res = await authFetch(`/api/media/${item.id}/favorite`, { method: 'POST' });
        const data = (await res.json()) as { isFavorite?: boolean };
        if (res.ok && typeof data.isFavorite === 'boolean') {
          setItems((prev) =>
            prev.map((i) => (i.id === item.id ? { ...i, isFavorite: data.isFavorite } : i)),
          );
          setSelectedItem((cur) =>
            cur && cur.id === item.id ? { ...cur, isFavorite: data.isFavorite } : cur,
          );
          showToast(data.isFavorite ? 'Added to Wish List.' : 'Removed from Wish List.');
        }
      } catch {
        showToast('Could not update Wish List.', 'error');
      }
    },
    [user, showToast],
  );

  const handleSaveProgress = useCallback(
    async (positionSeconds: number, durationSeconds: number) => {
      if (!playback) return;
      const pct = durationSeconds > 0 ? Math.min(100, (positionSeconds / durationSeconds) * 100) : 0;
      const localProgress = {
        mediaItemId: playback.item.id,
        episodeId: playback.episode?.id ?? null,
        positionSeconds: Math.round(positionSeconds),
        durationSeconds: Math.round(durationSeconds),
        percentComplete: Number(pct.toFixed(1)),
        completed: pct >= 92,
        lastWatchedAt: new Date().toISOString(),
      };

      setItems((prev) =>
        prev.map((i) => (i.id === playback.item.id && !playback.episode ? { ...i, progress: localProgress } : i)),
      );

      if (!user || playback.item.id.startsWith('showcase-')) return;
      try {
        await authFetch('/api/progress', {
          method: 'POST',
          body: JSON.stringify({
            mediaItemId: playback.item.id,
            episodeId: playback.episode?.id ?? null,
            positionSeconds,
            durationSeconds,
          }),
        });
      } catch {
        // Silently ignore background progress sync glitches
      }
    },
    [playback, user],
  );

  const handleEditMetadata = async (
    itemId: string,
    updates: {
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
    },
  ) => {
    const res = await authFetch(`/api/media/${itemId}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
    if (!res.ok) {
      const d = (await res.json()) as { error?: string };
      showToast(d.error || 'Failed to save changes.', 'error');
      return;
    }
    showToast('Metadata updated.');
    await loadAccountData();
  };

  const handleToggleVisibility = async (itemId: string, isPublic: boolean) => {
    const res = await authFetch(`/api/media/${itemId}`, {
      method: 'PATCH',
      body: JSON.stringify({ isPublic }),
    });
    if (!res.ok) {
      const d = (await res.json()) as { error?: string };
      showToast(d.error || 'Could not update video visibility.', 'error');
      return;
    }
    showToast(isPublic ? 'Video is now Public — all users can watch it.' : 'Video is now Private.');
    await loadAccountData();
  };

  const handleDeleteItem = async (item: MediaItemDTO) => {
    const res = await authFetch(`/api/media/${item.id}`, { method: 'DELETE' });
    if (res.ok) {
      showToast(`Removed "${item.title}".`);
      setSelectedItem(null);
      await loadAccountData();
    } else {
      showToast('Failed to delete title.', 'error');
    }
  };

  const handleAddEpisode = async (
    seriesId: string,
    payload: {
      seasonNumber: number;
      episodeNumber: number;
      episodeTitle: string;
      overview: string;
      runtimeMinutes: number | null;
      streamUrl?: string | null;
      stillUrl?: string | null;
    },
  ) => {
    const res = await authFetch(`/api/media/${seriesId}/episodes`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const d = (await res.json()) as { error?: string };
      showToast(d.error || 'Could not add episode.', 'error');
      return;
    }
    showToast('Episode added.');
    await loadAccountData();
  };

  const handleDeleteEpisode = async (seriesId: string, episodeId: string) => {
    const res = await authFetch(`/api/media/${seriesId}/episodes/${episodeId}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      showToast('Episode removed.');
      await loadAccountData();
    } else {
      showToast('Could not remove episode.', 'error');
    }
  };

  const handleUploadPoster = async (itemId: string, file: File) => {
    try {
      const token = await getAuthToken();
      if (!token) {
        showToast('Please sign in to upload a preview image.', 'error');
        return;
      }
      const formData = new FormData();
      formData.append('poster', file);
      const upRes = await fetch('/api/uploads/poster', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const upData = (await upRes.json()) as { posterUrl?: string; error?: string };
      if (!upRes.ok || !upData.posterUrl) {
        showToast(upData.error || 'Could not upload preview image.', 'error');
        return;
      }
      const patchRes = await authFetch(`/api/media/${itemId}`, {
        method: 'PATCH',
        body: JSON.stringify({ posterUrl: upData.posterUrl, backdropUrl: upData.posterUrl }),
      });
      if (!patchRes.ok) {
        showToast('Uploaded image could not be attached.', 'error');
        return;
      }
      showToast('Preview image updated.');
      await loadAccountData();
    } catch {
      showToast('Failed to update preview image.', 'error');
    }
  };

  const handleAddSubtitle = async (
    itemId: string,
    payload: {
      language: string;
      label: string;
      file?: File | null;
      subtitleUrl?: string;
      isDefault?: boolean;
    },
  ): Promise<boolean> => {
    try {
      let res: Response;
      if (payload.file) {
        const token = await getAuthToken();
        if (!token) {
          showToast('Please sign in to upload subtitles.', 'error');
          return false;
        }
        const formData = new FormData();
        formData.append('subtitle', payload.file);
        formData.append('language', payload.language);
        formData.append('label', payload.label);
        formData.append('isDefault', String(Boolean(payload.isDefault)));
        res = await fetch(`/api/media/${itemId}/subtitles`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: formData,
        });
      } else {
        res = await authFetch(`/api/media/${itemId}/subtitles`, {
          method: 'POST',
          body: JSON.stringify({
            language: payload.language,
            label: payload.label,
            subtitleUrl: payload.subtitleUrl,
            isDefault: Boolean(payload.isDefault),
          }),
        });
      }
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        showToast(data.error || 'Could not save subtitle track.', 'error');
        return false;
      }
      showToast(`${payload.label} subtitles saved.`);
      await loadAccountData();
      return true;
    } catch {
      showToast('Failed to upload subtitle track.', 'error');
      return false;
    }
  };

  const handleDeleteSubtitle = async (itemId: string, trackId: string) => {
    const res = await authFetch(`/api/media/${itemId}/subtitles/${trackId}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      showToast('Subtitle track removed.');
      await loadAccountData();
    } else {
      showToast('Could not remove subtitle track.', 'error');
    }
  };

  const handleCreateCollection = async (name: string, description: string) => {
    const res = await authFetch('/api/collections', {
      method: 'POST',
      body: JSON.stringify({ name, description }),
    });
    if (res.ok) {
      showToast(`Collection "${name}" created.`);
      await loadAccountData();
    } else {
      showToast('Failed to create collection.', 'error');
    }
  };

  const handleDeleteCollection = async (id: string) => {
    const res = await authFetch(`/api/collections/${id}`, { method: 'DELETE' });
    if (res.ok) {
      showToast('Collection removed.');
      await loadAccountData();
    }
  };

  const handleToggleCollectionItem = async (collectionId: string, mediaItemId: string) => {
    const res = await authFetch(`/api/collections/${collectionId}/items`, {
      method: 'POST',
      body: JSON.stringify({ mediaItemId }),
    });
    if (res.ok) {
      await loadAccountData();
      showToast('Collection updated.');
    }
  };

  const handleSaveProfile = async (displayName: string, preferences: UserPreferences) => {
    const res = await authFetch('/api/me', {
      method: 'PATCH',
      body: JSON.stringify({ displayName, preferences }),
    });
    if (res.ok) {
      const d = (await res.json()) as { user: UserProfile };
      setUser(d.user);
      showToast('Profile preferences saved.');
    } else {
      showToast('Could not save profile preferences.', 'error');
    }
  };

  const handleSignOut = async () => {
    await logOut();
    setActiveView('home');
    showToast('Signed out.');
  };

  const featuredMeta = featured
    ? [
        featured.releaseYear ? String(featured.releaseYear) : null,
        featured.genres.join(', ') || null,
        formatRuntime(featured.runtimeMinutes) || null,
        featured.resolution ?? null,
      ].filter(Boolean)
    : [];

  return (
    <div className="min-h-screen bg-[#09090B] text-[#F4F4F5] flex flex-col">
      <Navbar
        activeView={activeView}
        onNavigate={(view) => {
          setActiveView(view);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        user={user}
        unreadMessages={unreadMessages}
        onOpenMessages={() => {
          if (!user) {
            setAuthOpen(true);
          } else {
            setMessagesState({ open: true, partner: null });
          }
        }}
        onOpenAuth={() => setAuthOpen(true)}
      />

      <main className="flex-1">
        {activeView === 'home' && (
          <div className="pb-28">
            {/* Home Search Bar */}
            <section className="pt-18 md:pt-20 pb-3 px-5 md:px-10 max-w-[1440px] mx-auto">
              <div className="flex flex-col lg:flex-row lg:items-center gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#71717A] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={homeQuery}
                    onChange={(e) => setHomeQuery(e.target.value)}
                    placeholder="Search movies, clips, podcasts, shows, genres..."
                    aria-label="Search movies, clips, and podcasts"
                    className="w-full pl-10 pr-10 py-2.5 rounded-xl bg-[#121216] border border-white/10 text-sm text-white placeholder-[#71717A] focus:outline-none focus:border-[#E11D48]"
                  />
                  {homeQuery && (
                    <button
                      type="button"
                      onClick={() => setHomeQuery('')}
                      aria-label="Clear search query"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-[#71717A] hover:text-white cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'movie', label: 'Movies' },
                      { id: 'clip', label: 'Clips' },
                      { id: 'podcast', label: 'Podcasts' },
                      { id: 'series', label: 'TV Shows' },
                      { id: 'anime', label: 'Anime' },
                      { id: 'kids', label: 'Kids' },
                    ] as const
                  ).map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setHomeSearchType(cat.id)}
                      className={`px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        homeSearchType === cat.id
                          ? 'bg-[#E11D48] text-white'
                          : 'bg-[#121216] border border-white/8 text-[#A1A1AA] hover:text-white'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {isHomeSearching ? (
              <section className="px-5 md:px-10 pt-3 max-w-[1440px] mx-auto">
                <div className="flex items-center justify-between gap-3 mb-5">
                  <div>
                    <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
                      Search Results
                    </h2>
                    <p className="text-xs text-[#A1A1AA] mt-0.5">
                      {homeSearchResults.length}{' '}
                      {homeSearchResults.length === 1 ? 'title' : 'titles'} matching your search
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setHomeQuery('');
                      setHomeSearchType('all');
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 text-xs font-medium text-white cursor-pointer"
                  >
                    Clear search
                  </button>
                </div>

                {homeSearchResults.length === 0 ? (
                  <div className="py-16 text-center rounded-2xl border border-white/8 bg-[#101014]">
                    <p className="text-sm font-medium text-white">
                      No movies, clips, or podcasts matched your search.
                    </p>
                    <p className="text-xs text-[#71717A] mt-1">
                      Try another keyword or reset the category filter.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
                    {homeSearchResults.map((item) => (
                      <div key={item.id} className="[&>div]:!w-full">
                        <MediaCard
                          item={item}
                          onSelect={setSelectedItem}
                          onPlay={(m) => handlePlay(m)}
                          onToggleFavorite={handleToggleFavorite}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </section>
            ) : (
              <>
                {/* Featured Cinematic Hero Banner */}
                {featured && (
                  <section className="relative w-full min-h-[70vh] max-h-[760px] flex items-end overflow-hidden bg-[#09090B]">
                    {(featured.backdropUrl || featured.posterUrl) && (
                      <img
                        src={featured.backdropUrl || featured.posterUrl || ''}
                        alt={featured.title}
                        referrerPolicy="no-referrer"
                        className="absolute inset-0 w-full h-full object-cover object-center"
                      />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/45 to-[#09090B]/20" />
                    <div className="absolute inset-0 bg-gradient-to-r from-[#09090B]/92 via-[#09090B]/40 to-transparent" />

                    <div className="relative z-10 max-w-[1440px] mx-auto w-full px-5 md:px-10 pt-20 pb-12 sm:pb-16">
                      <div className="max-w-xl">
                        <p className="text-xs font-medium tracking-[0.12em] text-[#E4E4E7]/80 uppercase mb-3">
                          Featured in your vault
                        </p>
                        <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-white leading-[1.05] text-balance">
                          {featured.title}
                        </h1>

                        {featuredMeta.length > 0 && (
                          <div className="mt-3.5 flex flex-wrap items-center gap-2 text-xs sm:text-sm text-[#D4D4D8]">
                            {featuredMeta.map((part, idx) => (
                              <React.Fragment key={idx}>
                                {idx > 0 && <span aria-hidden="true">·</span>}
                                <span>{part}</span>
                              </React.Fragment>
                            ))}
                          </div>
                        )}

                        <p className="mt-4 text-sm sm:text-[15px] leading-relaxed text-[#D4D4D8] line-clamp-3">
                          {featured.overview}
                        </p>

                        <div className="mt-7 flex flex-wrap items-center gap-3">
                          <button
                            type="button"
                            onClick={() => handlePlay(featured)}
                            className="flex items-center gap-2 px-6 py-3 rounded-lg bg-[#F4F4F5] hover:bg-white text-[#09090B] text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Play className="w-4 h-4 fill-current" />
                            {featured.progress && featured.progress.percentComplete > 1 && !featured.progress.completed
                              ? 'Resume Playback'
                              : 'Play'}
                          </button>

                          <button
                            type="button"
                            onClick={() => setSelectedItem(featured)}
                            className="flex items-center gap-2 px-5 py-3 rounded-lg bg-white/14 hover:bg-white/22 backdrop-blur-sm text-white text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Info className="w-4 h-4" />
                            More Info
                          </button>

                          <button
                            type="button"
                            onClick={() => handleToggleFavorite(featured)}
                            aria-label={featured.isFavorite ? 'Remove from Wish List' : 'Add to Wish List'}
                            className={`p-3 rounded-lg transition-colors cursor-pointer ${
                              featured.isFavorite
                                ? 'bg-[#E11D48] text-white'
                                : 'bg-white/12 hover:bg-white/20 text-white'
                            }`}
                          >
                            <Heart className={`w-4 h-4 ${featured.isFavorite ? 'fill-current' : ''}`} />
                          </button>
                        </div>
                      </div>
                    </div>
                  </section>
                )}

                {/* Horizontal Scrolling Rails */}
                <div className="space-y-4 -mt-4 relative z-20">
                  {loadingLibrary && !authReady ? null : (
                    <>
                      <MediaRow
                        title="Continue Watching"
                        subtitle="Pick up exactly where you left off across devices"
                        items={continueWatching}
                        wide
                        onSelect={setSelectedItem}
                        onPlay={(item) => handlePlay(item)}
                        onToggleFavorite={handleToggleFavorite}
                      />
                      <MediaRow
                        title="Recently Added"
                        items={recentlyAdded}
                        onSelect={setSelectedItem}
                        onPlay={(item) => handlePlay(item)}
                        onToggleFavorite={handleToggleFavorite}
                      />
                      <MediaRow
                        title="Clips"
                        subtitle="Short vertical reels up to 5 minutes"
                        items={clipItems}
                        onSelect={setSelectedItem}
                        onPlay={() => setActiveView('clips')}
                        onToggleFavorite={handleToggleFavorite}
                      />
                      <MediaRow
                        title="Popular Movies"
                        items={movies}
                        onSelect={setSelectedItem}
                        onPlay={(item) => handlePlay(item)}
                        onToggleFavorite={handleToggleFavorite}
                      />
                      <MediaRow
                        title="Wish List"
                        items={myWishList}
                        onSelect={setSelectedItem}
                        onPlay={(item) => handlePlay(item)}
                        onToggleFavorite={handleToggleFavorite}
                      />
                      <MediaRow
                        title="TV Shows"
                        items={series}
                        onSelect={setSelectedItem}
                        onPlay={(item) => handlePlay(item)}
                        onToggleFavorite={handleToggleFavorite}
                      />
                      <MediaRow
                        title="Anime"
                        subtitle="Illustrated anime features and series"
                        items={animeItems}
                        onSelect={setSelectedItem}
                        onPlay={(item) => handlePlay(item)}
                        onToggleFavorite={handleToggleFavorite}
                      />
                      <MediaRow
                        title="Kids & Family"
                        subtitle="Illustrated movies and adventures for kids"
                        items={kidsItems}
                        onSelect={setSelectedItem}
                        onPlay={(item) => handlePlay(item)}
                        onToggleFavorite={handleToggleFavorite}
                      />
                      <MediaRow
                        title="Podcasts"
                        subtitle="Video & audio shows · Listen with your mobile screen off"
                        items={podcastItems}
                        onSelect={setSelectedItem}
                        onPlay={(item) => handlePlay(item)}
                        onToggleFavorite={handleToggleFavorite}
                      />
                      {publicShared.length > 0 && (
                        <MediaRow
                          title="Public Videos"
                          subtitle="Shared by users for everyone on MOGU to watch"
                          items={publicShared}
                          onSelect={setSelectedItem}
                          onPlay={(item) => handlePlay(item)}
                          onToggleFavorite={handleToggleFavorite}
                        />
                      )}
                      <MediaRow
                        title="Recommended for You"
                        items={recommended}
                        onSelect={setSelectedItem}
                        onPlay={(item) => handlePlay(item)}
                        onToggleFavorite={handleToggleFavorite}
                      />
                      <MediaRow
                        title="Recently Watched"
                        items={recentlyWatched}
                        onSelect={setSelectedItem}
                        onPlay={(item) => handlePlay(item)}
                        onToggleFavorite={handleToggleFavorite}
                      />
                      {collections.map((col) => {
                        const colItems = items.filter((i) => col.itemIds.includes(i.id));
                        return (
                          <MediaRow
                            key={col.id}
                            title={col.name}
                            subtitle={col.description || 'Personal collection'}
                            items={colItems}
                            onSelect={setSelectedItem}
                            onPlay={(item) => handlePlay(item)}
                            onToggleFavorite={handleToggleFavorite}
                          />
                        );
                      })}
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {activeView === 'search' && (
          <SearchView
            localItems={items}
            isAuthenticated={Boolean(user)}
            currentUserId={user?.id ?? null}
            initialCreator={requestedCreator}
            onClearInitialCreator={() => setRequestedCreator(null)}
            onSelect={setSelectedItem}
            onPlay={(item) => handlePlay(item)}
            onToggleFavorite={handleToggleFavorite}
            onRequireAuth={() => setAuthOpen(true)}
            onMessageUser={(partner) => setMessagesState({ open: true, partner })}
            onToast={showToast}
          />
        )}

        {activeView === 'clips' && (
          <ClipsFeedView
            clips={clipItems}
            isAuthenticated={Boolean(user)}
            onSelect={setSelectedItem}
            onToggleFavorite={handleToggleFavorite}
            onNavigateLibrary={() => setActiveView('library')}
          />
        )}

        {activeView === 'library' && (
          <LibraryView
            heading="My Library"
            initialFilter="all"
            items={items}
            collections={collections}
            uploads={uploads}
            isAuthenticated={Boolean(user)}
            onSelect={setSelectedItem}
            onPlay={(item) => handlePlay(item)}
            onToggleFavorite={handleToggleFavorite}
            onOpenUpload={() => setUploadState({ open: true, attachItem: null, attachEpisode: null })}
            onCreateCollection={handleCreateCollection}
            onDeleteCollection={handleDeleteCollection}
            onOpenAuth={() => setAuthOpen(true)}
          />
        )}

        {activeView === 'profile' && (
          <ProfileView
            user={user}
            servers={servers}
            unreadMessages={unreadMessages}
            onOpenAuth={() => setAuthOpen(true)}
            onOpenAdmin={() => setActiveView('admin')}
            onOpenMessages={() => setMessagesState({ open: true, partner: null })}
            onViewCreator={(creator) => {
              setRequestedCreator(creator);
              setActiveView('search');
            }}
            onMessageUser={(creator) => setMessagesState({ open: true, partner: creator })}
            onSignOut={handleSignOut}
            onSaveProfile={handleSaveProfile}
            onRefreshServers={loadAccountData}
            onToast={showToast}
          />
        )}

        {activeView === 'admin' && user?.role === 'admin' && (
          <AdminDashboardView onToast={showToast} />
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="hidden md:block border-t border-white/6 py-8 px-10">
        <div className="max-w-[1440px] mx-auto flex items-center justify-between text-xs text-[#71717A]">
          <MoguLogo className="text-xs text-[#A1A1AA]" />
          <span>Self-owned media streaming · Metadata separated from video storage</span>
        </div>
      </footer>

      {/* Modals & Immersive Player */}
      <DetailModal
        item={selectedItem}
        collections={collections}
        isAuthenticated={Boolean(user)}
        allowManage={activeView === 'library'}
        onClose={() => setSelectedItem(null)}
        onPlay={handlePlay}
        onToggleFavorite={handleToggleFavorite}
        onAttachMedia={(item, episode) =>
          setUploadState({ open: true, attachItem: item, attachEpisode: episode ?? null })
        }
        onEditMetadata={handleEditMetadata}
        onToggleVisibility={handleToggleVisibility}
        onDelete={handleDeleteItem}
        onToggleCollection={handleToggleCollectionItem}
        onAddEpisode={handleAddEpisode}
        onDeleteEpisode={handleDeleteEpisode}
        onUploadPoster={handleUploadPoster}
        onAddSubtitle={handleAddSubtitle}
        onDeleteSubtitle={handleDeleteSubtitle}
      />

      {playback && (
        <VideoPlayer
          item={playback.item}
          episode={playback.episode}
          streamUrl={playback.streamUrl}
          originalUrl={playback.originalUrl}
          streamMode={playback.mode}
          providerLabel={playback.providerLabel}
          streamHint={playback.streamHint}
          defaultSpeed={user?.preferences.defaultPlaybackSpeed ?? 1}
          defaultSubtitleLang={user?.preferences.defaultSubtitleLang ?? 'off'}
          autoplayNext={user?.preferences.autoplayNextEpisode ?? true}
          onClose={() => setPlayback(null)}
          onSaveProgress={handleSaveProgress}
          onNextEpisode={(ep) => handlePlay(playback.item, ep)}
          onAttachVideo={
            activeView === 'library' &&
            user &&
            !playback.item.id.startsWith('showcase-') &&
            playback.item.canEdit !== false
              ? () =>
                  setUploadState({
                    open: true,
                    attachItem: playback.item,
                    attachEpisode: playback.episode,
                  })
              : undefined
          }
        />
      )}

      <UploadModal
        open={uploadState.open}
        attachItem={uploadState.attachItem}
        attachEpisode={uploadState.attachEpisode}
        parentCandidates={items.filter(
          (i) =>
            !i.id.startsWith('showcase-') &&
            i.canEdit !== false &&
            (i.mediaType === 'series' ||
              i.mediaType === 'personal' ||
              i.mediaType === 'anime' ||
              i.mediaType === 'kids' ||
              i.mediaType === 'podcast'),
        )}
        onClose={() => setUploadState({ open: false, attachItem: null, attachEpisode: null })}
        onUploaded={async () => {
          showToast('Media saved to your library.');
          await loadAccountData();
        }}
      />

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onSuccess={() => showToast('Signed in to MOGU.')}
      />

      <MessagesModal
        open={messagesState.open}
        currentUser={user}
        initialPartner={messagesState.partner}
        latestWsEvent={latestWsEvent}
        onUnreadChange={setUnreadMessages}
        onClose={() => setMessagesState({ open: false, partner: null })}
        onOpenAuth={() => setAuthOpen(true)}
        onViewCreator={(creator) => {
          setMessagesState({ open: false, partner: null });
          setRequestedCreator(creator);
          setActiveView('search');
        }}
      />

      <OfflineIndicator />

      {/* Toast Stack */}
      <div className="fixed bottom-20 md:bottom-6 right-5 z-[70] flex flex-col gap-2 pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-medium shadow-2xl border ${
              t.tone === 'error'
                ? 'bg-[#1C1216] border-[#E11D48]/40 text-[#FDA4AF]'
                : 'bg-[#141418] border-white/12 text-white'
            }`}
          >
            {t.tone === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0 text-[#E11D48]" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            )}
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
