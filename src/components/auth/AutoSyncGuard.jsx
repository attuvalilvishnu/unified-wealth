'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';

const AUTO_SYNC_INTERVAL_MS = 2 * 60 * 60 * 1000; // 2 hours
const CHECK_POLL_MS = 15 * 60 * 1000; // check every 15 minutes while open
const STORAGE_KEY = 'uw_last_auto_sync_at';

/**
 * Automatically triggers a background SnapTrade sync when at least 2 hours
 * have elapsed since the last sync (on page load and every 15m while visible).
 */
export function AutoSyncGuard({ enabled = false, lastSyncedAt = null }) {
  const router = useRouter();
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
          router.refresh();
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
  }, [enabled, lastSyncedAt, router]);

  return null;
}
