'use client';

import Link from 'next/link';
import { statementDate } from '@/lib/portfolio/planAccounts';
import { formatCurrency, formatInView } from '@/utils/format';
import { useState } from 'react';
import { Badge } from '@/components/common/Badge';
import { RelativeTime } from '@/components/common/RelativeTime';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { useRefreshPages } from '@/lib/hooks/useRefreshPages';
import { isWaitingForAccounts, WAITING_FOR_ACCOUNTS_NOTE } from '@/lib/portfolio/brokerages';
import { BrokerageNameField } from './BrokerageNameField';
import styles from './BrokerageConnectionRow.module.css';

const PROVIDERS = {
  snaptrade: 'SnapTrade',
  statements: 'From statements',
  manual: 'Added by hand',
  receipts: 'From tax receipts',
};

const IMPORTED_BADGES = { manual: 'Manual', receipts: 'Receipts' };

/**
 * One linked brokerage in Settings: its name, how it syncs, the name it is shown as, and
 * whether it is hidden from every other page.
 */
export function BrokerageConnectionRow({ connection, fxRate = null }) {
  const { displayCurrency, brokerageLabel, hiddenBrokerages, setHiddenBrokerages } = usePreferences();
  const refreshPages = useRefreshPages();
  const [hideState, setHideState] = useState('idle');
  const name = connection.brokerageName;
  const shown = brokerageLabel(name);
  const connected = connection.connectionStatus === 'connected';
  // From statements or added by hand: nothing to sync
  const imported = connection.connectionStatus === 'imported';
  const isHidden = hiddenBrokerages.includes(name);
  const toggleHidden = async () => {
    setHideState('saving');
    try {
      await setHiddenBrokerages(
        isHidden ? hiddenBrokerages.filter((n) => n !== name) : [...hiddenBrokerages, name],
      );
      setHideState('idle');
      // Every page loaded ahead shows it as it is now
      refreshPages();
    } catch {
      setHideState('failed');
    }
  };

  return (
    <div className={styles.row}>
      <div className={styles.head}>
        <div className={styles.titles}>
          <div className={styles.nameLine}>
            <strong className={styles.name}>{shown}</strong>
            {shown !== name && <span className={styles.original}>{name}</span>}
          </div>
          <div className={styles.meta}>
            {isWaitingForAccounts(connection) ? (
              WAITING_FOR_ACCOUNTS_NOTE
            ) : (
              <>
                {PROVIDERS[connection.provider] || connection.provider} ·{' '}
                {connection.provider === 'snaptrade' ? 'Synced' : 'Updated'}{' '}
                <RelativeTime date={connection.lastSyncedAt} />
              </>
            )}
          </div>
        </div>
        <span className={styles.badges}>
          {isHidden && <Badge tone="amber">Hidden</Badge>}
          {imported ? (
            <Badge tone="neutral">{IMPORTED_BADGES[connection.provider] || 'Statements'}</Badge>
          ) : (
            <Badge tone={connected ? 'emerald' : 'neutral'} dot>
              {connected ? 'Connected' : connection.connectionStatus}
            </Badge>
          )}
        </span>
      </div>
      {connection.planStatements?.length > 0 && (
        <ul
          className={styles.statements}
          aria-label={`${shown} accounts and their latest statements`}
        >
          {connection.planStatements.map((item) => (
            <li key={item.accountId}>
              <Link href={`/accounts/${encodeURIComponent(item.accountId)}`}>{item.name}</Link>
              <span className="tabular-nums">
                {formatInView(item.value, 'CAD', displayCurrency, fxRate?.rate)} ·{' '}
                {item.asOf
                  ? `latest statement of ${statementDate(item.asOf)}`
                  : 'balance added by hand'}
                {item.expected?.length > 0
                  ? ` · ${statementDate(item.expected.at(-1))} statement still to come`
                  : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
      <BrokerageNameField name={name} />
      <label className={styles.hide}>
        <input
          type="checkbox"
          checked={isHidden}
          disabled={hideState === 'saving'}
          onChange={toggleHidden}
        />
        <span>
          Hide from all pages
          <small className={styles.hideNote}>
            {hideState === 'failed'
              ? 'Could not save. Try again.'
              : isHidden
                ? 'Its accounts, holdings and trades are left out everywhere; it still syncs or imports.'
                : 'Leaves its accounts, holdings and trades out of every page; it still syncs or imports.'}
          </small>
        </span>
      </label>
    </div>
  );
}
