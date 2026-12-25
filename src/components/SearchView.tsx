import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Film,
  Loader2,
  MessageCircle,
  Search,
  User as UserIcon,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { authFetch, getAuthToken } from '../lib/firebase.ts';
import type {
  MediaItemDTO,
  PublicUserProfileDTO,
  PublicUserSummaryDTO,
} from '../types/media.ts';
import { MediaCard } from './MediaCard.tsx';

type SearchTab = 'all' | 'users' | 'movie' | 'clip' | 'podcast' | 'series';
type CreatorContentTab = 'all' | 'clip' | 'movie_series' | 'podcast';

interface RecentSearchEntry {
  kind: 'query' | 'user';
  label: string;
  sublabel?: string;
  userId?: string;
  avatarUrl?: string | null;
}

const RECENT_STORAGE_KEY = 'cinevault_recent_searches_v1';

interface SearchViewProps {
  localItems: MediaItemDTO[];
  isAuthenticated: boolean;
  currentUserId?: string | null;
  initialCreator?: PublicUserSummaryDTO | null;
  onClearInitialCreator?: () => void;
  onSelect: (item: MediaItemDTO) => void;
  onPlay: (item: MediaItemDTO) => void;
  onToggleFavorite: (item: MediaItemDTO) => void;
  onRequireAuth: () => void;
  onMessageUser: (partner: PublicUserSummaryDTO) => void;
  onToast?: (message: string, tone?: 'ok' | 'error') => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'CV';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
}

function UserAvatar({
  src,
  name,
  sizeClass = 'w-12 h-12 text-sm',
}: {
  src: string | null;
  name: string;
  sizeClass?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${sizeClass} rounded-full object-cover bg-[#18181C] border border-white/12 shrink-0`}
      />
    );
  }

  return (
    <div
      className={`${sizeClass} rounded-full bg-gradient-to-br from-[#27272A] to-[#141418] border border-white/12 flex items-center justify-center font-display font-bold text-[#F4F4F5] shrink-0`}
    >
      {getInitials(name)}
    </div>
  );
}

async function fetchWithOptionalAuth(url: string): Promise<Response> {
  const token = await getAuthToken();
  if (token) {
    return authFetch(url);
  }
  return fetch(url);
}

export function SearchView({
  localItems,
  isAuthenticated,
  currentUserId,
  initialCreator,
  onClearInitialCreator,
  onSelect,
  onPlay,
  onToggleFavorite,
  onRequireAuth,
  onMessageUser,
  onToast,
}: SearchViewProps) {
  const [query, setQuery] = useState('');
  const [activeTab, setActiveTab] = useState<SearchTab>('all');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [users, setUsers] = useState<PublicUserSummaryDTO[]>([]);
  const [serverItems, setServerItems] = useState<MediaItemDTO[]>([]);
  const [recentSearches, setRecentSearches] = useState<RecentSearchEntry[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as RecentSearchEntry[]).slice(0, 8) : [];
    } catch {
      return [];
    }
  });

  // Creator profile state when user taps an account
  const [selectedProfile, setSelectedProfile] = useState<PublicUserProfileDTO | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [creatorTab, setCreatorTab] = useState<CreatorContentTab>('all');
  const [togglingFollowId, setTogglingFollowId] = useState<string | null>(null);

  // Followers / Following modal state
  const [followModal, setFollowModal] = useState<{
    open: boolean;
    kind: 'followers' | 'following';
    users: PublicUserSummaryDTO[];
    loading: boolean;
  }>({ open: false, kind: 'followers', users: [], loading: false });

  const saveRecent = useCallback((entry: RecentSearchEntry) => {
    setRecentSearches((prev) => {
      const next = [
        entry,
        ...prev.filter((r) =>
          entry.kind === 'user'
            ? !(r.kind === 'user' && r.userId === entry.userId)
            : !(r.kind === 'query' && r.label.toLowerCase() === entry.label.toLowerCase()),
        ),
      ].slice(0, 8);
      try {
        localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const removeRecent = (idx: number) => {
    setRecentSearches((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      try {
        localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
  };

  const clearRecents = () => {
    setRecentSearches([]);
    try {
      localStorage.removeItem(RECENT_STORAGE_KEY);
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const typeParam =
          activeTab === 'all' || activeTab === 'users' ? 'all' : activeTab;
        const params = new URLSearchParams({
          q: query.trim(),
          type: typeParam,
        });
        const res = await fetchWithOptionalAuth(`/api/search?${params.toString()}`);
        if (!res.ok) {
          throw new Error('Could not complete search.');
        }
        const data = (await res.json()) as {
          users: PublicUserSummaryDTO[];
          items: MediaItemDTO[];
        };
        if (!cancelled) {
          setUsers(data.users ?? []);
          setServerItems(data.items ?? []);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Search failed.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, activeTab, isAuthenticated]);

  const handleOpenCreator = useCallback(
    async (userSummary: PublicUserSummaryDTO) => {
      saveRecent({
        kind: 'user',
        label: userSummary.displayName,
        sublabel: userSummary.handle,
        userId: userSummary.id,
        avatarUrl: userSummary.avatarUrl,
      });
      setLoadingProfile(true);
      setCreatorTab('all');
      setFollowModal((prev) => ({ ...prev, open: false }));
      setError(null);
      try {
        const res = await fetchWithOptionalAuth(
          `/api/users/${encodeURIComponent(userSummary.id)}/profile`,
        );
        if (!res.ok) {
          throw new Error('Could not load this creator profile.');
        }
        const data = (await res.json()) as PublicUserProfileDTO;
        setSelectedProfile(data);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to open user profile.');
      } finally {
        setLoadingProfile(false);
      }
    },
    [saveRecent],
  );

  useEffect(() => {
    if (!initialCreator) return;
    void handleOpenCreator(initialCreator);
    onClearInitialCreator?.();
  }, [initialCreator, handleOpenCreator, onClearInitialCreator]);

  const handleToggleFollow = async (targetUser: PublicUserSummaryDTO) => {
    if (!isAuthenticated) {
      onRequireAuth();
      return;
    }
    if (targetUser.isSelf || targetUser.id === currentUserId) return;
    setTogglingFollowId(targetUser.id);
    try {
      const res = await authFetch(`/api/users/${encodeURIComponent(targetUser.id)}/follow`, {
        method: 'POST',
      });
      const data = (await res.json()) as {
        isFollowing?: boolean;
        followerCount?: number;
        followingCount?: number;
        error?: string;
      };
      if (!res.ok || typeof data.isFollowing !== 'boolean') {
        throw new Error(data.error || 'Could not update follow status.');
      }
      const nextIsFollowing = data.isFollowing;
      const nextFollowerCount = data.followerCount ?? targetUser.followerCount;

      setUsers((prev) =>
        prev.map((u) =>
          u.id === targetUser.id
            ? { ...u, isFollowing: nextIsFollowing, followerCount: nextFollowerCount }
            : u,
        ),
      );
      setSelectedProfile((cur) => {
        if (!cur) return cur;
        if (cur.user.id === targetUser.id) {
          return {
            ...cur,
            user: {
              ...cur.user,
              isFollowing: nextIsFollowing,
              followerCount: nextFollowerCount,
            },
          };
        }
        return cur;
      });
      setFollowModal((cur) => ({
        ...cur,
        users: cur.users.map((u) =>
          u.id === targetUser.id
            ? { ...u, isFollowing: nextIsFollowing, followerCount: nextFollowerCount }
            : u,
        ),
      }));

      onToast?.(
        nextIsFollowing
          ? `Following ${targetUser.displayName}`
          : `Unfollowed ${targetUser.displayName}`,
      );
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Follow action failed.', 'error');
    } finally {
      setTogglingFollowId(null);
    }
  };

  const handleOpenFollowModal = async (
    targetUserId: string,
    kind: 'followers' | 'following',
  ) => {
    setFollowModal({ open: true, kind, users: [], loading: true });
    try {
      const res = await fetchWithOptionalAuth(
        `/api/users/${encodeURIComponent(targetUserId)}/follows?kind=${kind}`,
      );
      const data = (await res.json()) as { users?: PublicUserSummaryDTO[] };
      if (!res.ok) throw new Error('Unable to load list.');
      setFollowModal({ open: true, kind, users: data.users ?? [], loading: false });
    } catch {
      setFollowModal((prev) => ({ ...prev, loading: false }));
      onToast?.('Could not load follow list.', 'error');
    }
  };

  // Merge server results with local items (e.g. showcase templates / live favorite sync)
  const mergedMediaResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    const localStateById = new Map(localItems.map((i) => [i.id, i]));
    const seen = new Set<string>();
    const combined: MediaItemDTO[] = [];

    for (const item of serverItems) {
      seen.add(item.id);
      const synced = localStateById.get(item.id);
      combined.push(
        synced
          ? { ...item, isFavorite: synced.isFavorite, isPublic: synced.isPublic, progress: synced.progress }
          : item,
      );
    }

    // Include matching showcase items or local items when browsing/searching
    for (const item of localItems) {
      if (seen.has(item.id)) continue;
      if (activeTab !== 'all' && activeTab !== 'users' && item.mediaType !== activeTab) continue;
      if (q) {
        const matches =
          item.title.toLowerCase().includes(q) ||
          item.overview.toLowerCase().includes(q) ||
          item.genres.some((g) => g.toLowerCase().includes(q)) ||
          item.mediaType.toLowerCase().includes(q) ||
          (item.ownerName ? item.ownerName.toLowerCase().includes(q) : false) ||
          (item.releaseYear ? String(item.releaseYear).includes(q) : false);
        if (!matches) continue;
      }
      seen.add(item.id);
      combined.push(item);
    }

    return combined;
  }, [serverItems, localItems, query, activeTab]);

  // Creator profile filtered items
  const filteredCreatorItems = useMemo(() => {
    if (!selectedProfile) return [];
    const localMap = new Map(localItems.map((i) => [i.id, i]));
    return selectedProfile.items
      .map((item) => {
        const synced = localMap.get(item.id);
        return synced
          ? { ...item, isFavorite: synced.isFavorite, isPublic: synced.isPublic, progress: synced.progress }
          : item;
      })
      .filter((item) => {
        if (creatorTab === 'all') return true;
        if (creatorTab === 'clip') return item.mediaType === 'clip';
        if (creatorTab === 'podcast') return item.mediaType === 'podcast';
        return (
          item.mediaType === 'movie' ||
          item.mediaType === 'series' ||
          item.mediaType === 'anime' ||
          item.mediaType === 'kids' ||
          item.mediaType === 'personal'
        );
      });
  }, [selectedProfile, creatorTab, localItems]);

  // Creator Profile View (Instagram-style profile sheet/page)
  if (selectedProfile) {
    const profileUser = selectedProfile.user;
    const joinedFormatted = new Date(profileUser.joinedAt).toLocaleDateString(undefined, {
      month: 'short',
      year: 'numeric',
    });

    return (
      <div className="max-w-[1440px] mx-auto px-5 md:px-10 pt-20 md:pt-24 pb-28">
        <button
          type="button"
          onClick={() => setSelectedProfile(null)}
          className="inline-flex items-center gap-2 min-h-[44px] pr-3 text-sm font-medium text-[#A1A1AA] hover:text-white transition-colors cursor-pointer mb-4"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Search
        </button>

        {/* Creator Profile Header */}
        <section className="rounded-2xl bg-[#101014] border border-white/8 p-5 sm:p-8">
          <div className="flex flex-col sm:flex-row sm:items-start gap-6">
            <UserAvatar
              src={profileUser.avatarUrl}
              name={profileUser.displayName}
              sizeClass="w-20 h-20 sm:w-24 sm:h-24 text-2xl"
            />
            <div className="flex-1 min-w-0">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-2.5">
                    <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-white truncate">
                      {profileUser.displayName}
                    </h1>
                    <span className="text-sm text-[#A1A1AA] font-mono">{profileUser.handle}</span>
                  </div>
                  <p className="mt-1 text-xs text-[#71717A]">
                    {profileUser.isSelf ? 'Your profile' : 'Creator on CINEVAULT'}
                    <span aria-hidden="true"> · </span>
                    Joined {joinedFormatted}
                  </p>
                </div>

                {!profileUser.isSelf && profileUser.id !== currentUserId && (
                  <div className="flex items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      disabled={togglingFollowId === profileUser.id}
                      onClick={() => void handleToggleFollow(profileUser)}
                      className={`inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60 ${
                        profileUser.isFollowing
                          ? 'bg-[#18181F] border border-white/14 text-white hover:bg-white/12'
                          : 'bg-[#E11D48] hover:bg-[#BE123C] text-white'
                      }`}
                    >
                      {togglingFollowId === profileUser.id ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : profileUser.isFollowing ? (
                        <UserCheck className="w-4 h-4" />
                      ) : (
                        <UserPlus className="w-4 h-4" />
                      )}
                      {profileUser.isFollowing ? 'Following' : 'Follow'}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (!isAuthenticated) {
                          onRequireAuth();
                          return;
                        }
                        onMessageUser(profileUser);
                      }}
                      className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/18 text-white text-xs sm:text-sm font-medium transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <MessageCircle className="w-4 h-4" />
                      Message
                    </button>
                  </div>
                )}
              </div>

              <div className="mt-5 grid grid-cols-2 sm:flex sm:items-center gap-5 sm:gap-10">
                <div>
                  <div className="font-mono tabular-nums text-lg sm:text-xl font-bold text-white">
                    {profileUser.publicCount}
                  </div>
                  <div className="text-xs text-[#A1A1AA]">
                    {profileUser.isSelf ? 'Titles' : 'Public Titles'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleOpenFollowModal(profileUser.id, 'followers')}
                  className="text-left group cursor-pointer"
                >
                  <div className="font-mono tabular-nums text-lg sm:text-xl font-bold text-white group-hover:text-[#E11D48] transition-colors">
                    {profileUser.followerCount}
                  </div>
                  <div className="text-xs text-[#A1A1AA] group-hover:text-white transition-colors">
                    Followers
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => void handleOpenFollowModal(profileUser.id, 'following')}
                  className="text-left group cursor-pointer"
                >
                  <div className="font-mono tabular-nums text-lg sm:text-xl font-bold text-white group-hover:text-[#E11D48] transition-colors">
                    {profileUser.followingCount}
                  </div>
                  <div className="text-xs text-[#A1A1AA] group-hover:text-white transition-colors">
                    Following
                  </div>
                </button>
                <div>
                  <div className="font-mono tabular-nums text-lg sm:text-xl font-bold text-white">
                    {profileUser.clipCount}
                  </div>
                  <div className="text-xs text-[#A1A1AA]">Clips</div>
                </div>
              </div>
            </div>
          </div>

          {/* Creator Content Tabs */}
          <div className="mt-6 pt-5 border-t border-white/8 flex items-center gap-2 overflow-x-auto no-scrollbar">
            {(
              [
                { id: 'all', label: 'All Titles' },
                { id: 'clip', label: 'Clips' },
                { id: 'movie_series', label: 'Movies & Shows' },
                { id: 'podcast', label: 'Podcasts' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCreatorTab(tab.id)}
                className={`px-4 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  creatorTab === tab.id
                    ? 'bg-[#E11D48] text-white'
                    : 'bg-[#18181C] text-[#A1A1AA] hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </section>

        {/* Creator Media Grid */}
        <section className="mt-6">
          {filteredCreatorItems.length === 0 ? (
            <div className="py-16 text-center rounded-2xl border border-white/8 bg-[#101014]">
              <Film className="w-8 h-8 text-[#52525B] mx-auto mb-2.5" />
              <p className="text-sm font-medium text-white">No public titles in this section yet.</p>
              <p className="text-xs text-[#71717A] mt-1">
                {profileUser.isSelf
                  ? 'Mark videos as Public in your Library to share them on your profile.'
                  : 'This user has not shared public items in this category yet.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
              {filteredCreatorItems.map((item) => (
                <div key={item.id} className="[&>div]:!w-full [&>article]:!w-full">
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
        </section>

        {/* Followers / Following Modal */}
        {followModal.open && (
          <div
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label={followModal.kind === 'followers' ? 'Followers' : 'Following'}
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setFollowModal((p) => ({ ...p, open: false }));
              }
            }}
          >
            <div className="w-full max-w-md rounded-2xl bg-[#101014] border border-white/10 overflow-hidden shadow-2xl">
              <div className="px-5 py-3.5 border-b border-white/8 flex items-center justify-between">
                <h2 className="font-display text-base font-bold text-white capitalize">
                  {followModal.kind}
                </h2>
                <button
                  type="button"
                  onClick={() => setFollowModal((p) => ({ ...p, open: false }))}
                  aria-label="Close list"
                  className="min-w-[40px] min-h-[40px] -mr-2 flex items-center justify-center text-[#A1A1AA] hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="max-h-[60vh] overflow-y-auto divide-y divide-white/8">
                {followModal.loading ? (
                  <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#A1A1AA]">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Loading...
                  </div>
                ) : followModal.users.length === 0 ? (
                  <div className="py-10 text-center px-6 text-xs text-[#71717A]">
                    {followModal.kind === 'followers'
                      ? 'No followers yet.'
                      : 'Not following anyone yet.'}
                  </div>
                ) : (
                  followModal.users.map((person) => (
                    <div
                      key={person.id}
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-white/[0.03]"
                    >
                      <button
                        type="button"
                        onClick={() => void handleOpenCreator(person)}
                        className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <UserAvatar
                          src={person.avatarUrl}
                          name={person.displayName}
                          sizeClass="w-10 h-10 text-xs"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-white truncate">
                            {person.displayName}
                          </p>
                          <p className="text-xs font-mono text-[#71717A] truncate">
                            {person.handle}
                          </p>
                        </div>
                      </button>
                      {!person.isSelf && person.id !== currentUserId && (
                        <button
                          type="button"
                          disabled={togglingFollowId === person.id}
                          onClick={() => void handleToggleFollow(person)}
                          className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            person.isFollowing
                              ? 'bg-[#18181F] border border-white/12 text-white hover:bg-white/12'
                              : 'bg-[#E11D48] hover:bg-[#BE123C] text-white'
                          }`}
                        >
                          {person.isFollowing ? 'Following' : 'Follow'}
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  const trimmedQ = query.trim();

  return (
    <div className="max-w-[1440px] mx-auto px-5 md:px-10 pt-20 md:pt-24 pb-28 space-y-6">
      {/* Header & Instagram-style Search Input */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              Search
            </h1>
            <p className="text-xs sm:text-sm text-[#A1A1AA] mt-0.5">
              Find creators by name or @handle, plus movies, clips, shows, and podcasts
            </p>
          </div>
          {loading && (
            <span className="inline-flex items-center gap-1.5 text-xs text-[#A1A1AA]">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Searching...
            </span>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (trimmedQ) {
              saveRecent({ kind: 'query', label: trimmedQ });
            }
          }}
          className="relative"
        >
          <Search className="w-4 h-4 text-[#71717A] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search people (@name), movies, clips, podcasts, genres..."
            aria-label="Search users, movies, clips, and podcasts"
            className="w-full pl-11 pr-12 py-3 rounded-xl bg-[#121216] border border-white/10 text-sm sm:text-[15px] text-white placeholder-[#71717A] focus:outline-none focus:border-[#E11D48]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#71717A] hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </form>

        {/* Category Filter Tabs */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          {(
            [
              { id: 'all', label: 'Top' },
              { id: 'users', label: 'Accounts' },
              { id: 'movie', label: 'Movies' },
              { id: 'clip', label: 'Clips' },
              { id: 'podcast', label: 'Podcasts' },
              { id: 'series', label: 'Shows' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px] ${
                activeTab === tab.id
                  ? 'bg-[#E11D48] text-white'
                  : 'bg-[#121216] border border-white/8 text-[#A1A1AA] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      {error && (
        <div className="p-3.5 rounded-xl bg-[#E11D48]/10 border border-[#E11D48]/30 text-xs text-[#FDA4AF]">
          {error}
        </div>
      )}

      {loadingProfile && (
        <div className="py-12 flex items-center justify-center gap-2 text-sm text-[#A1A1AA]">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading profile...
        </div>
      )}

      {/* Recent Searches (when search bar is empty) */}
      {!trimmedQ && recentSearches.length > 0 && (activeTab === 'all' || activeTab === 'users') && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-bold text-[#E4E4E7]">Recent</h2>
            <button
              type="button"
              onClick={clearRecents}
              className="text-xs font-medium text-[#A1A1AA] hover:text-white cursor-pointer"
            >
              Clear all
            </button>
          </div>
          <div className="divide-y divide-white/8 rounded-2xl bg-[#101014] border border-white/8 overflow-hidden">
            {recentSearches.map((entry, idx) => (
              <div
                key={`${entry.kind}-${entry.label}-${idx}`}
                className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-white/[0.03] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => {
                    if (entry.kind === 'user' && entry.userId) {
                      const found = users.find((u) => u.id === entry.userId);
                      void handleOpenCreator(
                        found ?? {
                          id: entry.userId,
                          displayName: entry.label,
                          handle: entry.sublabel ?? '@cinevaultuser',
                          avatarUrl: entry.avatarUrl ?? null,
                          publicCount: 0,
                          clipCount: 0,
                          movieCount: 0,
                          podcastCount: 0,
                          followerCount: 0,
                          followingCount: 0,
                          isFollowing: false,
                          previewPosters: [],
                        },
                      );
                    } else {
                      setQuery(entry.label);
                    }
                  }}
                  className="flex items-center gap-3 flex-1 min-w-0 text-left min-h-[44px] cursor-pointer"
                >
                  {entry.kind === 'user' ? (
                    <UserAvatar
                      src={entry.avatarUrl ?? null}
                      name={entry.label}
                      sizeClass="w-10 h-10 text-xs"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-[#18181C] border border-white/10 flex items-center justify-center shrink-0">
                      <Search className="w-4 h-4 text-[#A1A1AA]" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white truncate">{entry.label}</p>
                    {entry.sublabel && (
                      <p className="text-xs text-[#71717A] font-mono truncate">{entry.sublabel}</p>
                    )}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => removeRecent(idx)}
                  aria-label={`Remove ${entry.label} from recent searches`}
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#71717A] hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Accounts Section (shown on Top and Accounts tabs) */}
      {(activeTab === 'all' || activeTab === 'users') && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold text-white">
              {trimmedQ
                ? `Accounts (${users.length})`
                : activeTab === 'users'
                  ? 'All Creators'
                  : 'Creators to Explore'}
            </h2>
            {activeTab === 'all' && users.length > 4 && (
              <button
                type="button"
                onClick={() => setActiveTab('users')}
                className="text-xs font-medium text-[#A1A1AA] hover:text-white cursor-pointer"
              >
                See all
              </button>
            )}
          </div>

          {users.length === 0 ? (
            <div className="py-10 text-center rounded-2xl border border-white/8 bg-[#101014]">
              <UserIcon className="w-7 h-7 text-[#52525B] mx-auto mb-2" />
              <p className="text-sm font-medium text-white">No matching users found.</p>
              <p className="text-xs text-[#71717A] mt-1">
                Try searching by display name or @handle.
              </p>
            </div>
          ) : activeTab === 'users' ? (
            /* Instagram-style full account rows */
            <div className="divide-y divide-white/8 rounded-2xl bg-[#101014] border border-white/8 overflow-hidden">
              {users.map((creator) => (
                <div
                  key={creator.id}
                  onClick={() => void handleOpenCreator(creator)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      void handleOpenCreator(creator);
                    }
                  }}
                  className="w-full flex items-center justify-between gap-4 px-4 sm:px-5 py-3.5 hover:bg-white/[0.03] transition-colors text-left min-h-[68px] cursor-pointer"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <UserAvatar
                      src={creator.avatarUrl}
                      name={creator.displayName}
                      sizeClass="w-12 h-12 text-sm"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-display text-sm sm:text-base font-semibold text-white truncate">
                          {creator.displayName}
                        </span>
                        {creator.isSelf && (
                          <span className="text-[11px] font-medium text-[#A1A1AA]">You</span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-[#A1A1AA] truncate">
                        <span className="font-mono text-[#71717A]">{creator.handle}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {creator.followerCount}{' '}
                          {creator.followerCount === 1 ? 'follower' : 'followers'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {creator.publicCount}{' '}
                          {creator.publicCount === 1 ? 'title' : 'titles'}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    {creator.previewPosters.length > 0 && (
                      <div className="hidden md:flex items-center gap-1">
                        {creator.previewPosters.map((poster, i) => (
                          <img
                            key={`${creator.id}-p-${i}`}
                            src={poster}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="w-8 h-10 rounded object-cover bg-[#18181C] border border-white/10"
                          />
                        ))}
                      </div>
                    )}
                    {!creator.isSelf && creator.id !== currentUserId && (
                      <button
                        type="button"
                        disabled={togglingFollowId === creator.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleToggleFollow(creator);
                        }}
                        className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                          creator.isFollowing
                            ? 'bg-[#18181F] border border-white/12 text-white hover:bg-white/12'
                            : 'bg-[#E11D48] hover:bg-[#BE123C] text-white'
                        }`}
                      >
                        {creator.isFollowing ? 'Following' : 'Follow'}
                      </button>
                    )}
                    <ChevronRight className="w-4 h-4 text-[#71717A]" />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            /* Horizontal creator cards strip on Top tab */
            <div className="flex gap-3.5 overflow-x-auto no-scrollbar pb-1">
              {users.slice(0, 12).map((creator) => (
                <div
                  key={creator.id}
                  onClick={() => void handleOpenCreator(creator)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      void handleOpenCreator(creator);
                    }
                  }}
                  className="w-[220px] shrink-0 rounded-2xl bg-[#101014] border border-white/8 hover:border-white/20 p-4 text-left transition-colors cursor-pointer flex flex-col justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <UserAvatar
                      src={creator.avatarUrl}
                      name={creator.displayName}
                      sizeClass="w-11 h-11 text-xs"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">
                        {creator.displayName}
                      </p>
                      <p className="text-xs font-mono text-[#71717A] truncate">{creator.handle}</p>
                    </div>
                  </div>

                  {creator.previewPosters.length > 0 ? (
                    <div className="grid grid-cols-3 gap-1.5 h-16">
                      {creator.previewPosters.map((poster, i) => (
                        <img
                          key={`${creator.id}-strip-${i}`}
                          src={poster}
                          alt=""
                          referrerPolicy="no-referrer"
                          className="w-full h-full rounded-md object-cover bg-[#18181C]"
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="h-16 rounded-lg bg-[#18181C] flex items-center justify-center text-[11px] text-[#71717A]">
                      {creator.isSelf ? 'Your Vault' : 'Creator Profile'}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 text-xs text-[#A1A1AA]">
                    <span className="tabular-nums truncate">
                      {creator.followerCount}{' '}
                      {creator.followerCount === 1 ? 'follower' : 'followers'}
                    </span>
                    {!creator.isSelf && creator.id !== currentUserId ? (
                      <button
                        type="button"
                        disabled={togglingFollowId === creator.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleToggleFollow(creator);
                        }}
                        className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          creator.isFollowing
                            ? 'bg-[#18181F] border border-white/12 text-white'
                            : 'bg-[#E11D48] hover:bg-[#BE123C] text-white'
                        }`}
                      >
                        {creator.isFollowing ? 'Following' : 'Follow'}
                      </button>
                    ) : (
                      <span className="text-white font-medium">View</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Media Explore / Results Grid (shown on all tabs except Users-only) */}
      {activeTab !== 'users' && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold text-white">
              {trimmedQ
                ? `Titles (${mergedMediaResults.length})`
                : activeTab === 'all'
                  ? 'Explore'
                  : `${
                      activeTab === 'movie'
                        ? 'Movies'
                        : activeTab === 'clip'
                          ? 'Clips'
                          : activeTab === 'podcast'
                            ? 'Podcasts'
                            : 'Shows'
                    }`}
            </h2>
          </div>

          {mergedMediaResults.length === 0 ? (
            <div className="py-16 text-center rounded-2xl border border-white/8 bg-[#101014]">
              <Film className="w-8 h-8 text-[#52525B] mx-auto mb-2.5" />
              <p className="text-sm font-medium text-white">
                No movies, clips, or podcasts matched your search.
              </p>
              <p className="text-xs text-[#71717A] mt-1">
                Try another title, genre, or switch to the Accounts tab.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
              {mergedMediaResults.map((item) => (
                <div key={item.id} className="[&>div]:!w-full [&>article]:!w-full">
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
        </section>
      )}
    </div>
  );
}
