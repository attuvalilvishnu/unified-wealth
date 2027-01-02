'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { Fingerprint, LogOut } from 'lucide-react';
import { Button } from '@/components/common/Button';
import {
  disableBiometricLock,
  isBiometricEnabled,
  isBiometricSupported,
  registerBiometricLock,
  takeFreshSignIn,
  verifyBiometricLock,
  wasRecentlyUnlocked,
} from '@/lib/auth/biometric';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { usePageScrollLock } from '@/lib/hooks/usePageScrollLock';
import { BIOMETRIC_LOCK_EVENT, clearStoredActivity } from './IdleLogoutGuard';

const PROMPT_KEY = 'uw_prompt_biometric';
const DISMISSED_KEY = 'uw_biometric_prompt_dismissed';

// Whether the page opened locked, read once in the browser. The server cannot know, so the page
// first renders as the server did and locks right after, without a mismatch.
let lockedAtStart = null;
const readLockedAtStart = () => {
  // Just signed in with a password or Google: that is enough, no Touch ID on top of it
  if (lockedAtStart === null) {
    lockedAtStart = isBiometricEnabled() && !takeFreshSignIn() && !wasRecentlyUnlocked();
  }
  return lockedAtStart;
};
const noSubscribe = () => () => {};

export function BiometricLockGuard() {
  const { user } = usePreferences();
  const startsLocked = useSyncExternalStore(noSubscribe, readLockedAtStart, () => false);
  // Null until it locks or unlocks after the start.
  const [lockedNow, setLockedNow] = useState(null);
  const locked = lockedNow ?? startsLocked;
  const setLocked = (value) => {
    if (!value) lockedAtStart = false;
    setLockedNow(value);
  };
  const [showOptIn, setShowOptIn] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState('');
  // Touch ID / Face ID did not work here (cancelled, or the passkey is gone from the device)
  const [failed, setFailed] = useState(false);
  // The lock screen and the Touch ID offer cover the page: it stays still under them
  usePageScrollLock(locked || showOptIn);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const shouldPrompt =
      window.sessionStorage.getItem(PROMPT_KEY) === '1' &&
      !isBiometricEnabled() &&
      window.localStorage.getItem(DISMISSED_KEY) !== 'true';
    if (!shouldPrompt) return undefined;

    let cancelled = false;
    isBiometricSupported().then((supported) => {
      if (!cancelled && supported) {
        setShowOptIn(true);
      } else if (!cancelled) {
        window.sessionStorage.removeItem(PROMPT_KEY);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    let hiddenAt = 0;
    const onVisibility = () => {
      if (!isBiometricEnabled()) return;
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
      } else if (document.visibilityState === 'visible') {
        // Re-lock if backgrounded for > 2 minutes
        if (hiddenAt > 0 && Date.now() - hiddenAt > 2 * 60 * 1000) {
          setLocked(true);
        }
        hiddenAt = 0;
      }
    };

    // Idle for too long: lock (the idle guard sends this instead of signing out)
    const onIdleLock = () => {
      if (isBiometricEnabled()) setLocked(true);
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener(BIOMETRIC_LOCK_EVENT, onIdleLock);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener(BIOMETRIC_LOCK_EVENT, onIdleLock);
    };
  }, []);

  const handleUnlock = async () => {
    setError('');
    setVerifying(true);
    try {
      await verifyBiometricLock();
      setLocked(false);
    } catch {
      setFailed(true);
      setError(
        'Touch ID / Face ID did not unlock. If this phone has no passkey for UnifiedWealth any more, sign in with your password or Google instead.',
      );
    } finally {
      setVerifying(false);
    }
  };

  const handleLogout = async () => {
    clearStoredActivity();
    // Signing in another way after it failed: the password or Google is used instead, and
    // Touch ID / Face ID is set up again afresh after, not asked for on top of it
    if (failed) disableBiometricLock();
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      window.location.href = '/login';
    }
  };

  const handleEnableFromPrompt = async () => {
    setError('');
    setVerifying(true);
    try {
      await registerBiometricLock(user?.email || user?.displayName || 'UnifiedWealth');
      window.sessionStorage.removeItem(PROMPT_KEY);
      setShowOptIn(false);
    } catch (err) {
      setError(err?.message || 'Could not enable Touch ID.');
    } finally {
      setVerifying(false);
    }
  };

  const handleDismissPrompt = (dontAskAgain = false) => {
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(PROMPT_KEY);
      if (dontAskAgain) {
        window.localStorage.setItem(DISMISSED_KEY, 'true');
      }
    }
    setShowOptIn(false);
  };

  if (!locked && showOptIn) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Enable Touch ID"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 9998,
          backgroundColor: 'rgba(10, 13, 18, 0.72)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
        }}
      >
        <div
          style={{
            width: '100%',
            maxWidth: '340px',
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-default)',
            borderRadius: '18px',
            padding: '24px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            textAlign: 'center',
            gap: '12px',
            boxShadow: 'var(--shadow-popover)',
          }}
        >
          <div
            style={{
              width: '48px',
              height: '48px',
              borderRadius: '50%',
              backgroundColor: 'rgba(16, 185, 129, 0.12)',
              border: '1px solid rgba(16, 185, 129, 0.35)',
              color: 'var(--accent-emerald-bright)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Fingerprint size={24} />
          </div>
          <h2 style={{ margin: 0, fontSize: '17px', fontWeight: 600, color: 'var(--text-primary)' }}>
            Enable Touch ID / Face ID?
          </h2>
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-secondary)' }}>
            Quickly unlock UnifiedWealth on this device without re-entering your password.
          </p>
          {error && (
            <p style={{ margin: 0, fontSize: '12px', color: 'var(--accent-red)' }}>{error}</p>
          )}
          <Button
            variant="primary"
            onClick={handleEnableFromPrompt}
            disabled={verifying}
            style={{ width: '100%', justifyContent: 'center' }}
          >
            <Fingerprint size={16} />
            <span>{verifying ? 'Prompting…' : 'Enable Touch ID / Face ID'}</span>
          </Button>
          <div style={{ display: 'flex', gap: '16px', marginTop: '2px' }}>
            <button
              type="button"
              onClick={() => handleDismissPrompt(false)}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--text-secondary)',
                fontSize: '12px',
                cursor: 'pointer',
              }}
            >
              Not now
            </button>
            <button
              type="button"
              onClick={() => handleDismissPrompt(true)}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--text-muted)',
                fontSize: '12px',
                cursor: 'pointer',
              }}
            >
              Don&apos;t ask again
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!locked) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Biometric lock screen"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        backgroundColor: 'rgba(10, 13, 18, 0.96)',
        backdropFilter: 'blur(18px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '340px',
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-default)',
          borderRadius: '18px',
          padding: '28px 24px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          gap: '14px',
          boxShadow: 'var(--shadow-popover)',
        }}
      >
        <div
          style={{
            width: '54px',
            height: '54px',
            borderRadius: '50%',
            backgroundColor: 'rgba(16, 185, 129, 0.12)',
            border: '1px solid rgba(16, 185, 129, 0.35)',
            color: 'var(--accent-emerald-bright)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Fingerprint size={26} />
        </div>

        <div>
          <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 600, color: 'var(--text-primary)' }}>
            UnifiedWealth is locked
          </h2>
          <p style={{ margin: '6px 0 0', fontSize: '13px', color: 'var(--text-secondary)' }}>
            Use Touch ID or Face ID to view your portfolio.
          </p>
        </div>

        {error && (
          <p style={{ margin: 0, fontSize: '12px', color: 'var(--accent-red)' }}>{error}</p>
        )}

        <Button
          variant="primary"
          onClick={handleUnlock}
          disabled={verifying}
          style={{ width: '100%', justifyContent: 'center' }}
        >
          <Fingerprint size={16} />
          <span>{verifying ? 'Verifying…' : 'Unlock with Touch ID / Face ID'}</span>
        </Button>

        <button
          type="button"
          onClick={handleLogout}
          style={{
            background: 'none',
            border: 'none',
            color: 'var(--text-muted)',
            fontSize: '12px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            cursor: 'pointer',
            marginTop: '4px',
          }}
        >
          <LogOut size={12} />
          <span>{failed ? 'Sign in with password or Google' : 'Sign out instead'}</span>
        </button>
      </div>
    </div>
  );
}
