'use client';

import { useState } from 'react';
import { BellOff } from 'lucide-react';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { formatSymbol } from '@/utils/format';
import styles from './WatchButton.module.css';

/** Removes every price alert of one investment, which stays on the Watchlist. */
export function RemoveAlertsButton({ symbol, onError }) {
  const { priceAlerts, removePriceAlerts } = usePreferences();
  const [busy, setBusy] = useState(false);
  const hasAlerts = priceAlerts.some((alert) => alert.symbol === symbol);
  // Keeps its place, so that the prices of all rows line up.
  if (!hasAlerts) return <span className={styles.noAlerts} />;

  const remove = async () => {
    onError('');
    setBusy(true);
    try {
      await removePriceAlerts({ symbol });
    } catch (err) {
      onError(err?.message || 'Could not remove the price alerts.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      className={styles.star}
      aria-label={`Remove ${formatSymbol(symbol)} alerts`}
      title="Remove alerts"
      disabled={busy}
      onClick={remove}
    >
      <BellOff size={15} aria-hidden="true" />
    </button>
  );
}
