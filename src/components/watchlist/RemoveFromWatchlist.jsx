'use client';

import { Trash2 } from 'lucide-react';
import { formatSymbol } from '@/utils/format';
import { useRemoveWatched } from './useRemoveWatched';
import styles from './WatchButton.module.css';

/** The button on the Watchlist that takes an investment off it. */
export function RemoveFromWatchlist({ symbol, onError }) {
  const { start, busy, dialog } = useRemoveWatched(symbol, onError);
  return (
    <>
      <button
        type="button"
        className={styles.star}
        aria-label={`Remove ${formatSymbol(symbol)} from your watchlist`}
        title="Remove"
        disabled={busy}
        onClick={start}
      >
        <Trash2 size={15} aria-hidden="true" />
      </button>
      {dialog}
    </>
  );
}
