'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, Eye, EyeOff, ListFilter, Plus } from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { EmptyState } from '@/components/common/EmptyState';
import { usePreferences } from '@/components/layout/PreferencesContext';
import {
  buildPortfolioSummary,
  computeNetDepositsInCurrency,
  computePerformanceMetrics,
} from '@/lib/portfolio/calculator';
import {
  formatCurrency,
  formatPercent,
  formatQuantity,
  formatSignedCurrency,
  formatSymbol,
} from '@/utils/format';
import styles from './PortfolioBreakdownView.module.css';

const RING_PALETTE = [
  '#b197fc', // soft lavender (primary slice like Blossom)
  '#96f2d7', // soft mint
  '#38d9a9', // vibrant teal
  '#a5b4fc', // periwinkle
  '#74c0fc', // sky blue
  '#8ce99a', // pastel green
  '#e2e8f0', // cash / neutral light
];

function getSymbolAvatarStyle(symbol) {
  const s = String(symbol || '').toUpperCase();
  if (s.startsWith('XEQT') || s.startsWith('XEI') || s.startsWith('XIC') || s.startsWith('X')) {
    return { bg: '#0b5cab', fg: '#ffffff' }; // iShares blue
  }
  if (s === 'SCHD' || s === 'SCHG') {
    return { bg: '#009ee2', fg: '#ffffff' }; // Schwab sky blue
  }
  if (s === 'VOO' || s === 'VFV' || s === 'VDY' || s === 'VTI' || s === 'VGT') {
    return { bg: '#991b1b', fg: '#ffffff' }; // Vanguard crimson
  }
  if (s === 'QQC' || s === 'QQQM' || s === 'SPMO') {
    return { bg: '#1e3a8a', fg: '#ffffff' }; // Invesco navy
  }
  if (s === 'NVDA' || s === 'YNVD') {
    return { bg: '#365314', fg: '#bef264' }; // NVIDIA green
  }
  if (s === 'BTC') {
    return { bg: '#ea580c', fg: '#ffffff' };
  }
  if (s === 'ETH') {
    return { bg: '#4338ca', fg: '#ffffff' };
  }
  if (s === 'OTHER') {
    return { bg: '#0a0a0a', fg: '#ffffff' };
  }
  if (s === 'CASH') {
    return { bg: '#ccfbf1', fg: '#0f766e' };
  }
  // Deterministic fallback palette
  const fallbacks = [
    { bg: '#1d4ed8', fg: '#ffffff' },
    { bg: '#6d28d9', fg: '#ffffff' },
    { bg: '#047857', fg: '#ffffff' },
    { bg: '#b45309', fg: '#ffffff' },
    { bg: '#be123c', fg: '#ffffff' },
  ];
  let hash = 0;
  for (let i = 0; i < s.length; i += 1) {
    hash = (hash * 31 + s.charCodeAt(i)) % fallbacks.length;
  }
  return fallbacks[hash];
}

function getAccountCategory(accountType) {
  const upper = String(accountType || '').trim().toUpperCase();
  if (upper === 'TFSA' || upper === 'RRSP' || upper === 'FHSA' || upper === 'RESP') {
    return upper;
  }
  return 'Others';
}

const PERIOD_OPTIONS = [
  { value: 'TODAY', label: 'Today' },
  { value: '1M', label: '1M' },
  { value: '3M', label: '3M' },
  { value: '1Y', label: '1Y' },
  { value: 'ALL', label: 'All time' },
];

function filterSnapshotsForPeriod(snapshots, period) {
  if (!Array.isArray(snapshots) || snapshots.length < 2) return [];
  const sorted = [...snapshots].sort((a, b) =>
    String(a.snapshotDate).localeCompare(String(b.snapshotDate))
  );
  if (period === 'TODAY') {
    return sorted.slice(-2);
  }
  if (period === 'ALL') {
    return sorted;
  }
  const latest = new Date(`${sorted[sorted.length - 1].snapshotDate}T00:00:00Z`);
  const cutoff = new Date(latest);
  if (period === '1M') cutoff.setUTCMonth(cutoff.getUTCMonth() - 1);
  else if (period === '3M') cutoff.setUTCMonth(cutoff.getUTCMonth() - 3);
  else if (period === '1Y') cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1);
  const cutoffStr = cutoff.toISOString().slice(0, 10);
  const subset = sorted.filter((s) => String(s.snapshotDate) >= cutoffStr);
  return subset.length >= 2 ? subset : sorted;
}

export function PortfolioBreakdownView({
  accounts = [],
  holdings = [],
  snapshots = [],
  transactions = [],
  fxRate = null,
  isSample = false,
}) {
  const { displayCurrency, setDisplayCurrency } = usePreferences();
  const [selectedBrokerage, setSelectedBrokerage] = useState('ALL');
  const [selectedAccountType, setSelectedAccountType] = useState('ALL');
  const [showTypeFilter, setShowTypeFilter] = useState(false);
  const [returnPeriod, setReturnPeriod] = useState('ALL');
  const [sortBy, setSortBy] = useState('value_desc');
  const [hideBalances, setHideBalances] = useState(false);
  const [hoveredSlice, setHoveredSlice] = useState(null);

  // Discover distinct brokerages from accounts & holdings
  const brokerageTabs = useMemo(() => {
    const names = new Set();
    for (const a of accounts) {
      if (a.brokerageName && (Number(a.totalBalance || 0) > 0 || Number(a.cashBalance || 0) > 0)) {
        names.add(a.brokerageName);
      }
    }
    for (const h of holdings) {
      if (h.brokerageName) names.add(h.brokerageName);
    }
    // Keep Wealthsimple & Questrade in consistent order if present
    const priority = ['Wealthsimple', 'Questrade'];
    const sorted = Array.from(names).sort((a, b) => {
      const iA = priority.indexOf(a);
      const iB = priority.indexOf(b);
      if (iA !== -1 && iB !== -1) return iA - iB;
      if (iA !== -1) return -1;
      if (iB !== -1) return 1;
      return a.localeCompare(b);
    });
    return sorted;
  }, [accounts, holdings]);

  // Filter accounts & holdings by selected brokerage tab + optional account type
  const { scopedAccounts, scopedHoldings } = useMemo(() => {
    const acctTypeById = new Map(accounts.map((a) => [a.id, getAccountCategory(a.accountType)]));

    const nextAccounts = accounts.filter((a) => {
      if (selectedBrokerage !== 'ALL' && a.brokerageName !== selectedBrokerage) return false;
      if (selectedAccountType !== 'ALL' && getAccountCategory(a.accountType) !== selectedAccountType) {
        return false;
      }
      return true;
    });

    const allowedAccountIds = new Set(nextAccounts.map((a) => a.id));

    const nextHoldings = holdings.filter((h) => {
      if (selectedBrokerage !== 'ALL' && h.brokerageName !== selectedBrokerage) return false;
      if (selectedAccountType !== 'ALL') {
        const cat = h.accountId && acctTypeById.has(h.accountId)
          ? acctTypeById.get(h.accountId)
          : getAccountCategory(h.accountType);
        if (cat !== selectedAccountType && !allowedAccountIds.has(h.accountId)) {
          return false;
        }
      }
      return true;
    });

    return { scopedAccounts: nextAccounts, scopedHoldings: nextHoldings };
  }, [accounts, holdings, selectedBrokerage, selectedAccountType]);

  // Full portfolio summary (used to anchor snapshot-based period return % when filtering tabs)
  const fullSummary = useMemo(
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

  const summary = useMemo(
    () =>
      buildPortfolioSummary({
        holdings: scopedHoldings,
        accounts: scopedAccounts,
        snapshots,
        fxRate,
        displayCurrency,
      }),
    [scopedHoldings, scopedAccounts, snapshots, fxRate, displayCurrency]
  );

  // Snapshot-derived period return (Today, 1M, 3M, 1Y)
  const snapshotPeriodReturn = useMemo(() => {
    if (returnPeriod === 'ALL') return null;

    // If holdings carry explicit dayChangePct (e.g. live quote or sample feed) and period is TODAY
    if (returnPeriod === 'TODAY') {
      let dayDeltaSum = 0;
      let baseSum = 0;
      let hasExplicitDay = false;
      for (const h of summary.holdings) {
        if (h.dayChangePct !== null && h.dayChangePct !== undefined && h.marketValueDisplay > 0) {
          hasExplicitDay = true;
          const pct = Number(h.dayChangePct);
          const prevVal = h.marketValueDisplay / (1 + pct / 100);
          dayDeltaSum += h.marketValueDisplay - prevVal;
          baseSum += prevVal;
        }
      }
      if (hasExplicitDay && baseSum > 0) {
        return {
          returnValForAll: dayDeltaSum,
          returnPct: (dayDeltaSum / baseSum) * 100,
          isScopedDirect: true,
        };
      }
    }

    const windowSnaps = filterSnapshotsForPeriod(snapshots, returnPeriod);
    if (windowSnaps.length < 2) {
      return { returnValForAll: 0, returnPct: 0, isScopedDirect: false };
    }

    if (returnPeriod === 'TODAY') {
      const prevSnap = windowSnaps[windowSnaps.length - 2];
      const prevVal = Number(
        displayCurrency === 'USD' ? prevSnap.totalValueUsd : prevSnap.totalValueCad
      );
      const currVal = Number(fullSummary.totals.totalPortfolioDisplay ?? 0);
      if (prevVal <= 0 || currVal <= 0) {
        return { returnValForAll: 0, returnPct: 0, isScopedDirect: false };
      }
      const flows = computeNetDepositsInCurrency(
        transactions,
        displayCurrency,
        fxRate?.rate || null,
        { startDate: prevSnap.snapshotDate }
      );
      const netFlow = flows.netDeposits ?? 0;
      const gain = currVal - prevVal - netFlow;
      const denom = prevVal + Math.max(netFlow, 0);
      return {
        returnValForAll: gain,
        returnPct: denom > 0 ? (gain / denom) * 100 : 0,
        isScopedDirect: false,
      };
    }

    const perf = computePerformanceMetrics({
      snapshots: windowSnaps,
      transactions,
      currency: displayCurrency,
      usdToCadRate: fxRate?.rate || null,
    });
    const val = perf.investmentReturnValue ?? perf.portfolioGrowthValue ?? 0;
    const pct = perf.investmentReturnPct ?? perf.portfolioGrowthPct ?? 0;
    return {
      returnValForAll: val,
      returnPct: pct,
      isScopedDirect: false,
    };
  }, [returnPeriod, summary.holdings, snapshots, transactions, displayCurrency, fxRate, fullSummary.totals.totalPortfolioDisplay]);

  // Consolidate holdings by normalized symbol (e.g. XEQT across TFSA + RRSP + FHSA)
  const consolidatedHoldings = useMemo(() => {
    const bySymbol = new Map();
    const totalPortfolioVal = Number(summary.totals.totalPortfolioDisplay || 0);

    for (const h of summary.holdings) {
      const symbol = formatSymbol(h.ticker);
      if (!symbol || symbol === '—') continue;

      const prev = bySymbol.get(symbol) || {
        symbol,
        quantity: 0,
        marketValueDisplay: 0,
        costDisplay: 0,
        gainDisplay: 0,
        dayGainDisplay: 0,
        hasDayChange: false,
        hasReliableCost: false,
        allCostsReliable: true,
        assetType: h.assetType || 'Other',
        brokerages: new Set(),
      };

      const mvDisp = Number(h.marketValueDisplay || 0);
      prev.quantity += Number(h.quantity || 0);
      prev.marketValueDisplay += mvDisp;
      if (h.brokerageName) prev.brokerages.add(h.brokerageName);

      if (h.dayChangePct !== null && h.dayChangePct !== undefined && mvDisp > 0) {
        const pct = Number(h.dayChangePct);
        const prevMv = mvDisp / (1 + pct / 100);
        prev.dayGainDisplay += mvDisp - prevMv;
        prev.hasDayChange = true;
      }

      if (h.costBasisReliable && h.unrealizedGainDisplay !== null) {
        const costDisp = Number(h.marketValueDisplay || 0) - Number(h.unrealizedGainDisplay || 0);
        prev.costDisplay += costDisp;
        prev.gainDisplay += Number(h.unrealizedGainDisplay || 0);
        prev.hasReliableCost = true;
      } else {
        prev.allCostsReliable = false;
      }

      bySymbol.set(symbol, prev);
    }

    const list = Array.from(bySymbol.values()).map((item) => {
      const weightPct =
        totalPortfolioVal > 0 ? (item.marketValueDisplay / totalPortfolioVal) * 100 : 0;

      let activeGainDisplay = null;
      let activeGainPct = null;

      if (returnPeriod === 'ALL') {
        if (item.hasReliableCost) {
          activeGainDisplay = item.gainDisplay;
          activeGainPct = item.costDisplay > 0 ? (item.gainDisplay / item.costDisplay) * 100 : null;
        }
      } else if (returnPeriod === 'TODAY' && item.hasDayChange) {
        activeGainDisplay = item.dayGainDisplay;
        const base = item.marketValueDisplay - item.dayGainDisplay;
        activeGainPct = base > 0 ? (item.dayGainDisplay / base) * 100 : 0;
      } else if (snapshotPeriodReturn) {
        const pct = snapshotPeriodReturn.returnPct || 0;
        const prevEst = pct > -99 ? item.marketValueDisplay / (1 + pct / 100) : item.marketValueDisplay;
        activeGainDisplay = item.marketValueDisplay - prevEst;
        activeGainPct = pct;
      }

      return {
        ...item,
        brokeragesList: Array.from(item.brokerages),
        weightPct,
        gainDisplay: activeGainDisplay ?? 0,
        gainPct: activeGainPct,
        hasDisplayPnl: activeGainDisplay !== null,
      };
    });

    return list;
  }, [summary.holdings, summary.totals.totalPortfolioDisplay, returnPeriod, snapshotPeriodReturn]);

  const sortedHoldings = useMemo(() => {
    const copy = [...consolidatedHoldings];
    if (sortBy === 'gain_desc') {
      return copy.sort((a, b) => (b.gainDisplay || -Infinity) - (a.gainDisplay || -Infinity));
    }
    if (sortBy === 'gain_asc') {
      return copy.sort((a, b) => (a.gainDisplay || Infinity) - (b.gainDisplay || Infinity));
    }
    if (sortBy === 'pct_desc') {
      return copy.sort((a, b) => (b.gainPct ?? -Infinity) - (a.gainPct ?? -Infinity));
    }
    if (sortBy === 'symbol_asc') {
      return copy.sort((a, b) => a.symbol.localeCompare(b.symbol));
    }
    return copy.sort((a, b) => b.marketValueDisplay - a.marketValueDisplay);
  }, [consolidatedHoldings, sortBy]);

  // Build Donut Ring Slices (Top 4-5 symbols + OTHER + CASH, matching Blossom ring!)
  const ringGeometry = useMemo(() => {
    const byValue = [...consolidatedHoldings]
      .filter((h) => h.marketValueDisplay > 0)
      .sort((a, b) => b.marketValueDisplay - a.marketValueDisplay);

    const cashDisplay = Math.max(0, Number(summary.totals.totalCashDisplay || 0));
    const total =
      byValue.reduce((sum, h) => sum + h.marketValueDisplay, 0) + cashDisplay;

    if (total <= 0) return null;

    const MAX_MAIN_SLICES = 4;
    const rawSlices = [];

    byValue.slice(0, MAX_MAIN_SLICES).forEach((h, idx) => {
      rawSlices.push({
        label: h.symbol,
        value: h.marketValueDisplay,
        pct: (h.marketValueDisplay / total) * 100,
        color: RING_PALETTE[idx % RING_PALETTE.length],
        gainDisplay: h.hasDisplayPnl ? h.gainDisplay : null,
        gainPct: h.gainPct,
      });
    });

    if (byValue.length > MAX_MAIN_SLICES) {
      const rest = byValue.slice(MAX_MAIN_SLICES);
      const otherVal = rest.reduce((s, h) => s + h.marketValueDisplay, 0);
      if (otherVal > 0) {
        rawSlices.push({
          label: 'OTHER',
          value: otherVal,
          pct: (otherVal / total) * 100,
          color: '#96f2d7',
          gainDisplay: null,
          gainPct: null,
        });
      }
    }

    if (cashDisplay > 0 && (cashDisplay / total) * 100 >= 0.4) {
      rawSlices.push({
        label: 'CASH',
        value: cashDisplay,
        pct: (cashDisplay / total) * 100,
        color: '#e2e8f0',
        gainDisplay: null,
        gainPct: null,
      });
    }

    const cx = 200;
    const cy = 190;
    const r = 122;
    const circumference = 2 * Math.PI * r;
    const gapDeg = rawSlices.length > 1 ? 2.4 : 0;
    const gapLen = (gapDeg / 360) * circumference;

    let cumulativePct = 0;
    const slices = rawSlices.map((s, index) => {
      const share = s.value / total;
      const rawLen = share * circumference;
      const strokeLength = Math.max(2, rawLen - gapLen);
      // Start at top (-90 deg) and go clockwise
      const startDeg = -90 + cumulativePct * 360 + gapDeg / 2;
      const midDeg = -90 + (cumulativePct + share / 2) * 360;
      const midRad = (midDeg * Math.PI) / 180;
      const dashOffset = -cumulativePct * circumference - gapLen / 2;
      cumulativePct += share;

      // Floating callout pill position right on the outer edge of the ring
      const pillRadius = r + 24;
      const pillX = cx + Math.cos(midRad) * pillRadius;
      const pillY = cy + Math.sin(midRad) * pillRadius;

      return {
        ...s,
        index,
        strokeLength,
        dashOffset,
        startDeg,
        midDeg,
        pillLeftPct: (pillX / 400) * 100,
        pillTopPct: (pillY / 380) * 100,
      };
    });

    return {
      cx,
      cy,
      r,
      circumference,
      total,
      slices,
    };
  }, [consolidatedHoldings, summary.totals.totalCashDisplay]);

  const maskOrFormat = (val, curr = displayCurrency, opts = {}) => {
    if (hideBalances) return '$••••••';
    return formatCurrency(val, curr, opts);
  };

  const activeSlice =
    hoveredSlice !== null && ringGeometry?.slices[hoveredSlice]
      ? ringGeometry.slices[hoveredSlice]
      : null;

  const scopedPeriodTotals = useMemo(() => {
    if (returnPeriod === 'ALL') {
      return {
        gainVal: summary.totals.unrealizedGainDisplay,
        gainPct: summary.totals.unrealizedGainPct,
      };
    }
    if (!snapshotPeriodReturn) {
      return { gainVal: 0, gainPct: 0 };
    }
    if (
      snapshotPeriodReturn.isScopedDirect ||
      (selectedBrokerage === 'ALL' && selectedAccountType === 'ALL')
    ) {
      return {
        gainVal: snapshotPeriodReturn.returnValForAll,
        gainPct: snapshotPeriodReturn.returnPct,
      };
    }
    // Scale period return % to the scoped tab's invested holdings value
    const scopedInvestedVal = consolidatedHoldings.reduce(
      (s, h) => s + h.marketValueDisplay,
      0
    );
    const pct = snapshotPeriodReturn.returnPct || 0;
    const prevEst = pct > -99 ? scopedInvestedVal / (1 + pct / 100) : scopedInvestedVal;
    return {
      gainVal: scopedInvestedVal - prevEst,
      gainPct: pct,
    };
  }, [
    returnPeriod,
    summary.totals.unrealizedGainDisplay,
    summary.totals.unrealizedGainPct,
    snapshotPeriodReturn,
    selectedBrokerage,
    selectedAccountType,
    consolidatedHoldings,
  ]);

  const centerAmount = activeSlice
    ? activeSlice.value
    : summary.totals.totalPortfolioDisplay;

  const centerGainVal = activeSlice
    ? activeSlice.gainDisplay
    : scopedPeriodTotals.gainVal;

  const centerGainPct = activeSlice
    ? activeSlice.gainPct
    : scopedPeriodTotals.gainPct;

  return (
    <div className={styles.page}>
      {/* Top Title & Controls */}
      <header className={styles.topHeader}>
        <div className={styles.titleWrap}>
          <h1 className={styles.pageTitle}>Portfolio</h1>
          {isSample && <Badge tone="amber">Sample Preview</Badge>}
        </div>

        <div className={styles.headerActions}>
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

          <Link href="/holdings?action=add">
            <Button variant="secondary" size="sm">
              <Plus size={14} />
              <span>Add</span>
            </Button>
          </Link>
        </div>
      </header>

      {/* Blossom-style Brokerage Tabs + Account Type Filter + Privacy Eye */}
      <div className={styles.tabsRow}>
        <div className={styles.tabsList} role="tablist" aria-label="Portfolio brokerage filter">
          <button
            type="button"
            role="tab"
            aria-selected={selectedBrokerage === 'ALL'}
            className={`${styles.tabBtn} ${selectedBrokerage === 'ALL' ? styles.tabBtnActive : ''}`}
            onClick={() => setSelectedBrokerage('ALL')}
          >
            All
          </button>
          {brokerageTabs.map((bName) => (
            <button
              key={bName}
              type="button"
              role="tab"
              aria-selected={selectedBrokerage === bName}
              className={`${styles.tabBtn} ${
                selectedBrokerage === bName ? styles.tabBtnActive : ''
              }`}
              onClick={() => setSelectedBrokerage(bName)}
            >
              {bName}
            </button>
          ))}
        </div>

        <div className={styles.tabRightTools}>
          <button
            type="button"
            className={`${styles.circleIconBtn} ${
              selectedAccountType !== 'ALL' ? styles.circleIconBtnActive : ''
            }`}
            onClick={() => setShowTypeFilter((v) => !v)}
            aria-label="Filter by account type"
            title="Filter by account type"
          >
            <ListFilter size={17} />
          </button>

          <button
            type="button"
            className={styles.circleIconBtn}
            onClick={() => setHideBalances((v) => !v)}
            aria-label={hideBalances ? 'Show balances' : 'Hide balances'}
            title={hideBalances ? 'Show balances' : 'Hide balances'}
          >
            {hideBalances ? <Eye size={17} /> : <EyeOff size={17} />}
          </button>
        </div>
      </div>

      {showTypeFilter && (
        <div className={styles.subTypePills} role="group" aria-label="Account type filter">
          {['ALL', 'TFSA', 'RRSP', 'FHSA', 'RESP', 'Others'].map((t) => (
            <button
              key={t}
              type="button"
              className={`${styles.typePill} ${
                selectedAccountType === t ? styles.typePillActive : ''
              }`}
              onClick={() => setSelectedAccountType(t)}
            >
              {t === 'ALL' ? 'All Accounts' : t}
            </button>
          ))}
        </div>
      )}

      {/* Portfolio Breakdown Donut Ring with Floating Badges */}
      <section className={styles.breakdownSection} aria-label="Portfolio breakdown chart">
        <h2 className={styles.sectionTitle}>Portfolio Breakdown</h2>

        {!ringGeometry ? (
          <div className={styles.emptyCard}>
            <EmptyState
              title="No holdings in this portfolio filter"
              description="Switch tabs above, sync your brokerages, or add a manual holding."
            />
          </div>
        ) : (
          <div className={styles.ringStage}>
            <div className={styles.ringContainer}>
              <svg
                viewBox="0 0 400 380"
                className={styles.ringSvg}
                role="img"
                aria-label="Portfolio breakdown donut chart"
              >
                <g transform={`rotate(-90 ${ringGeometry.cx} ${ringGeometry.cy})`}>
                  {ringGeometry.slices.map((slice) => (
                    <circle
                      key={`${slice.label}-${slice.index}`}
                      cx={ringGeometry.cx}
                      cy={ringGeometry.cy}
                      r={ringGeometry.r}
                      fill="none"
                      stroke={slice.color}
                      strokeWidth={hoveredSlice === slice.index ? 26 : 22}
                      strokeDasharray={`${slice.strokeLength} ${ringGeometry.circumference}`}
                      strokeDashoffset={slice.dashOffset}
                      className={styles.ringSegment}
                      onMouseEnter={() => setHoveredSlice(slice.index)}
                      onMouseLeave={() => setHoveredSlice(null)}
                    />
                  ))}
                </g>
              </svg>

              {/* Floating Callout Pill Badges around the Ring */}
              {ringGeometry.slices.map((slice) => {
                const avatar = getSymbolAvatarStyle(slice.label);
                return (
                  <button
                    key={`pill-${slice.label}-${slice.index}`}
                    type="button"
                    className={`${styles.floatingPill} ${
                      hoveredSlice === slice.index ? styles.floatingPillActive : ''
                    }`}
                    style={{
                      left: `${slice.pillLeftPct}%`,
                      top: `${slice.pillTopPct}%`,
                    }}
                    onMouseEnter={() => setHoveredSlice(slice.index)}
                    onMouseLeave={() => setHoveredSlice(null)}
                    onClick={() =>
                      setHoveredSlice((prev) => (prev === slice.index ? null : slice.index))
                    }
                  >
                    <span
                      className={styles.pillAvatar}
                      style={{ backgroundColor: avatar.bg, color: avatar.fg }}
                    >
                      {slice.label === 'CASH' ? '$' : slice.label.slice(0, 5)}
                    </span>
                    <span className="tabular-nums">{Math.round(slice.pct)}%</span>
                  </button>
                );
              })}

              {/* Center Total & Signed Gain/Loss */}
              <div className={styles.ringCenter}>
                <span className={`${styles.centerTotal} tabular-nums`}>
                  {maskOrFormat(centerAmount, displayCurrency, { decimals: 0 })}
                </span>

                {centerGainVal !== null && !hideBalances ? (
                  <span
                    className={`${
                      centerGainVal >= 0 ? styles.gainGreen : styles.gainRed
                    } ${styles.centerGain} tabular-nums`}
                  >
                    {formatSignedCurrency(centerGainVal, displayCurrency, { decimals: 0 })}
                    {centerGainPct !== null
                      ? ` (${formatPercent(centerGainPct, { signed: true, decimals: 2 })})`
                      : ''}
                  </span>
                ) : null}

                {activeSlice ? (
                  <span className={styles.centerSubLabel}>
                    {activeSlice.label} · {activeSlice.pct.toFixed(1)}%
                  </span>
                ) : (
                  <label className={styles.periodSelectWrap}>
                    <span className="sr-only">Return timeframe</span>
                    <select
                      aria-label="Return timeframe"
                      className={styles.periodSelect}
                      value={returnPeriod}
                      onChange={(e) => setReturnPeriod(e.target.value)}
                    >
                      {PERIOD_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={15} className={styles.periodChevron} aria-hidden="true" />
                  </label>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Consolidated Holdings List with +Green / -Red P&L */}
      <section className={styles.holdingsSection} aria-label="Consolidated holdings">
        <div className={styles.holdingsHeader}>
          <h2 className={styles.sectionTitle}>Holdings</h2>

          <label className={styles.sortPillWrap}>
            <span className="sr-only">Sort holdings</span>
            <select
              className={styles.sortSelect}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
            >
              <option value="value_desc">Total value</option>
              <option value="gain_desc">Top gain ($)</option>
              <option value="gain_asc">Top loss ($)</option>
              <option value="pct_desc">Return (%)</option>
              <option value="symbol_asc">Symbol (A–Z)</option>
            </select>
          </label>
        </div>

        {sortedHoldings.length === 0 ? (
          <div className={styles.emptyCard}>
            <EmptyState
              title="No ETFs or stocks found"
              description="No positions match the selected portfolio filter."
            />
          </div>
        ) : (
          <div className={styles.holdingsList}>
            {sortedHoldings.map((item) => {
              const avatar = getSymbolAvatarStyle(item.symbol);
              const isGain = (item.gainDisplay ?? 0) >= 0;

              return (
                <div key={item.symbol} className={styles.holdingRow}>
                  <div className={styles.holdingLeft}>
                    <span
                      className={styles.holdingAvatar}
                      style={{ backgroundColor: avatar.bg, color: avatar.fg }}
                    >
                      {item.symbol.slice(0, 4)}
                    </span>
                    <div className={styles.holdingMeta}>
                      <span className={styles.holdingSymbol}>{item.symbol}</span>
                      <span className={`${styles.holdingShares} tabular-nums`}>
                        {formatQuantity(item.quantity)} shares |{' '}
                        <strong className={styles.weightStrong}>
                          {item.weightPct.toFixed(1)}%
                        </strong>
                      </span>
                    </div>
                  </div>

                  <div className={styles.holdingRight}>
                    <span className={`${styles.holdingValue} tabular-nums`}>
                      {hideBalances
                        ? '$••••••'
                        : `${formatCurrency(item.marketValueDisplay, displayCurrency)} ${displayCurrency}`}
                    </span>

                    {item.hasDisplayPnl && !hideBalances ? (
                      <span
                        className={`${
                          isGain ? styles.gainGreen : styles.gainRed
                        } ${styles.holdingPnl} tabular-nums`}
                      >
                        {formatSignedCurrency(item.gainDisplay, displayCurrency)}
                        {item.gainPct !== null
                          ? ` (${formatPercent(item.gainPct, { signed: true, decimals: 2 })})`
                          : ''}
                      </span>
                    ) : (
                      <span className={styles.holdingPnlMuted}>
                        {hideBalances ? '••••' : item.brokeragesList.join(' · ')}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
