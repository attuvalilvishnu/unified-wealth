'use client';

import { useEffect, useState } from 'react';

export const LIVE_MS = 10 * 1000;
// After prices fail to load twice running: once a minute, until they load again
export const SLOW_MS = 60 * 1000;

const torontoClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Whether the Toronto and New York markets are open: weekdays 9:30 AM to 4:00 PM, Eastern. */
export function isMarketOpen(now = Date.now()) {
  const parts = Object.fromEntries(torontoClock.formatToParts(new Date(now)).map((p) => [p.type, p.value]));
  if (parts.weekday === 'Sat' || parts.weekday === 'Sun') return false;
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  return minutes >= 9 * 60 + 30 && minutes < 16 * 60;
}

/**
 * Counts up every 10 seconds while prices move: while the market is open, or at any time when
 * crypto is held (it trades all day, every day). Once a minute instead when `slow` (prices failed
 * to load), so the price service is not asked again and again. Stops while the page is hidden,
 * and counts once on coming back after the wait, so a page left open follows the market.
 */
export function useLiveTick({ crypto = false, slow = false, enabled = true } = {}) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!enabled) return undefined;
    const wait = slow ? SLOW_MS : LIVE_MS;
    let last = Date.now();
    const tick = () => {
      if (document.visibilityState === 'hidden' || Date.now() - last < wait - 1000) return;
      if (!crypto && !isMarketOpen()) return;
      last = Date.now();
      setCount((value) => value + 1);
    };
    const timer = window.setInterval(tick, wait);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [crypto, slow, enabled]);

  return count;
}
