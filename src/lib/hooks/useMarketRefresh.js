'use client';

import { useEffect, useState } from 'react';

const REFRESH_MS = 5 * 60 * 1000;

/**
 * Counts up every few minutes while the page is visible, and when the user returns to it after
 * that long. Pages load prices again on each change, so one left open follows the market.
 */
export function useMarketRefresh() {
  const [count, setCount] = useState(0);

  useEffect(() => {
    let last = Date.now();
    const refresh = () => {
      if (document.visibilityState === 'hidden' || Date.now() - last < REFRESH_MS) return;
      last = Date.now();
      setCount((value) => value + 1);
    };
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  return count;
}
