'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeftRight, ArrowUpDown, Download, Repeat, Search, Upload } from 'lucide-react';
import { ActivityFeed, TransactionDetailModal } from '@/components/common/ActivityFeed';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { Modal } from '@/components/common/Modal';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { buildFxConversionSummary, isFxConversionTx } from '@/lib/portfolio/fxConversions';
import {
  detectRecurringPurchases,
  evaluateRecurringFunding,
} from '@/lib/portfolio/recurringPurchases';
import { downloadCsv } from '@/utils/csvExport';
import {
  formatCurrency,
  formatQuantity,
  formatShortDate,
  formatSignedCurrency,
  formatSymbol,
} from '@/utils/format';
import styles from './TransactionsView.module.css';

function typeTone(type) {
  const t = (type || '').toUpperCase();
  if (t === 'DIVIDEND' || t === 'DEPOSIT' || t === 'INTEREST') return 'emerald';
  if (t === 'BUY') return 'blue';
  if (t === 'SELL' || t === 'WITHDRAWAL') return 'amber';
  return 'neutral';
}

export function TransactionsView({
  transactions = [],
  accounts = [],
  fxRate = null,
  isSample = false,
}) {
  const { hideBalances } = usePreferences();
  const [activeTab, setActiveTab] = useState('all');
  const [showPausedRecurring, setShowPausedRecurring] = useState(false);
  const [selectedTx, setSelectedTx] = useState(null);
  const [selectedFx, setSelectedFx] = useState(null);
  const [search, setSearch] = useState('');
  const [brokerageFilter, setBrokerageFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [currencyFilter, setCurrencyFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('date');
  const [sortDir, setSortDir] = useState('desc');

  const recurring = useMemo(() => detectRecurringPurchases(transactions), [transactions]);
  const fxSummary = useMemo(
    () => buildFxConversionSummary({ transactions, fxRate }),
    [transactions, fxRate]
  );
  const recurringFunding = useMemo(
    () =>
      evaluateRecurringFunding({
        items: recurring.allItems,
        accounts,
        transactions,
        fxRate,
      }),
    [recurring.allItems, accounts, transactions, fxRate]
  );

  const brokerages = useMemo(
    () => Array.from(new Set(transactions.map((t) => t.brokerageName).filter(Boolean))),
    [transactions]
  );

  const nonFxTransactions = useMemo(
    () => transactions.filter((t) => !isFxConversionTx(t)),
    [transactions]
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
          (t.accountName || '').toLowerCase().includes(q);
        if (!matches) return false;
      }
      if (brokerageFilter !== 'ALL' && t.brokerageName !== brokerageFilter) return false;
      if (typeFilter !== 'ALL' && t.transactionType !== typeFilter) return false;
      if (currencyFilter !== 'ALL' && t.currency !== currencyFilter) return false;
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
  }, [nonFxTransactions, search, brokerageFilter, typeFilter, currencyFilter, sortBy, sortDir]);

  const toggleSort = (col) => {
    if (sortBy === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(col);
      setSortDir('desc');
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
        { label: 'Account', key: 'accountName' },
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

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.h1}>Transactions</h1>
          <p className={styles.subtitle}>
            {filtered.length.toLocaleString()} recorded activities{isSample ? ' (Sample Data)' : ''}
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {filtered.length > 0 && (
            <Button variant="secondary" onClick={handleExportCsv}>
              <Download size={15} />
              <span>Export CSV</span>
            </Button>
          )}
          <Link href="/accounts?action=csv">
            <Button variant="secondary">
              <Upload size={15} />
              <span>Import Activity CSV</span>
            </Button>
          </Link>
        </div>
      </header>

      <p className={styles.notice}>
        Transaction coverage depends on your brokerage API retention window or uploaded CSV statements.
        Missing historical transactions are never estimated or synthesized.
      </p>

      <div className={styles.viewTabs} role="tablist" aria-label="Transactions view">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'all'}
          className={`${styles.viewTabBtn} ${activeTab === 'all' ? styles.viewTabActive : ''}`}
          onClick={() => setActiveTab('all')}
        >
          All Transactions ({nonFxTransactions.length.toLocaleString()})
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
          <span>Recurring Purchases ({recurring.activeCount})</span>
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
          <span>FX Conversions ({fxSummary.allTime.count})</span>
        </button>
      </div>

      {activeTab === 'fx' ? (
        <div className={styles.recurringSection}>
          <div className={styles.fxKpiGrid}>
            <div className={styles.fxKpiCard}>
              <span className={styles.fxKpiLabel}>All-Time FX Cost Lost</span>
              <span className={`${styles.fxKpiVal} tabular-nums`}>
                {hideBalances ? '$••••' : `-${formatCurrency(fxSummary.allTime.costCad, 'CAD')}`}
              </span>
              <span className={`${styles.fxKpiSub} tabular-nums`}>
                {fxSummary.allTime.count} conversions ·{' '}
                {hideBalances ? '$••••' : formatCurrency(fxSummary.allTime.cadConverted, 'CAD')} CAD
              </span>
            </div>
            <div className={styles.fxKpiCard}>
              <span className={styles.fxKpiLabel}>This Year FX Cost Lost</span>
              <span className={`${styles.fxKpiVal} tabular-nums`}>
                {hideBalances ? '$••••' : `-${formatCurrency(fxSummary.thisYear.costCad, 'CAD')}`}
              </span>
              <span className={`${styles.fxKpiSub} tabular-nums`}>
                {fxSummary.thisYear.count} conversions ·{' '}
                {hideBalances ? '$••••' : formatCurrency(fxSummary.thisYear.cadConverted, 'CAD')} CAD
              </span>
            </div>
            <div className={styles.fxKpiCard}>
              <span className={styles.fxKpiLabel}>This Month FX Cost Lost</span>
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
                  title="Monthly & Yearly FX Cost"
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
                title="Currency Conversion History"
                subtitle={`${fxSummary.conversions.length} paired automatic conversions`}
              >
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Account</th>
                        <th>Conversion</th>
                        <th className={styles.num}>CAD</th>
                        <th className={styles.num}>USD</th>
                        <th className={styles.num}>Rate Used</th>
                        <th className={styles.num}>Est. FX Lost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {fxSummary.conversions.map((c) => (
                        <tr
                          key={c.id}
                          onClick={() => setSelectedFx(c)}
                          style={{ cursor: 'pointer' }}
                          title="Click for full conversion details"
                        >
                          <td className="tabular-nums">{formatShortDate(c.date)}</td>
                          <td>
                            <div>{c.brokerageName}</div>
                            <div className={styles.muted}>{c.accountName}</div>
                          </td>
                          <td>
                            <Badge tone="neutral">{c.direction}</Badge>
                          </td>
                          <td className={`${styles.num} tabular-nums`}>
                            {hideBalances ? '$••••' : formatCurrency(c.cadAmount, 'CAD')}
                          </td>
                          <td className={`${styles.num} tabular-nums`}>
                            {hideBalances ? '$••••' : formatCurrency(c.usdAmount, 'USD')}
                          </td>
                          <td className={`${styles.num} tabular-nums`}>
                            {c.impliedRate.toFixed(4)}
                            <div className={styles.muted}>{c.spreadPct.toFixed(2)}% spread</div>
                          </td>
                          <td className={`${styles.num} ${styles.fxNegative} tabular-nums`}>
                            {hideBalances ? '$••••' : `-${formatCurrency(c.costCad, 'CAD')}`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className={styles.mobileList}>
                  {fxSummary.conversions.map((c) => (
                    <div
                      key={`m-${c.id}`}
                      className={styles.fxMobileCard}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedFx(c)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedFx(c);
                        }
                      }}
                      style={{ cursor: 'pointer' }}
                    >
                      <div className={styles.fxMobileTop}>
                        <span>
                          <strong>{c.direction}</strong> · {formatShortDate(c.date)}
                        </span>
                        <span className={`${styles.fxNegative} tabular-nums`}>
                          {hideBalances ? '$••••' : `-${formatCurrency(c.costCad, 'CAD')}`}
                        </span>
                      </div>
                      <div className={styles.fxMobileSub}>
                        <span>
                          {c.brokerageName} · {c.accountName}
                        </span>
                        <span className="tabular-nums">
                          {hideBalances
                            ? '$••••'
                            : `${formatCurrency(c.cadAmount, 'CAD')} → ${formatCurrency(
                                c.usdAmount,
                                'USD'
                              )}`}
                        </span>
                      </div>
                      <div className={styles.fxMobileSub}>
                        <span>Rate: {c.impliedRate.toFixed(4)}</span>
                        <span>Spread: {c.spreadPct.toFixed(2)}%</span>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            </>
          )}
        </div>
      ) : activeTab === 'recurring' ? (
        <div className={styles.recurringSection}>
          <div className={styles.recurringToolbar}>
            <FilterPillDropdown
              prefix="Showing:"
              ariaLabel="Filter recurring purchases by brokerage"
              align="left"
              value={brokerageFilter}
              options={[
                { value: 'ALL', label: 'All Brokerages', count: recurring.activeCount },
                ...recurring.byBrokerage.map((b) => ({
                  value: b.brokerageName,
                  label: b.brokerageName,
                  count: b.activeCount,
                })),
              ]}
              onChange={setBrokerageFilter}
            />
            <button
              type="button"
              className={styles.filterPill}
              onClick={() => setShowPausedRecurring((p) => !p)}
            >
              {showPausedRecurring ? 'Hide Paused' : 'Include Paused'}
            </button>
            {(() => {
              const totals = {};
              for (const b of recurring.byBrokerage) {
                if (brokerageFilter !== 'ALL' && b.brokerageName !== brokerageFilter) continue;
                for (const [ccy, amt] of Object.entries(b.monthlyTotalsByCurrency || {})) {
                  totals[ccy] = (totals[ccy] || 0) + amt;
                }
              }
              const summary = Object.entries(totals)
                .map(([ccy, amt]) => `~${formatCurrency(amt, ccy)} ${ccy}/mo`)
                .join(' · ');
              return summary ? (
                <span className="tabular-nums" style={{ marginLeft: 'auto', fontSize: 13, color: 'var(--text-secondary)' }}>
                  Total Est. Monthly: <strong style={{ color: 'var(--text-primary)' }}>{summary}</strong>
                </span>
              ) : null;
            })()}
          </div>

          {recurring.byBrokerage.length === 0 ? (
            <Card>
              <EmptyState
                title="No recurring purchases detected yet"
                description="Repeated BUY orders of the same stock/ETF and amount across 2+ dates will appear here automatically."
              />
            </Card>
          ) : (
            recurring.byBrokerage
              .filter((b) => brokerageFilter === 'ALL' || b.brokerageName === brokerageFilter)
              .map((broker) => {
                const visibleItems = showPausedRecurring
                  ? broker.items
                  : broker.items.filter((i) => i.isActive);
                if (visibleItems.length === 0) return null;

                const monthlySummary = Object.entries(broker.monthlyTotalsByCurrency)
                  .map(([ccy, amt]) => `~${formatCurrency(amt, ccy)} ${ccy}/mo`)
                  .join(' · ');

                return (
                  <Card
                    key={`rec-${broker.brokerageName}`}
                    title={broker.brokerageName}
                    subtitle={`${broker.activeCount} active recurring ${
                      broker.activeCount === 1 ? 'purchase' : 'purchases'
                    }${monthlySummary ? ` · ${monthlySummary}` : ''}`}
                  >
                    <div className={styles.tableWrap}>
                      <table className={styles.table}>
                        <thead>
                          <tr>
                            <th>Symbol</th>
                            <th>Account</th>
                            <th>Paid From</th>
                            <th className={styles.num}>Order Amount</th>
                            <th>Cadence</th>
                            <th className={styles.num}>Est. Monthly</th>
                            <th className={styles.num}>Executions</th>
                            <th>Last Buy</th>
                            <th>Balance Check</th>
                            <th>Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleItems.map((item) => {
                            const f = recurringFunding.byItemId.get(item.id);
                            return (
                            <tr
                              key={item.id}
                              style={
                                f?.status === 'insufficient'
                                  ? { background: 'rgba(239, 68, 68, 0.06)' }
                                  : undefined
                              }
                            >
                              <td>
                                <Link
                                  href={`/holdings/${encodeURIComponent(item.ticker)}`}
                                  className={styles.symbolLink}
                                >
                                  <InstrumentLogo
                                    symbol={item.ticker}
                                    securityName={item.symbol}
                                    size={26}
                                  />
                                  <strong>{item.symbol}</strong>
                                </Link>
                              </td>
                              <td>
                                <Link
                                  href={`/accounts/${encodeURIComponent(item.accountId)}`}
                                  className={styles.accountLink}
                                >
                                  {item.accountName}
                                </Link>
                              </td>
                              <td>
                                <span>{f?.paidFromLabel || item.accountName}</span>
                              </td>
                              <td className={`${styles.num} tabular-nums`}>
                                {formatCurrency(item.typicalAmount, item.currency)} {item.currency}
                              </td>
                              <td>
                                <Badge tone="blue">{item.cadence}</Badge>
                              </td>
                              <td className={`${styles.num} tabular-nums`}>
                                ~{formatCurrency(item.estimatedMonthly, item.currency)}/mo
                              </td>
                              <td className={`${styles.num} tabular-nums`}>{item.executionCount}</td>
                              <td className="tabular-nums">{formatShortDate(item.lastDate)}</td>
                              <td>
                                {!f?.hasAccountAccess ? (
                                  <Badge tone="neutral">No account access</Badge>
                                ) : f.status === 'insufficient' ? (
                                  <Badge tone="red" dot>
                                    Low cash ({formatCurrency(f.accountCashNative, f.accountCashCurrency)})
                                  </Badge>
                                ) : f.status === 'batch_shortfall' ? (
                                  <Badge tone="amber" dot>
                                    Batch short
                                  </Badge>
                                ) : f.status === 'paused' ? (
                                  <Badge tone="neutral">—</Badge>
                                ) : (
                                  <Badge tone="emerald">Covered</Badge>
                                )}
                              </td>
                              <td>
                                <Badge tone={item.isActive ? 'emerald' : 'amber'} dot>
                                  {item.isActive ? 'Active' : 'Paused'}
                                </Badge>
                              </td>
                            </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <div className={styles.mobileList}>
                      {visibleItems.map((item) => {
                        const f = recurringFunding.byItemId.get(item.id);
                        return (
                          <div
                            key={`mob-rec-${item.id}`}
                            className={styles.mobileCard}
                            style={
                              f?.status === 'insufficient'
                                ? { borderColor: 'rgba(239, 68, 68, 0.4)' }
                                : undefined
                            }
                          >
                            <div className={styles.mobileTop}>
                              <Link
                                href={`/holdings/${encodeURIComponent(item.ticker)}`}
                                className={styles.symbolLink}
                              >
                                <InstrumentLogo
                                  symbol={item.ticker}
                                  securityName={item.symbol}
                                  size={26}
                                />
                                <strong>{item.symbol}</strong>
                              </Link>
                              <strong className="tabular-nums">
                                {formatCurrency(item.typicalAmount, item.currency)} {item.currency}
                              </strong>
                            </div>
                            <div
                              style={{
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 3,
                                fontSize: 12,
                                color: 'var(--text-muted)',
                              }}
                            >
                              <div>
                                <Link
                                  href={`/accounts/${encodeURIComponent(item.accountId)}`}
                                  className={styles.accountLink}
                                >
                                  {item.accountName}
                                </Link>{' '}
                                · Paid from {f?.paidFromLabel || item.accountName}
                              </div>
                              <div className="tabular-nums">
                                ~{formatCurrency(item.estimatedMonthly, item.currency)}/mo · Last{' '}
                                {formatShortDate(item.lastDate)}
                              </div>
                            </div>
                            <div className={styles.mobileTop}>
                              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                <Badge tone="blue">{item.cadence}</Badge>
                                <Badge tone={item.isActive ? 'emerald' : 'amber'} dot>
                                  {item.isActive ? 'Active' : 'Paused'}
                                </Badge>
                              </div>
                              <div>
                                {!f?.hasAccountAccess ? (
                                  <Badge tone="neutral">No account access</Badge>
                                ) : f.status === 'insufficient' ? (
                                  <Badge tone="red" dot>
                                    Low cash ({formatCurrency(f.accountCashNative, f.accountCashCurrency)})
                                  </Badge>
                                ) : f.status === 'batch_shortfall' ? (
                                  <Badge tone="amber" dot>
                                    Batch short
                                  </Badge>
                                ) : f.status === 'paused' ? (
                                  <Badge tone="neutral">—</Badge>
                                ) : (
                                  <Badge tone="emerald">Covered</Badge>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </Card>
                );
              })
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
              placeholder="Search ticker, account, description..."
              className={`${styles.input} ${styles.searchInput}`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <FilterPillDropdown
            prefix="Brokerage:"
            ariaLabel="Filter by brokerage"
            align="left"
            value={brokerageFilter}
            options={[
              { value: 'ALL', label: 'All Brokerages' },
              ...brokerages.map((b) => ({ value: b, label: b })),
            ]}
            onChange={setBrokerageFilter}
          />

          <FilterPillDropdown
            prefix="Type:"
            ariaLabel="Filter by transaction type"
            align="left"
            value={typeFilter}
            options={[
              { value: 'ALL', label: 'All Types' },
              ...types.map((t) => ({ value: t, label: t })),
            ]}
            onChange={setTypeFilter}
          />

          <FilterPillDropdown
            prefix="Currency:"
            ariaLabel="Filter by currency"
            align="left"
            value={currencyFilter}
            options={[
              { value: 'ALL', label: 'CAD & USD' },
              { value: 'CAD', label: 'CAD' },
              { value: 'USD', label: 'USD' },
            ]}
            onChange={setCurrencyFilter}
          />

          {(search ||
            brokerageFilter !== 'ALL' ||
            typeFilter !== 'ALL' ||
            currencyFilter !== 'ALL') && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearch('');
                setBrokerageFilter('ALL');
                setTypeFilter('ALL');
                setCurrencyFilter('ALL');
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
                  {filtered.map((tx) => {
                    const isPositive = Number(tx.totalAmount) > 0;
                    return (
                      <tr
                        key={tx.id}
                        style={{ cursor: 'pointer' }}
                        onClick={() => setSelectedTx(tx)}
                      >
                        <td className="tabular-nums">{formatShortDate(tx.transactionDate)}</td>
                        <td>
                          <div>{tx.brokerageName}</div>
                          <div className={styles.muted}>{tx.accountName}</div>
                        </td>
                        <td>
                          {tx.ticker ? (
                            <Link
                              href={`/holdings/${encodeURIComponent(tx.ticker)}`}
                              className={styles.symbolLink}
                            >
                              <InstrumentLogo
                                symbol={tx.ticker}
                                securityName={formatSymbol(tx.ticker)}
                                size={24}
                              />
                              <strong>{formatSymbol(tx.ticker)}</strong>
                            </Link>
                          ) : (
                            <strong>—</strong>
                          )}
                        </td>
                        <td>
                          <Badge tone={typeTone(tx.transactionType)}>{tx.transactionType}</Badge>
                        </td>
                        <td className={`${styles.num} tabular-nums`}>
                          {tx.quantity ? formatQuantity(tx.quantity) : '—'}
                        </td>
                        <td className={`${styles.num} tabular-nums`}>
                          {tx.price ? formatCurrency(tx.price, tx.currency, { showCode: true }) : '—'}
                        </td>
                        <td className={`${styles.num} tabular-nums`}>
                          {tx.fees ? formatCurrency(tx.fees, tx.currency) : '—'}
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
                              {formatSignedCurrency(tx.totalAmount, tx.currency)}{' '}
                              <span className={styles.muted}>{tx.currency}</span>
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
              <ActivityFeed transactions={filtered} hideBalances={hideBalances} />
            </div>
          </>
        )}
      </Card>
        </>
      )}
      <TransactionDetailModal
        tx={selectedTx}
        onClose={() => setSelectedTx(null)}
        hideBalances={hideBalances}
      />
      <Modal
        open={Boolean(selectedFx)}
        onClose={() => setSelectedFx(null)}
        title={selectedFx ? `FX Conversion · ${selectedFx.direction}` : 'FX Conversion Details'}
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
                  {selectedFx.brokerageName} · {selectedFx.accountName}
                </div>
              </div>
              <div>
                <div className={styles.muted}>Rate Used vs. Mid-Rate</div>
                <div className="tabular-nums" style={{ fontWeight: 600 }}>
                  {selectedFx.impliedRate.toFixed(4)} vs. {selectedFx.midRate.toFixed(4)}
                </div>
              </div>
              <div>
                <div className={styles.muted}>Est. FX Cost Lost ({selectedFx.spreadPct.toFixed(2)}%)</div>
                <div className={`${styles.fxNegative} tabular-nums`} style={{ fontWeight: 700 }}>
                  {hideBalances ? '$••••' : `-${formatCurrency(selectedFx.costCad, 'CAD')}`}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontWeight: 600, fontSize: 12, color: 'var(--text-secondary)' }}>
                Paired Conversion Legs
              </div>
              {[
                { label: 'Outgoing Leg', leg: selectedFx.negLeg },
                { label: 'Incoming Leg', leg: selectedFx.posLeg },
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
                        {label} · {leg.transactionType}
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
  );
}
