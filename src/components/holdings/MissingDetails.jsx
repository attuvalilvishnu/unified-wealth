'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/common/Button';
import styles from './HoldingDetailClient.module.css';

/**
 * What the page misses, and a button to ask for it. A fund with a gap is added to the fund
 * details list by itself and tried at once with its company's reader; when that fills it, the
 * page reloads its details (`onFilled`). Asking also tells the admin when it can't be filled.
 */
export function MissingDetails({ symbol, missing, enabled, issuer = null, onFilled = null }) {
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const reported = useRef('');
  const key = `${symbol}:${missing.join()}`;

  useEffect(() => {
    if (!enabled || !symbol || missing.length === 0 || reported.current === key) return;
    reported.current = key;
    fetch('/api/fund-details', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol, issuer }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.asked) setAsked(true);
        if (data?.status === 'ok') onFilled?.();
      })
      .catch(() => {});
  }, [enabled, symbol, missing, key, issuer, onFilled]);

  if (missing.length === 0) return null;

  const ask = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/fund-details', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol, issuer, asked: true }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not ask. Try again.');
      setAsked(true);
      if (body.status === 'ok') onFilled?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.missingDetails}>
      <p>
        Missing: {missing.join(', ').toLowerCase()}.{' '}
        {asked ? "Asked. You'll get a notice when they're in." : 'Yahoo Finance does not have them.'}
      </p>
      {enabled && !asked && (
        <Button variant="secondary" size="sm" disabled={busy} onClick={ask}>
          Ask for these details
        </Button>
      )}
      {error && (
        <p className={styles.missingError} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
