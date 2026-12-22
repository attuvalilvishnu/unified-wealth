'use client';

import { useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { clearLoadedPages } from '@/lib/actions/refreshPages';

/**
 * Like router.refresh(), and also drops the other pages loaded ahead, so every page shows
 * the data as it is after a sync or a save.
 */
export function useRefreshPages() {
  const router = useRouter();
  return useCallback(() => {
    clearLoadedPages()
      .catch(() => {})
      .finally(() => router.refresh());
  }, [router]);
}
