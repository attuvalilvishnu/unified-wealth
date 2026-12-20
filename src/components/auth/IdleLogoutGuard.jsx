'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { isBiometricEnabled } from '@/lib/auth/biometric';
import { clearLocalReadState } from '@/lib/notifications/readState';
import { createClient } from '@/lib/supabase/client';

export const ACTIVITY_STORAGE_KEY = 'uw_last_activity_at';
/** Sent when idle on a device with Face ID / Touch ID on: lock instead of signing out. */
export const BIOMETRIC_LOCK_EVENT = 'uw:biometric-lock';
// With Face ID / Touch ID on, the app locks when idle and only signs out after this long unused
export const BIOMETRIC_SIGN_OUT_MS = 30 * 24 * 60 * 60_000;

const DEFAULT_IDLE_MINUTES = 15;
const WARNING_WINDOW_MS = 60_000;
const STORAGE_WRITE_THROTTLE_MS = 2_000;
const SESSION_KEEPALIVE_INTERVAL_MS = 5 * 60_000;
const SESSION_REFRESH_THRESHOLD_SEC = 15 * 60;

function getIdleTimeoutMs() {
  const configured = Number(process.env.NEXT_PUBLIC_IDLE_TIMEOUT_MINUTES);
  const minutes =
    Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_IDLE_MINUTES;
  return minutes * 60_000;
}

function readStoredActivity() {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(ACTIVITY_STORAGE_KEY);
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function writeStoredActivity(ts) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ACTIVITY_STORAGE_KEY, String(ts));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

/** Call on every log out. */
export function clearStoredActivity() {
  if (typeof window === 'undefined') return;
  clearLocalReadState();
  try {
    window.localStorage.removeItem(ACTIVITY_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function IdleLogoutGuard({ onRedirect } = {}) {
  const { user } = usePreferences();
  const userId = user?.id || null;
  const pathname = usePathname();
  const [secondsLeft, setSecondsLeft] = useState(null);
  const lastActivityRef = useRef(0);
  const lastStorageWriteRef = useRef(0);
  const signingOutRef = useRef(false);
  // Set when a Face ID device comes back after 30 days: this visit must not count as activity
  const expiredRef = useRef(false);
  const idleTimeoutMs = getIdleTimeoutMs();

  const getLatestActivity = useCallback(
    () => Math.max(lastActivityRef.current, readStoredActivity()),
    []
  );

  const recordActivity = useCallback((forceWrite = false) => {
    if (signingOutRef.current) return;
    const now = Date.now();
    lastActivityRef.current = now;
    if (forceWrite || now - lastStorageWriteRef.current >= STORAGE_WRITE_THROTTLE_MS) {
      lastStorageWriteRef.current = now;
      writeStoredActivity(now);
    }
    setSecondsLeft((prev) => (prev !== null ? null : prev));
  }, []);

  const performLogout = useCallback(async ({ force = false } = {}) => {
    if (signingOutRef.current) return;
    // Double-check across tabs before signing out
    const idleFor = force ? Infinity : Date.now() - getLatestActivity();
    if (idleFor < idleTimeoutMs) {
      setSecondsLeft(null);
      return;
    }
    // With Face ID / Touch ID on this device, lock instead, until it has gone unused for 30 days
    if (isBiometricEnabled() && idleFor < BIOMETRIC_SIGN_OUT_MS) {
      window.dispatchEvent(new Event(BIOMETRIC_LOCK_EVENT));
      setSecondsLeft(null);
      return;
    }

    signingOutRef.current = true;
    clearStoredActivity();
    try {
      const supabase = createClient();
      if (supabase) {
        await supabase.auth.signOut().catch(() => {});
      }
      await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    } finally {
      if (onRedirect) {
        onRedirect('/login?reason=idle');
      } else {
        window.location.href = '/login?reason=idle';
      }
    }
  }, [getLatestActivity, idleTimeoutMs, onRedirect]);

  useEffect(() => {
    if (!userId) return undefined;

    signingOutRef.current = false;
    // Opened again on a Face ID / Touch ID device after 30 days unused: sign out, before this
    // visit counts as activity
    const stored = readStoredActivity();
    if (isBiometricEnabled() && stored > 0 && Date.now() - stored >= BIOMETRIC_SIGN_OUT_MS) {
      expiredRef.current = true;
      const timer = window.setTimeout(() => performLogout({ force: true }), 0);
      return () => window.clearTimeout(timer);
    }
    recordActivity(true);

    const windowEvents = [
      'mousemove',
      'pointermove',
      'mousedown',
      'pointerdown',
      'click',
      'keydown',
      'wheel',
      'touchstart',
      'input',
      'focus',
    ];

    const onActivity = () => recordActivity(false);

    const checkIdle = () => {
      if (signingOutRef.current) return;
      const latest = getLatestActivity();
      lastActivityRef.current = latest;
      const remaining = idleTimeoutMs - (Date.now() - latest);
      if (remaining <= 0) {
        performLogout();
      } else if (remaining <= WARNING_WINDOW_MS && !isBiometricEnabled()) {
        setSecondsLeft(Math.ceil(remaining / 1000));
      } else {
        setSecondsLeft((prev) => (prev !== null ? null : prev));
      }
    };

    const onStorage = (event) => {
      if (event.key !== ACTIVITY_STORAGE_KEY || !event.newValue) return;
      const parsed = Number(event.newValue);
      if (!Number.isFinite(parsed) || parsed <= lastActivityRef.current) return;
      lastActivityRef.current = parsed;
      const remaining = idleTimeoutMs - (Date.now() - parsed);
      if (remaining > WARNING_WINDOW_MS) {
        setSecondsLeft((prev) => (prev !== null ? null : prev));
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkIdle();
      }
    };

    windowEvents.forEach((evt) => window.addEventListener(evt, onActivity, { passive: true }));
    document.addEventListener('scroll', onActivity, { capture: true, passive: true });
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisibilityChange);
    const interval = window.setInterval(checkIdle, 1000);

    return () => {
      windowEvents.forEach((evt) => window.removeEventListener(evt, onActivity));
      document.removeEventListener('scroll', onActivity, { capture: true });
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearInterval(interval);
    };
  }, [userId, idleTimeoutMs, getLatestActivity, performLogout, recordActivity]);

  // Navigating to a new page counts as explicit activity
  useEffect(() => {
    if (!userId || expiredRef.current) return;
    recordActivity(true);
  }, [pathname, userId, recordActivity]);

  // Keep Supabase browser session refreshed only while actively interacting
  useEffect(() => {
    if (!userId) return undefined;
    const supabase = createClient();
    if (!supabase) return undefined;

    const keepSessionAlive = async () => {
      if (signingOutRef.current) return;
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - getLatestActivity() >= idleTimeoutMs) return;

      try {
        const { data } = await supabase.auth.getSession();
        const expiresAt = data?.session?.expires_at;
        if (!expiresAt) return;
        const nowSec = Math.floor(Date.now() / 1000);
        if (expiresAt - nowSec <= SESSION_REFRESH_THRESHOLD_SEC) {
          await supabase.auth.refreshSession().catch(() => {});
        }
      } catch {
        // Ignore transient network errors during background keep-alive
      }
    };

    keepSessionAlive();
    const timer = window.setInterval(keepSessionAlive, SESSION_KEEPALIVE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [userId, idleTimeoutMs, getLatestActivity]);

  if (!userId || secondsLeft === null) return null;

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
        onClick={() => recordActivity(true)}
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
