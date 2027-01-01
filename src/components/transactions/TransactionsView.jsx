'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useSwipeTabs } from '@/lib/hooks/useSwipeTabs';
import Link from 'next/link';
import { PositionLink } from '@/components/common/PositionLink';
import { ArrowLeftRight, ArrowUpDown, ReceiptText, Repeat, Search } from 'lucide-react';
import { SideRailLayout } from '@/components/common/SideRail';
import {
  ActivityFeed,
  ActivityFeedRow,
  ActivityFeedRows,
  TransactionDetailModal,
} from '@/components/common/ActivityFeed';
import { PageHeader } from '@/components/common/PageHeader';
import { PauseRecurringButton } from '@/components/recurring/PauseRecurringButton';
import { Badge } from '@/components/common/Badge';
import { BrokerageTabs } from '@/components/common/BrokerageTabs';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { Modal } from '@/components/common/Modal';
import { ExportButton } from '@/components/common/ExportButton';
import { downloadTablePdf } from '@/lib/export/tablePdf';
import { usePreferences, useBrokerageLabel } from '@/components/layout/PreferencesContext';
import { accountTypeLabel, buildAccountOptions } from '@/lib/portfolio/accountLabel';
import { isCashTransaction } from '@/lib/portfolio/activityFilters';
import { compareBrokerages, listBrokerages } from '@/lib/portfolio/brokerages';
import { buildFxConversionSummary, isFxConversionTx } from '@/lib/portfolio/fxConversions';
import {
  detectRecurringPurchases,
  estimateNextRecurringDate,
  evaluateRecurringFunding,
  getStockRecurringItems,
  groupStockRecurringItems,
} from '@/lib/portfolio/recurringPurchases';
import { downloadCsv } from '@/utils/csvExport';
import {
  formatCurrency,
  formatQuantity,
  formatShortDate,
  formatSignedCurrency,
  formatSymbol,
  formatTransactionType,
  getAccountDisplayName,
  inView,
} from '@/utils/format';
import styles from './TransactionsView.module.css';

// Rows drawn at first and added each time the end of the list comes into view. Drawing all of a
// long history at once kept the page from responding for a moment.
const ROWS_AT_A_TIME = 100;

/** Activity filter value covering every cash movement, used by the Cash page link. */
const CASH_ACTIVITY = 'CASH_ACTIVITY';

function typeTone(type) {
  const t = (type || '').toUpperCase();
  if (t === 'DIVIDEND' || t === 'DEPOSIT' || t === 'INTEREST') return 'emerald';
  if (t === 'BUY') return 'blue';
  if (t === 'SELL' || t === 'WITHDRAWAL') return 'amber';
  return 'neutral';
}

function getTransactionAccountDisplayName(transaction, accountsById) {
  const account = accountsById.get(transaction.accountId);
  if (account) return getAccountDisplayName(account);
  return transaction.accountName ? getAccountDisplayName(transaction.accountName) : '';
}

export function TransactionsView({
  transactions = [],
  accounts = [],
  fxRate = null,
  isSample = false,
  initialAccountId = null,
  initialAccountType = null,
  initialBrokerage = null,
  initialActivity = null,
  initialTab = 'all',
}) {
  // On a phone, a swipe across the page moves between the tabs.
  const swipeTabsRef = useRef(null);
  useSwipeTabs(swipeTabsRef);
  const brokerageLabel = useBrokerageLabel();
  const { hideBalances, recurringStatus, setRecurringStatus, displayCurrency } = usePreferences();
  // An amount as the page shows it: with the page in USD, a CAD one in US dollars
  const shown = (value, currency) => inView(value, currency, displayCurrency, fxRate?.rate);
  const shownMoney = (value, currency, { signed = false, code = true, ...options } = {}) => {
    const v = shown(value, currency);
    const text = (signed ? formatSignedCurrency : formatCurrency)(v.amount, v.currency, options);
    return code && v.currency ? `${text} ${v.currency}` : text;
  };
  const initialAccount = accounts.find((account) => account.id === initialAccountId);
  const [activeTab, setActiveTab] = useState(
    ['recurring', 'fx'].includes(initialTab) ? initialTab : 'all'
  );
  const [selectedTx, setSelectedTx] = useState(null);
  const [selectedFx, setSelectedFx] = useState(null);
  const [search, setSearch] = useState('');
  const [accountFilter, setAccountFilter] = useState(initialAccountId || 'ALL');
  const [brokerageFilter, setBrokerageFilter] = useState(
    () =>
      transactions.find((t) => initialBrokerage && t.brokerageName === initialBrokerage)
        ?.brokerageName ||
      'ALL'
  );
  const [accountTypeFilter, setAccountTypeFilter] = useState(
    () =>
      initialAccount?.accountType ||
      accounts.find((account) => account.accountType === initialAccountType)?.accountType ||
      'ALL'
  );
  const [typeFilter, setTypeFilter] = useState(initialActivity === 'cash' ? CASH_ACTIVITY : 'ALL');
  const [currencyFilter, setCurrencyFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState('date');
  const [sortDir, setSortDir] = useState('desc');

  const accountsById = useMemo(
    () => new Map(accounts.map((account) => [account.id, account])),
    [accounts]
  );

  const accountTransactions = useMemo(
    () =>
      transactions.filter((transaction) => {
        if (brokerageFilter !== 'ALL' && transaction.brokerageName !== brokerageFilter) {
          return false;
        }
        if (accountFilter !== 'ALL' && transaction.accountId !== accountFilter) return false;
        if (
          accountTypeFilter !== 'ALL' &&
          accountsById.get(transaction.accountId)?.accountType !== accountTypeFilter
        ) {
          return false;
        }
        return true;
      }),
    [transactions, brokerageFilter, accountFilter, accountTypeFilter, accountsById]
  );

  const recurring = useMemo(
    () => detectRecurringPurchases(accountTransactions, { statuses: recurringStatus }),
    [accountTransactions, recurringStatus]
  );
  const recurringGroups = useMemo(
    () =>
      groupStockRecurringItems(
        getStockRecurringItems(recurring.allItems),
        accountTransactions
      ),
    [recurring.allItems, accountTransactions]
  );
  const pausedByYou = recurring.allItems.filter((item) => item.pausedByYou);
  const fxSummary = useMemo(
    () => buildFxConversionSummary({ transactions: accountTransactions, fxRate }),
    [accountTransactions, fxRate]
  );
  const recurringFunding = useMemo(
    () =>
      evaluateRecurringFunding({
        items: recurring.allItems,
        accounts,
        transactions: accountTransactions,
        fxRate,
      }),
    [recurring.allItems, accounts, accountTransactions, fxRate]
  );

  const brokerages = useMemo(
    () => listBrokerages(transactions),
    [transactions]
  );
  const brokerageAccounts = useMemo(
    () =>
      brokerageFilter === 'ALL'
        ? accounts
        : accounts.filter((account) => account.brokerageName === brokerageFilter),
    [accounts, brokerageFilter]
  );
  // Only an account that buys investments can have a recurring buy; a cash account cannot.
  const buyingAccountIds = useMemo(
    () =>
      new Set(
        transactions
          .filter((tx) => /^(BUY|PURCHASE)$/i.test(String(tx.transactionType || '').trim()))
          .map((tx) => tx.accountId)
      ),
    [transactions]
  );
  const recurringAccounts = brokerageAccounts.filter((account) => buyingAccountIds.has(account.id));
  const recurringTypes = Array.from(
    new Set(recurringAccounts.map((account) => account.accountType).filter(Boolean))
  );
  const typeOption = (type) => ({ value: type, label: accountTypeLabel(type) });
  const accountTypes = useMemo(
    () =>
      Array.from(
        new Set(brokerageAccounts.map((account) => account.accountType).filter(Boolean))
      ),
    [brokerageAccounts]
  );

  const nonFxTransactions = useMemo(
    () => accountTransactions.filter((t) => !isFxConversionTx(t)),
    [accountTransactions]
  );

  const types = useMemo(
    () => Array.from(new Set(nonFxTransactions.map((t) => t.transactionType).filter(Boolean))),
    [nonFxTransactions]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = nonFxTransactions.filter((t) => {
      if (q) {
        const matches =
          (t.ticker || '').toLowerCase().includes(q) ||
          (t.description || '').toLowerCase().includes(q) ||
          getTransactionAccountDisplayName(t, accountsById).toLowerCase().includes(q);
        if (!matches) return false;
      }
      if (typeFilter === CASH_ACTIVITY) {
        if (!isCashTransaction(t)) return false;
      } else if (typeFilter !== 'ALL' && t.transactionType !== typeFilter) {
        return false;
      }
      if (currencyFilter !== 'ALL' && t.currency !== currencyFilter) return false;
      const transactionDate = String(t.transactionDate || '').slice(0, 10);
      if (dateFrom && (!transactionDate || transactionDate < dateFrom)) return false;
      if (dateTo && (!transactionDate || transactionDate > dateTo)) return false;
      return true;
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortBy === 'amount') {
        return (Number(a.totalAmount || 0) - Number(b.totalAmount || 0)) * dir;
      }
      return (
        (new Date(a.transactionDate).getTime() - new Date(b.transactionDate).getTime()) * dir
      );
    });
  }, [
    nonFxTransactions,
    accountsById,
    search,
    typeFilter,
    currencyFilter,
    dateFrom,
    dateTo,
    sortBy,
    sortDir,
  ]);

  const toggleSort = (col) => {
    if (sortBy === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(col);
      setSortDir('desc');
    }
  };

  const handleAccountFilterChange = (nextAccountId) => {
    const selectedAccount = accountsById.get(nextAccountId);
    setAccountFilter(nextAccountId);
    setAccountTypeFilter(selectedAccount?.accountType || 'ALL');
  };

  const handleBrokerageChange = (name) => {
    setBrokerageFilter(name);
    if (name === 'ALL') return;
    // An account or type of account the brokerage does not have would leave an empty list.
    const own = accounts.filter((account) => account.brokerageName === name);
    if (accountFilter !== 'ALL' && !own.some((account) => account.id === accountFilter)) {
      setAccountFilter('ALL');
      setAccountTypeFilter('ALL');
    } else if (!own.some((account) => account.accountType === accountTypeFilter)) {
      setAccountTypeFilter('ALL');
    }
  };

  const handleExportCsv = () => {
    downloadCsv(
      `transactions-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        { label: 'Date', key: 'transactionDate' },
        { label: 'Type', key: 'transactionType' },
        { label: 'Symbol', value: (r) => (r.ticker ? formatSymbol(r.ticker) : '') },
        { label: 'Brokerage', key: 'brokerageName' },
        { label: 'Account', value: (row) => getTransactionAccountDisplayName(row, accountsById) },
        { label: 'Quantity', key: 'quantity' },
        { label: 'Price', key: 'price' },
        { label: 'Fees', key: 'fees' },
        { label: 'Total Amount', key: 'totalAmount' },
        { label: 'Currency', key: 'currency' },
        { label: 'Description', key: 'description' },
      ],
      filtered
    );
  };

  // The transactions in view (all of them, not only the rows drawn so far), as a PDF.
  const handleExportPdf = () => {
    const filters = [
      brokerageFilter !== 'ALL' ? brokerageLabel(brokerageFilter) : null,
      search.trim() ? `"${search.trim()}"` : null,
    ].filter(Boolean);
    return downloadTablePdf({
      filename: `transactions-${new Date().toISOString().slice(0, 10)}.pdf`,
      title: 'Transactions',
      notes: [
        `${filtered.length.toLocaleString('en-CA')} ${
          filtered.length === 1 ? 'transaction' : 'transactions'
        }${filters.length ? ` · ${filters.join(' · ')}` : ''}`,
        `Made ${new Date().toLocaleString('en-CA', { dateStyle: 'long', timeStyle: 'short' })}`,
      ],
      columns: [
        { label: 'Date', value: (tx) => formatShortDate(tx.transactionDate) },
        {
          label: 'Account',
          value: (tx) =>
            `${brokerageLabel(tx.brokerageName) || ''} · ${getTransactionAccountDisplayName(
              tx,
              accountsById
            )}`,
        },
        { label: 'Symbol', value: (tx) => (tx.ticker ? formatSymbol(tx.ticker) : '') },
        { label: 'Type', value: (tx) => formatTransactionType(tx.transactionType) },
        {
          label: 'Qty',
          value: (tx) => (tx.quantity ? formatQuantity(tx.quantity) : ''),
          align: 'right',
        },
        {
          label: 'Price',
          value: (tx) => (tx.price ? formatCurrency(tx.price, tx.currency) : ''),
          align: 'right',
        },
        {
          label: 'Fees',
          value: (tx) => (tx.fees ? formatCurrency(tx.fees, tx.currency) : ''),
          align: 'right',
        },
        {
          label: 'Total',
          value: (tx) => `${formatSignedCurrency(tx.totalAmount, tx.currency)} ${tx.currency || ''}`,
          align: 'right',
        },
      ],
      rows: filtered,
    });
  };

  const [rowsShown, setRowsShown] = useState({ list: filtered, count: ROWS_AT_A_TIME });
  // A new filter or search starts again from the top (adjusted while rendering).
  if (rowsShown.list !== filtered) setRowsShown({ list: filtered, count: ROWS_AT_A_TIME });
  const shownRows = filtered.slice(0, rowsShown.count);
  const rowsLeft = filtered.length - shownRows.length;
  const showMoreRows = () =>
    setRowsShown((prev) => ({ ...prev, count: prev.count + ROWS_AT_A_TIME * 2 }));
  const listEndRef = useRef(null);
  useEffect(() => {
    const end = listEndRef.current;
    if (!end || rowsLeft <= 0 || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      (entries) => entries.some((entry) => entry.isIntersecting) && showMoreRows(),
      { rootMargin: '600px' }
    );
    observer.observe(end);
    return () => observer.disconnect();
  }, [rowsLeft]);

  return (
    <SideRailLayout
      label="Transactions views"
      groups={[
        {
          // All, recurring and FX: tabs, or the side menu on a laptop
          items: [
            ['all', 'All', nonFxTransactions.length, ReceiptText, '/transactions'],
            ['recurring', 'Recurring', recurringGroups.length, Repeat, '/transactions?tab=recurring'],
            ['fx', 'FX conversions', fxSummary.allTime.count, ArrowLeftRight, '/transactions?tab=fx'],
          ].map(([value, label, count, icon, href]) => ({
            id: value,
            label,
            count: count.toLocaleString(),
            icon,
            href,
            active: activeTab === value,
            onSelect: () => setActiveTab(value),
          })),
        },
      ]}
    >
    <div className={styles.page}>
      <PageHeader
        title="Transactions"
        titleAction={
          filtered.length > 0 && (
            <ExportButton
              label="Export transactions"
              onPdf={handleExportPdf}
              onCsv={handleExportCsv}
            />
          )
        }
        isSample={isSample}
        subtitle={`${filtered.length.toLocaleString()} ${
          filtered.length === 1 ? 'transaction' : 'transactions'
        }. Older ones may be missing if your brokerage does not share them.`}
      />

      <BrokerageTabs
        brokerages={brokerages}
        value={brokerageFilter}
        onChange={handleBrokerageChange}
      />

      <div className={styles.viewTabs} ref={swipeTabsRef} role="tablist" aria-label="Transactions view">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'all'}
          className={`${styles.viewTabBtn} ${activeTab === 'all' ? styles.viewTabActive : ''}`}
          onClick={() => setActiveTab('all')}
        >
          All transactions ({nonFxTransactions.length.toLocaleString()})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'recurring'}
          className={`${styles.viewTabBtn} ${
            activeTab === 'recurring' ? styles.viewTabActive : ''
          }`}
          onClick={() => setActiveTab('recurring')}
        >
          <Repeat size={13} />
          <span>Recurring purchases ({recurringGroups.length})</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'fx'}
          className={`${styles.viewTabBtn} ${
            activeTab === 'fx' ? styles.viewTabActive : ''
          }`}
          onClick={() => setActiveTab('fx')}
        >
          <ArrowLeftRight size={13} />
          <span>FX conversions ({fxSummary.allTime.count})</span>
        </button>
      </div>

      {activeTab === 'fx' ? (
        <div className={styles.recurringSection}>
          <div className={styles.fxKpiGrid}>
            <div className={styles.fxKpiCard}>
              <span className={styles.fxKpiLabel}>All-time FX cost lost</span>
              <span className={`${styles.fxKpiVal} tabular-nums`}>
                {hideBalances ? '$••••' : `-${formatCurrency(fxSummary.allTime.costCad, 'CAD')}`}
              </span>
              <span className={`${styles.fxKpiSub} tabular-nums`}>
                {fxSummary.allTime.count} conversions ·{' '}
                {hideBalances ? '$••••' : formatCurrency(fxSummary.allTime.cadConverted, 'CAD')} CAD
              </span>
            </div>
            <div className={styles.fxKpiCard}>
              <span className={styles.fxKpiLabel}>This year FX cost lost</span>
              <span className={`${styles.fxKpiVal} tabular-nums`}>
                {hideBalances ? '$••••' : `-${formatCurrency(fxSummary.thisYear.costCad, 'CAD')}`}
              </span>
              <span className={`${styles.fxKpiSub} tabular-nums`}>
                {fxSummary.thisYear.count} conversions ·{' '}
                {hideBalances ? '$••••' : formatCurrency(fxSummary.thisYear.cadConverted, 'CAD')} CAD
              </span>
            </div>
            <div className={styles.fxKpiCard}>
              <span className={styles.fxKpiLabel}>This month FX cost lost</span>
              <span className={`${styles.fxKpiVal} tabular-nums`}>
                {hideBalances ? '$••••' : `-${formatCurrency(fxSummary.thisMonth.costCad, 'CAD')}`}
              </span>
              <span className={`${styles.fxKpiSub} tabular-nums`}>
                {fxSummary.thisMonth.count} conversions ·{' '}
                {hideBalances ? '$••••' : formatCurrency(fxSummary.thisMonth.cadConverted, 'CAD')} CAD
              </span>
            </div>
          </div>

          {fxSummary.conversions.length === 0 ? (
            <Card>
              <EmptyState
                title="No currency conversions recorded yet"
                description="Automatic CAD/USD brokerage conversions (like Questrade FXT) will appear here with estimated FX spread cost."
              />
            </Card>
          ) : (
            <>
              {fxSummary.byMonth.length > 0 && (
                <Card
                  title="Monthly & yearly FX cost"
                  subtitle={`Compared against market mid-rate (~${fxSummary.midRate.toFixed(4)} CAD/USD)`}
                >
                  <div className={styles.pillGroup}>
                    {fxSummary.byYear.map((y) => (
                      <span key={y.year} className={`${styles.filterPill} tabular-nums`}>
                        <strong>{y.year}:</strong> -
                        {hideBalances ? '$••••' : formatCurrency(y.costCad, 'CAD')} ({y.count})
                      </span>
                    ))}
                    {fxSummary.byMonth.slice(0, 6).map((m) => (
                      <span key={m.month} className={`${styles.filterPill} tabular-nums`}>
                        {m.month}: -{hideBalances ? '$••••' : formatCurrency(m.costCad, 'CAD')} (
                        {m.count})
                      </span>
                    ))}
                  </div>
                </Card>
              )}

              <Card
                title="Currency conversion history"
                subtitle={`${fxSummary.conversions.length} paired automatic conversions`}
              >
                <ActivityFeedRows>
                  {fxSummary.conversions.map((c) => (
                    <ActivityFeedRow
                      key={c.id}
                      title={c.direction}
                      subtitle={`${formatShortDate(c.date)} · ${getTransactionAccountDisplayName(
                        c,
                        accountsById
                      )} · ${brokerageLabel(c.brokerageName)}`}
                      details={
                        hideBalances
                          ? `Rate ${c.impliedRate.toFixed(4)} · Spread ${c.spreadPct.toFixed(2)}%`
                          : `${formatCurrency(c.cadAmount, 'CAD')} CAD → ${formatCurrency(
                              c.usdAmount,
                              'USD'
                            )} USD · Rate ${c.impliedRate.toFixed(4)} · Spread ${c.spreadPct.toFixed(
                              2
                            )}%`
                      }
                      amount={
                        hideBalances ? '$••••' : `-${formatCurrency(c.costCad, 'CAD')} CAD`
                      }
                      amountSub="Est. FX cost"
                      icon={<ArrowLeftRight size={17} />}
                      onClick={() => setSelectedFx(c)}
                    />
                  ))}
                </ActivityFeedRows>
              </Card>
            </>
          )}
        </div>
      ) : activeTab === 'recurring' ? (
        <div className={styles.recurringSection}>
          <div className={styles.recurringToolbar}>
            <FilterPillDropdown
              prefix="Account:"
              ariaLabel="Filter recurring purchases by account"
              align="left"
              value={accountFilter}
              options={[
                { value: 'ALL', label: 'All' },
                ...buildAccountOptions(recurringAccounts, brokerageLabel),
              ]}
              onChange={handleAccountFilterChange}
            />
            <FilterPillDropdown
              prefix="Account type:"
              ariaLabel="Filter recurring purchases by account type"
              align="left"
              value={accountTypeFilter}
              options={[
                { value: 'ALL', label: 'All' },
                ...recurringTypes.map(typeOption),
              ]}
              onChange={setAccountTypeFilter}
            />
          </div>

          {recurringGroups.length === 0 ? (
            <Card>
              <EmptyState
                title="No recurring purchases found"
                description="No active recurring purchase patterns match these account filters."
              />
            </Card>
          ) : null}
          {recurringGroups.length === 0 ? null : (
            Array.from(
              new Set(recurringGroups.map((group) => group.items[0]?.brokerageName).filter(Boolean))
            )
              .sort(compareBrokerages)
              .map((brokerageName) => {
                const visibleItems = recurringGroups
                  .filter((group) => group.items[0]?.brokerageName === brokerageName)
                  .map((group) => ({ group, item: group.items[0] }))
                  .filter(({ item }) => Boolean(item));

                return (
                  <Card
                    key={`rec-${brokerageName}`}
                    title={brokerageLabel(brokerageName)}
                    subtitle={`${visibleItems.length} active recurring ${
                      visibleItems.length === 1 ? 'purchase' : 'purchases'
                    }`}
                  >
                    <ActivityFeedRows>
                      {visibleItems.map(({ group, item }) => {
                        const f = recurringFunding.byItemId.get(item.id);
                        const fundingStatus = !f?.hasAccountAccess
                          ? 'No account access'
                          : f.status === 'insufficient'
                            ? `Low cash (${hideBalances ? '$••••' : formatCurrency(
                                f.accountCashNative,
                                f.accountCashCurrency
                              )})`
                            : f.status === 'batch_shortfall'
                              ? 'Batch short'
                              : f.status === 'paused'
                                ? 'Funding paused'
                                : 'Covered';
                        const nextDate = estimateNextRecurringDate(item);
                        const nextDateLabel = nextDate
                          ? new Intl.DateTimeFormat('en-GB', {
                                day: 'numeric',
                                month: 'short',
                                timeZone: 'UTC',
                              }).format(new Date(`${nextDate}T00:00:00Z`))
                          : null;
                        return (
                          <ActivityFeedRow
                            key={item.id}
                            title={
                              <Link
                                href={`/positions/${encodeURIComponent(item.ticker)}`}
                                className={styles.symbolLink}
                              >
                                <InstrumentLogo
                                  symbol={item.ticker}
                                  securityName={item.symbol}
                                  size={24}
                                />
                                <strong>{item.symbol}</strong>
                              </Link>
                            }
                            subtitle={
                              <>
                                <Link
                                  href={`/accounts/${encodeURIComponent(item.accountId)}`}
                                  className={styles.accountLink}
                                >
                                  {getTransactionAccountDisplayName(item, accountsById)}
                                </Link>
                                {' · Paid from '}
                                {getAccountDisplayName(
                                  f?.paidFromLabel ||
                                    getTransactionAccountDisplayName(item, accountsById)
                                )}
                              </>
                            }
                            details={`${nextDateLabel ? `Est. ${nextDateLabel}` : `Last buy ${formatShortDate(
                              item.lastDate
                            )}`} · ${item.cadence} · ${item.executionCount} executions · ${fundingStatus}`}
                            amount={
                              hideBalances
                                ? '$••••'
                                : shownMoney(group.displayAmount ?? item.typicalAmount, item.currency)
                            }
                            amountSub={
                              hideBalances
                                ? 'Est. monthly hidden'
                                : `~${shownMoney(item.estimatedMonthly, item.currency, { code: false })}/mo`
                            }
                            icon={<Repeat size={17} />}
                            action={<PauseRecurringButton item={item} />}
                            className={
                              f?.status === 'insufficient' ? styles.recurringLowCashRow : undefined
                            }
                          />
                        );
                      })}
                    </ActivityFeedRows>
                  </Card>
                );
              })
          )}
          {pausedByYou.length > 0 && (
            <Card
              title="Paused by you"
              subtitle="Not expected, and no low-cash warning, until one is bought again"
            >
              <ActivityFeedRows>
                {pausedByYou.map((item) => (
                  <ActivityFeedRow
                    key={item.id}
                    title={<strong>{item.symbol}</strong>}
                    subtitle={getTransactionAccountDisplayName(item, accountsById)}
                    details={`${item.cadence} · Last buy ${formatShortDate(item.lastDate)}`}
                    amount={
                      hideBalances
                        ? '$••••'
                        : shownMoney(item.typicalAmount, item.currency)
                    }
                    icon={<Repeat size={17} />}
                    action={<PauseRecurringButton item={item} />}
                  />
                ))}
              </ActivityFeedRows>
            </Card>
          )}
        </div>
      ) : (
        <>
      <Card compact>
        <div className={styles.filters}>
          <div className={styles.searchWrap}>
            <Search size={15} className={styles.searchIcon} />
            <input
              type="search"
              aria-label="Search transactions"
              placeholder="Search symbol, account or description"
              className={`${styles.input} ${styles.searchInput}`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className={styles.dateRange}>
            <label className={styles.dateControl}>
              <span>From</span>
              <input
                type="date"
                aria-label="From date"
                className={`${styles.input} ${styles.dateInput}`}
                value={dateFrom}
                max={dateTo || undefined}
                onChange={(event) => setDateFrom(event.target.value)}
              />
            </label>
            <label className={styles.dateControl}>
              <span>To</span>
              <input
                type="date"
                aria-label="To date"
                className={`${styles.input} ${styles.dateInput}`}
                value={dateTo}
                min={dateFrom || undefined}
                onChange={(event) => setDateTo(event.target.value)}
              />
            </label>
          </div>

          <FilterPillDropdown
            prefix="Account:"
            ariaLabel="Filter by account"
            align="left"
            value={accountFilter}
            options={[
              { value: 'ALL', label: 'All' },
              ...buildAccountOptions(brokerageAccounts, brokerageLabel),
            ]}
            onChange={handleAccountFilterChange}
          />

          <FilterPillDropdown
            prefix="Account type:"
            ariaLabel="Filter by account type"
            align="left"
            value={accountTypeFilter}
            options={[
              { value: 'ALL', label: 'All' },
              ...accountTypes.map(typeOption),
            ]}
            onChange={setAccountTypeFilter}
          />

          <FilterPillDropdown
            prefix="Activity:"
            ariaLabel="Filter by activity type"
            align="left"
            value={typeFilter}
            options={[
              { value: 'ALL', label: 'All' },
              { value: CASH_ACTIVITY, label: 'Cash activity' },
              ...types.map((t) => ({ value: t, label: formatTransactionType(t) })),
            ]}
            onChange={setTypeFilter}
          />

          <FilterPillDropdown
            prefix="Currency:"
            ariaLabel="Filter by currency"
            align="left"
            value={currencyFilter}
            options={[
              { value: 'ALL', label: 'All' },
              { value: 'CAD', label: 'CAD' },
              { value: 'USD', label: 'USD' },
            ]}
            onChange={setCurrencyFilter}
          />

          {(search ||
            accountFilter !== 'ALL' ||
            accountTypeFilter !== 'ALL' ||
            typeFilter !== 'ALL' ||
            currencyFilter !== 'ALL' ||
            dateFrom ||
            dateTo) && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearch('');
                setAccountFilter('ALL');
                setAccountTypeFilter('ALL');
                setTypeFilter('ALL');
                setCurrencyFilter('ALL');
                setDateFrom('');
                setDateTo('');
              }}
            >
              Reset
            </Button>
          )}
        </div>
      </Card>

      <Card>
        {filtered.length === 0 ? (
          <EmptyState
            title="No transactions found"
            description="No transactions match your filters, or your brokerage did not supply historical activities for this period."
          />
        ) : (
          accountFilter !== 'ALL' ? (
            <ActivityFeed
              fxRate={fxRate}
              transactions={shownRows}
              accounts={accounts}
              hideBalances={hideBalances}
            />
          ) : (
            <>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>
                        <button
                          type="button"
                          className={styles.sortBtn}
                          onClick={() => toggleSort('date')}
                        >
                          Date <ArrowUpDown size={12} />
                        </button>
                      </th>
                      <th>Brokerage / Account</th>
                      <th>Symbol</th>
                      <th>Type</th>
                      <th className={styles.num}>Qty</th>
                      <th className={styles.num}>Price</th>
                      <th className={styles.num}>Fees</th>
                      <th className={styles.num}>
                        <button
                          type="button"
                          className={styles.sortBtn}
                          onClick={() => toggleSort('amount')}
                        >
                          Total <ArrowUpDown size={12} />
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownRows.map((tx) => {
                      const isPositive = Number(tx.totalAmount) > 0;
                      return (
                        <tr
                          key={tx.id}
                          style={{ cursor: 'pointer' }}
                          onClick={() => setSelectedTx(tx)}
                        >
                          <td className="tabular-nums">{formatShortDate(tx.transactionDate)}</td>
                          <td>
                            <div>{brokerageLabel(tx.brokerageName)}</div>
                            <div className={styles.muted}>
                              {getTransactionAccountDisplayName(tx, accountsById)}
                            </div>
                          </td>
                          <td>
                            {tx.ticker ? (
                              <PositionLink
                                as="span"
                                ticker={tx.ticker}
                                className={styles.symbolLink}
                              >
                                {!(displayCurrency === 'USD' && String(tx.ticker).toUpperCase() === 'CAD') && (
                                  <InstrumentLogo
                                    symbol={tx.ticker}
                                    securityName={formatSymbol(tx.ticker)}
                                    size={24}
                                  />
                                )}
                                <strong>
                                  {/* Cash moved in CAD: no CAD with the page in USD */}
                                  {displayCurrency === 'USD' && String(tx.ticker).toUpperCase() === 'CAD'
                                    ? 'Cash'
                                    : formatSymbol(tx.ticker)}
                                </strong>
                              </PositionLink>
                            ) : (
                              <strong>—</strong>
                            )}
                          </td>
                          <td>
                            <Badge tone={typeTone(tx.transactionType)}>
                              {formatTransactionType(tx.transactionType)}
                            </Badge>
                          </td>
                          <td className={`${styles.num} tabular-nums`}>
                            {tx.quantity ? formatQuantity(tx.quantity) : '—'}
                          </td>
                          <td className={`${styles.num} tabular-nums`}>
                            {tx.price ? shownMoney(tx.price, tx.currency) : '—'}
                          </td>
                          <td className={`${styles.num} tabular-nums`}>
                            {tx.fees ? shownMoney(tx.fees, tx.currency, { code: false }) : '—'}
                          </td>
                          <td
                            className={`${styles.num} tabular-nums ${
                              isPositive ? styles.positive : ''
                            }`}
                          >
                            {hideBalances ? (
                              '$••••'
                            ) : (
                              <>
                                {shownMoney(tx.totalAmount, tx.currency, { signed: true, code: false })}{' '}
                                <span className={styles.muted}>{shown(tx.totalAmount, tx.currency).currency}</span>
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className={styles.mobileList}>
                <ActivityFeed
                  fxRate={fxRate}
                  transactions={shownRows}
                  accounts={accounts}
                  hideBalances={hideBalances}
                />
              </div>
            </>
          )
        )}
        {rowsLeft > 0 && (
          <div ref={listEndRef} className={styles.showMoreRow}>
            <Button variant="secondary" size="sm" pill onClick={showMoreRows}>
              Show more ({rowsLeft} left)
            </Button>
          </div>
        )}
      </Card>
        </>
      )}
      <TransactionDetailModal
        fxRate={fxRate}
        tx={selectedTx}
        accounts={accounts}
        onClose={() => setSelectedTx(null)}
        hideBalances={hideBalances}
      />
      <Modal
        open={Boolean(selectedFx)}
        onClose={() => setSelectedFx(null)}
        title={selectedFx ? `FX conversion · ${selectedFx.direction}` : 'FX conversion details'}
      >
        {selectedFx && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13 }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: 10,
                padding: 12,
                borderRadius: 10,
                background: 'var(--bg-surface-elevated)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div>
                <div className={styles.muted}>Date</div>
                <div className="tabular-nums" style={{ fontWeight: 600 }}>
                  {formatShortDate(selectedFx.date)}
                </div>
              </div>
              <div>
                <div className={styles.muted}>Account</div>
                <div style={{ fontWeight: 600 }}>
                  {brokerageLabel(selectedFx.brokerageName)} · {getTransactionAccountDisplayName(
                    selectedFx,
                    accountsById
                  )}
                </div>
              </div>
              <div>
                <div className={styles.muted}>Rate used vs. mid-rate</div>
                <div className="tabular-nums" style={{ fontWeight: 600 }}>
                  {selectedFx.impliedRate.toFixed(4)} vs. {selectedFx.midRate.toFixed(4)}
                </div>
              </div>
              <div>
                <div className={styles.muted}>Est. FX cost lost ({selectedFx.spreadPct.toFixed(2)}%)</div>
                <div className={`${styles.fxNegative} tabular-nums`} style={{ fontWeight: 700 }}>
                  {hideBalances ? '$••••' : `-${formatCurrency(selectedFx.costCad, 'CAD')}`}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontWeight: 600, fontSize: 12, color: 'var(--text-secondary)' }}>
                Paired conversion legs
              </div>
              {[
                { label: 'Outgoing leg', leg: selectedFx.negLeg },
                { label: 'Incoming leg', leg: selectedFx.posLeg },
              ]
                .filter((entry) => entry.leg)
                .map(({ label, leg }) => (
                  <div
                    key={leg.id || label}
                    style={{
                      padding: 10,
                      borderRadius: 8,
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-surface)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>
                        {label} · {formatTransactionType(leg.transactionType)}
                      </div>
                      <div className={styles.muted} style={{ wordBreak: 'break-word' }}>
                        {leg.description || selectedFx.description}
                      </div>
                    </div>
                    <div className="tabular-nums" style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                      {hideBalances
                        ? '$••••'
                        : `${formatSignedCurrency(leg.amount, leg.currency)} ${leg.currency}`}
                    </div>
                  </div>
                ))}
            </div>

            {(selectedFx.spreadCostCad !== undefined || selectedFx.explicitFees > 0) && (
              <div className={styles.muted} style={{ fontSize: 12 }}>
                Breakdown: Spread cost{' '}
                {hideBalances ? '$••••' : formatCurrency(selectedFx.spreadCostCad ?? selectedFx.costCad, 'CAD')}
                {selectedFx.explicitFees > 0
                  ? ` + Explicit fees ${
                      hideBalances ? '$••••' : formatCurrency(selectedFx.explicitFees, 'CAD')
                    }`
                  : ''}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
    </SideRailLayout>
  );
}
