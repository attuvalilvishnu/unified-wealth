'use client';

import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { usePreferences } from '@/components/layout/PreferencesContext';
import {
  formatCurrency,
  formatPercent,
  formatShortDate,
  formatSignedCurrency,
  formatSymbol,
  HIDDEN_AMOUNT,
} from '@/utils/format';
import styles from './KpiGrid.module.css';

export const RETURN_UNAVAILABLE_REASONS = {
  'unmarked-transfer': 'Mark the transfer between your accounts to see this',
  'missing-deposits': 'Some older deposits are missing',
  'no-history': 'Transaction history unavailable',
};

/** One row: investments with their total return, dividends and cash. */
export function KpiGrid({ summary, dividends, accountsWithCash = 0, investmentReturn }) {
  const { hideBalances } = usePreferences();
  const { totals, displayCurrency, holdings = [] } = summary;
  const money = (value, currency = displayCurrency) =>
    hideBalances ? HIDDEN_AMOUNT : formatCurrency(value, currency);

  const total = totals.totalPortfolioDisplay;
  // Same rule as the net worth figure: no total without an exchange rate.
  const investments =
    total === null || total === undefined
      ? null
      : Math.max(0, total - (totals.totalCashDisplay ?? 0));
  const holdingsCount = new Set(
    holdings.map((h) => formatSymbol(h.ticker)).filter((s) => s && s !== '—')
  ).size;

  const { estimate, status, since, mayMissOlderDeposits } = investmentReturn;
  const holdingsLabel = `${holdingsCount} ${holdingsCount === 1 ? 'holding' : 'holdings'}`;
  const needsTransferMark = status === 'unmarked-transfer';

  const stats = [
    {
      id: 'investments',
      label: 'Investments',
      href: '/portfolio',
      value: investments,
      detail: estimate ? (
        <>
          <span className={estimate.totalReturnValue >= 0 ? styles.pos : styles.neg}>
            {hideBalances
              ? HIDDEN_AMOUNT
              : formatSignedCurrency(estimate.totalReturnValue, displayCurrency)}{' '}
            ({formatPercent(estimate.totalReturnPct, { signed: true })})
          </span>{' '}
          total return{since ? ` since ${formatShortDate(since)}` : ''}
        </>
      ) : (
        'Total return unavailable'
      ),
      note: estimate
        ? `${holdingsLabel} · ${
            mayMissOlderDeposits
              ? 'Older deposits may be missing from the return'
              : 'Return includes sales and dividends'
          }`
        : needsTransferMark
          ? null
          : RETURN_UNAVAILABLE_REASONS[status],
      // The transfer can be marked in the transfer review on this tab.
      action: needsTransferMark
        ? { href: '/accounts?tab=history', label: RETURN_UNAVAILABLE_REASONS[status] }
        : null,
    },
    {
      id: 'dividends',
      label: 'Dividends earned',
      href: '/dividends',
      value: dividends.totals.totalEarned,
      detail: (
        <>
          <span className={styles.pos}>{money(dividends.totals.expectedNextYear)}</span> expected in{' '}
          {dividends.nextYear}
        </>
      ),
      note: `About ${money(dividends.totals.expectedNextYearMonthly)} a month`,
    },
    {
      id: 'cash',
      label: 'Cash',
      href: '/accounts/cash',
      value: totals.totalCashDisplay,
      detail: `${money(totals.cashCadNative, 'CAD')} CAD · ${money(totals.cashUsdNative, 'USD')} USD`,
      note: `${accountsWithCash} ${accountsWithCash === 1 ? 'account' : 'accounts'} with cash`,
    },
  ];

  return (
    <section className={styles.kpiGrid} aria-label="Portfolio metrics">
      {stats.map((stat) => (
        <div key={stat.id} className={styles.stat}>
          <Link href={stat.href} className={`${styles.statLink} tabular-nums`}>
            <span className={styles.label}>
              {stat.label}
              <ChevronRight size={15} aria-hidden="true" />
            </span>
            <span className={styles.primaryValue}>
              {stat.value === null || stat.value === undefined ? 'Unavailable' : money(stat.value)}
            </span>
            <span className={styles.detail}>{stat.detail}</span>
            {stat.note && <span className={styles.note}>{stat.note}</span>}
          </Link>
          {stat.action && (
            <Link href={stat.action.href} className={styles.action}>
              {stat.action.label}
            </Link>
          )}
        </div>
      ))}
    </section>
  );
}
