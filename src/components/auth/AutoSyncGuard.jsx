'use client';

import { useEffect, useRef } from 'react';
import { useRefreshPages } from '@/lib/hooks/useRefreshPages';

const AUTO_SYNC_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes
const CHECK_POLL_MS = 5 * 60 * 1000; // check every 5 minutes while open
const STORAGE_KEY = 'uw_last_auto_sync_at';

/**
 * Automatically triggers a background SnapTrade sync when at least 15 minutes
 * have elapsed since the last sync (on page load and every 5m while visible).
 */
export function AutoSyncGuard({ enabled = false, lastSyncedAt = null }) {
  const refreshPages = useRefreshPages();
  const syncingRef = useRef(false);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return undefined;

    const getLastSyncMs = () => {
      const serverMs = lastSyncedAt ? new Date(lastSyncedAt).getTime() : 0;
      const storedRaw = window.localStorage.getItem(STORAGE_KEY);
      const storedMs = storedRaw ? Number(storedRaw) || 0 : 0;
      return Math.max(Number.isFinite(serverMs) ? serverMs : 0, storedMs);
    };

    const maybeSync = async () => {
      if (syncingRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

      const lastMs = getLastSyncMs();
      if (Date.now() - lastMs < AUTO_SYNC_INTERVAL_MS) return;

      syncingRef.current = true;
      window.localStorage.setItem(STORAGE_KEY, String(Date.now()));
      try {
        const res = await fetch('/api/snaptrade/sync', { method: 'POST' });
        if (res.ok) {
          refreshPages();
        }
      } catch {
        // Silent background retry on next check
      } finally {
        syncingRef.current = false;
      }
    };

    maybeSync();
    const timer = window.setInterval(maybeSync, CHECK_POLL_MS);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        maybeSync();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled, lastSyncedAt, refreshPages]);

  return null;
}
