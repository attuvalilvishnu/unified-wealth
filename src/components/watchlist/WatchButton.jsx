'use client';

import { useState } from 'react';
import { Star } from 'lucide-react';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { formatSymbol } from '@/utils/format';
import { useRemoveWatched } from './useRemoveWatched';
import styles from './WatchButton.module.css';

/** The star that puts an investment on the Watchlist or takes it off; `plain` without a circle. */
export function WatchButton({ symbol, plain = false }) {
  const { watchlist, setWatched } = usePreferences();
  const [isAdding, setIsAdding] = useState(false);
  const [error, setError] = useState('');
  const isWatched = watchlist.includes(symbol);
  const { start: remove, busy: isRemoving, dialog } = useRemoveWatched(symbol, setError);

  const add = async () => {
    setError('');
    setIsAdding(true);
    try {
      await setWatched(symbol, true);
    } catch (err) {
      setError(err?.message || 'Could not save your watchlist.');
    } finally {
      setIsAdding(false);
    }
  };

  return (
    <span className={styles.wrap}>
      <button
        type="button"
        className={`${styles.star} ${plain ? styles.plain : ''} ${isWatched ? styles.on : ''}`}
        aria-pressed={isWatched}
        aria-label={`${formatSymbol(symbol)} on your watchlist`}
        title={isWatched ? 'Remove from watchlist' : 'Add to watchlist'}
        disabled={isAdding || isRemoving}
        onClick={isWatched ? remove : add}
      >
        <Star size={16} fill={isWatched ? 'currentColor' : 'none'} aria-hidden="true" />
      </button>
      {error && (
        <span className={styles.error} role="alert">
          {error}
        </span>
      )}
      {dialog}
    </span>
  );
}
