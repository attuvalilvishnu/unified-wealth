'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowUpDown, Repeat, Search, Upload } from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { detectRecurringPurchases } from '@/lib/portfolio/recurringPurchases';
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

export function TransactionsView({ transactions = [], isSample = false }) {
  const [activeTab, setActiveTab] = useState('all');
  const [showPausedRecurring, setShowPausedRecurring] = useState(false);
  const [search, setSearch] = useState('');
  const [brokerageFilter, setBrokerageFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [currencyFilter, setCurrencyFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('date');
  const [sortDir, setSortDir] = useState('desc');

  const recurring = useMemo(() => detectRecurringPurchases(transactions), [transactions]);

  const brokerages = useMemo(
    () => Array.from(new Set(transactions.map((t) => t.brokerageName).filter(Boolean))),
    [transactions]
  );

  const types = useMemo(
    () => Array.from(new Set(transactions.map((t) => t.transactionType).filter(Boolean))),
    [transactions]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = transactions.filter((t) => {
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
  }, [transactions, search, brokerageFilter, typeFilter, currencyFilter, sortBy, sortDir]);

  const toggleSort = (col) => {
    if (sortBy === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(col);
      setSortDir('desc');
    }
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.h1}>Transactions</h1>
          <p className={styles.subtitle}>
            {filtered.length} recorded activities{isSample ? ' (Sample Data)' : ''}
          </p>
        </div>

        <Link href="/accounts?action=csv">
          <Button variant="secondary">
            <Upload size={15} />
            <span>Import Activity CSV</span>
          </Button>
        </Link>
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
          All Transactions ({transactions.length})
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
      </div>

      {activeTab === 'recurring' ? (
        <div className={styles.recurringSection}>
          <div className={styles.recurringToolbar}>
            <div className={styles.pillGroup} role="group" aria-label="Filter recurring purchases by brokerage">
              {['ALL', ...recurring.byBrokerage.map((b) => b.brokerageName)].map((b) => (
                <button
                  key={`rb-${b}`}
                  type="button"
                  className={`${styles.filterPill} ${
                    brokerageFilter === b ? styles.filterPillActive : ''
                  }`}
                  onClick={() => setBrokerageFilter(b)}
                >
                  {b === 'ALL' ? 'All Brokerages' : b}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={styles.filterPill}
              onClick={() => setShowPausedRecurring((p) => !p)}
            >
              {showPausedRecurring ? 'Hide Paused' : 'Include Paused'}
            </button>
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
                            <th className={styles.num}>Order Amount</th>
                            <th>Cadence</th>
                            <th className={styles.num}>Est. Monthly</th>
                            <th className={styles.num}>Executions</th>
                            <th>Last Buy</th>
                            <th>Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleItems.map((item) => (
                            <tr key={item.id}>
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
                                <Badge tone={item.isActive ? 'emerald' : 'neutral'}>
                                  {item.isActive ? 'Active' : 'Paused'}
                                </Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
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

          <select
            aria-label="Filter by brokerage"
            className={styles.select}
            value={brokerageFilter}
            onChange={(e) => setBrokerageFilter(e.target.value)}
          >
            <option value="ALL">All Brokerages</option>
            {brokerages.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by transaction type"
            className={styles.select}
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
          >
            <option value="ALL">All Types</option>
            {types.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by currency"
            className={styles.select}
            value={currencyFilter}
            onChange={(e) => setCurrencyFilter(e.target.value)}
          >
            <option value="ALL">CAD & USD</option>
            <option value="CAD">CAD</option>
            <option value="USD">USD</option>
          </select>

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
                      <tr key={tx.id}>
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
                          {tx.price ? formatCurrency(tx.price, tx.currency) : '—'}
                        </td>
                        <td className={`${styles.num} tabular-nums`}>
                          {tx.fees ? formatCurrency(tx.fees, tx.currency) : '—'}
                        </td>
                        <td
                          className={`${styles.num} tabular-nums ${
                            isPositive ? styles.positive : ''
                          }`}
                        >
                          {formatSignedCurrency(tx.totalAmount, tx.currency)}{' '}
                          <span className={styles.muted}>{tx.currency}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className={styles.mobileList}>
              {filtered.map((tx) => {
                const isPositive = Number(tx.totalAmount) > 0;
                return (
                  <article key={tx.id} className={styles.mobileCard}>
                    <div className={styles.mobileTop}>
                      <div>
                        <strong>
                          {tx.ticker ? formatSymbol(tx.ticker) : tx.description || tx.transactionType}
                        </strong>
                        <div className={styles.muted}>
                          {tx.brokerageName} · {tx.accountName}
                        </div>
                      </div>
                      <Badge tone={typeTone(tx.transactionType)}>{tx.transactionType}</Badge>
                    </div>
                    <div className={styles.mobileMeta}>
                      <span>{formatShortDate(tx.transactionDate)}</span>
                      <strong className={`tabular-nums ${isPositive ? styles.positive : ''}`}>
                        {formatSignedCurrency(tx.totalAmount, tx.currency)} {tx.currency}
                      </strong>
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}
      </Card>
        </>
      )}
    </div>
  );
}
