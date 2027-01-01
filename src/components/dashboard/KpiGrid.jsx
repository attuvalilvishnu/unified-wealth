'use client';

import { statementGrowthOf } from '@/lib/portfolio/planAccounts';
import { useState } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { Modal } from '@/components/common/Modal';
import { DividendsHeading } from '@/components/dividends/DividendsHeading';
import { usePreferences } from '@/components/layout/PreferencesContext';
import {
  buildDividendAnalytics,
  dividendsForPeriod,
  EXPECTED_PERIOD,
  formatPayoutCount,
} from '@/lib/portfolio/dividends';
import {
  formatCurrency,
  formatPercent,
  formatShortDate,
  formatSignedCurrency,
  formatSymbol,
  HIDDEN_AMOUNT,
  cashSplitText,
  inView,
} from '@/utils/format';
import { KpiQuickLook } from './KpiQuickLook';
import styles from './KpiGrid.module.css';

export const RETURN_UNAVAILABLE_REASONS = {
  'unmarked-transfer': 'Mark the transfer between your accounts to see this',
  'missing-deposits': 'Some older deposits are missing',
  'no-history': 'Transaction history unavailable',
};

function StatText({ stat, money }) {
  return (
    <>
      <span className={styles.primaryValue}>
        {stat.value === null || stat.value === undefined ? 'Unavailable' : money(stat.value)}
      </span>
      <span className={styles.detail}>{stat.detail}</span>
      {stat.note && <span className={styles.note}>{stat.note}</span>}
    </>
  );
}

/** One row: investments with their total return, dividends and cash. */
export function KpiGrid({
  summary,
  dividends,
  accountsWithCash = 0,
  investmentReturn,
  // Which figures to show, from the Dashboard layout.
  show = ['investments', 'dividends', 'cash'],
}) {
  const { hideBalances, brokerageLabel } = usePreferences();
  // Opens on next year's expected dividends; all time or a year is a pick away
  const [dividendPeriod, setDividendPeriod] = useState(EXPECTED_PERIOD);
  // The figure opened in a quick look (a drawer), if any
  const [lookAt, setLookAt] = useState(null);
  const { totals, displayCurrency, holdings = [] } = summary;
  const money = (value, currency = displayCurrency) =>
    hideBalances ? HIDDEN_AMOUNT : formatCurrency(value, currency);

  const periodDividends = dividendsForPeriod(dividends, dividendPeriod);

  const total = totals.totalPortfolioDisplay;
  // Same rule as the net worth figure: no total without an exchange rate.
  const investments =
    total === null || total === undefined
      ? null
      : Math.max(0, total - (totals.totalCashDisplay ?? 0));
  const holdingsCount = new Set(
    holdings.map((h) => formatSymbol(h.ticker)).filter((s) => s && s !== '—')
  ).size;

  const { estimate, status, since, mayMissOlderDeposits, leftOut = [] } = investmentReturn;
  // The gain the statements of accounts added by hand show (estimated), not in the return
  const handAddedGain = statementGrowthOf(holdings).reduce((sum, item) => sum + item.growth, 0);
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
          }${
            leftOut.length > 0
              ? ` · ${leftOut.map((name) => brokerageLabel(name)).join(', ')} left out (added by hand)${
                  handAddedGain
                    ? `: about ${(() => {
                        // The statements are in CAD; with the page in USD, in US dollars
                        const v = inView(handAddedGain, 'CAD', displayCurrency, summary.fxRate?.rate);
                        return formatSignedCurrency(v.amount, v.currency);
                      })()} gain, from its statements`
                    : ': its value is money put in'
                }`
              : ''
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
      value: periodDividends.total,
      heading: (
        <DividendsHeading
          analytics={dividends}
          period={dividendPeriod}
          onChange={setDividendPeriod}
          linked
          titleOnly
        />
      ),
      detail:
        dividendPeriod === 'ALL' ? (
          <>
            <span className={styles.pos}>{money(dividends.totals.expectedNextYear)}</span> expected
            in {dividends.nextYear}
          </>
        ) : dividendPeriod === EXPECTED_PERIOD ? (
          'Estimate from the last 12 months'
        ) : (
          formatPayoutCount(periodDividends.payouts.length)
        ),
      note:
        dividendPeriod === 'ALL' || dividendPeriod === EXPECTED_PERIOD
          ? `About ${money(dividends.totals.expectedNextYear / 12)} a month`
          : null,
    },
    {
      id: 'cash',
      label: 'Cash',
      href: '/accounts/cash',
      value: totals.totalCashDisplay,
      detail: cashSplitText({
        cadNative: totals.cashCadNative,
        usdNative: totals.cashUsdNative,
        displayCurrency,
        usdToCad: summary.fxRate?.rate,
        money,
      }),
      note: `${accountsWithCash} ${accountsWithCash === 1 ? 'account' : 'accounts'} with cash`,
    },
  ];

  // In the order picked for the card.
  const shown = show.map((id) => stats.find((stat) => stat.id === id)).filter(Boolean);
  const looking = stats.find((stat) => stat.id === lookAt) || null;
  const periodLabel =
    dividendPeriod === 'ALL'
      ? 'All time'
      : dividendPeriod === EXPECTED_PERIOD
        ? `${dividends.nextYear} expected`
        : `In ${dividendPeriod}`;
  return (
    <section
      className={styles.kpiGrid}
      aria-label="Portfolio metrics"
      style={{ '--kpi-columns': shown.length }}
    >
      {shown.map((stat) => (
        <div key={stat.id} className={styles.stat}>
          {/* The whole card opens a quick look; its title (and the period) sit above, as links */}
          <button
            type="button"
            className={styles.peek}
            onClick={() => setLookAt(stat.id)}
            aria-label={`Quick look: ${stat.label || 'Dividends'}`}
          />
          <div className={`${styles.statLink} tabular-nums`}>
            {stat.heading || (
              <Link href={stat.href} className={styles.label}>
                {stat.label}
                <ChevronRight size={15} aria-hidden="true" />
              </Link>
            )}
            <StatText stat={stat} money={money} />
          </div>
          {stat.action && (
            <Link href={stat.action.href} className={styles.action}>
              {stat.action.label}
            </Link>
          )}
        </div>
      ))}
      <Modal
        open={Boolean(looking)}
        onClose={() => setLookAt(null)}
        title={looking ? looking.label || 'Dividends' : ''}
        drawer
      >
        {looking && (
          <KpiQuickLook
            kind={looking.id}
            summary={summary}
            dividends={dividends}
            periodDividends={periodDividends}
            period={dividendPeriod}
            periodLabel={periodLabel}
            value={looking.value}
            detail={looking.detail}
            note={looking.note}
            money={money}
          />
        )}
      </Modal>
    </section>
  );
}
