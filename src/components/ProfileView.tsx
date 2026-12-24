import React, { useEffect, useState } from 'react';
import { LogOut, Shield, User } from 'lucide-react';
import type { MediaServerDTO, UserPreferences, UserProfile } from '../types/media.ts';
import { ServerHubView } from './ServerHubView.tsx';

interface ProfileViewProps {
  user: UserProfile | null;
  servers: MediaServerDTO[];
  onOpenAuth: () => void;
  onOpenAdmin: () => void;
  onSignOut: () => Promise<void>;
  onSaveProfile: (displayName: string, preferences: UserPreferences) => Promise<void>;
  onRefreshServers: () => Promise<void>;
  onToast: (message: string, tone?: 'ok' | 'error') => void;
}

export function ProfileView({
  user,
  servers,
  onOpenAuth,
  onOpenAdmin,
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

  useEffect(() => {
    if (!user) return;
    setDisplayName(user.displayName);
    setPrefs(user.preferences);
  }, [user]);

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
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/8 pb-6">
        <div className="flex items-center gap-4">
          {user.avatarUrl ? (
            <img
              src={user.avatarUrl}
              alt={user.displayName}
              referrerPolicy="no-referrer"
              className="w-14 h-14 rounded-full object-cover"
            />
          ) : (
            <div className="w-14 h-14 rounded-full bg-[#18181C] flex items-center justify-center">
              <User className="w-6 h-6 text-[#A1A1AA]" />
            </div>
          )}
          <div>
            <h1 className="font-display text-2xl font-bold text-white">{user.displayName}</h1>
            <p className="text-sm text-[#A1A1AA]">
              {user.email} <span aria-hidden="true">·</span>{' '}
              <span className="capitalize">{user.role}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {user.role === 'admin' && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-white/10 hover:bg-white/18 text-xs font-medium text-white cursor-pointer"
            >
              <Shield className="w-4 h-4" />
              Admin Dashboard
            </button>
          )}
          <button
            type="button"
            onClick={onSignOut}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-white/6 hover:bg-white/12 text-xs font-medium text-[#E4E4E7] cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </div>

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
