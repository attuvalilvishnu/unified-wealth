'use client';

import { useMemo, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePreferences } from '@/components/layout/PreferencesContext';
import {
  buildContributionRoom,
  getRoomOverridesServerSnapshot,
  getRoomOverridesSnapshot,
  getRoomStatus,
  subscribeRoomOverrides,
} from '@/lib/portfolio/contributionLimits';
import {
  buildRegisteredContributions,
  getExcludedTransferIdsServerSnapshot,
  getExcludedTransferIdsSnapshot,
  normalizeRegisteredType,
  subscribeExcludedTransferIds,
} from '@/lib/portfolio/contributions';
import { formatCurrency, HIDDEN_AMOUNT } from '@/utils/format';
import styles from './RoomLeft.module.css';

const TYPES = ['RRSP', 'TFSA', 'FHSA'];

const ADVICE = {
  over: 'Over your limit',
  full: 'Full. Do not add more.',
  low: 'Almost full',
};

/** How much can still be contributed this year, for each registered account type the user has. */
export function RoomLeft({ room = [], accounts = [], onAddDocument }) {
  const { displayCurrency, hideBalances } = usePreferences();
  const owned = new Set(accounts.map((a) => normalizeRegisteredType(a.accountType)));
  const items = TYPES.filter((type) => owned.has(type))
    .map((type) => room.find((r) => r.accountType === type))
    .filter(Boolean);
  if (items.length === 0) return null;

  const money = (value) => (hideBalances ? HIDDEN_AMOUNT : formatCurrency(value, displayCurrency));

  return (
    <section className={styles.strip} aria-label="Contribution room left">
      {items.map((item) => {
        const status = getRoomStatus(item);
        return (
          <Link
            key={item.accountType}
            href={status === 'unknown' ? '/accounts?action=cra' : `/accounts/${item.accountType}`}
            onClick={
              status === 'unknown' && onAddDocument
                ? (event) => {
                    event.preventDefault();
                    onAddDocument();
                  }
                : undefined
            }
            className={styles.item}
            data-status={status}
            title={item.note}
          >
            <span className={styles.label}>
              {item.accountType} room left · {item.year}
              {item.isEstimate && <span className={styles.estimate}>Estimate</span>}
            </span>
            {status === 'unknown' ? (
              <strong className={styles.add}>Add CRA document</strong>
            ) : (
              <strong className={`${styles.amount} tabular-nums`}>
                {status === 'over' ? `${money(item.overContributed)} over` : money(item.remaining)}
              </strong>
            )}
            {ADVICE[status] && (
              <span className={styles.advice}>
                {status === 'over' && item.isEstimate
                  ? 'Check your room with the CRA'
                  : ADVICE[status]}
              </span>
            )}
          </Link>
        );
      })}
    </section>
  );
}

/** The same, for pages that don't already work out the contributions themselves. */
export function PortfolioRoomLeft({ accounts, transactions, contributionEntries, fxRate }) {
  const { displayCurrency } = usePreferences();
  const overrides = useSyncExternalStore(
    subscribeRoomOverrides,
    getRoomOverridesSnapshot,
    getRoomOverridesServerSnapshot
  );
  const excludedTransactionIds = useSyncExternalStore(
    subscribeExcludedTransferIds,
    getExcludedTransferIdsSnapshot,
    getExcludedTransferIdsServerSnapshot
  );
  const room = useMemo(
    () =>
      buildContributionRoom({
        contributions: buildRegisteredContributions({
          accounts,
          transactions,
          manualEntries: contributionEntries,
          fxRate,
          targetCurrency: displayCurrency,
          excludedTransactionIds,
        }),
        overrides,
        fxRate,
        targetCurrency: displayCurrency,
      }),
    [accounts, transactions, contributionEntries, fxRate, displayCurrency, excludedTransactionIds, overrides]
  );
  return <RoomLeft room={room} accounts={accounts} />;
}
