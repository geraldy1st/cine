import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  HardDrive,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  AlertCircle,
  Lock,
  Tv,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { MediaServerDTO, MediaType, ServerType } from '../types/media.ts';

interface ServerHubViewProps {
  servers: MediaServerDTO[];
  isAuthenticated: boolean;
  onOpenAuth: () => void;
  onRefresh: () => Promise<void>;
  onToast: (message: string, tone?: 'ok' | 'error') => void;
  embedded?: boolean;
}

const SERVER_OPTIONS: Array<{
  type: ServerType;
  label: string;
  description: string;
  placeholderUrl: string;
}> = [
  {
    type: 'plex',
    label: 'Plex',
    description: 'REST API via X-Plex-Token',
    placeholderUrl: 'https://plex.yourdomain.com',
  },
  {
    type: 'jellyfin',
    label: 'Jellyfin',
    description: 'Open-source server via API key',
    placeholderUrl: 'https://jellyfin.yourdomain.com',
  },
  {
    type: 'emby',
    label: 'Emby',
    description: 'Personal media server API',
    placeholderUrl: 'https://emby.yourdomain.com',
  },
  {
    type: 'webdav',
    label: 'WebDAV / NAS',
    description: 'Synology, QNAP, Nextcloud shares',
    placeholderUrl: 'https://nas.yourdomain.com/webdav/movies',
  },
  {
    type: 's3',
    label: 'S3 Storage',
    description: 'Cloudflare R2, MinIO, Wasabi, AWS S3',
    placeholderUrl: 'https://s3.yourdomain.com',
  },
  {
    type: 'local_upload',
    label: 'Upload Vault',
    description: 'Direct file upload inside MOGU',
    placeholderUrl: 'https://local-vault.invalid',
  },
  {
    type: 'youtube',
    label: 'YouTube Channel',
    description: 'Auto-sync via Data API v3',
    placeholderUrl: 'https://www.youtube.com/@GameRaxOfficial',
  },
];

const YOUTUBE_MEDIA_TYPE_OPTIONS: Array<{ value: MediaType; label: string }> = [
  { value: 'movie', label: 'Movies' },
  { value: 'clip', label: 'Clips' },
  { value: 'personal', label: 'Personal' },
  { value: 'podcast', label: 'Podcasts' },
  { value: 'series', label: 'Series' },
  { value: 'anime', label: 'Anime' },
  { value: 'kids', label: 'Kids' },
];

export function ServerHubView({
  servers,
  isAuthenticated,
  onOpenAuth,
  onRefresh,
  onToast,
  embedded = false,
}: ServerHubViewProps) {
  const [showAdd, setShowAdd] = useState(false);
  const [serverType, setServerType] = useState<ServerType>('jellyfin');
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [token, setToken] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [bucket, setBucket] = useState('');
  const [region, setRegion] = useState('');
  const [accessKeyId, setAccessKeyId] = useState('');
  const [secretAccessKey, setSecretAccessKey] = useState('');
  const [ytDefaultMediaType, setYtDefaultMediaType] = useState<MediaType>('movie');
  const [ytAutoShortsAsClips, setYtAutoShortsAsClips] = useState(true);
  const [ytMakePublic, setYtMakePublic] = useState(false);
  const [ytApiStatus, setYtApiStatus] = useState<{ configured: boolean; syncIntervalHours: number } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [testingDraft, setTestingDraft] = useState(false);
  const [draftResult, setDraftResult] = useState<{ connected: boolean; message: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated) {
      setYtApiStatus(null);
      return;
    }
    let active = true;
    void authFetch('/api/youtube/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { configured?: boolean; syncIntervalHours?: number } | null) => {
        if (active && data && typeof data.configured === 'boolean') {
          setYtApiStatus({
            configured: data.configured,
            syncIntervalHours: data.syncIntervalHours ?? 6,
          });
        }
      })
      .catch(() => {
        // Ignore status check error
      });
    return () => {
      active = false;
    };
  }, [isAuthenticated]);

  const activeMeta = SERVER_OPTIONS.find((o) => o.type === serverType)!;

  const buildCredentials = () => {
    if (serverType === 'plex') return { token };
    if (serverType === 'jellyfin' || serverType === 'emby') return { apiKey: token };
    if (serverType === 'webdav') return { username, password };
    if (serverType === 's3') return { bucket, region, accessKeyId, secretAccessKey };
    if (serverType === 'youtube') {
      return {
        defaultMediaType: ytDefaultMediaType,
        autoShortsAsClips: ytAutoShortsAsClips ? 'true' : 'false',
        makePublic: ytMakePublic ? 'true' : 'false',
      };
    }
    return {};
  };

  const handleTestDraft = async () => {
    if (!isAuthenticated) {
      onOpenAuth();
      return;
    }
    setTestingDraft(true);
    setDraftResult(null);
    try {
      const res = await authFetch('/api/servers/test', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim() || activeMeta.label,
          serverType,
          baseUrl: serverType === 'local_upload' ? 'https://local-vault.invalid' : baseUrl.trim(),
          credentials: buildCredentials(),
        }),
      });
      const data = (await res.json()) as { connected?: boolean; statusText?: string; error?: string };
      setDraftResult({
        connected: Boolean(data.connected),
        message: data.error || data.statusText || 'Check completed.',
      });
    } catch (err) {
      setDraftResult({
        connected: false,
        message: err instanceof Error ? err.message : 'Connection test failed.',
      });
    } finally {
      setTestingDraft(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      onOpenAuth();
      return;
    }
    setSubmitting(true);
    setDraftResult(null);
    try {
      const res = await authFetch('/api/servers', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim() || `${activeMeta.label} Server`,
          serverType,
          baseUrl: serverType === 'local_upload' ? 'https://local-vault.invalid' : baseUrl.trim(),
          credentials: buildCredentials(),
        }),
      });
      const data = (await res.json()) as { server?: MediaServerDTO; error?: string };
      if (!res.ok) {
        setDraftResult({ connected: false, message: data.error || 'Could not save server.' });
        return;
      }

      if (serverType === 'youtube' && data.server && ytApiStatus?.configured) {
        onToast('YouTube channel saved. Importing videos now...', 'ok');
        const syncRes = await authFetch(`/api/servers/${data.server.id}/sync`, { method: 'POST' });
        const syncData = (await syncRes.json()) as {
          importedCount?: number;
          skippedExisting?: number;
          hasMore?: boolean;
          error?: string;
        };
        if (!syncRes.ok) {
          onToast(syncData.error || 'Channel saved, but initial sync failed.', 'error');
        } else {
          const added = syncData.importedCount ?? 0;
          onToast(
            syncData.hasMore
              ? `Synced ${added} videos from ${data.server.name}. Click Sync Channel again to continue importing older videos.`
              : `Synced ${added} videos from ${data.server.name} (from the very first video).`,
            'ok',
          );
        }
      } else if (serverType === 'youtube') {
        onToast('YouTube channel saved. Add YOUTUBE_API_KEY in Settings -> Secrets to start syncing.', 'ok');
      } else {
        onToast('Media server saved securely with encrypted credentials.', 'ok');
      }

      setShowAdd(false);
      setName('');
      setBaseUrl('');
      setToken('');
      setUsername('');
      setPassword('');
      setAccessKeyId('');
      setSecretAccessKey('');
      setBucket('');
      await onRefresh();
    } catch (err) {
      setDraftResult({
        connected: false,
        message: err instanceof Error ? err.message : 'Failed to save server.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleTestSaved = async (server: MediaServerDTO) => {
    setBusyId(server.id);
    try {
      const res = await authFetch(`/api/servers/${server.id}/test`, { method: 'POST' });
      const data = (await res.json()) as { connected?: boolean; statusText?: string; error?: string };
      onToast(
        data.connected
          ? `${server.name}: ${data.statusText || 'Connected'}`
          : `${server.name}: ${data.error || 'Connection failed'}`,
        data.connected ? 'ok' : 'error',
      );
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const handleSync = async (server: MediaServerDTO) => {
    setBusyId(server.id);
    try {
      const res = await authFetch(`/api/servers/${server.id}/sync`, { method: 'POST' });
      const data = (await res.json()) as {
        importedCount?: number;
        skippedExisting?: number;
        hasMore?: boolean;
        error?: string;
      };
      if (!res.ok) {
        onToast(data.error || 'Library sync failed.', 'error');
      } else if (server.serverType === 'youtube') {
        const added = data.importedCount ?? 0;
        const skipped = data.skippedExisting ?? 0;
        const moreNote = data.hasMore ? ' Click Sync Channel again to import the rest.' : '';
        onToast(
          added > 0
            ? `Synced ${added} new video${added === 1 ? '' : 's'} from ${server.name}${skipped > 0 ? ` (${skipped} already imported)` : ''}.${moreNote}`
            : `${server.name} is up to date (${skipped} already imported).${moreNote}`,
          'ok',
        );
      } else {
        onToast(`Synced ${data.importedCount ?? 0} titles from ${server.name}.`, 'ok');
      }
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (server: MediaServerDTO) => {
    setBusyId(server.id);
    try {
      const res = await authFetch(`/api/servers/${server.id}`, { method: 'DELETE' });
      if (res.ok) {
        onToast(`Removed ${server.name}.`, 'ok');
        await onRefresh();
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className={embedded ? 'space-y-6' : 'max-w-[1440px] mx-auto px-5 md:px-10 pt-24 pb-28 space-y-8'}>
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/8 pb-5">
        <div>
          {embedded ? (
            <h2 className="font-display text-lg font-bold text-white">My Servers</h2>
          ) : (
            <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
              My Server
            </h1>
          )}
          <p className="mt-1.5 text-xs sm:text-sm text-[#A1A1AA] max-w-2xl">
            Connect your own Plex, Jellyfin, Emby, WebDAV NAS, or S3-compatible object storage. Credentials are encrypted on the server and never sent back to your browser.
          </p>
        </div>
        <button
          type="button"
          onClick={() => (isAuthenticated ? setShowAdd((v) => !v) : onOpenAuth())}
          className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#F4F4F5] hover:bg-white text-[#09090B] text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Connect Server
        </button>
      </div>

      {/* Add Server Form */}
      {showAdd && (
        <form
          onSubmit={handleSave}
          className="p-6 rounded-2xl bg-[#121215] border border-white/10 space-y-5"
        >
          <div>
            <h2 className="font-display text-lg font-bold text-white">Add Storage or Media Server</h2>
            <p className="text-xs text-[#A1A1AA] mt-0.5">
              For a home NAS on a private LAN IP (192.168.x.x), expose it securely using Cloudflare Tunnel, Tailscale Funnel, or an HTTPS reverse proxy.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2.5">
            {SERVER_OPTIONS.map((opt) => (
              <button
                key={opt.type}
                type="button"
                onClick={() => {
                  setServerType(opt.type);
                  setDraftResult(null);
                }}
                className={`p-3 rounded-xl text-left transition-colors border cursor-pointer ${
                  serverType === opt.type
                    ? 'bg-white/10 border-[#E11D48] text-white'
                    : 'bg-[#18181C] border-white/8 text-[#A1A1AA] hover:text-white'
                }`}
              >
                <div className="text-sm font-semibold">{opt.label}</div>
                <div className="text-[11px] text-[#71717A] mt-0.5 leading-snug">{opt.description}</div>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-[#A1A1AA] mb-1">Connection name</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={`Home ${activeMeta.label}`}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
              />
            </div>

            {serverType !== 'local_upload' && (
              <div>
                <label className="block text-xs text-[#A1A1AA] mb-1">
                  {serverType === 'youtube' ? 'YouTube Channel URL or @handle' : 'HTTPS Endpoint URL'}
                </label>
                <input
                  required
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder={activeMeta.placeholderUrl}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#E11D48]"
                />
              </div>
            )}

            {(serverType === 'plex' || serverType === 'jellyfin' || serverType === 'emby') && (
              <div className="md:col-span-2">
                <label className="block text-xs text-[#A1A1AA] mb-1">
                  {serverType === 'plex' ? 'X-Plex-Token' : 'API Key'} (encrypted at rest)
                </label>
                <input
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="Enter private access token"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#E11D48]"
                />
              </div>
            )}

            {serverType === 'webdav' && (
              <>
                <div>
                  <label className="block text-xs text-[#A1A1AA] mb-1">WebDAV username</label>
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#A1A1AA] mb-1">WebDAV password</label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
                  />
                </div>
              </>
            )}

            {serverType === 's3' && (
              <>
                <div>
                  <label className="block text-xs text-[#A1A1AA] mb-1">Bucket name</label>
                  <input
                    value={bucket}
                    onChange={(e) => setBucket(e.target.value)}
                    placeholder="my-mogu-media"
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#E11D48]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#A1A1AA] mb-1">Region</label>
                  <input
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                    placeholder="auto / us-east-1"
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#E11D48]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#A1A1AA] mb-1">Access Key ID</label>
                  <input
                    type="password"
                    value={accessKeyId}
                    onChange={(e) => setAccessKeyId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#E11D48]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#A1A1AA] mb-1">Secret Access Key</label>
                  <input
                    type="password"
                    value={secretAccessKey}
                    onChange={(e) => setSecretAccessKey(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#E11D48]"
                  />
                </div>
              </>
            )}
            {serverType === 'youtube' && (
              <div className="md:col-span-2 space-y-4">
                <div
                  className={`p-3 rounded-lg border text-xs flex items-start gap-2.5 ${
                    ytApiStatus?.configured
                      ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                      : 'bg-amber-500/10 border-amber-500/25 text-amber-200'
                  }`}
                >
                  {ytApiStatus?.configured ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-1">
                    {ytApiStatus?.configured ? (
                      <p>
                        YouTube Data API v3 is connected on the server. The first sync pulls the entire
                        upload history starting from the very first video, then checks for new uploads every{' '}
                        {ytApiStatus.syncIntervalHours} hours while the server is running.
                      </p>
                    ) : (
                      <p>
                        Add your Google Cloud YouTube Data API v3 key as{' '}
                        <code className="font-mono bg-black/30 px-1 py-0.5 rounded">YOUTUBE_API_KEY</code> in
                        AI Studio <strong>Settings → Secrets</strong>. The key stays strictly on the server.
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-[#A1A1AA]">Quick fill:</span>
                  {[
                    { label: '@GameRaxOfficial', name: 'GameRax', url: 'https://www.youtube.com/@GameRaxOfficial' },
                    { label: '@thats_a_bad_idea', name: "That's a Bad Idea", url: 'https://www.youtube.com/@thats_a_bad_idea' },
                  ].map((preset) => (
                    <button
                      key={preset.url}
                      type="button"
                      onClick={() => {
                        setName(preset.name);
                        setBaseUrl(preset.url);
                        setDraftResult(null);
                      }}
                      className="px-2.5 py-1 rounded-md bg-white/8 hover:bg-white/15 border border-white/10 text-[#F4F4F5] font-mono transition-colors cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-[#A1A1AA] mb-1">Import videos into category</label>
                    <select
                      value={ytDefaultMediaType}
                      onChange={(e) => setYtDefaultMediaType(e.target.value as MediaType)}
                      className="w-full px-3.5 py-2.5 rounded-lg bg-[#18181C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E11D48]"
                    >
                      {YOUTUBE_MEDIA_TYPE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-col justify-end gap-2.5 pb-1">
                    <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={ytAutoShortsAsClips}
                        onChange={(e) => setYtAutoShortsAsClips(e.target.checked)}
                        className="rounded border-white/20 accent-[#E11D48]"
                      />
                      Auto-categorize Shorts (≤ 60s) as Clips
                    </label>
                    <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={ytMakePublic}
                        onChange={(e) => setYtMakePublic(e.target.checked)}
                        className="rounded border-white/20 accent-[#E11D48]"
                      />
                      Make imported videos public in Search
                    </label>
                  </div>
                </div>
              </div>
            )}
          </div>

          {draftResult && (
            <div
              className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                draftResult.connected
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-[#E11D48]/10 border-[#E11D48]/30 text-[#FDA4AF]'
              }`}
            >
              {draftResult.connected ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{draftResult.message}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <span className="flex items-center gap-1.5 text-xs text-[#71717A]">
              <Lock className="w-3.5 h-3.5" />
              Encrypted with AES-256-GCM before storage
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="px-4 py-2 rounded-lg text-xs text-[#A1A1AA] hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleTestDraft}
                disabled={testingDraft}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white/10 hover:bg-white/18 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                {testingDraft && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Test Connection
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex items-center gap-1.5 px-5 py-2 rounded-lg bg-[#E11D48] hover:bg-[#F43F5E] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Save Server
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Connected Servers List */}
      {!isAuthenticated ? (
        <div className="rounded-2xl bg-[#121215] border border-white/8 p-10 text-center">
          <Server className="w-9 h-9 text-[#52525B] mx-auto mb-3" />
          <h2 className="font-display text-xl font-bold text-white">Sign in to connect your servers</h2>
          <p className="mt-2 text-sm text-[#A1A1AA] max-w-md mx-auto">
            Each account gets isolated server connections for Plex, Jellyfin, Emby, WebDAV NAS shares, and S3-compatible buckets.
          </p>
          <button
            type="button"
            onClick={onOpenAuth}
            className="mt-5 px-5 py-2.5 rounded-lg bg-[#F4F4F5] hover:bg-white text-[#09090B] text-sm font-semibold cursor-pointer"
          >
            Sign In
          </button>
        </div>
      ) : servers.length === 0 ? (
        <div className="rounded-2xl bg-[#121215] border border-white/8 p-10 text-center">
          <HardDrive className="w-9 h-9 text-[#52525B] mx-auto mb-3" />
          <h2 className="font-display text-xl font-bold text-white">No media servers configured</h2>
          <p className="mt-2 text-sm text-[#A1A1AA]">
            Add your first personal media server or cloud storage bucket above.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {servers.map((server) => {
            const busy = busyId === server.id;
            const Icon =
              server.serverType === 's3'
                ? Cloud
                : server.serverType === 'local_upload'
                  ? HardDrive
                  : server.serverType === 'youtube'
                    ? Tv
                    : Server;
            return (
              <div
                key={server.id}
                className="p-5 rounded-2xl bg-[#121215] border border-white/8 flex flex-col justify-between gap-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="p-2.5 rounded-xl bg-[#18181C] text-[#E4E4E7] shrink-0">
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-display text-base font-bold text-white truncate">
                        {server.name}
                      </h3>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#A1A1AA] mt-0.5">
                        <span className="uppercase font-mono">{server.serverType.replace('_', ' ')}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            server.lastStatus === 'connected'
                              ? 'text-emerald-400'
                              : server.lastStatus === 'error'
                                ? 'text-[#FDA4AF]'
                                : 'text-[#A1A1AA]'
                          }
                        >
                          {server.lastStatus === 'connected'
                            ? 'Connected'
                            : server.lastStatus === 'error'
                              ? 'Error'
                              : 'Untested'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{server.libraryCount} items</span>
                      </div>
                      {server.serverType !== 'local_upload' && (
                        <p className="font-mono text-[11px] text-[#71717A] mt-1.5 truncate">
                          {server.baseUrl}
                        </p>
                      )}
                      {server.lastError && (
                        <p className="text-xs text-[#FDA4AF] mt-2">{server.lastError}</p>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-3 border-t border-white/8">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleTestSaved(server)}
                      className="px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 text-xs font-medium text-white transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Test
                    </button>
                    {server.serverType !== 'local_upload' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSync(server)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 text-xs font-medium text-white transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                        {server.serverType === 'youtube' ? 'Sync Channel' : 'Sync Library'}
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleDelete(server)}
                    aria-label={`Delete ${server.name}`}
                    className="p-1.5 rounded-lg text-[#71717A] hover:text-[#FDA4AF] hover:bg-white/8 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Architecture Overview Strip */}
      <section className="pt-4 border-t border-white/8">
        <h2 className="font-display text-lg font-bold text-white mb-4">
          Supported Storage & Server Protocols
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 text-sm">
          <div>
            <h3 className="font-semibold text-[#F4F4F5]">Cloud Share Links</h3>
            <p className="text-xs text-[#A1A1AA] mt-1 leading-relaxed">
              Paste links from Google Drive, Dropbox, MEGA, pCloud, Infomaniak kDrive, OneDrive, YouTube, or Vimeo directly in My Library under Cloud / Stream Link.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-[#F4F4F5]">Plex, Jellyfin & Emby</h3>
            <p className="text-xs text-[#A1A1AA] mt-1 leading-relaxed">
              Indexes movie and series metadata directly from your self-hosted media server API while leaving large video files untouched on your drives.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-[#F4F4F5]">WebDAV & NAS Shares</h3>
            <p className="text-xs text-[#A1A1AA] mt-1 leading-relaxed">
              Scans Synology, QNAP, and Nextcloud folders using authenticated PROPFIND requests for MP4, WebM, MOV, MKV, and HLS files.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-[#F4F4F5]">S3-Compatible Object Storage</h3>
            <p className="text-xs text-[#A1A1AA] mt-1 leading-relaxed">
              Connect Cloudflare R2, MinIO, Wasabi, or AWS S3 endpoints alongside encrypted credentials stored exclusively on the backend.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
