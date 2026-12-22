'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Link2, Plus, Star, Upload } from 'lucide-react';
import { CsvImportModal } from '@/components/brokerage/CsvImportModal';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { useRefreshPages } from '@/lib/hooks/useRefreshPages';
import styles from './GetStartedCard.module.css';

/**
 * The Dashboard of a member with no portfolio yet: the ways to bring one in. Linking a brokerage
 * is by the admin's OK, so it is asked for here until approved.
 */
export function GetStartedCard({ hasWatchlist = false }) {
  const { user } = usePreferences();
  const [access, setAccess] = useState(user?.brokerAccess || 'none');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const refreshPages = useRefreshPages();

  const ask = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/broker-access', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not send your request.');
      setAccess(data.access || 'requested');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const withdraw = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/broker-access', { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not take the request back.');
      setAccess(data.access || 'none');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const connect = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/snaptrade/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.redirectURI) throw new Error(data.error || 'Could not open the connection.');
      window.location.assign(data.redirectURI);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <section className={styles.card} aria-label="Get started">
      <h2 className={styles.title}>Get started</h2>
      <p className={styles.lead}>
        Your net worth, holdings, dividends and activity show here once you bring in a portfolio.
      </p>
      <div className={styles.actions}>
        {/* Works now, with no approval: a PDF or CSV statement from the brokerage */}
        <button type="button" className={styles.primary} onClick={() => setImportOpen(true)}>
          <Upload size={16} aria-hidden="true" />
          Import a brokerage statement
        </button>
        {access === 'allowed' ? (
          <button type="button" className={styles.secondary} onClick={connect} disabled={busy}>
            <Link2 size={16} aria-hidden="true" />
            {busy ? 'Opening…' : 'Connect a brokerage'}
          </button>
        ) : access === 'requested' ? (
          <span className={styles.waiting}>
            <Link2 size={16} aria-hidden="true" />
            Broker access asked for. Waiting for the admin.
            <button type="button" className={styles.withdraw} onClick={withdraw} disabled={busy}>
              {busy ? 'Withdrawing…' : 'Withdraw request'}
            </button>
          </span>
        ) : (
          <button type="button" className={styles.secondary} onClick={ask} disabled={busy}>
            <Link2 size={16} aria-hidden="true" />
            {busy ? 'Asking…' : 'Ask for broker access'}
          </button>
        )}
        <Link href="/positions?action=add" className={styles.secondary}>
          <Plus size={16} aria-hidden="true" />
          Add a position
        </Link>
        {!hasWatchlist && (
          <Link href="/watchlist" className={styles.secondary}>
            <Star size={16} aria-hidden="true" />
            Start a watchlist
          </Link>
        )}
      </div>
      {access === 'declined' && <p className={styles.note}>Not approved yet. You can ask again.</p>}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {importOpen && (
        <CsvImportModal
          open
          onClose={() => setImportOpen(false)}
          // The menus and the Dashboard fill in once the portfolio is there
          onImported={() => refreshPages()}
        />
      )}
    </section>
  );
}
