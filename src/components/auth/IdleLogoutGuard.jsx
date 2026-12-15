'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { createClient } from '@/lib/supabase/client';

const DEFAULT_IDLE_MINUTES = 15;
const WARNING_WINDOW_MS = 60_000;

function getIdleTimeoutMs() {
  const configured = Number(process.env.NEXT_PUBLIC_IDLE_TIMEOUT_MINUTES);
  const minutes =
    Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_IDLE_MINUTES;
  return minutes * 60_000;
}

export function IdleLogoutGuard() {
  const { user } = usePreferences();
  const [secondsLeft, setSecondsLeft] = useState(null);
  const lastActivityRef = useRef(0);
  const signingOutRef = useRef(false);
  const idleTimeoutMs = getIdleTimeoutMs();

  const performLogout = useCallback(async () => {
    if (signingOutRef.current) return;
    signingOutRef.current = true;
    try {
      const supabase = createClient();
      if (supabase) {
        await supabase.auth.signOut().catch(() => {});
      }
      await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    } finally {
      window.location.assign('/login?reason=idle');
    }
  }, []);

  const resetActivity = useCallback(() => {
    lastActivityRef.current = Date.now();
    setSecondsLeft(null);
  }, []);

  useEffect(() => {
    if (!user) return undefined;

    lastActivityRef.current = Date.now();
    const events = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'pointerdown'];

    const onActivity = () => {
      if (signingOutRef.current) return;
      lastActivityRef.current = Date.now();
      setSecondsLeft((prev) => (prev !== null ? null : prev));
    };

    const checkIdle = () => {
      if (signingOutRef.current) return;
      const elapsed = Date.now() - lastActivityRef.current;
      const remaining = idleTimeoutMs - elapsed;
      if (remaining <= 0) {
        performLogout();
      } else if (remaining <= WARNING_WINDOW_MS) {
        setSecondsLeft(Math.ceil(remaining / 1000));
      } else {
        setSecondsLeft((prev) => (prev !== null ? null : prev));
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkIdle();
      }
    };

    events.forEach((evt) => window.addEventListener(evt, onActivity, { passive: true }));
    document.addEventListener('visibilitychange', onVisibilityChange);
    const interval = window.setInterval(checkIdle, 1000);

    return () => {
      events.forEach((evt) => window.removeEventListener(evt, onActivity));
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearInterval(interval);
    };
  }, [user, idleTimeoutMs, performLogout]);

  if (!user || secondsLeft === null) return null;

  return (
    <div
      role="alert"
      style={{
        position: 'fixed',
        bottom: 20,
        right: 20,
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '12px 16px',
        borderRadius: 10,
        backgroundColor: 'var(--bg-surface-elevated, #18181b)',
        border: '1px solid rgba(245, 158, 11, 0.45)',
        color: 'var(--text-primary, #f4f4f5)',
        boxShadow: '0 10px 30px rgba(0, 0, 0, 0.4)',
        fontSize: 13,
      }}
    >
      <span>
        Inactive session: signing out in <strong>{secondsLeft}s</strong>
      </span>
      <button
        type="button"
        onClick={resetActivity}
        style={{
          border: 'none',
          borderRadius: 6,
          padding: '6px 10px',
          backgroundColor: 'var(--accent-primary, #10b981)',
          color: '#06130e',
          fontWeight: 600,
          fontSize: 12,
          cursor: 'pointer',
        }}
      >
        Stay signed in
      </button>
    </div>
  );
}
