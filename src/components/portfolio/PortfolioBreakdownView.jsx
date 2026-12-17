'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  Landmark,
  Pencil,
  Wallet,
} from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { EmptyState } from '@/components/common/EmptyState';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { usePreferences } from '@/components/layout/PreferencesContext';
import {
  buildPortfolioSummary,
  computeNetDepositsInCurrency,
  computePerformanceMetrics,
} from '@/lib/portfolio/calculator';
import { analyzeTaxLocation } from '@/lib/portfolio/taxLocation';
import {
  formatCurrency,
  formatPercent,
  formatQuantity,
  formatSignedCurrency,
  formatSymbol,
} from '@/utils/format';
import styles from './PortfolioBreakdownView.module.css';

const RING_PALETTE = [
  '#2dd4bf', // vibrant teal (primary Blossom desktop slice)
  '#b197fc', // soft lavender
  '#96f2d7', // soft mint
  '#38d9a9', // emerald teal
  '#a5b4fc', // periwinkle
  '#74c0fc', // sky blue
  '#e2e8f0', // cash / neutral light
];

const ACCOUNT_TYPE_OPTIONS = [
  { value: 'ALL', label: 'All Accounts' },
  { value: 'TFSA', label: 'TFSA' },
  { value: 'RRSP', label: 'RRSP' },
  { value: 'FHSA', label: 'FHSA' },
  { value: 'RESP', label: 'RESP' },
  { value: 'Others', label: 'Others' },
];

const PERIOD_OPTIONS = [
  { value: 'TODAY', label: "Today's Return", shortLabel: 'Today' },
  { value: '1M', label: '1M Return', shortLabel: 'Past month' },
  { value: '3M', label: '3M Return', shortLabel: 'Past 3M' },
  { value: '1Y', label: '1Y Return', shortLabel: 'Past year' },
];

function getSymbolAvatarStyle(symbol) {
  const s = String(symbol || '').toUpperCase();
  if (s === 'OTHER') {
    return { bg: '#0a0a0a', fg: '#ffffff' };
  }
  if (s === 'CASH') {
    return { bg: '#ccfbf1', fg: '#0f766e' };
  }
  return { bg: '#1d4ed8', fg: '#ffffff' };
}

function getAccountCategory(accountType) {
  const upper = String(accountType || '').trim().toUpperCase();
  if (upper === 'TFSA' || upper === 'RRSP' || upper === 'FHSA' || upper === 'RESP') {
    return upper;
  }
  return 'Others';
}

function filterSnapshotsForPeriod(snapshots, period) {
  if (!Array.isArray(snapshots) || snapshots.length < 2) return [];
  const sorted = [...snapshots].sort((a, b) =>
    String(a.snapshotDate).localeCompare(String(b.snapshotDate))
  );
  if (period === 'TODAY') {
    return sorted.slice(-2);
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

function getSliceHref(slice) {
  if (!slice) return null;
  if (slice.label === 'CASH') return '/accounts/cash';
  if (slice.label === 'OTHER') return null;
  return `/holdings/${encodeURIComponent(slice.rawTicker || slice.label)}`;
}

export function PortfolioBreakdownView({
  accounts = [],
  holdings = [],
  snapshots = [],
  transactions = [],
  fxRate = null,
  isSample = false,
  initialLiveQuotes = {},
}) {
  const router = useRouter();
  const { displayCurrency, setDisplayCurrency, hideBalances, toggleHideBalances } =
    usePreferences();
  const [selectedBrokerage, setSelectedBrokerage] = useState('ALL');
  const [selectedAccountType, setSelectedAccountType] = useState('ALL');
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [liveQuotes, setLiveQuotes] = useState(initialLiveQuotes);
  const [returnPeriod, setReturnPeriod] = useState('TODAY');
  const [sortBy, setSortBy] = useState('value_desc');
  const [hoveredSlice, setHoveredSlice] = useState(null);
  const accountMenuRef = useRef(null);

  useEffect(() => {
    if (!accountMenuOpen) return undefined;

    const handleMouseDown = (event) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(event.target)) {
        setAccountMenuOpen(false);
      }
    };

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setAccountMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [accountMenuOpen]);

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
    const priority = ['Questrade', 'Wealthsimple'];
    return Array.from(names).sort((a, b) => {
      const iA = priority.indexOf(a);
      const iB = priority.indexOf(b);
      if (iA !== -1 && iB !== -1) return iA - iB;
      if (iA !== -1) return -1;
      if (iB !== -1) return 1;
      return a.localeCompare(b);
    });
  }, [accounts, holdings]);

  // Count accounts by category within the selected brokerage for the Showing dropdown
  const accountCountsByType = useMemo(() => {
    const counts = {
      ALL: 0,
      TFSA: 0,
      RRSP: 0,
      FHSA: 0,
      RESP: 0,
      Others: 0,
    };
    for (const a of accounts) {
      if (selectedBrokerage !== 'ALL' && a.brokerageName !== selectedBrokerage) continue;
      counts.ALL += 1;
      const cat = getAccountCategory(a.accountType);
      counts[cat] = (counts[cat] || 0) + 1;
    }
    return counts;
  }, [accounts, selectedBrokerage]);

  useEffect(() => {
    if (isSample || !holdings || holdings.length === 0) return undefined;
    const tickers = Array.from(
      new Set(
        holdings
          .filter((h) => String(h.assetType || '').toUpperCase() !== 'CASH')
          .map((h) => String(h.ticker || '').trim().toUpperCase())
          .filter(Boolean)
      )
    );
    if (tickers.length === 0) return undefined;

    let cancelled = false;
    fetch(`/api/instruments/quotes?symbols=${encodeURIComponent(tickers.join(','))}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!cancelled && json?.quotes) {
          setLiveQuotes(json.quotes);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [holdings, isSample]);

  const enrichedHoldings = useMemo(
    () =>
      holdings.map((h) => {
        if (h.dayChangePct !== null && h.dayChangePct !== undefined) return h;
        const sym = String(h.ticker || '').trim().toUpperCase();
        const q = liveQuotes[sym];
        if (!q || q.dayChangePct === null || q.dayChangePct === undefined) return h;
        return {
          ...h,
          dayChangePct: q.dayChangePct,
        };
      }),
    [holdings, liveQuotes]
  );

  // Filter accounts & holdings by selected brokerage tab + account type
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

    const nextHoldings = enrichedHoldings.filter((h) => {
      if (selectedBrokerage !== 'ALL' && h.brokerageName !== selectedBrokerage) return false;
      if (selectedAccountType !== 'ALL') {
        const cat =
          h.accountId && acctTypeById.has(h.accountId)
            ? acctTypeById.get(h.accountId)
            : getAccountCategory(h.accountType);
        if (cat !== selectedAccountType && !allowedAccountIds.has(h.accountId)) {
          return false;
        }
      }
      return true;
    });

    return { scopedAccounts: nextAccounts, scopedHoldings: nextHoldings };
  }, [accounts, enrichedHoldings, selectedBrokerage, selectedAccountType]);

  // Full portfolio summary anchors snapshot-derived return % when filtered
  const fullSummary = useMemo(
    () =>
      buildPortfolioSummary({
        holdings: enrichedHoldings,
        accounts,
        snapshots,
        fxRate,
        displayCurrency,
      }),
    [enrichedHoldings, accounts, snapshots, fxRate, displayCurrency]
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

  // Compute snapshot / quote-derived return for any period (TODAY, 1M, 3M, 1Y)
  const computeSnapshotWindowReturn = useCallback(
    (period) => {
      if (period === 'TODAY') {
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

      const windowSnaps = filterSnapshotsForPeriod(snapshots, period);
      if (windowSnaps.length < 2) {
        return { returnValForAll: 0, returnPct: 0, isScopedDirect: false };
      }

      if (period === 'TODAY') {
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
    },
    [
      summary.holdings,
      snapshots,
      transactions,
      displayCurrency,
      fxRate,
      fullSummary.totals.totalPortfolioDisplay,
    ]
  );

  const todayReturn = useMemo(
    () => computeSnapshotWindowReturn('TODAY'),
    [computeSnapshotWindowReturn]
  );

  const selectedPeriodReturn = useMemo(
    () =>
      returnPeriod === 'TODAY'
        ? todayReturn
        : computeSnapshotWindowReturn(returnPeriod),
    [returnPeriod, todayReturn, computeSnapshotWindowReturn]
  );

  // Consolidate holdings by normalized symbol with BOTH Today's Return and All-Time Return
  const consolidatedHoldings = useMemo(() => {
    const bySymbol = new Map();
    const totalPortfolioVal = Number(summary.totals.totalPortfolioDisplay || 0);

    for (const h of summary.holdings) {
      const symbol = formatSymbol(h.ticker);
      if (!symbol || symbol === '—') continue;

      const prev = bySymbol.get(symbol) || {
        symbol,
        rawTicker: h.ticker,
        securityName: h.securityName,
        quantity: 0,
        marketValueDisplay: 0,
        costDisplay: 0,
        allTimeGainAccum: 0,
        dayGainDisplay: 0,
        hasDayChange: false,
        hasReliableCost: false,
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
        const costDisp = mvDisp - Number(h.unrealizedGainDisplay || 0);
        prev.costDisplay += costDisp;
        prev.allTimeGainAccum += Number(h.unrealizedGainDisplay || 0);
        prev.hasReliableCost = true;
      }

      bySymbol.set(symbol, prev);
    }

    return Array.from(bySymbol.values()).map((item) => {
      const weightPct =
        totalPortfolioVal > 0 ? (item.marketValueDisplay / totalPortfolioVal) * 100 : 0;

      // Today's Return per row
      let todayGainDisplay = null;
      let todayGainPct = null;
      if (item.hasDayChange) {
        todayGainDisplay = item.dayGainDisplay;
        const base = item.marketValueDisplay - item.dayGainDisplay;
        todayGainPct = base > 0 ? (item.dayGainDisplay / base) * 100 : 0;
      } else if (todayReturn && item.marketValueDisplay > 0) {
        const pct = todayReturn.returnPct || 0;
        const prevEst =
          pct > -99 ? item.marketValueDisplay / (1 + pct / 100) : item.marketValueDisplay;
        todayGainDisplay = item.marketValueDisplay - prevEst;
        todayGainPct = pct;
      }

      // All-Time Return (Unrealized P&L) per row
      let allTimeGainDisplay = null;
      let allTimeGainPct = null;
      if (item.hasReliableCost) {
        allTimeGainDisplay = item.allTimeGainAccum;
        allTimeGainPct = item.costDisplay > 0 ? (item.allTimeGainAccum / item.costDisplay) * 100 : null;
      }

      return {
        ...item,
        brokeragesList: Array.from(item.brokerages),
        weightPct,
        todayGainDisplay: todayGainDisplay ?? 0,
        todayGainPct,
        hasTodayPnl: todayGainDisplay !== null,
        allTimeGainDisplay: allTimeGainDisplay ?? 0,
        allTimeGainPct,
        hasAllTimePnl: allTimeGainDisplay !== null,
        // Keep gainDisplay/gainPct mapped to All-Time for ring hover & sorting
        gainDisplay: allTimeGainDisplay ?? 0,
        gainPct: allTimeGainPct,
        hasDisplayPnl: allTimeGainDisplay !== null,
      };
    });
  }, [summary.holdings, summary.totals.totalPortfolioDisplay, todayReturn]);

  const sortedHoldings = useMemo(() => {
    const copy = [...consolidatedHoldings];
    if (sortBy === 'today_desc') {
      return copy.sort((a, b) => (b.todayGainDisplay ?? -Infinity) - (a.todayGainDisplay ?? -Infinity));
    }
    if (sortBy === 'gain_desc') {
      return copy.sort((a, b) => (b.allTimeGainDisplay ?? -Infinity) - (a.allTimeGainDisplay ?? -Infinity));
    }
    if (sortBy === 'gain_asc') {
      return copy.sort((a, b) => (a.allTimeGainDisplay ?? Infinity) - (b.allTimeGainDisplay ?? Infinity));
    }
    if (sortBy === 'pct_desc') {
      return copy.sort((a, b) => (b.allTimeGainPct ?? -Infinity) - (a.allTimeGainPct ?? -Infinity));
    }
    if (sortBy === 'symbol_asc') {
      return copy.sort((a, b) => a.symbol.localeCompare(b.symbol));
    }
    return copy.sort((a, b) => b.marketValueDisplay - a.marketValueDisplay);
  }, [consolidatedHoldings, sortBy]);

  // Build Donut Ring Slices (Top 4 symbols + OTHER + CASH)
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
        rawTicker: h.rawTicker,
        assetType: h.assetType,
        securityName: h.securityName,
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
          color: '#b197fc',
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
      const startDeg = -90 + cumulativePct * 360 + gapDeg / 2;
      const midDeg = -90 + (cumulativePct + share / 2) * 360;
      const midRad = (midDeg * Math.PI) / 180;
      const dashOffset = -cumulativePct * circumference - gapLen / 2;
      cumulativePct += share;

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

  // Period KPI totals (Today's Return / 1M / 3M / 1Y)
  const periodKpi = useMemo(() => {
    if (!selectedPeriodReturn) {
      return { gainVal: 0, gainPct: 0 };
    }
    if (
      selectedPeriodReturn.isScopedDirect ||
      (selectedBrokerage === 'ALL' && selectedAccountType === 'ALL')
    ) {
      return {
        gainVal: selectedPeriodReturn.returnValForAll,
        gainPct: selectedPeriodReturn.returnPct,
      };
    }
    const scopedInvestedVal = consolidatedHoldings.reduce(
      (s, h) => s + h.marketValueDisplay,
      0
    );
    const pct = selectedPeriodReturn.returnPct || 0;
    const prevEst = pct > -99 ? scopedInvestedVal / (1 + pct / 100) : scopedInvestedVal;
    return {
      gainVal: scopedInvestedVal - prevEst,
      gainPct: pct,
    };
  }, [selectedPeriodReturn, selectedBrokerage, selectedAccountType, consolidatedHoldings]);

  const taxAnalysis = useMemo(
    () =>
      analyzeTaxLocation({
        holdings: summary.holdings,
        fxRate,
        displayCurrency,
      }),
    [summary.holdings, fxRate, displayCurrency]
  );

  const [taxExpanded, setTaxExpanded] = useState(false);

  const maskOrFormat = (val, curr = displayCurrency, opts = {}) => {
    if (hideBalances) return '$••••••';
    return formatCurrency(val, curr, opts);
  };

  const activeSlice =
    hoveredSlice !== null && ringGeometry?.slices[hoveredSlice]
      ? ringGeometry.slices[hoveredSlice]
      : null;

  const centerAmount = activeSlice
    ? activeSlice.value
    : summary.totals.totalPortfolioDisplay;

  const activeAccountTypeLabel =
    ACCOUNT_TYPE_OPTIONS.find((opt) => opt.value === selectedAccountType)?.label ||
    'All Accounts';

  const activePeriodOption =
    PERIOD_OPTIONS.find((opt) => opt.value === returnPeriod) || PERIOD_OPTIONS[0];

  const allTimeGainVal = summary.totals.unrealizedGainDisplay;
  const allTimeGainPct = summary.totals.unrealizedGainPct;

  return (
    <div className={styles.page}>
      {/* Top Blossom Desktop Filter Bar */}
      <header className={styles.topBar}>
        <div className={styles.tabsCluster}>
          <div className={styles.tabsList} role="tablist" aria-label="Portfolio brokerage filter">
            <button
              type="button"
              role="tab"
              aria-selected={selectedBrokerage === 'ALL'}
              className={`${styles.tabBtn} ${
                selectedBrokerage === 'ALL' ? styles.tabBtnActive : ''
              }`}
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
          {isSample && <Badge tone="amber">Sample Preview</Badge>}
        </div>

        <div className={styles.topRightControls}>
          <FilterPillDropdown
            ariaLabel="Display currency"
            value={displayCurrency}
            isActive={false}
            options={[
              { value: 'CAD', label: '🇨🇦 CAD' },
              { value: 'USD', label: '🇺🇸 USD' },
            ]}
            onChange={setDisplayCurrency}
          />

          {/* Showing: Account Type Dropdown */}
          <div className={styles.accountDropdownWrap} ref={accountMenuRef}>
            <button
              type="button"
              aria-haspopup="listbox"
              aria-expanded={accountMenuOpen}
              aria-label="Filter by account type"
              className={`${styles.accountDropdownBtn} ${
                selectedAccountType !== 'ALL' ? styles.accountDropdownBtnActive : ''
              }`}
              onClick={() => setAccountMenuOpen((v) => !v)}
            >
              <span className={styles.dropdownPrefix}>Showing:</span>
              <span className={styles.dropdownCurrent}>{activeAccountTypeLabel}</span>
              <ChevronDown
                size={15}
                className={`${styles.dropdownChevron} ${
                  accountMenuOpen ? styles.dropdownChevronOpen : ''
                }`}
                aria-hidden="true"
              />
            </button>

            {accountMenuOpen && (
              <div
                role="listbox"
                aria-label="Account type options"
                className={styles.accountDropdownMenu}
              >
                {ACCOUNT_TYPE_OPTIONS.map((opt) => {
                  const isSelected = selectedAccountType === opt.value;
                  const count = accountCountsByType[opt.value] || 0;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={`${styles.accountOption} ${
                        isSelected ? styles.accountOptionActive : ''
                      }`}
                      onClick={() => {
                        setSelectedAccountType(opt.value);
                        setAccountMenuOpen(false);
                      }}
                    >
                      <span className={styles.accountOptionLeft}>
                        <span>{opt.label}</span>
                        <span className={`${styles.accountCountBadge} tabular-nums`}>
                          {count}
                        </span>
                      </span>
                      {isSelected && (
                        <Check size={14} className={styles.accountCheckIcon} aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Bento Summary Grid: Donut Card Left, Return KPIs + Quick Actions Right */}
      <section className={styles.bentoGrid} aria-label="Portfolio overview">
        {/* Left: Interactive Donut Card */}
        <div className={styles.donutCard}>
          <span className="sr-only">Portfolio Breakdown</span>
          {!ringGeometry ? (
            <EmptyState
              title="No holdings in this portfolio filter"
              description="Switch brokerage tabs, pick another account type, or add a holding."
            />
          ) : (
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
                      onClick={() => {
                        const href = getSliceHref(slice);
                        if (href) {
                          router.push(href);
                        } else {
                          setHoveredSlice((prev) => (prev === slice.index ? null : slice.index));
                        }
                      }}
                    />
                  ))}
                </g>
              </svg>

              {/* Floating Callout Pill Badges around the Ring */}
              {ringGeometry.slices.map((slice) => {
                const avatar = getSymbolAvatarStyle(slice.label);
                const sliceHref = getSliceHref(slice);
                const pillContent = (
                  <>
                    {slice.label !== 'OTHER' && slice.label !== 'CASH' ? (
                      <InstrumentLogo
                        symbol={slice.rawTicker || slice.label}
                        assetType={slice.assetType}
                        securityName={slice.securityName || slice.label}
                        size={30}
                        className={styles.pillAvatar}
                      />
                    ) : (
                      <span
                        className={styles.pillAvatar}
                        style={{ backgroundColor: avatar.bg, color: avatar.fg }}
                      >
                        {slice.label === 'CASH' ? '$' : slice.label.slice(0, 5)}
                      </span>
                    )}
                    <span className="tabular-nums">{slice.pct.toFixed(1)}%</span>
                  </>
                );

                if (sliceHref) {
                  return (
                    <Link
                      key={`pill-${slice.label}-${slice.index}`}
                      href={sliceHref}
                      className={`${styles.floatingPill} ${
                        hoveredSlice === slice.index ? styles.floatingPillActive : ''
                      }`}
                      style={{
                        left: `${slice.pillLeftPct}%`,
                        top: `${slice.pillTopPct}%`,
                      }}
                      aria-label={`${slice.label} ${slice.pct.toFixed(1)}% — view details`}
                      onMouseEnter={() => setHoveredSlice(slice.index)}
                      onMouseLeave={() => setHoveredSlice(null)}
                    >
                      {pillContent}
                    </Link>
                  );
                }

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
                    {pillContent}
                  </button>
                );
              })}

              {/* Center Portfolio Value */}
              <div className={styles.ringCenter}>
                <span className={`${styles.centerTotal} tabular-nums`}>
                  {maskOrFormat(centerAmount, displayCurrency, { decimals: 2 })}
                </span>
                <span className={styles.centerSubLabel}>
                  {activeSlice
                    ? `${activeSlice.label} · ${activeSlice.pct.toFixed(1)}%`
                    : 'Portfolio Value'}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Right: 2 Return KPI Cards + Quick Actions Bar */}
        <div className={styles.rightColumn}>
          <div className={styles.kpiRow}>
            {/* Card 1: Today's Return / Period Switcher */}
            <div className={styles.kpiCard}>
              <FilterPillDropdown
                ariaLabel="Return timeframe"
                align="left"
                isActive={returnPeriod !== 'TODAY'}
                value={returnPeriod}
                options={PERIOD_OPTIONS.map((opt) => ({
                  value: opt.value,
                  label: opt.label,
                }))}
                onChange={setReturnPeriod}
              />

              <span
                className={`${styles.kpiValue} ${
                  periodKpi.gainVal >= 0 ? styles.gainGreen : styles.gainRed
                } tabular-nums`}
              >
                {hideBalances
                  ? '$••••••'
                  : formatSignedCurrency(periodKpi.gainVal, displayCurrency)}
              </span>

              <div className={`${styles.kpiSubLine} tabular-nums`}>
                {hideBalances ? (
                  <span className={styles.kpiSubMuted}>••••</span>
                ) : (
                  <>
                    <span className={periodKpi.gainVal >= 0 ? styles.gainGreen : styles.gainRed}>
                      {formatPercent(periodKpi.gainPct, { signed: true, decimals: 2 })}
                    </span>
                    <span className={styles.kpiSubMuted}>{activePeriodOption.shortLabel}</span>
                  </>
                )}
              </div>
            </div>

            {/* Card 2: All-Time Return */}
            <div className={styles.kpiCard}>
              <span className={styles.kpiTitle}>All-Time Return</span>

              <span
                className={`${styles.kpiValue} ${
                  allTimeGainVal !== null
                    ? allTimeGainVal >= 0
                      ? styles.gainGreen
                      : styles.gainRed
                    : styles.kpiSubMuted
                } tabular-nums`}
              >
                {hideBalances
                  ? '$••••••'
                  : allTimeGainVal !== null
                    ? formatSignedCurrency(allTimeGainVal, displayCurrency)
                    : '—'}
              </span>

              <div className={`${styles.kpiSubLine} tabular-nums`}>
                {hideBalances ? (
                  <span className={styles.kpiSubMuted}>••••</span>
                ) : allTimeGainPct !== null ? (
                  <>
                    <span className={allTimeGainVal >= 0 ? styles.gainGreen : styles.gainRed}>
                      {formatPercent(allTimeGainPct, { signed: true, decimals: 2 })}
                    </span>
                    <span className={styles.kpiSubMuted}>All time</span>
                  </>
                ) : (
                  <span className={styles.kpiSubMuted}>Cost basis unavailable</span>
                )}
              </div>
            </div>
          </div>

          {/* Quick Actions Bar */}
          <div className={styles.actionsCard} role="group" aria-label="Portfolio quick actions">
            <Link href="/holdings?action=add" className={styles.quickAction}>
              <span className={`${styles.quickActionCircle} ${styles.circleTeal}`}>
                <Landmark size={20} aria-hidden="true" />
              </span>
              <span className={styles.quickActionLabel}>Add Investments</span>
            </Link>

            <Link href="/accounts" className={styles.quickAction}>
              <span className={`${styles.quickActionCircle} ${styles.circleAmber}`}>
                <Wallet size={20} aria-hidden="true" />
              </span>
              <span className={styles.quickActionLabel}>Accounts &amp; Cash</span>
            </Link>

            <button
              type="button"
              onClick={toggleHideBalances}
              aria-pressed={hideBalances}
              className={styles.quickAction}
            >
              <span
                className={`${styles.quickActionCircle} ${styles.circleIndigo} ${
                  hideBalances ? styles.circleIndigoActive : ''
                }`}
              >
                {hideBalances ? (
                  <Eye size={20} aria-hidden="true" />
                ) : (
                  <EyeOff size={20} aria-hidden="true" />
                )}
              </span>
              <span className={styles.quickActionLabel}>Holding visibility</span>
            </button>

            <Link href="/holdings" className={styles.quickAction}>
              <span className={`${styles.quickActionCircle} ${styles.circleOrange}`}>
                <Pencil size={20} aria-hidden="true" />
              </span>
              <span className={styles.quickActionLabel}>Edit Portfolio</span>
            </Link>
          </div>
        </div>
      </section>

      {taxAnalysis.totalUsValue > 0 && (
        <section
          aria-label="US withholding tax and asset location"
          style={{
            marginBottom: '16px',
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-lg)',
            padding: '12px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '8px',
            }}
          >
            <div>
              <h2 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)', margin: 0 }}>
                US Dividend Withholding &amp; Asset Location
              </h2>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '2px 0 0' }}>
                US-listed holdings in RRSP are exempt from the 15% IRS dividend withholding tax; TFSA/FHSA/RESP holdings are not recoverable.
              </p>
            </div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <Badge tone="emerald">
                RRSP Exempt: {maskOrFormat(taxAnalysis.rrspUsValue)}
              </Badge>
              {taxAnalysis.unrecoverableUsValue > 0 && (
                <Badge tone="amber">
                  TFSA/FHSA/RESP: {maskOrFormat(taxAnalysis.unrecoverableUsValue)} (Est. tax:{' '}
                  {maskOrFormat(taxAnalysis.estAnnualWithholdingDrag)}/yr)
                </Badge>
              )}
              {taxAnalysis.flaggedPositions.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTaxExpanded((prev) => !prev)}
                  style={{
                    background: 'none',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-sm)',
                    color: 'var(--text-secondary)',
                    fontSize: '11px',
                    padding: '3px 9px',
                    cursor: 'pointer',
                  }}
                >
                  {taxExpanded ? 'Hide breakdown' : `Details (${taxAnalysis.flaggedPositions.length})`}
                </button>
              )}
            </div>
          </div>

          {taxExpanded && taxAnalysis.flaggedPositions.length > 0 && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: '8px',
              }}
            >
              {taxAnalysis.flaggedPositions.map((pos) => (
                <div
                  key={pos.id}
                  style={{
                    backgroundColor: 'var(--bg-surface-elevated)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-md)',
                    padding: '10px 12px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '8px',
                    fontSize: '12px',
                  }}
                >
                  <div>
                    <strong style={{ color: 'var(--text-primary)' }}>{pos.ticker}</strong>{' '}
                    <span style={{ color: 'var(--text-muted)' }}>· {pos.accountType}</span>
                    <div style={{ color: 'var(--text-secondary)' }}>
                      {maskOrFormat(pos.marketValueDisplay)}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ color: 'var(--accent-amber, #f59e0b)', fontWeight: 600 }}>
                      -{maskOrFormat(pos.estTaxDrag)}/yr
                    </div>
                    <div style={{ color: 'var(--text-muted)', fontSize: '11px' }}>
                      15% on {pos.yieldPct.toFixed(1)}% yield
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Holdings Table */}
      <section className={styles.holdingsSection} aria-label="Consolidated holdings">
        <div className={styles.holdingsHeader}>
          <h2 className={styles.sectionTitle}>Holdings</h2>

          <FilterPillDropdown
            prefix="Sort:"
            ariaLabel="Sort holdings"
            isActive={sortBy !== 'value_desc'}
            value={sortBy}
            options={[
              { value: 'value_desc', label: 'Total value' },
              { value: 'today_desc', label: "Today's return" },
              { value: 'gain_desc', label: 'All-time gain ($)' },
              { value: 'gain_asc', label: 'All-time loss ($)' },
              { value: 'pct_desc', label: 'Return (%)' },
              { value: 'symbol_asc', label: 'Symbol (A–Z)' },
            ]}
            onChange={setSortBy}
          />
        </div>

        {sortedHoldings.length === 0 ? (
          <div className={styles.emptyCard}>
            <EmptyState
              title="No ETFs or stocks found"
              description="No positions match the selected brokerage or account type."
            />
          </div>
        ) : (
          <div className={styles.tableCard}>
            <div className={styles.tableHeader} role="row">
              <span>Holdings</span>
              <span className={styles.colRight}>% of portfolio</span>
              <span className={styles.colRight}>Position</span>
              <span className={styles.colRight}>Today&apos;s Return</span>
              <span className={styles.colRight}>All-Time Return</span>
            </div>

            <div className={styles.tableBody}>
              {sortedHoldings.map((item) => {
                const isTodayGain = (item.todayGainDisplay ?? 0) >= 0;
                const isAllTimeGain = (item.allTimeGainDisplay ?? 0) >= 0;
                const showSecurityName =
                  item.securityName &&
                  item.securityName.trim().toUpperCase() !== item.symbol.toUpperCase();

                return (
                  <Link
                    key={item.symbol}
                    href={`/holdings/${encodeURIComponent(item.rawTicker || item.symbol)}`}
                    className={styles.tableRow}
                  >
                    {/* Col 1: Holdings */}
                    <div className={styles.cellHolding}>
                      <InstrumentLogo
                        symbol={item.rawTicker || item.symbol}
                        assetType={item.assetType}
                        securityName={item.securityName || item.symbol}
                        size={44}
                        className={styles.holdingAvatar}
                      />
                      <div className={styles.holdingMeta}>
                        <span className={styles.holdingSymbol}>{item.symbol}</span>
                        {showSecurityName && (
                          <span className={styles.holdingName}>{item.securityName}</span>
                        )}
                      </div>
                    </div>

                    {/* Col 2: % of portfolio */}
                    <div className={`${styles.cellMetric} ${styles.colRight} tabular-nums`}>
                      <span className={styles.mobileColLabel}>Portfolio</span>
                      <span className={styles.weightText}>{item.weightPct.toFixed(2)}%</span>
                    </div>

                    {/* Col 3: Position */}
                    <div className={`${styles.cellStack} ${styles.colRight} tabular-nums`}>
                      <span className={styles.holdingValue}>
                        {hideBalances
                          ? '$••••••'
                          : `${formatCurrency(item.marketValueDisplay, displayCurrency)} ${displayCurrency}`}
                      </span>
                      <span className={styles.sharesBadge}>
                        {formatQuantity(item.quantity)} shares
                      </span>
                    </div>

                    {/* Col 4: Today's Return */}
                    <div className={`${styles.cellStack} ${styles.colRight} tabular-nums`}>
                      <span className={styles.mobileColLabel}>Today</span>
                      {hideBalances ? (
                        <span className={styles.holdingPnlMuted}>••••</span>
                      ) : item.hasTodayPnl ? (
                        <>
                          <span
                            className={`${styles.pnlPrimary} ${
                              isTodayGain ? styles.gainGreen : styles.gainRed
                            }`}
                          >
                            {formatSignedCurrency(item.todayGainDisplay, displayCurrency)}
                          </span>
                          {item.todayGainPct !== null && (
                            <span
                              className={`${styles.pnlSecondary} ${
                                isTodayGain ? styles.gainGreen : styles.gainRed
                              }`}
                            >
                              {formatPercent(item.todayGainPct, { signed: true, decimals: 2 })}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className={styles.holdingPnlMuted}>—</span>
                      )}
                    </div>

                    {/* Col 5: All-Time Return */}
                    <div className={`${styles.cellStack} ${styles.colRight} tabular-nums`}>
                      <span className={styles.mobileColLabel}>All-time</span>
                      {hideBalances ? (
                        <span className={styles.holdingPnlMuted}>••••</span>
                      ) : item.hasAllTimePnl ? (
                        <>
                          <span
                            className={`${styles.pnlPrimary} ${
                              isAllTimeGain ? styles.gainGreen : styles.gainRed
                            }`}
                          >
                            {formatSignedCurrency(item.allTimeGainDisplay, displayCurrency)}
                          </span>
                          {item.allTimeGainPct !== null && (
                            <span
                              className={`${styles.pnlSecondary} ${
                                isAllTimeGain ? styles.gainGreen : styles.gainRed
                              }`}
                            >
                              {formatPercent(item.allTimeGainPct, { signed: true, decimals: 2 })}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className={styles.holdingPnlMuted}>—</span>
                      )}
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
