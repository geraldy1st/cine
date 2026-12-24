import React from 'react';
import { useOnlineStatus } from '../hooks/useOnlineStatus.ts';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 md:bottom-5 left-4 z-[70] flex items-center gap-2 rounded-lg bg-amber-500/95 px-3 py-1.5 text-xs font-medium text-[#09090B] shadow-lg">
      <span className="h-2 w-2 rounded-full bg-[#09090B] animate-pulse" />
      Offline Mode — Cached interface active
    </div>
  );
}
