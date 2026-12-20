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
  Settings2,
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
import {
  cleanAccountLabel,
  formatAccountBrokerLabel,
} from '@/lib/portfolio/accountLabel';
import {
  buildPortfolioSummary,
  computeEstimatedAccountReturns,
  computeEstimatedTotalReturn,
  convertCurrency,
  hasCompleteDepositHistory,
} from '@/lib/portfolio/calculator';
import { buildDividendAnalytics } from '@/lib/portfolio/dividends';
import { computeEstimatedHoldingReturn } from '@/lib/portfolio/holdingReturns';
import { computePortfolioSectorBreakdown } from '@/lib/portfolio/sectorBreakdown';
import {
  formatCurrency,
  formatPercent,
  formatShortDate,
  formatSignedCurrency,
  formatSymbol,
  HIDDEN_AMOUNT,
} from '@/utils/format';
import { KpiGrid } from './KpiGrid';
import { EditFavoritesModal } from './modals/EditFavoritesModal';
import styles from './DashboardClient.module.css';

function statusTone(status) {
  if (status === 'connected') return 'emerald';
  if (status === 'needs_reauth' || status === 'error') return 'red';
  if (status === 'manual') return 'blue';
  return 'neutral';
}

// Cash and investments per day, only for days where the cash amount was recorded.
function buildSplitHistory(snapshots, currency) {
  const history = { cash: [], invest: [] };
  for (const s of snapshots || []) {
    if (s.totalCashCad === null || s.totalCashCad === undefined) continue;
    const inUsd = currency === 'USD';
    if (inUsd && !(Number(s.fxRateUsed) > 0)) continue;
    const cash = inUsd ? Number(s.totalCashCad) / Number(s.fxRateUsed) : Number(s.totalCashCad);
    const total = Number(inUsd ? s.totalValueUsd : s.totalValueCad);
    if (!Number.isFinite(cash) || !Number.isFinite(total)) continue;
    history.cash.push(cash);
    history.invest.push(Math.max(0, total - cash));
  }
  return { cash: history.cash.slice(-30), invest: history.invest.slice(-30) };
}

function MiniAreaSvg({ values = [], stroke = '#4cd964', fillColor = '#4cd964', idSuffix = 'a' }) {
  const gid = useId();
  const gradId = `${gid}-${idSuffix}`;
  if (values.length < 2) {
    return <div className={styles.miniChartEmpty}>Chart appears once there is enough history</div>;
  }
  const pts = values;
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
  const { 
    displayCurrency, 
    setDisplayCurrency, 
    hideBalances, 
    toggleHideBalances,
    favoriteAccounts,
    setFavoriteAccounts
  } = usePreferences();
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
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

  const estimatedPortfolioReturn = useMemo(
    () =>
      computeEstimatedTotalReturn({
        transactions,
        currentValue: summary.totals.totalPortfolioDisplay,
        currency: displayCurrency,
        usdToCadRate: fxRate?.rate || null,
      }),
    [transactions, summary.totals.totalPortfolioDisplay, displayCurrency, fxRate]
  );

  const depositHistoryComplete = useMemo(
    () =>
      hasCompleteDepositHistory({
        summary,
        estimate: estimatedPortfolioReturn,
        accounts,
        transactions,
      }),
    [summary, estimatedPortfolioReturn, accounts, transactions]
  );
  const reliablePortfolioReturn = depositHistoryComplete ? estimatedPortfolioReturn : null;

  const maskOrFormat = (val, curr = displayCurrency) => {
    if (hideBalances) return HIDDEN_AMOUNT;
    return formatCurrency(val, curr);
  };

  const investDisplayValue = useMemo(() => {
    const total = summary.totals.totalPortfolioDisplay;
    const cash = summary.totals.totalCashDisplay ?? 0;
    if (total === null || total === undefined) return null;
    return Math.max(0, total - cash);
  }, [summary.totals.totalPortfolioDisplay, summary.totals.totalCashDisplay]);

  const splitHistory = useMemo(
    () => buildSplitHistory(snapshots, displayCurrency),
    [snapshots, displayCurrency]
  );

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
    const positionsBySymbol = new Map();
    for (const h of summary.holdings) {
      const sym = formatSymbol(h.ticker);
      if (!sym || sym === '—') continue;
      const position = positionsBySymbol.get(sym) || {
        value: 0,
        costBasis: 0,
        hasReliableCostBasis: true,
      };
      position.value += Number(h.marketValueDisplay || 0);
      if (h.costBasisReliable && h.costTotalNative !== null) {
        const costBasisDisplay = convertCurrency(
          h.costTotalNative,
          h.currency,
          displayCurrency,
          fxRate?.rate || null
        );
        if (costBasisDisplay === null) {
          position.hasReliableCostBasis = false;
        } else {
          position.costBasis += costBasisDisplay;
        }
      } else {
        position.hasReliableCostBasis = false;
      }
      positionsBySymbol.set(sym, position);
    }

    const all = [];
    for (const [symbol, position] of positionsBySymbol) {
      const returnEstimate = computeEstimatedHoldingReturn({
        ticker: symbol,
        transactions,
        currentValue: position.value,
        currentCostBasis: position.hasReliableCostBasis ? position.costBasis : null,
        currency: displayCurrency,
        usdToCadRate: fxRate?.rate || null,
      });
      if (returnEstimate === null) continue;
      all.push({ symbol, pct: returnEstimate.totalReturnPct });
    }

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
  }, [summary.holdings, transactions, displayCurrency, fxRate]);

  const activeAccountsWithReturn = useMemo(() => {
    const allProcessed = computeEstimatedAccountReturns({
      accounts,
      holdings,
      transactions,
      fxRate,
      displayCurrency,
    }).map((acct) => ({
      ...acct,
      shortLabel: cleanAccountLabel(acct),
    }));

    if (favoriteAccounts && favoriteAccounts.length > 0) {
      return favoriteAccounts
        .map((id) => allProcessed.find((a) => a.id === id))
        .filter(Boolean);
    }

    return allProcessed
      .sort((a, b) => Number(b.totalBalance || 0) - Number(a.totalBalance || 0))
      .slice(0, 8);
  }, [accounts, holdings, transactions, favoriteAccounts, fxRate, displayCurrency]);

  const sectorAllocation = useMemo(
    () => computePortfolioSectorBreakdown(summary.holdings),
    [summary.holdings]
  );

  // Gain on what is held today, so it matches the tile's value, which leaves out cash.
  const investReturnPct = summary.totals.unrealizedGainPct;
  const investReturnScope = summary.totals.hasIncompleteCostBasis
    ? `on ${summary.totals.reliableCostBasisCount} of ${summary.totals.totalHoldingsCount} positions`
    : 'on current holdings';
  const accountsWithCash = accounts.filter((a) => Number(a.cashBalance || 0) > 0).length;
  const hasFavorites = favoriteAccounts?.length > 0 && activeAccountsWithReturn.length > 0;
  const accountsHeading =
    activeAccountsWithReturn.length === accounts.length
      ? 'All accounts'
      : hasFavorites
        ? 'Favorite accounts'
        : 'Largest accounts';

  return (
    <div className={styles.page}>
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
              values={splitHistory.cash}
              stroke="#5b9cf6"
              fillColor="#5b9cf6"
              idSuffix="cash"
            />
          </div>
          <div className={styles.wsTileFoot}>
            {accountsWithCash} {accountsWithCash === 1 ? 'account' : 'accounts'} with cash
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
              values={splitHistory.invest}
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
              ? `${formatPercent(investReturnPct, { signed: true, decimals: 2 })} ${investReturnScope}`
              : `${summary.holdings.length} active positions`}
          </div>
        </Link>
      </section>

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
        <section
          className={styles.moversStrip}
          aria-label="Top positive and negative holdings by total return"
        >
          <span className={styles.moversLabel}>Top Movers (Holding Return)</span>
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

      <div className={styles.chartsRow}>
        <PerformanceAreaChart
          snapshots={snapshots}
          transactions={transactions}
          fxRate={fxRate}
          currency={displayCurrency}
          allTimeReturnPct={reliablePortfolioReturn?.totalReturnPct ?? null}
          isSample={isSample}
          chartStyle="account"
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

      {(!isCompact || showMobileAnalytics) && (
        <KpiGrid
          summary={summary}
          estimatedTotalReturn={reliablePortfolioReturn}
          depositHistoryIncomplete={estimatedPortfolioReturn !== null && !depositHistoryComplete}
        />
      )}

      <section className={styles.wsAccountsSection} aria-label={accountsHeading}>
        <div className={styles.wsSectionHeader}>
          <Link href="/accounts?tab=accounts" className={styles.wsSectionTitleLink}>
            <span>{accountsHeading}</span>
            {activeAccountsWithReturn.length < accounts.length && (
              <span className={styles.wsSectionCount}>
                {activeAccountsWithReturn.length} of {accounts.length}
              </span>
            )}
            <ChevronRight size={17} />
          </Link>

          <div className={styles.wsAccountControls}>
            <button
              className={styles.wsAccountFilterPill}
              onClick={() => setIsEditModalOpen(true)}
              aria-label="Edit favorites"
              title="Edit favorites"
            >
              <Settings2 size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className={styles.wsAccountListCard}>
          {activeAccountsWithReturn.length === 0 ? (
            <EmptyState
              title="No favorite accounts"
              description="Use the settings icon to pick accounts to show on your dashboard."
            />
          ) : (
            activeAccountsWithReturn.map((acct) => (
              <Link
                key={acct.id}
                href={`/accounts/${encodeURIComponent(acct.id)}`}
                className={styles.wsAccountRow}
              >
                <div className={styles.wsAccountLeft}>
                  <span className={styles.wsAccountTitle}>{acct.shortLabel}</span>
                  <span className={styles.wsAccountSub}>
                    {formatAccountBrokerLabel(acct)}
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
            ))
          )}
        </div>
      </section>

      {isEditModalOpen && (
        <EditFavoritesModal
          isOpen={isEditModalOpen}
          onClose={() => setIsEditModalOpen(false)}
          accounts={accounts}
          favoriteAccountIds={favoriteAccounts}
          onSave={setFavoriteAccounts}
        />
      )}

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
              accounts={accounts}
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
                <Link
                  key={item.id}
                  href={`/holdings/${encodeURIComponent(item.ticker)}`}
                  className={styles.holdingRow}
                >
                  <div style={{ minWidth: 0 }}>
                    <div
                      className={styles.holdingName}
                      title={item.securityName || item.ticker}
                    >
                      {formatSymbol(item.ticker)}
                    </div>
                    <div className={styles.holdingSub}>
                      {item.brokerageName}
                      {item.accountName ? ` · ${item.accountName}` : ''}{' '}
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
                </Link>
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
