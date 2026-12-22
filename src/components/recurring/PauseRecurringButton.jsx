'use client';

import { useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { recurringKey } from '@/lib/portfolio/recurringPurchases';
import styles from './PauseRecurringButton.module.css';

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Marks a recurring buy paused, so no buy and no low-cash warning is expected for it, or runs it
 * again. A new buy of it after the pause shows it running again by itself.
 */
export function PauseRecurringButton({ item }) {
  const { setRecurringStatus } = usePreferences();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const paused = item.pausedByYou;
  const change = async (event) => {
    // Inside a row that opens something else.
    event.preventDefault();
    event.stopPropagation();
    setBusy(true);
    setError('');
    try {
      await setRecurringStatus(recurringKey(item), paused ? null : { status: 'paused', on: today() });
    } catch (err) {
      setError(err?.message || 'Could not save.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      className={`${styles.button} ${paused ? styles.resume : ''}`}
      aria-label={`${paused ? 'Resume' : 'Mark as paused'}: ${item.symbol}`}
      title={error || (paused ? 'Expect this buy again' : 'No buy or low-cash warning until it is bought again')}
      disabled={busy}
      onClick={change}
    >
      {paused ? <Play size={12} aria-hidden="true" /> : <Pause size={12} aria-hidden="true" />}
      {paused ? 'Resume' : 'Pause'}
    </button>
  );
}
