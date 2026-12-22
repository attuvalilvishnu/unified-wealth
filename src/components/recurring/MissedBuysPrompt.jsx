'use client';

import { useMemo, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { getAccountDisplayName } from '@/utils/format';
import { missedRecurringBuys, recurringKey } from '@/lib/portfolio/recurringPurchases';
import styles from './MissedBuysPrompt.module.css';

const SHOWN = 3;
// "Later" lasts until the app is opened again.
const LATER_KEY = 'uw_missed_buys_later';
const readLater = () => {
  try {
    return sessionStorage.getItem(LATER_KEY) === '1';
  } catch {
    return false;
  }
};
const noChanges = () => () => {};
const dayLabel = (day) =>
  new Intl.DateTimeFormat('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`)
  );
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Asks about each recurring buy whose turn passed without a buy: paused, or still running. Nothing
 * changes until it is answered, so a sync that is late does not stop a low-cash warning.
 */
export function MissedBuysPrompt({ transactions = [], accounts = [] }) {
  const { recurringStatus, setRecurringStatus, setRecurringStatuses } = usePreferences();
  const missed = useMemo(
    () => missedRecurringBuys(transactions, { statuses: recurringStatus }),
    [transactions, recurringStatus]
  );
  const savedLater = useSyncExternalStore(noChanges, readLater, () => false);
  const [later, setLater] = useState(false);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  // With several, the ones ticked are still running and the rest are paused, saved together
  const [stillRunning, setStillRunning] = useState(() => new Set());
  if (missed.length === 0 || later || savedLater) return null;

  const toggle = (id) =>
    setStillRunning((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const saveAll = async () => {
    setBusy('all');
    setError('');
    const entries = {};
    for (const item of missed) {
      entries[recurringKey(item)] = stillRunning.has(item.id)
        ? { status: 'running', on: item.missedOn }
        : { status: 'paused', on: today() };
    }
    try {
      await setRecurringStatuses(entries);
    } catch (err) {
      setError(err?.message || 'Could not save your answers.');
    } finally {
      setBusy(null);
    }
  };

  const answer = async (item, entry) => {
    setBusy(item.id);
    setError('');
    try {
      await setRecurringStatus(recurringKey(item), entry);
    } catch (err) {
      setError(err?.message || 'Could not save your answer.');
    } finally {
      setBusy(null);
    }
  };
  const accountName = (item) =>
    getAccountDisplayName(accounts.find((account) => account.id === item.accountId) || item.accountName);

  return (
    <section className={styles.prompt} aria-label="Recurring buys that did not happen">
      <div className={styles.head}>
        <p className={styles.title}>
          {missed.length === 1 ? 'A recurring buy did not happen' : `${missed.length} recurring buys did not happen`}
        </p>
        <button
          type="button"
          className={styles.close}
          aria-label="Ask me later"
          title="Ask me later"
          onClick={() => {
            setLater(true);
            try {
              sessionStorage.setItem(LATER_KEY, '1');
            } catch {
              // Then only until the page is left.
            }
          }}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      {missed.length > 1 ? (
        <>
          <p className={styles.hint}>Tick the ones still running. The rest are marked paused.</p>
          <ul className={styles.checkList}>
            {missed.map((item) => (
              <li key={item.id}>
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    checked={stillRunning.has(item.id)}
                    onChange={() => toggle(item.id)}
                  />
                  <span className={styles.checkText}>
                    <strong>{item.symbol}</strong> · {accountName(item)}
                    <span className={styles.checkWhen}>
                      {item.cadence}, expected {dayLabel(item.missedOn)}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className={styles.footer}>
            <span className={styles.count}>
              {stillRunning.size} running · {missed.length - stillRunning.size} paused
            </span>
            <button
              type="button"
              className={`${styles.button} ${styles.primary}`}
              disabled={busy === 'all'}
              onClick={saveAll}
            >
              {busy === 'all' ? 'Saving…' : 'Save'}
            </button>
          </div>
        </>
      ) : (
        <>
      <ul className={styles.list}>
            {missed.slice(0, SHOWN).map((item) => (
              <li key={item.id} className={styles.item}>
                <p className={styles.text}>
                  Your {item.cadence.toLowerCase()} <strong>{item.symbol}</strong> buy in {accountName(item)}{' '}
                  was expected on {dayLabel(item.missedOn)}. Did you pause it?
                </p>
                <div className={styles.buttons}>
                  <button
                    type="button"
                    className={styles.button}
                    disabled={busy === item.id}
                    onClick={() => answer(item, { status: 'running', on: item.missedOn })}
                  >
                    Still running
                  </button>
                  <button
                    type="button"
                    className={`${styles.button} ${styles.primary}`}
                    disabled={busy === item.id}
                    onClick={() => answer(item, { status: 'paused', on: today() })}
                  >
                    Mark as paused
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {missed.length > SHOWN && (
            <Link href="/transactions?tab=recurring" className={styles.more}>
              And {missed.length - SHOWN} more
            </Link>
          )}
        </>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
