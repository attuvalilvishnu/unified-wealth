'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { Plus, RefreshCw, Upload } from 'lucide-react';
import { AllocationDonutChart } from '@/components/charts/AllocationDonutChart';
import { PerformanceAreaChart } from '@/components/charts/PerformanceAreaChart';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { buildPortfolioSummary } from '@/lib/portfolio/calculator';
import { RelativeTime } from '@/components/common/RelativeTime';
import {
  formatCurrency,
  formatPercent,
  formatShortDate,
  formatSignedCurrency,
} from '@/utils/format';
import { HoldingsWatchStrip } from './HoldingsWatchStrip';
import { KpiGrid } from './KpiGrid';
import styles from './DashboardClient.module.css';

function statusTone(status) {
  if (status === 'connected') return 'emerald';
  if (status === 'needs_reauth' || status === 'error') return 'red';
  if (status === 'manual') return 'blue';
  return 'neutral';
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
  const { displayCurrency, setDisplayCurrency, user } = usePreferences();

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

  const greetingName = user?.displayName || user?.email?.split('@')[0] || 'Investor';

  return (
    <div className={styles.page}>
      <header className={styles.pageHeader}>
        <div className={styles.headingGroup}>
          <div className={styles.titleRow}>
            <h1 className={styles.h1}>Dashboard Overview</h1>
            {isSample && <Badge tone="amber">Sample Preview</Badge>}
          </div>
          <p className={styles.subtitle}>
            Welcome back, {greetingName}. Consolidated Questrade, Wealthsimple, and manual holdings.
          </p>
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

          <span className={`${styles.fxPill} tabular-nums`}>
            1 USD = {summary.fxRate.rate ? summary.fxRate.rate.toFixed(4) : 'Unavailable'} CAD
            {summary.fxRate.stale && summary.fxRate.rate ? ' (Cached)' : ''}
          </span>

          <Link href="/accounts?action=csv">
            <Button variant="secondary">
              <Upload size={15} />
              <span>Import CSV</span>
            </Button>
          </Link>

          {onSyncAll ? (
            <Button variant="primary" onClick={onSyncAll} disabled={syncing}>
              <RefreshCw size={15} />
              <span>{syncing ? 'Syncing…' : 'Sync Brokerages'}</span>
            </Button>
          ) : (
            <Link href="/holdings?action=add">
              <Button variant="primary">
                <Plus size={15} />
                <span>Add Holding</span>
              </Button>
            </Link>
          )}
        </div>
      </header>

      <KpiGrid summary={summary} />

      {syncMessage && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border-subtle)',
            background: 'var(--bg-surface-elevated)',
            fontSize: 13,
            color: 'var(--text-secondary)',
          }}
        >
          {syncMessage}
        </div>
      )}

      <div className={styles.chartsRow}>
        <PerformanceAreaChart
          snapshots={snapshots}
          transactions={transactions}
          fxRate={fxRate}
          currency={displayCurrency}
          isSample={isSample}
        />
        <AllocationDonutChart
          byAssetClass={summary.allocations.byAssetClass}
          byBrokerage={summary.allocations.byBrokerage}
          byCurrency={summary.allocations.byCurrency}
          currency={displayCurrency}
        />
      </div>

      <HoldingsWatchStrip holdings={summary.holdings} />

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
              description="Sync a connected brokerage or import a Questrade/Wealthsimple activity CSV."
            />
          ) : (
            <div className={styles.listStack}>
              {transactions.slice(0, 4).map((tx) => {
                const isInflow = Number(tx.totalAmount) > 0;
                return (
                  <div key={tx.id} className={styles.txRow}>
                    <div className={styles.txLeft}>
                      <span className={styles.txIcon}>
                        {(tx.ticker || tx.transactionType || 'TX').slice(0, 3)}
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div className={styles.txTitle}>
                          {tx.description || `${tx.transactionType} ${tx.ticker || ''}`}
                        </div>
                        <div className={styles.txMeta}>
                          {tx.brokerageName} · {formatShortDate(tx.transactionDate)}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`${styles.txAmount} ${
                        isInflow ? styles.txAmountPositive : ''
                      } tabular-nums`}
                    >
                      {formatSignedCurrency(tx.totalAmount, tx.currency)}
                    </span>
                  </div>
                );
              })}
            </div>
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
              description="Connect Questrade or Wealthsimple, upload a CSV, or add a manual holding."
            />
          ) : (
            <div className={styles.listStack}>
              {summary.topHoldings.map((item) => (
                <div key={item.id} className={styles.holdingRow}>
                  <div style={{ minWidth: 0 }}>
                    <div className={styles.holdingName}>
                      {item.securityName || item.ticker} ({item.ticker})
                    </div>
                    <div className={styles.holdingSub}>
                      {item.brokerageName} · {item.currency}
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
                    {formatCurrency(item.marketValueDisplay, displayCurrency)}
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
