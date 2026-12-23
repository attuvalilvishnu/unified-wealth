'use client';

import { useEffect } from 'react';
import { SEEN_EVERY } from '@/lib/admin/lastSeen';

const SENT_KEY = 'uw_seen_sent_at';

/** Tells the server the app is open, when it opens and when its tab comes back, every 10 minutes at most. */
export function PresencePing() {
  useEffect(() => {
    const ping = () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const last = Number(localStorage.getItem(SENT_KEY)) || 0;
        if (Date.now() - last < SEEN_EVERY) return;
        localStorage.setItem(SENT_KEY, String(Date.now()));
      } catch {
        // Private mode: send anyway; the server skips repeats.
      }
      fetch('/api/presence', { method: 'POST', keepalive: true }).catch(() => {});
    };
    ping();
    const timer = setInterval(ping, SEEN_EVERY);
    document.addEventListener('visibilitychange', ping);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', ping);
    };
  }, []);
  return null;
}
