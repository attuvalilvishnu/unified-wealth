'use client';

import { useState } from 'react';
import { Button } from '@/components/common/Button';
import { Modal } from '@/components/common/Modal';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { formatSymbol } from '@/utils/format';
import styles from './WatchButton.module.css';

/**
 * Takes an investment off the Watchlist with its price alerts. `start` asks first in `dialog` when
 * there are any.
 */
export function useRemoveWatched(symbol, onError) {
  const { setWatched, priceAlerts } = usePreferences();
  const [isAsking, setIsAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const count = priceAlerts.filter((alert) => alert.symbol === symbol).length;

  const remove = async () => {
    onError('');
    setBusy(true);
    try {
      await setWatched(symbol, false);
    } catch (err) {
      onError(err?.message || 'Could not save your watchlist.');
    } finally {
      setIsAsking(false);
      setBusy(false);
    }
  };

  const dialog = (
    <Modal open={isAsking} onClose={() => setIsAsking(false)} title={`Remove ${formatSymbol(symbol)}?`}>
      <p className={styles.question}>
        This also removes its {count === 1 ? 'price alert' : `${count} price alerts`}.
      </p>
      <div className={styles.answers}>
        <Button onClick={() => setIsAsking(false)} disabled={busy}>
          Cancel
        </Button>
        <Button variant="primary" onClick={remove} disabled={busy}>
          {busy ? 'Removing…' : 'Remove'}
        </Button>
      </div>
    </Modal>
  );
  return { start: () => (count > 0 ? setIsAsking(true) : remove()), busy, dialog };
}
