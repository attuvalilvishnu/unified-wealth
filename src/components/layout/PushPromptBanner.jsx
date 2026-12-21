'use client';

import { useEffect, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { Button } from '@/components/common/Button';
import {
  getExistingPushSubscription,
  isPushSupported,
  subscribeToPush,
} from '@/lib/push/client';
import styles from './PushPromptBanner.module.css';

const DISMISS_KEY = 'uw_push_prompt_dismissed_v1';

/**
 * One-tap prompt banner shown when the browser supports Web Push
 * and notification permission has not been granted or dismissed yet.
 */
export function PushPromptBanner() {
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.pathname !== '/community') return;
    if (!isPushSupported()) return;
    let active = true;

    async function checkPushState() {
      try {
        const existing = await getExistingPushSubscription();
        if (!active || existing) return;

        // If permission was already granted earlier, sync the subscription silently.
        if (Notification.permission === 'granted') {
          await subscribeToPush().catch(() => {});
          return;
        }

        if (Notification.permission !== 'default') return;
        if (localStorage.getItem(DISMISS_KEY) === '1') return;

        // If the user already enabled push notifications on another device, don't prompt again.
        try {
          const res = await fetch('/api/push/subscribe', { cache: 'no-store' });
          if (res.ok) {
            const data = await res.json();
            if (data?.hasSubscription) {
              localStorage.setItem(DISMISS_KEY, '1');
              return;
            }
          }
        } catch {
          // Non-fatal; fall back to showing prompt
        }

        if (active) setVisible(true);
      } catch {
        // Ignore browser capability errors on unsupported environments
      }
    }

    checkPushState();
    return () => {
      active = false;
    };
  }, []);

  if (!visible) return null;

  const handleEnable = async () => {
    setBusy(true);
    setErrorMsg('');
    try {
      const result = await subscribeToPush();
      if (result.ok) {
        setVisible(false);
        return;
      }
      if (result.permission === 'denied') {
        localStorage.setItem(DISMISS_KEY, '1');
        setVisible(false);
        return;
      }
      setErrorMsg(result.reason || 'Could not enable notifications.');
    } catch (err) {
      setErrorMsg(err?.message || 'Could not enable notifications.');
    } finally {
      setBusy(false);
    }
  };

  const handleDismiss = () => {
    localStorage.setItem(DISMISS_KEY, '1');
    setVisible(false);
  };

  return (
    <div className={styles.banner} role="region" aria-label="Push notification prompt">
      <div className={styles.left}>
        <span className={styles.icon} aria-hidden="true">
          <Bell size={16} />
        </span>
        <span className={styles.text}>
          {errorMsg || 'Enable notifications to receive new message alerts even when the app is closed.'}
        </span>
      </div>
      <div className={styles.actions}>
        <Button size="sm" onClick={handleEnable} disabled={busy}>
          {busy ? 'Enabling...' : 'Enable notifications'}
        </Button>
        <button
          type="button"
          className={styles.dismiss}
          onClick={handleDismiss}
          aria-label="Dismiss notification prompt"
          title="Not now"
        >
          <X size={16} />
        </button>
      </div>
    </div>
  );
}
