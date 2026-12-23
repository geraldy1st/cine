import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { AdminOverviewDTO } from '../types/media.ts';
import { formatBytes } from '../data/showcaseCatalog.ts';

interface AdminDashboardViewProps {
  onToast: (message: string, tone?: 'ok' | 'error') => void;
}

export function AdminDashboardView(_props: AdminDashboardViewProps) {
  const [data, setData] = useState<AdminOverviewDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'users' | 'servers' | 'uploads' | 'streams' | 'audit'>('users');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/admin/overview');
      const body = (await res.json()) as AdminOverviewDTO & { error?: string };
      if (!res.ok) throw new Error(body.error || 'Failed to load admin dashboard.');
      setData(body);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load administration data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading && !data) {
    return (
      <div className="max-w-[1440px] mx-auto px-5 md:px-10 pt-28 pb-28 flex items-center gap-3 text-[#A1A1AA]">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span className="text-sm">Loading administration overview...</span>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="max-w-[1440px] mx-auto px-5 md:px-10 pt-28 pb-28">
        <div className="p-6 rounded-xl bg-[#E11D48]/10 border border-[#E11D48]/30 text-sm text-[#FDA4AF]">
          {error || 'Administration data is unavailable.'}
        </div>
      </div>
    );
  }

  const maxBytes = Math.max(1, ...data.storageByType.map((s) => s.bytes));

  return (
    <div className="max-w-[1440px] mx-auto px-5 md:px-10 pt-24 pb-28 space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/8 pb-6">
        <div>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
            Administration
          </h1>
          <p className="mt-1.5 text-sm text-[#A1A1AA]">
            Manage user roles, media libraries, storage usage, connected servers, uploads, and playback statistics.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="flex items-center gap-2 px-4 py-2 rounded-lg bg-white/10 hover:bg-white/18 text-xs font-medium text-white cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        {[
          { label: 'Users', value: data.totals.users },
          { label: 'Library Titles', value: data.totals.mediaItems },
          { label: 'Connected Servers', value: `${data.totals.connectedServers} / ${data.totals.servers}` },
          { label: 'Uploaded Storage', value: formatBytes(data.totals.storageBytes) },
          { label: 'Stream Sessions', value: data.totals.streamSessions },
        ].map((metric) => (
          <div key={metric.label} className="p-4 rounded-xl bg-[#121215] border border-white/8">
            <p className="text-xs text-[#A1A1AA]">{metric.label}</p>
            <p className="mt-1.5 font-mono tabular-nums text-2xl font-semibold text-white">
              {metric.value}
            </p>
          </div>
        ))}
      </div>

      {/* Storage Usage by Source */}
      <div className="p-5 rounded-xl bg-[#121215] border border-white/8 space-y-3">
        <h2 className="font-display text-sm font-bold text-white">Library Breakdown by Storage Source</h2>
        <div className="space-y-2.5">
          {data.storageByType.map((entry) => (
            <div key={entry.type} className="grid grid-cols-12 items-center gap-3 text-xs">
              <span className="col-span-3 sm:col-span-2 uppercase font-mono text-[#D4D4D8] truncate">
                {entry.type.replace('_', ' ')}
              </span>
              <div className="col-span-6 sm:col-span-7 h-2 rounded-full bg-white/8 overflow-hidden">
                <div
                  className="h-full bg-[#E11D48] rounded-full"
                  style={{ width: `${Math.max(4, (entry.bytes / maxBytes) * 100)}%` }}
                />
              </div>
              <span className="col-span-3 text-right font-mono tabular-nums text-[#A1A1AA]">
                {entry.count} titles · {formatBytes(entry.bytes)}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Section Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-xl bg-[#121215] border border-white/8 w-fit max-w-full overflow-x-auto scrollbar-none">
        {(
          [
            { id: 'users', label: `Users (${data.users.length})` },
            { id: 'servers', label: `Servers (${data.servers.length})` },
            { id: 'uploads', label: `Uploads (${data.uploads.length})` },
            { id: 'streams', label: `Streams (${data.recentStreams.length})` },
            { id: 'audit', label: `Audit Log (${data.auditLogs.length})` },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
              tab === t.id ? 'bg-white/14 text-white' : 'text-[#A1A1AA] hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tables */}
      <div className="overflow-x-auto rounded-xl bg-[#121215] border border-white/8">
        {tab === 'users' && (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/8 text-[#71717A]">
                <th className="p-3.5 font-medium">Name</th>
                <th className="p-3.5 font-medium">Email</th>
                <th className="p-3.5 font-medium">Role</th>
                <th className="p-3.5 font-medium text-right">Titles</th>
                <th className="p-3.5 font-medium text-right">Servers</th>
                <th className="p-3.5 font-medium text-right">Admin Access</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/6">
              {data.users.map((u) => (
                <tr key={u.id} className="hover:bg-white/[0.02]">
                  <td className="p-3.5 text-white font-medium">{u.displayName}</td>
                  <td className="p-3.5 text-[#A1A1AA]">{u.email}</td>
                  <td className="p-3.5 capitalize text-[#E4E4E7]">{u.role}</td>
                  <td className="p-3.5 text-right font-mono tabular-nums text-[#A1A1AA]">{u.mediaCount}</td>
                  <td className="p-3.5 text-right font-mono tabular-nums text-[#A1A1AA]">{u.serverCount}</td>
                  <td className="p-3.5 text-right text-[#A1A1AA]">
                    {u.role === 'admin' ? (
                      <span className="text-emerald-400">Authorized Admin</span>
                    ) : (
                      <span>Restricted</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {tab === 'servers' && (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/8 text-[#71717A]">
                <th className="p-3.5 font-medium">Server</th>
                <th className="p-3.5 font-medium">Owner</th>
                <th className="p-3.5 font-medium">Protocol</th>
                <th className="p-3.5 font-medium">Status</th>
                <th className="p-3.5 font-medium text-right">Library Items</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/6">
              {data.servers.map((s) => (
                <tr key={s.id}>
                  <td className="p-3.5 text-white font-medium">{s.name}</td>
                  <td className="p-3.5 text-[#A1A1AA]">{s.ownerEmail}</td>
                  <td className="p-3.5 font-mono uppercase text-[#D4D4D8]">{s.serverType}</td>
                  <td className={`p-3.5 capitalize ${s.lastStatus === 'connected' ? 'text-emerald-400' : s.lastStatus === 'error' ? 'text-[#FDA4AF]' : 'text-[#A1A1AA]'}`}>
                    {s.lastStatus}
                  </td>
                  <td className="p-3.5 text-right font-mono tabular-nums text-[#A1A1AA]">{s.libraryCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {tab === 'uploads' && (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/8 text-[#71717A]">
                <th className="p-3.5 font-medium">Filename</th>
                <th className="p-3.5 font-medium">Owner</th>
                <th className="p-3.5 font-medium">Format</th>
                <th className="p-3.5 font-medium text-right">Size</th>
                <th className="p-3.5 font-medium text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/6">
              {data.uploads.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-[#71717A]">
                    No video uploads recorded yet.
                  </td>
                </tr>
              ) : (
                data.uploads.map((u) => (
                  <tr key={u.id}>
                    <td className="p-3.5 text-white max-w-[260px] truncate">{u.filename}</td>
                    <td className="p-3.5 text-[#A1A1AA]">{u.ownerEmail}</td>
                    <td className="p-3.5 font-mono uppercase text-[#D4D4D8]">{u.containerFormat}</td>
                    <td className="p-3.5 text-right font-mono tabular-nums text-[#A1A1AA]">{formatBytes(u.fileSizeBytes)}</td>
                    <td className="p-3.5 text-right capitalize text-emerald-400">{u.status}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {tab === 'streams' && (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/8 text-[#71717A]">
                <th className="p-3.5 font-medium">Title</th>
                <th className="p-3.5 font-medium">User</th>
                <th className="p-3.5 font-medium">Mode</th>
                <th className="p-3.5 font-medium text-right">Started</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/6">
              {data.recentStreams.length === 0 ? (
                <tr>
                  <td colSpan={4} className="p-6 text-center text-[#71717A]">
                    No stream sessions logged yet.
                  </td>
                </tr>
              ) : (
                data.recentStreams.map((s) => (
                  <tr key={s.id}>
                    <td className="p-3.5 text-white font-medium">{s.mediaTitle}</td>
                    <td className="p-3.5 text-[#A1A1AA]">{s.userEmail}</td>
                    <td className="p-3.5 font-mono uppercase text-[#D4D4D8]">{s.playbackMode}</td>
                    <td className="p-3.5 text-right font-mono tabular-nums text-[#A1A1AA]">
                      {new Date(s.startedAt).toLocaleString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {tab === 'audit' && (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/8 text-[#71717A]">
                <th className="p-3.5 font-medium">Action</th>
                <th className="p-3.5 font-medium">Actor</th>
                <th className="p-3.5 font-medium">Target</th>
                <th className="p-3.5 font-medium text-right">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/6">
              {data.auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="p-6 text-center text-[#71717A]">
                    No audit activity recorded yet.
                  </td>
                </tr>
              ) : (
                data.auditLogs.map((l) => (
                  <tr key={l.id}>
                    <td className="p-3.5 font-mono text-white">{l.action}</td>
                    <td className="p-3.5 text-[#A1A1AA]">{l.actorEmail || 'system'}</td>
                    <td className="p-3.5 text-[#D4D4D8]">{l.targetType}</td>
                    <td className="p-3.5 text-right font-mono tabular-nums text-[#A1A1AA]">
                      {new Date(l.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
