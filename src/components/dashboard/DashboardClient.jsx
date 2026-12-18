'use client';

import { useId, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Eye,
  EyeOff,
  Plus,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { HoldingsIllustration, TransactionsIllustration } from '@/components/common/EmptyIllustrations';
import { AllocationDonutChart } from '@/components/charts/AllocationDonutChart';
import { PerformanceAreaChart } from '@/components/charts/PerformanceAreaChart';
import { ActivityFeed } from '@/components/common/ActivityFeed';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { RelativeTime } from '@/components/common/RelativeTime';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { useCompactViewport } from '@/lib/hooks/useCompactViewport';
import { buildPortfolioSummary } from '@/lib/portfolio/calculator';
import { buildDividendAnalytics } from '@/lib/portfolio/dividends';
import { computePortfolioSectorBreakdown } from '@/lib/portfolio/sectorBreakdown';
import {
  formatCurrency,
  formatPercent,
  formatShortDate,
  formatSignedCurrency,
  formatSymbol,
} from '@/utils/format';
import { KpiGrid } from './KpiGrid';
import styles from './DashboardClient.module.css';

function statusTone(status) {
  if (status === 'connected') return 'emerald';
  if (status === 'needs_reauth' || status === 'error') return 'red';
  if (status === 'manual') return 'blue';
  return 'neutral';
}

function cleanAccountLabel(acct) {
  if (acct?.nickname && String(acct.nickname).trim()) {
    return String(acct.nickname).trim();
  }
  const rawType = String(acct.accountType || '').trim();
  const upper = rawType.toUpperCase();
  if (upper === 'TFSA' || upper === 'RRSP' || upper === 'FHSA' || upper === 'RESP') {
    return upper;
  }
  if (upper === 'PERSONAL') return 'Personal';
  if (upper === 'MSB') return 'Cash & Save';
  if (upper === 'CRYPTO') return 'Crypto';
  const stripped = String(acct.accountName || '')
    .replace(/^Wealthsimple\s+Trade\s+/i, '')
    .replace(/^Individual\s+/i, '')
    .trim();
  return stripped || rawType || 'Investment';
}

function MiniAreaSvg({ values = [], stroke = '#4cd964', fillColor = '#4cd964', idSuffix = 'a' }) {
  const gid = useId();
  const gradId = `${gid}-${idSuffix}`;
  const pts = values.length >= 2 ? values : [10, 10.4, 10.2, 10.8, 11.1, 11.0, 11.4];
  const w = 220;
  const h = 68;
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const range = max - min || 1;

  const coords = pts.map((v, i) => {
    const x = (i / (pts.length - 1)) * w;
    const y = 8 + (1 - (v - min) / range) * (h - 16);
    return [x, y];
  });

  const line = coords
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(' ');
  const area = `${line} L${w},${h} L0,${h} Z`;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className={styles.miniChartSvg}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={fillColor} stopOpacity="0.28" />
          <stop offset="100%" stopColor={fillColor} stopOpacity="0.0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradId})`} />
      <path
        d={line}
        fill="none"
        stroke={stroke}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function DashboardClient({
  accounts = [],
  holdings = [],
  transactions = [],
  snapshots = [],
  connections = [],
  fxRate,
  isSample = false,
  onSyncAll,
  syncing = false,
  syncMessage = '',
}) {
  const { displayCurrency, setDisplayCurrency, hideBalances, toggleHideBalances } =
    usePreferences();
  const [accountBrokerFilter, setAccountBrokerFilter] = useState('ALL');
  const [showAllAccounts, setShowAllAccounts] = useState(false);
  const [accountsCollapsed, setAccountsCollapsed] = useState(false);
  const isCompact = useCompactViewport(768);
  const [showMobileAnalytics, setShowMobileAnalytics] = useState(false);

  const summary = useMemo(
    () =>
      buildPortfolioSummary({
        holdings,
        accounts,
        snapshots,
        fxRate,
        displayCurrency,
      }),
    [holdings, accounts, snapshots, fxRate, displayCurrency]
  );

  const dividendSummary = useMemo(
    () =>
      buildDividendAnalytics({
        transactions,
        holdings,
        fxRate,
        displayCurrency,
      }),
    [transactions, holdings, fxRate, displayCurrency]
  );

  const maskOrFormat = (val, curr = displayCurrency) => {
    if (hideBalances) return '$••••••';
    return formatCurrency(val, curr);
  };

  const investDisplayValue = useMemo(() => {
    const total = summary.totals.totalPortfolioDisplay;
    const cash = summary.totals.totalCashDisplay ?? 0;
    if (total === null || total === undefined) return null;
    return Math.max(0, total - cash);
  }, [summary.totals.totalPortfolioDisplay, summary.totals.totalCashDisplay]);

  const snapshotSeries = useMemo(() => {
    if (!Array.isArray(snapshots) || snapshots.length < 2) return [];
    return snapshots.slice(-30).map((s) =>
      Number(displayCurrency === 'USD' ? s.totalValueUsd : s.totalValueCad)
    );
  }, [snapshots, displayCurrency]);

  const cashSeries = useMemo(() => {
    const base = Number(summary.totals.totalCashDisplay || 0);
    if (base <= 0) return [0, 0, 0, 0];
    return [base * 0.45, base * 0.45, base * 0.92, base * 0.92, base, base];
  }, [summary.totals.totalCashDisplay]);

  const distinctSymbols = useMemo(() => {
    const seen = new Set();
    const list = [];
    for (const h of summary.holdings) {
      const sym = formatSymbol(h.ticker);
      if (sym && sym !== '—' && !seen.has(sym)) {
        seen.add(sym);
        list.push(sym);
      }
    }
    return list;
  }, [summary.holdings]);

  const topMovers = useMemo(() => {
    const bySym = new Map();
    for (const h of summary.holdings) {
      const sym = formatSymbol(h.ticker);
      if (!sym || sym === '—' || h.unrealizedGainPct === null || h.unrealizedGainPct === undefined) {
        continue;
      }
      if (!bySym.has(sym)) {
        bySym.set(sym, {
          symbol: sym,
          pct: Number(h.unrealizedGainPct),
          value: Number(h.marketValueDisplay || 0),
        });
      }
    }
    const all = Array.from(bySym.values());
    return {
      gainers: all
        .filter((m) => m.pct >= 0)
        .sort((a, b) => b.pct - a.pct)
        .slice(0, 3),
      losers: all
        .filter((m) => m.pct < 0)
        .sort((a, b) => a.pct - b.pct)
        .slice(0, 3),
    };
  }, [summary.holdings]);

  const activeAccountsWithReturn = useMemo(() => {
    const gainByAccount = new Map();
    for (const h of summary.holdings) {
      if (!h.accountId || !h.costBasisReliable || h.costTotalNative === null) continue;
      const prev = gainByAccount.get(h.accountId) || { cost: 0, gain: 0 };
      prev.cost += Number(h.costTotalNative || 0);
      prev.gain += Number(h.unrealizedGainNative || 0);
      gainByAccount.set(h.accountId, prev);
    }

    const nonZero = accounts.filter(
      (a) => Number(a.totalBalance || 0) > 0 || Number(a.cashBalance || 0) > 0
    );
    const source = nonZero.length > 0 ? nonZero : accounts;

    return [...source]
      .sort((a, b) => Number(b.totalBalance || 0) - Number(a.totalBalance || 0))
      .slice(0, 8)
      .map((acct) => {
        const perf = gainByAccount.get(acct.id);
        const returnPct = perf && perf.cost > 0 ? (perf.gain / perf.cost) * 100 : null;
        return {
          ...acct,
          shortLabel: cleanAccountLabel(acct),
          returnPct,
        };
      });
  }, [accounts, summary.holdings]);

  const sectorAllocation = useMemo(
    () => computePortfolioSectorBreakdown(summary.holdings),
    [summary.holdings]
  );

  const investReturnPct = summary.totals.unrealizedGainPct;

  return (
    <div className={styles.page}>
      {/* Top compact utility bar */}
      <header className={styles.topUtilityBar}>
        <div className={styles.titleRow}>
          <h1 className={styles.eyebrowTitle}>Dashboard Overview</h1>
          {isSample && <Badge tone="amber">Sample Preview</Badge>}
          <span className={`${styles.fxPill} tabular-nums`}>
            1 USD = {summary.fxRate.rate ? summary.fxRate.rate.toFixed(4) : 'Unavailable'} CAD
            {summary.fxRate.stale && summary.fxRate.rate ? ' (Cached)' : ''}
          </span>
        </div>

        <div className={styles.controls}>
          <div className={styles.currencySwitch} role="group" aria-label="Display currency">
            {['CAD', 'USD'].map((curr) => (
              <button
                key={curr}
                type="button"
                className={`${styles.currencyBtn} ${
                  displayCurrency === curr ? styles.currencyBtnActive : ''
                }`}
                onClick={() => setDisplayCurrency(curr)}
              >
                {curr}
              </button>
            ))}
          </div>

          {!isCompact && (
            <Link href="/accounts?action=csv">
              <Button variant="secondary" size="sm">
                <Upload size={14} />
                <span>Import CSV</span>
              </Button>
            </Link>
          )}

          {onSyncAll ? (
            <Button variant="primary" size="sm" onClick={onSyncAll} disabled={syncing}>
              <RefreshCw size={14} />
              <span>{syncing ? 'Syncing…' : 'Sync'}</span>
            </Button>
          ) : (
            <Link href="/holdings?action=add">
              <Button variant="primary" size="sm">
                <Plus size={14} />
                <span>Add Holding</span>
              </Button>
            </Link>
          )}
        </div>
      </header>

      {/* Wealthsimple-style Centered Net Worth Hero */}
      <section className={styles.wsHero} aria-label="Net worth summary">
        <div className={styles.wsHeroValueRow}>
          <span className={`${styles.wsHeroAmount} tabular-nums`}>
            {maskOrFormat(summary.totals.totalPortfolioDisplay)}
          </span>
        </div>
        <Link href="/accounts" className={styles.wsNetWorthLink}>
          <span>Net worth ({displayCurrency})</span>
          <ChevronRight size={15} />
        </Link>
      </section>

      {syncMessage && <div className={styles.syncNotice}>{syncMessage}</div>}

      {/* Wealthsimple 2-up Split Cards: Cash & Save | Invest */}
      <section className={styles.wsSplitGrid} aria-label="Cash and investment overview">
        <Link href="/accounts/cash" className={styles.wsTile}>
          <div className={styles.wsTileTop}>
            <span className={styles.wsTileLabel}>Cash & Save</span>
            <span className={`${styles.wsTileValue} tabular-nums`}>
              {maskOrFormat(summary.totals.totalCashDisplay)}
            </span>
          </div>
          <div className={styles.wsTileChart}>
            <MiniAreaSvg
              values={cashSeries}
              stroke="#5b9cf6"
              fillColor="#5b9cf6"
              idSuffix="cash"
            />
          </div>
          <div className={styles.wsTileFoot}>
            {activeAccountsWithReturn.length}{' '}
            {activeAccountsWithReturn.length === 1 ? 'active account' : 'active accounts'}
          </div>
        </Link>

        <Link href="/portfolio" className={styles.wsTile}>
          <div className={styles.wsTileTop}>
            <span className={styles.wsTileLabel}>Invest</span>
            <span className={`${styles.wsTileValue} tabular-nums`}>
              {maskOrFormat(investDisplayValue)}
            </span>
          </div>
          <div className={styles.wsTileChart}>
            <MiniAreaSvg
              values={snapshotSeries}
              stroke={investReturnPct !== null && investReturnPct < 0 ? '#f87171' : '#4cd964'}
              fillColor={investReturnPct !== null && investReturnPct < 0 ? '#f87171' : '#4cd964'}
              idSuffix="invest"
            />
          </div>
          <div
            className={`${styles.wsTileFoot} ${
              investReturnPct !== null && investReturnPct >= 0
                ? styles.wsPositiveText
                : investReturnPct !== null && investReturnPct < 0
                  ? styles.wsAccountGainNeg
                  : ''
            } tabular-nums`}
          >
            {investReturnPct !== null
              ? `${formatPercent(investReturnPct, { signed: true, decimals: 2 })} all time`
              : `${summary.holdings.length} active positions`}
          </div>
        </Link>
      </section>

      {/* Wealthsimple "N holdings >" Pill Bar */}
      <Link href="/portfolio" className={styles.wsHoldingsBar}>
        <div className={styles.wsHoldingsLeft}>
          <div className={styles.wsBadgeStack} aria-hidden="true">
            {(distinctSymbols.length > 0 ? distinctSymbols.slice(0, 3) : ['ETF']).map(
              (sym, idx) => (
                <span
                  key={sym}
                  className={`${styles.wsStackChip} ${styles[`wsChipTone${idx}`] || ''}`}
                >
                  {sym.slice(0, 4)}
                </span>
              )
            )}
          </div>
          <span className={styles.wsHoldingsCount}>
            {distinctSymbols.length || summary.holdings.length}{' '}
            {(distinctSymbols.length || summary.holdings.length) === 1
              ? 'unique holding'
              : 'unique holdings'}
            {summary.holdings.length > distinctSymbols.length
              ? ` (${summary.holdings.length} positions)`
              : ''}
          </span>
        </div>
        <ChevronRight size={18} className={styles.wsChevron} />
      </Link>

      {/* Wealthsimple "Dividends >" Quick Summary Bar */}
      <Link href="/dividends" className={styles.wsHoldingsBar}>
        <div className={styles.wsHoldingsLeft}>
          <span className={`${styles.wsStackChip} ${styles.wsPositiveText}`} style={{ marginLeft: 0, borderColor: 'var(--accent-emerald-border)' }}>
            DIV
          </span>
          <div>
            <div className={styles.wsHoldingsCount}>
              Dividends · {maskOrFormat(dividendSummary.totals.totalEarned)} earned
            </div>
            <div className={`${styles.wsAccountSub} tabular-nums`}>
              Est. {dividendSummary.nextYear}:{' '}
              <span className={styles.wsPositiveText}>
                {maskOrFormat(dividendSummary.totals.expectedNextYear)}/yr
              </span>{' '}
              (~{maskOrFormat(dividendSummary.totals.expectedNextYearMonthly)}/mo)
            </div>
          </div>
        </div>
        <ChevronRight size={18} className={styles.wsChevron} />
      </Link>

      {(topMovers.gainers.length > 0 || topMovers.losers.length > 0) && (
        <section className={styles.moversStrip} aria-label="Top positive and negative holdings since purchase">
          <span className={styles.moversLabel}>Top Movers (Since Buy)</span>
          <div className={styles.moversRows}>
            {[
              { key: 'gainers', items: topMovers.gainers },
              { key: 'losers', items: topMovers.losers },
            ]
              .filter((group) => group.items.length > 0)
              .map((group) => (
                <div key={group.key} className={styles.moversRow}>
                  {group.items.map((m) => (
                    <Link
                      key={m.symbol}
                      href={`/holdings/${encodeURIComponent(m.symbol)}`}
                      className={styles.moverChip}
                    >
                      <span className={styles.moverSym}>{m.symbol}</span>
                      <span
                        className={`${
                          m.pct >= 0 ? styles.wsPositiveText : styles.wsNegativeText
                        } tabular-nums`}
                      >
                        {formatPercent(m.pct, { signed: true, decimals: 1 })}
                      </span>
                    </Link>
                  ))}
                </div>
              ))}
          </div>
        </section>
      )}

      {/* Detailed KPIs & Interactive Charts */}
      <div className={styles.chartsRow}>
        <PerformanceAreaChart
          snapshots={snapshots}
          transactions={transactions}
          fxRate={fxRate}
          currency={displayCurrency}
          isSample={isSample}
        />
        {(!isCompact || showMobileAnalytics) && (
          <AllocationDonutChart
            byAssetClass={summary.allocations.byAssetClass}
            byBrokerage={summary.allocations.byBrokerage}
            byCurrency={summary.allocations.byCurrency}
            bySector={sectorAllocation}
            currency={displayCurrency}
          />
        )}
      </div>

      {isCompact && (
        <button
          type="button"
          className={styles.mobileAnalyticsToggle}
          onClick={() => setShowMobileAnalytics((v) => !v)}
          aria-expanded={showMobileAnalytics}
        >
          <span>{showMobileAnalytics ? 'Hide Portfolio Metrics & Allocation' : 'Show Portfolio Metrics & Allocation'}</span>
          {showMobileAnalytics ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        </button>
      )}

      {(!isCompact || showMobileAnalytics) && <KpiGrid summary={summary} />}

      {/* Compact Collapsible Accounts Grid */}
      <section className={styles.wsAccountsSection} aria-label="All accounts">
        <div className={styles.wsSectionHeader}>
          <Link href="/accounts" className={styles.wsSectionTitleLink}>
            <span>All accounts ({activeAccountsWithReturn.length})</span>
            <ChevronRight size={17} />
          </Link>

          <div className={styles.wsAccountControls}>
            {Array.from(
              new Set(activeAccountsWithReturn.map((a) => a.brokerageName).filter(Boolean))
            ).length > 1 && (
              <>
                <button
                  type="button"
                  className={`${styles.wsAccountFilterPill} ${
                    accountBrokerFilter === 'ALL' ? styles.wsAccountFilterPillActive : ''
                  }`}
                  onClick={() => setAccountBrokerFilter('ALL')}
                >
                  All
                </button>
                {Array.from(
                  new Set(activeAccountsWithReturn.map((a) => a.brokerageName).filter(Boolean))
                ).map((b) => (
                  <button
                    key={b}
                    type="button"
                    className={`${styles.wsAccountFilterPill} ${
                      accountBrokerFilter === b ? styles.wsAccountFilterPillActive : ''
                    }`}
                    onClick={() => setAccountBrokerFilter(b)}
                  >
                    {b}
                  </button>
                ))}
              </>
            )}

            <button
              type="button"
              className={styles.wsAccountFilterPill}
              onClick={() => setAccountsCollapsed((prev) => !prev)}
              aria-expanded={!accountsCollapsed}
            >
              {accountsCollapsed ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  Expand <ChevronDown size={13} />
                </span>
              ) : (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  Collapse <ChevronUp size={13} />
                </span>
              )}
            </button>
          </div>
        </div>

        {!accountsCollapsed && (
          <>
            {activeAccountsWithReturn.length === 0 ? (
              <div style={{ padding: '20px' }}>
                <EmptyState
                  title="No accounts connected yet"
                  description="Connect Wealthsimple or Questrade on Accounts to view balances."
                />
              </div>
            ) : (
              (() => {
                const scoped =
                  accountBrokerFilter === 'ALL'
                    ? activeAccountsWithReturn
                    : activeAccountsWithReturn.filter(
                        (a) => a.brokerageName === accountBrokerFilter
                      );
                const visible = showAllAccounts ? scoped : scoped.slice(0, 6);
                return (
                  <>
                    <div className={styles.wsAccountListCard}>
                      {visible.map((acct) => (
                        <Link
                          key={acct.id}
                          href={`/accounts/${encodeURIComponent(acct.id)}`}
                          className={styles.wsAccountRow}
                        >
                          <div className={styles.wsAccountLeft}>
                            <span className={styles.wsAccountTitle}>{acct.shortLabel}</span>
                            <span className={styles.wsAccountSub}>
                              {acct.brokerageName} · {acct.currency}
                              {acct.maskedAccountNumber ? ` · ${acct.maskedAccountNumber}` : ''}
                            </span>
                          </div>
                          <div className={styles.wsAccountRight}>
                            <span className={`${styles.wsAccountBal} tabular-nums`}>
                              {maskOrFormat(acct.totalBalance, acct.currency)}
                            </span>
                            {acct.returnPct !== null && !hideBalances && (
                              <span
                                className={`${
                                  acct.returnPct >= 0
                                    ? styles.wsAccountGainPos
                                    : styles.wsAccountGainNeg
                                } tabular-nums`}
                              >
                                {acct.returnPct >= 0 ? '+ ' : '- '}
                                {Math.abs(acct.returnPct).toFixed(2)}% all time
                              </span>
                            )}
                          </div>
                        </Link>
                      ))}
                    </div>
                    {scoped.length > 6 && (
                      <div style={{ display: 'flex', justifyContent: 'center', marginTop: 4 }}>
                        <button
                          type="button"
                          className={styles.wsAccountFilterPill}
                          onClick={() => setShowAllAccounts((prev) => !prev)}
                        >
                          {showAllAccounts
                            ? 'Show fewer accounts'
                            : `Show all ${scoped.length} accounts`}
                        </button>
                      </div>
                    )}
                  </>
                );
              })()
            )}
          </>
        )}
      </section>

      <div className={styles.bottomRow}>
        <Card
          title="Recent Transactions"
          actions={
            <Link href="/transactions">
              <Button variant="secondary" size="sm" pill>
                View All
              </Button>
            </Link>
          }
        >
          {transactions.length === 0 ? (
            <EmptyState
              title="No transactions yet"
              illustration={<TransactionsIllustration />}
              description="Sync a connected brokerage or import a Questrade/Wealthsimple activity CSV."
            />
          ) : (
            <ActivityFeed
              transactions={transactions.slice(0, 5)}
              hideBalances={hideBalances}
              showAccount
            />
          )}
        </Card>

        <Card
          title="Top Holdings"
          actions={
            <Link href="/holdings">
              <Button variant="secondary" size="sm" pill>
                View All
              </Button>
            </Link>
          }
        >
          {summary.topHoldings.length === 0 ? (
            <EmptyState
              title="No holdings yet"
              illustration={<HoldingsIllustration />}
              description="Connect Questrade or Wealthsimple, upload a CSV, or add a manual holding."
            />
          ) : (
            <div className={styles.listStack}>
              {summary.topHoldings.map((item) => (
                <div key={item.id} className={styles.holdingRow}>
                  <div style={{ minWidth: 0 }}>
                    <div
                      className={styles.holdingName}
                      title={item.securityName || item.ticker}
                    >
                      {formatSymbol(item.ticker)}
                    </div>
                    <div className={styles.holdingSub}>
                      {item.brokerageName}
                      {item.accountType
                        ? ` · ${item.accountType}`
                        : item.accountName
                          ? ` · ${item.accountName}`
                          : ''}{' '}
                      · {item.currency}
                    </div>
                  </div>
                  <div className={styles.barTrack} aria-hidden="true">
                    <div
                      className={styles.barFill}
                      style={{ width: `${Math.min(Math.max(item.weightPct, 4), 100)}%` }}
                    />
                  </div>
                  <span className={`${styles.holdingPct} tabular-nums`}>
                    {formatPercent(item.weightPct, { decimals: 1 })}
                  </span>
                  <span className={`${styles.holdingVal} tabular-nums`}>
                    {maskOrFormat(item.marketValueDisplay, displayCurrency)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card
          title="Accounts & Sync Status"
          actions={
            <Link href="/accounts">
              <Button variant="secondary" size="sm" pill>
                Manage
              </Button>
            </Link>
          }
        >
          {connections.length === 0 ? (
            <EmptyState
              title="No brokerages linked"
              description="Link Questrade or Wealthsimple via SnapTrade or import a CSV."
            />
          ) : (
            <div className={styles.listStack}>
              {connections.map((conn) => (
                <div key={conn.id} className={styles.syncRow}>
                  <div className={styles.syncLeft}>
                    <div>
                      <div className={styles.syncName}>{conn.brokerageName}</div>
                      <div className={styles.syncTime}>
                        Synced <RelativeTime date={conn.lastSyncedAt} /> · {conn.accountCount}{' '}
                        {conn.accountCount === 1 ? 'account' : 'accounts'}
                      </div>
                    </div>
                  </div>
                  <Badge tone={statusTone(conn.connectionStatus)} dot>
                    {conn.connectionStatus === 'needs_reauth'
                      ? 'Re-auth'
                      : conn.connectionStatus}
                  </Badge>
                </div>
              ))}
              <div className={styles.txMeta}>
                FX source: {summary.fxRate.source}
                {summary.fxRate.recordedAt
                  ? ` (${formatShortDate(summary.fxRate.recordedAt)})`
                  : ''}
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
