import React, { useEffect, useState } from 'react';
import { Loader2, LogOut, MessageCircle, Shield, User, X } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type {
  MediaServerDTO,
  PublicUserProfileDTO,
  PublicUserSummaryDTO,
  UserPreferences,
  UserProfile,
} from '../types/media.ts';
import { ServerHubView } from './ServerHubView.tsx';

interface ProfileViewProps {
  user: UserProfile | null;
  servers: MediaServerDTO[];
  unreadMessages?: number;
  onOpenAuth: () => void;
  onOpenAdmin: () => void;
  onOpenMessages: () => void;
  onViewCreator?: (creator: PublicUserSummaryDTO) => void;
  onMessageUser?: (creator: PublicUserSummaryDTO) => void;
  onSignOut: () => Promise<void>;
  onSaveProfile: (displayName: string, preferences: UserPreferences) => Promise<void>;
  onRefreshServers: () => Promise<void>;
  onToast: (message: string, tone?: 'ok' | 'error') => void;
}

export function ProfileView({
  user,
  servers,
  unreadMessages = 0,
  onOpenAuth,
  onOpenAdmin,
  onOpenMessages,
  onViewCreator,
  onMessageUser,
  onSignOut,
  onSaveProfile,
  onRefreshServers,
  onToast,
}: ProfileViewProps) {
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [prefs, setPrefs] = useState<UserPreferences>(
    user?.preferences ?? {
      defaultSubtitleLang: 'off',
      autoplayNextEpisode: true,
      defaultPlaybackSpeed: 1,
      streamingQuality: 'auto',
    },
  );
  const [saving, setSaving] = useState(false);
  const [socialStats, setSocialStats] = useState<{
    publicCount: number;
    followerCount: number;
    followingCount: number;
  }>({ publicCount: 0, followerCount: 0, followingCount: 0 });
  const [followModal, setFollowModal] = useState<{
    open: boolean;
    kind: 'followers' | 'following';
    users: PublicUserSummaryDTO[];
    loading: boolean;
  }>({ open: false, kind: 'followers', users: [], loading: false });
  const [togglingId, setTogglingId] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    setDisplayName(user.displayName);
    setPrefs(user.preferences);

    let cancelled = false;
    void (async () => {
      try {
        const res = await authFetch(`/api/users/${encodeURIComponent(user.id)}/profile`);
        if (!res.ok) return;
        const data = (await res.json()) as PublicUserProfileDTO;
        if (!cancelled && data.user) {
          setSocialStats({
            publicCount: data.user.publicCount,
            followerCount: data.user.followerCount,
            followingCount: data.user.followingCount,
          });
        }
      } catch {
        // Ignore background profile stat glitch
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  const openFollowList = async (kind: 'followers' | 'following') => {
    if (!user) return;
    setFollowModal({ open: true, kind, users: [], loading: true });
    try {
      const res = await authFetch(`/api/users/${encodeURIComponent(user.id)}/follows?kind=${kind}`);
      const data = (await res.json()) as { users?: PublicUserSummaryDTO[] };
      if (!res.ok) throw new Error('Could not load list.');
      setFollowModal({ open: true, kind, users: data.users ?? [], loading: false });
    } catch {
      setFollowModal((p) => ({ ...p, loading: false }));
      onToast('Could not load follow list.', 'error');
    }
  };

  const handleToggleFollowFromList = async (person: PublicUserSummaryDTO) => {
    setTogglingId(person.id);
    try {
      const res = await authFetch(`/api/users/${encodeURIComponent(person.id)}/follow`, {
        method: 'POST',
      });
      const data = (await res.json()) as { isFollowing?: boolean; error?: string };
      if (!res.ok || typeof data.isFollowing !== 'boolean') {
        throw new Error(data.error || 'Could not update follow status.');
      }
      const nextFollow = data.isFollowing;
      setFollowModal((prev) => ({
        ...prev,
        users: prev.users.map((u) => (u.id === person.id ? { ...u, isFollowing: nextFollow } : u)),
      }));
      setSocialStats((prev) => ({
        ...prev,
        followingCount: Math.max(0, prev.followingCount + (nextFollow ? 1 : -1)),
      }));
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Follow action failed.', 'error');
    } finally {
      setTogglingId(null);
    }
  };

  if (!user) {
    return (
      <div className="max-w-lg mx-auto px-5 pt-32 pb-28 text-center">
        <User className="w-10 h-10 text-[#52525B] mx-auto mb-3" />
        <h1 className="font-display text-2xl font-bold text-white">Your Profile</h1>
        <p className="mt-2 text-sm text-[#A1A1AA]">
          Sign in to sync your playback preferences, personal servers, collections, and watch history across devices.
        </p>
        <button
          type="button"
          onClick={onOpenAuth}
          className="mt-6 px-6 py-2.5 rounded-lg bg-[#F4F4F5] hover:bg-white text-[#09090B] text-sm font-semibold cursor-pointer"
        >
          Sign In
        </button>
      </div>
    );
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveProfile(displayName.trim() || user.displayName, prefs);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-5 md:px-10 pt-24 pb-28 space-y-10">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-5 border-b border-white/8 pb-6">
        <div className="flex items-start sm:items-center gap-4">
          {user.avatarUrl ? (
            <img
              src={user.avatarUrl}
              alt={user.displayName}
              referrerPolicy="no-referrer"
              className="w-16 h-16 rounded-full object-cover shrink-0 border border-white/12"
            />
          ) : (
            <div className="w-16 h-16 rounded-full bg-[#18181C] border border-white/12 flex items-center justify-center shrink-0">
              <User className="w-6 h-6 text-[#A1A1AA]" />
            </div>
          )}
          <div>
            <h1 className="font-display text-2xl font-bold text-white">{user.displayName}</h1>
            <p className="text-sm text-[#A1A1AA]">
              {user.email} <span aria-hidden="true">·</span>{' '}
              <span className="capitalize">{user.role}</span>
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-6 text-xs">
              <div>
                <span className="font-mono font-bold text-sm text-white tabular-nums">
                  {socialStats.publicCount}
                </span>{' '}
                <span className="text-[#A1A1AA]">Public Titles</span>
              </div>
              <button
                type="button"
                onClick={() => void openFollowList('followers')}
                className="hover:text-white text-[#A1A1AA] transition-colors cursor-pointer"
              >
                <span className="font-mono font-bold text-sm text-white tabular-nums">
                  {socialStats.followerCount}
                </span>{' '}
                Followers
              </button>
              <button
                type="button"
                onClick={() => void openFollowList('following')}
                className="hover:text-white text-[#A1A1AA] transition-colors cursor-pointer"
              >
                <span className="font-mono font-bold text-sm text-white tabular-nums">
                  {socialStats.followingCount}
                </span>{' '}
                Following
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenMessages}
            className="flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-[#E11D48] hover:bg-[#BE123C] text-xs font-semibold text-white cursor-pointer"
          >
            <MessageCircle className="w-4 h-4" />
            Messages
            {unreadMessages > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-white text-[#E11D48] text-[10px] font-bold tabular-nums leading-none">
                {unreadMessages}
              </span>
            )}
          </button>
          {user.role === 'admin' && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-white/10 hover:bg-white/18 text-xs font-medium text-white cursor-pointer"
            >
              <Shield className="w-4 h-4" />
              Admin Dashboard
            </button>
          )}
          <button
            type="button"
            onClick={onSignOut}
            className="flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-white/6 hover:bg-white/12 text-xs font-medium text-[#E4E4E7] cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </div>

      {followModal.open && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={followModal.kind === 'followers' ? 'Followers' : 'Following'}
          onClick={(e) => {
            if (e.target === e.currentTarget) setFollowModal((p) => ({ ...p, open: false }));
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
                    : 'You are not following anyone yet. Discover creators in Search!'}
                </div>
              ) : (
                followModal.users.map((person) => (
                  <div
                    key={person.id}
                    className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-white/[0.03]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setFollowModal((p) => ({ ...p, open: false }));
                        onViewCreator?.(person);
                      }}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      {person.avatarUrl ? (
                        <img
                          src={person.avatarUrl}
                          alt={person.displayName}
                          referrerPolicy="no-referrer"
                          className="w-10 h-10 rounded-full object-cover bg-[#18181C] border border-white/12 shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-full bg-[#18181C] border border-white/12 flex items-center justify-center text-xs font-bold text-white shrink-0">
                          {person.displayName.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">
                          {person.displayName}
                        </p>
                        <p className="text-xs font-mono text-[#71717A] truncate">{person.handle}</p>
                      </div>
                    </button>
                    <div className="flex items-center gap-2 shrink-0">
                      {onMessageUser && !person.isSelf && (
                        <button
                          type="button"
                          onClick={() => {
                            setFollowModal((p) => ({ ...p, open: false }));
                            onMessageUser(person);
                          }}
                          aria-label={`Message ${person.displayName}`}
                          className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg bg-white/8 hover:bg-white/15 text-white cursor-pointer"
                        >
                          <MessageCircle className="w-4 h-4" />
                        </button>
                      )}
                      {!person.isSelf && (
                        <button
                          type="button"
                          disabled={togglingId === person.id}
                          onClick={() => void handleToggleFollowFromList(person)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                            person.isFollowing
                              ? 'bg-[#18181F] border border-white/12 text-white hover:bg-white/12'
                              : 'bg-[#E11D48] hover:bg-[#BE123C] text-white'
                          }`}
                        >
                          {person.isFollowing ? 'Following' : 'Follow'}
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6 p-6 rounded-2xl bg-[#121215] border border-white/8">
        <h2 className="font-display text-lg font-bold text-white">Playback Preferences</h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-xs text-[#A1A1AA] mb-1">Display name</label>
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
            />
          </div>

          <div>
            <label className="block text-xs text-[#A1A1AA] mb-1">Default playback speed</label>
            <select
              value={prefs.defaultPlaybackSpeed}
              onChange={(e) =>
                setPrefs((p) => ({ ...p, defaultPlaybackSpeed: Number(e.target.value) }))
              }
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#E11D48]"
            >
              {[0.5, 0.75, 1, 1.25, 1.5, 2].map((s) => (
                <option key={s} value={s}>
                  {s}×
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-[#A1A1AA] mb-1">Preferred streaming quality</label>
            <select
              value={prefs.streamingQuality}
              onChange={(e) =>
                setPrefs((p) => ({
                  ...p,
                  streamingQuality: e.target.value as UserPreferences['streamingQuality'],
                }))
              }
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
            >
              <option value="auto">Auto</option>
              <option value="4k">4K HDR</option>
              <option value="1080p">1080p Full HD</option>
              <option value="720p">720p HD</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-[#A1A1AA] mb-1">Default subtitle track</label>
            <select
              value={prefs.defaultSubtitleLang}
              onChange={(e) => setPrefs((p) => ({ ...p, defaultSubtitleLang: e.target.value }))}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
            >
              <option value="off">Off</option>
              <option value="en">English</option>
              <option value="fr">French</option>
              <option value="es">Spanish</option>
            </select>
          </div>

          <div className="flex items-center justify-between p-3.5 rounded-lg bg-[#18181C] border border-white/8">
            <span className="text-sm text-[#E4E4E7]">Auto-play next episode</span>
            <input
              type="checkbox"
              checked={prefs.autoplayNextEpisode}
              onChange={(e) => setPrefs((p) => ({ ...p, autoplayNextEpisode: e.target.checked }))}
              className="w-4 h-4 accent-[#E11D48] cursor-pointer"
            />
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 rounded-lg bg-[#F4F4F5] hover:bg-white text-[#09090B] text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save Preferences'}
          </button>
        </div>
      </form>

      <section className="p-6 rounded-2xl bg-[#121215] border border-white/8">
        <ServerHubView
          embedded
          servers={servers}
          isAuthenticated={Boolean(user)}
          onOpenAuth={onOpenAuth}
          onRefresh={onRefreshServers}
          onToast={onToast}
        />
      </section>
    </div>
  );
}
