'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Link2, Plus, Star, Upload } from 'lucide-react';
import { useBrokerAccess } from '@/components/brokerage/useBrokerAccess';
import { CsvImportModal } from '@/components/brokerage/CsvImportModal';
import { wantedNamesText } from '@/lib/admin/brokerageChoices';
import { useRefreshPages } from '@/lib/hooks/useRefreshPages';
import styles from './GetStartedCard.module.css';

/**
 * The Dashboard of a member with no portfolio yet: the ways to bring one in. Linking a brokerage
 * is by the admin's OK, so it is asked for here until approved.
 */
export function GetStartedCard({ hasWatchlist = false }) {
  const broker = useBrokerAccess();
  const [importOpen, setImportOpen] = useState(false);
  const refreshPages = useRefreshPages();
  const waitingFor = wantedNamesText(broker.requested);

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
        {broker.approved.length > 0 || broker.anyBrokerage ? (
          <button type="button" className={styles.secondary} onClick={broker.connect} disabled={broker.busy}>
            <Link2 size={16} aria-hidden="true" />
            {broker.busy ? 'Opening…' : 'Connect a brokerage'}
          </button>
        ) : null}
        {broker.canAskMore && (
          <button type="button" className={styles.secondary} onClick={broker.ask} disabled={broker.busy}>
            <Link2 size={16} aria-hidden="true" />
            {broker.requested.length > 0 || broker.approved.length > 0
              ? 'Ask for another brokerage'
              : 'Ask for broker access'}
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
      {broker.requested.length > 0 && (
        <p className={styles.waiting}>
          <Link2 size={16} aria-hidden="true" />
          Waiting for the admin: {waitingFor}.
          <button type="button" className={styles.withdraw} onClick={broker.withdraw} disabled={broker.busy}>
            {broker.requested.length > 1 ? 'Withdraw requests' : 'Withdraw request'}
          </button>
        </p>
      )}
      {broker.declined.length > 0 && (
        <p className={styles.note}>Not approved yet: {wantedNamesText(broker.declined)}. You can ask again.</p>
      )}
      {broker.error && (
        <p className={styles.error} role="alert">
          {broker.error}
        </p>
      )}
      {broker.modals}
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
