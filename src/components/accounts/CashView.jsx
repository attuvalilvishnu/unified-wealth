'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { AllocationDonutChart } from '@/components/charts/AllocationDonutChart';
import { CurrencySwitch } from '@/components/common/CurrencySwitch';
import { ActivityFeed } from '@/components/common/ActivityFeed';
import { BrokerageTabs } from '@/components/common/BrokerageTabs';
import { useCompactViewport } from '@/lib/hooks/useCompactViewport';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { usePreferences, useBrokerageLabel } from '@/components/layout/PreferencesContext';
import { cleanAccountLabel, getInvestedAccountIds } from '@/lib/portfolio/accountLabel';
import { isCashTransaction } from '@/lib/portfolio/activityFilters';
import { listBrokerages } from '@/lib/portfolio/brokerages';
import { buildPortfolioSummary, convertCurrency } from '@/lib/portfolio/calculator';
import {
  accountInterestRate,
  expectedInterest,
} from '@/lib/portfolio/interest';
import { formatCurrency, formatPercent, HIDDEN_AMOUNT, inView } from '@/utils/format';
import styles from './CashView.module.css';

const RECENT_ACTIVITY_COUNT = 4;
const ACCOUNT_KINDS = [
  { value: 'ALL', label: 'All accounts' },
  { value: 'INVESTMENT', label: 'Investment' },
  { value: 'CASH_ONLY', label: 'Cash only' },
];

/** Adds up rows that share a label, largest first. */
function groupByLabel(rows, labelOf) {
  const totals = new Map();
  for (const row of rows) {
    if (!(row.value > 0)) continue;
    const label = labelOf(row.account);
    totals.set(label, (totals.get(label) || 0) + row.value);
  }
  return Array.from(totals, ([label, value]) => ({ label, value })).sort(
    (a, b) => b.value - a.value
  );
}

/** Uninvested cash across every account. */
export function CashView({ accounts = [], holdings = [], transactions = [], fxRate = null }) {
  const brokerageLabel = useBrokerageLabel();
  const router = useRouter();
  const { displayCurrency, setDisplayCurrency, hideBalances, wealthsimplePlan, wealthsimpleRates } =
    usePreferences();
  const [broker, setBroker] = useState('ALL');
  // Laptops: CAD / USD at the end of the brokerage row, which stays in place
  const currencyInRow = !useCompactViewport(1000);
  const [kind, setKind] = useState('ALL');

  const money = (value, currency = displayCurrency) => {
    if (value === null || value === undefined) return 'Unavailable';
    return hideBalances ? HIDDEN_AMOUNT : formatCurrency(value, currency);
  };

  const cashAccounts = useMemo(
    () => accounts.filter((account) => Number(account.cashBalance || 0) !== 0),
    [accounts]
  );
  // Decided by what an account holds, not its name: a TFSA can be cash only.
  const investedAccountIds = useMemo(() => getInvestedAccountIds(holdings), [holdings]);
  const matchesFilters = useCallback(
    (accountId, brokerageName, wantedKind = kind) =>
      (broker === 'ALL' || brokerageName === broker) &&
      (wantedKind === 'ALL' || investedAccountIds.has(accountId) === (wantedKind === 'INVESTMENT')),
    [broker, kind, investedAccountIds]
  );
  const investedCount = cashAccounts.filter((account) => investedAccountIds.has(account.id)).length;
  const hasBothKinds = investedCount > 0 && investedCount < cashAccounts.length;
  const brokers = listBrokerages(cashAccounts);

  const rows = useMemo(
    () =>
      cashAccounts
        .filter((account) => matchesFilters(account.id, account.brokerageName))
        .map((account) => ({
          account,
          value: convertCurrency(
            Number(account.cashBalance),
            account.currency || 'CAD',
            displayCurrency,
            fxRate?.rate || null
          ),
        }))
        .sort((a, b) => (b.value ?? 0) - (a.value ?? 0)),
    [cashAccounts, matchesFilters, displayCurrency, fxRate]
  );

  const totals = useMemo(
    () =>
      buildPortfolioSummary({
        accounts: rows.map((row) => row.account),
        holdings: [],
        fxRate,
        displayCurrency,
      }).totals,
    [rows, fxRate, displayCurrency]
  );
  const netWorth = useMemo(
    () =>
      buildPortfolioSummary({ accounts, holdings, fxRate, displayCurrency }).totals
        .totalPortfolioDisplay,
    [accounts, holdings, fxRate, displayCurrency]
  );

  // Cash waiting in an investment account earns next to nothing, so only cash accounts count.
  const rates = useMemo(() => {
    const byAccount = new Map();
    for (const account of cashAccounts) {
      if (investedAccountIds.has(account.id)) continue;
      const { rate } = accountInterestRate({
        account,
        transactions: transactions.filter((tx) => tx.accountId === account.id),
        plan: wealthsimplePlan,
        plans: wealthsimpleRates.plans,
      });
      if (rate !== null) byAccount.set(account.id, rate);
    }
    return byAccount;
  }, [cashAccounts, investedAccountIds, transactions, wealthsimplePlan, wealthsimpleRates]);
  const ratedRows = rows.filter(({ account }) => rates.has(account.id));
  const yearlyInterest = ratedRows.some((row) => row.value === null)
    ? null
    : ratedRows.reduce(
        (sum, { account, value }) => sum + expectedInterest(value, rates.get(account.id)).yearly,
        0
      );

  const total = totals.totalCashDisplay;
  const share = netWorth > 0 && total !== null ? (total / netWorth) * 100 : null;
  const countIn = (currency) =>
    rows.filter(({ account }) => (account.currency === 'USD' ? 'USD' : 'CAD') === currency).length;
  const accountCount = (count) => `${count} ${count === 1 ? 'account' : 'accounts'}`;

  const stats = [
    {
      label: 'Canadian dollars',
      // Cash held in CAD, in US dollars with the page in USD
      value: (({ amount, currency }) => money(amount, currency))(
        inView(totals.cashCadNative, 'CAD', displayCurrency, fxRate?.rate)
      ),
      detail: accountCount(countIn('CAD')),
    },
    {
      label: 'US dollars',
      value: money(totals.cashUsdNative, 'USD'),
      detail: accountCount(countIn('USD')),
    },
    {
      label: 'Share of net worth',
      value: share === null ? 'Unavailable' : formatPercent(share, { decimals: 1 }),
      detail: `of ${money(netWorth)}`,
    },
  ];
  if (ratedRows.length > 0) {
    stats.push({
      label: 'Expected interest',
      value: money(yearlyInterest),
      detail: 'a year on cash accounts',
    });
  }

  const recentActivity = useMemo(
    () =>
      transactions
        .filter((tx) => isCashTransaction(tx) && matchesFilters(tx.accountId, tx.brokerageName))
        .sort((a, b) =>
          String(b.transactionDate || '').localeCompare(String(a.transactionDate || ''))
        )
        .slice(0, RECENT_ACTIVITY_COUNT),
    [transactions, matchesFilters]
  );
  const activityHref = `/transactions?activity=cash${
    broker === 'ALL' ? '' : `&brokerage=${encodeURIComponent(broker)}`
  }`;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <button
          type="button"
          className={styles.backButton}
          aria-label="Go back"
          onClick={() => {
            if (window.history.length > 1) router.back();
            else router.push('/accounts');
          }}
        >
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
        <h1 className={styles.title}>Cash</h1>
      </header>

      <BrokerageTabs
        brokerages={brokers}
        value={broker}
        onChange={setBroker}
        end={currencyInRow ? <CurrencySwitch value={displayCurrency} onChange={setDisplayCurrency} /> : null}
      />

      {hasBothKinds && (
        <div className={styles.kinds} role="group" aria-label="Filter cash by account kind">
          {ACCOUNT_KINDS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={kind === value}
              className={`${styles.pill} ${kind === value ? styles.pillActive : ''}`}
              onClick={() => setKind(value)}
            >
              {label} (
              {
                cashAccounts.filter((account) =>
                  matchesFilters(account.id, account.brokerageName, value)
                ).length
              }
              )
            </button>
          ))}
        </div>
      )}

      <section className={styles.hero} aria-label="Cash summary">
        <span className={styles.heroLabel}>Cash balance</span>
        <div className={styles.heroRow}>
          <div className={styles.heroAmountRow}>
            <span className={`${styles.heroAmount} tabular-nums`}>{money(total)}</span>
            <span className={styles.heroCurrency}>{displayCurrency}</span>
          </div>
          {!currencyInRow && <CurrencySwitch value={displayCurrency} onChange={setDisplayCurrency} />}
        </div>
        <p className={styles.heroMeta}>Not invested, across {accountCount(rows.length)}</p>
      </section>

      <section
        className={styles.stats}
        style={{ '--stat-count': stats.length }}
        aria-label="Cash details"
      >
        {stats.map((stat) => (
          <div key={stat.label} className={`${styles.stat} tabular-nums`}>
            <span className={styles.statLabel}>{stat.label}</span>
            <span className={styles.statValue}>{stat.value}</span>
            <span className={styles.statDetail}>{stat.detail}</span>
          </div>
        ))}
      </section>

      <section className={styles.accounts} aria-labelledby="cash-accounts-title">
        <h2 id="cash-accounts-title" className={styles.sectionTitle}>
          Cash by account
        </h2>
        {rows.length === 0 ? (
          <EmptyState
            title="No cash balances"
            description={
              cashAccounts.length > 0
                ? 'No accounts with cash match these filters.'
                : 'None of your connected accounts currently hold uninvested cash.'
            }
          />
        ) : (
          <div className={styles.accountGrid}>
            {rows.map(({ account, value }) => {
              const currency = account.currency || 'CAD';
              return (
                <Link
                  key={account.id}
                  href={`/accounts/${encodeURIComponent(account.id)}`}
                  className={styles.accountCard}
                >
                  <span className={styles.accountText}>
                    <span className={styles.accountName}>{cleanAccountLabel(account)}</span>
                    <span className={styles.accountSub}>
                      {brokerageLabel(account.brokerageName)}
                      {rates.has(account.id) && ` · ${rates.get(account.id)}% interest`}
                    </span>
                  </span>
                  <span className={`${styles.accountAmounts} tabular-nums`}>
                    <span className={styles.accountValue}>{money(value)}</span>
                    {currency !== displayCurrency && (
                      <span className={styles.accountSub}>
                        {money(account.cashBalance, currency)} {currency}
                      </span>
                    )}
                  </span>
                  <ChevronRight size={16} className={styles.chevron} aria-hidden="true" />
                </Link>
              );
            })}
          </div>
        )}
      </section>

      <div className={rows.length > 0 ? styles.columns : undefined}>
        {rows.length > 0 && (
          <div className={styles.allocation}>
            <AllocationDonutChart
              byAssetClass={groupByLabel(
                rows,
                (account) => `${cleanAccountLabel(account)} (${brokerageLabel(account.brokerageName)})`
              )}
              byBrokerage={groupByLabel(rows, (account) => brokerageLabel(account.brokerageName))}
              byCurrency={groupByLabel(rows, (account) => account.currency || 'CAD')}
              currency={displayCurrency}
              assetLabel="By Account"
            />
          </div>
        )}

        <Card
          title={
            <Link href={activityHref} className={styles.cardTitle}>
              Recent cash activity
              <ChevronRight size={16} aria-hidden="true" />
            </Link>
          }
        >
          {recentActivity.length === 0 ? (
            <EmptyState
              title="No recent activity"
              description="Deposits, withdrawals, transfers and dividends will show here."
            />
          ) : (
            <ActivityFeed
              fxRate={fxRate}
              transactions={recentActivity}
              accounts={accounts}
              hideBalances={hideBalances}
            />
          )}
        </Card>
      </div>
    </div>
  );
}
