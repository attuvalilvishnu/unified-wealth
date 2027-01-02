'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { PositionLink, positionHref } from '@/components/common/PositionLink';
import {
  CompareBar,
  CompareButton,
  PickMark,
  pickProps,
  useCompareSelect,
} from '@/components/common/CompareSelect';
import { useRouter } from 'next/navigation';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  PieChart,
  Rows3,
  Search,
} from 'lucide-react';
import { CurrencySwitch } from '@/components/common/CurrencySwitch';
import { PageHeader } from '@/components/common/PageHeader';
import { PillSwitch } from '@/components/common/PillSwitch';
import { SideRailLayout } from '@/components/common/SideRail';
import { Badge } from '@/components/common/Badge';
import { BrokerageTabs } from '@/components/common/BrokerageTabs';
import { useCompactViewport } from '@/lib/hooks/useCompactViewport';
import { compareBrokerages } from '@/lib/portfolio/brokerages';
import { EmptyState } from '@/components/common/EmptyState';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { Skeleton } from '@/components/common/Skeleton';
import { QuickViewButton, SymbolQuickView } from '@/components/common/SymbolQuickView';
import { WeekRange } from '@/components/common/WeekRange';
import { LoadingSpinner } from '@/components/common/PageSkeleton';
import { usePreferences } from '@/components/layout/PreferencesContext';
import {
  buildPortfolioSummary,
  computeInvestmentReturn,
  fillTransferAmounts,
} from '@/lib/portfolio/calculator';
import {
  computeDayChange,
  findDayChange,
  isMarketToday as isFromToday,
  marketDayName,
  quoteSymbolOf,
} from '@/lib/portfolio/dayChange';
import { useArrived } from '@/lib/hooks/useArrived';
import { useMarketRefresh } from '@/lib/hooks/useMarketRefresh';
import {
  buildDividendAnalytics,
  dividendsForPeriod,
  EXPECTED_PERIOD,
  formatPayoutCount,
} from '@/lib/portfolio/dividends';
import { buildFocusBreakdown } from '@/lib/portfolio/focus';
import { isMutualFund, planFundOf, statementGrowthOf } from '@/lib/portfolio/planAccounts';
import { computePeriodReturn, handAddedBrokerages } from '@/lib/portfolio/valuePoints';
import { analyzeTaxLocation } from '@/lib/portfolio/taxLocation';
import { useFundProfiles } from '@/lib/market/useFundProfiles';
import {
  formatCurrency,
  formatPercent,
  formatQuantity,
  formatShortDate,
  formatSignedCurrency,
  formatSymbol,
} from '@/utils/format';
import { RETURN_UNAVAILABLE_REASONS } from '@/components/dashboard/KpiGrid';
import { DividendBreakdown } from '@/components/dividends/DividendBreakdown';
import { DividendsHeading } from '@/components/dividends/DividendsHeading';
import { hoverProps, OTHER_SLICE_COLOR, RingSlices, sliceColor } from '@/components/charts/RingSlices';
import { BreakdownRing } from './BreakdownRing';
import styles from './PortfolioBreakdownView.module.css';

const ACCOUNT_TYPE_OPTIONS = [
  { value: 'ALL', label: 'All accounts' },
  { value: 'TFSA', label: 'TFSA' },
  { value: 'RRSP', label: 'RRSP' },
  { value: 'FHSA', label: 'FHSA' },
  { value: 'RESP', label: 'RESP' },
  { value: 'RPP', label: 'Pension (RPP)' },
  { value: 'Others', label: 'Others' },
];

const PERIOD_OPTIONS = [
  { value: 'TODAY' },
  { value: '1M', label: '1M Return', days: 30 },
  { value: '3M', label: '3M Return', days: 90 },
  { value: '1Y', label: '1Y Return', days: 365 },
];

/** Amounts that show as $0.00 are neither a gain nor a loss. */
const gainTone = (value) => {
  if (value === null || value === undefined || Math.abs(value) < 0.005) return styles.kpiSubMuted;
  return value > 0 ? styles.gainGreen : styles.gainRed;
};

// The page's two views: Overview (the chart, dividends and tax) and Holdings (the list). Kept in
// the browser for the next visit; #holdings (the Dashboard's "View all") opens Holdings.
const PAGE_VIEW_KEY = 'uw_portfolio_view_v1';
const PAGE_VIEWS = [
  ['overview', 'Overview'],
  ['holdings', 'Holdings'],
];
const pageViewListeners = new Set();
function subscribePageView(listener) {
  pageViewListeners.add(listener);
  window.addEventListener('storage', listener);
  window.addEventListener('hashchange', listener);
  return () => {
    pageViewListeners.delete(listener);
    window.removeEventListener('storage', listener);
    window.removeEventListener('hashchange', listener);
  };
}
function readPageView() {
  if (window.location.hash === '#holdings') return 'holdings';
  try {
    return window.localStorage.getItem(PAGE_VIEW_KEY) === 'holdings' ? 'holdings' : 'overview';
  } catch {
    return 'overview';
  }
}
function usePageView() {
  const view = useSyncExternalStore(subscribePageView, readPageView, () => 'overview');
  const pick = (next) => {
    try {
      window.localStorage.setItem(PAGE_VIEW_KEY, next);
    } catch {
      // Private mode: the hash still holds it for this visit
    }
    const { pathname, search } = window.location;
    window.history.replaceState(window.history.state, '', `${pathname}${search}${next === 'holdings' ? '#holdings' : ''}`);
    pageViewListeners.forEach((listener) => listener());
    window.scrollTo({ top: 0, behavior: 'instant' });
  };
  return [view, pick];
}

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
  if (upper === 'RPP') return 'RPP';
  return 'Others';
}

// Filters of the "By investment" ring. Everything that is not an ETF, a stock or a mutual fund, cash
// included, is in the last one, so the three always add up to the whole portfolio.
const TYPE_FILTERS = [
  { key: 'all', label: 'All', of: 'your whole portfolio' },
  { key: 'etf', label: 'ETFs', of: 'your ETFs' },
  { key: 'equity', label: 'Equity', of: 'your equity' },
  { key: 'mutual fund', label: 'Mutual funds', of: 'your mutual funds' },
  { key: 'other', label: 'Others', of: 'your other investments and cash' },
];

function typeFilterOf(holding) {
  const type = String(holding.assetType || '').toLowerCase();
  return type === 'etf' || type === 'equity' || type === 'mutual fund' ? type : 'other';
}

// Shares are shown with one decimal. Anything below this would read "0.0%", so it is left out.
const MIN_SHOWN_PCT = 0.05;

const PILL_NAMES = { OTHER: 'Other', CASH: 'Cash' };
const FOCUS_COLORS = { cash: 'var(--slice-cash)', other: OTHER_SLICE_COLOR };

function getSliceHref(slice) {
  if (!slice) return null;
  if (slice.label === 'CASH') return '/accounts/cash';
  if (slice.label === 'OTHER') return null;
  return positionHref(slice.rawTicker || slice.label);
}

/** What the holdings can be sorted by, and the column that shows it. */
const SORTS = {
  value: { column: 'value', value: (h) => h.marketValueDisplay },
  today_pct: { column: 'today', value: (h) => h.todayGainPct },
  today: { column: 'today', value: (h) => h.todayGainDisplay },
  pct: { column: 'allTime', value: (h) => h.allTimeGainPct },
  gain: { column: 'allTime', value: (h) => h.allTimeGainDisplay },
  dividends: { column: 'dividends', value: (h) => h.dividendsEarned },
  // How far up its 52-week range the price is, 0 at the low and 100 at the high
  range: {
    column: 'range',
    value: (h) =>
      h.range52 ? ((h.range52.price - h.range52.low) / (h.range52.high - h.range52.low)) * 100 : null,
  },
  symbol: { column: 'symbol', value: (h) => h.symbol },
};
const firstDirection = (by) => (by === 'symbol' ? 'asc' : 'desc');
const NO_TRANSACTIONS = [];

export function PortfolioBreakdownView({
  accounts = [],
  holdings = [],
  snapshots = [],
  transactions: transactionsProp = [],
  // The page streams the history: until it is in, returns and dividends shimmer.
  transactionsPromise,
  fxRate = null,
  isSample = false,
  initialLiveQuotes = {},
}) {
  const router = useRouter();
  const streamedTransactions = useArrived(transactionsPromise);
  const transactionsLoading = Boolean(transactionsPromise) && streamedTransactions === null;
  const transactions = transactionsPromise
    ? (streamedTransactions ?? NO_TRANSACTIONS)
    : transactionsProp;
  const { displayCurrency, setDisplayCurrency, hideBalances, showMutualFunds } =
    usePreferences();
  // Mutual funds (no live price) in the Holdings table: left out unless asked for, as set in Settings
  const [fundsShown, setFundsShown] = useState(Boolean(showMutualFunds));
  // The holding whose quick view is open
  const [quickView, setQuickView] = useState(null);
  // Picking holdings to compare
  const compare = useCompareSelect();
  // Laptops: CAD / USD at the end of the brokerage row, which stays in place
  const currencyInRow = !useCompactViewport(1000);
  const [selectedBrokerage, setSelectedBrokerage] = useState('ALL');
  const [selectedAccountType, setSelectedAccountType] = useState('ALL');
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [liveQuotes, setLiveQuotes] = useState(() =>
    isSample
      ? Object.fromEntries(
          holdings.map((h) => [
            quoteSymbolOf(h),
            {
              price: h.currentPrice,
              currency: h.currency,
              dayChangePct: h.dayChangePct,
              marketTime: new Date().toISOString(),
            },
          ])
        )
      : initialLiveQuotes
  );
  const [quotesIn, setQuotesIn] = useState(
    () => isSample || Object.keys(initialLiveQuotes).length > 0
  );
  const quotesLoading = !quotesIn && holdings.some((h) => quoteSymbolOf(h));
  const [returnPeriod, setReturnPeriod] = useState('TODAY');
  const [typeChoice, setTypeChoice] = useState('all');
  const [sort, setSort] = useState({ by: 'value', dir: 'desc' });
  // A return picked in the dropdown is shown without the other one.
  const [onlyReturn, setOnlyReturn] = useState(null); // 'today' | 'allTime' | null
  const [search, setSearch] = useState('');
  const [hoveredSlice, setHoveredSlice] = useState(null);
  const [ringView, setRingView] = useState('investment'); // 'investment' | 'other' | 'focus'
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

  // Every brokerage with an account gets a tab, an empty one too.
  const brokerageTabs = useMemo(() => {
    const names = new Set();
    for (const a of accounts) {
      if (a.brokerageName) names.add(a.brokerageName);
    }
    for (const h of holdings) {
      if (h.brokerageName) names.add(h.brokerageName);
    }
    return Array.from(names).sort(compareBrokerages);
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

  const marketRefresh = useMarketRefresh();
  useEffect(() => {
    if (isSample || !holdings || holdings.length === 0) return undefined;
    const tickers = [...new Set(holdings.map(quoteSymbolOf).filter(Boolean))];
    if (tickers.length === 0) return undefined;

    let cancelled = false;
    fetch(`/api/instruments/quotes?symbols=${encodeURIComponent(tickers.join(','))}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!cancelled && json?.quotes) {
          setLiveQuotes(json.quotes);
        }
      })
      .catch(() => {})
      .finally(() => !cancelled && setQuotesIn(true));

    return () => {
      cancelled = true;
    };
  }, [holdings, isSample, marketRefresh]);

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

    const nextHoldings = holdings.filter((h) => {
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
  }, [accounts, holdings, selectedBrokerage, selectedAccountType]);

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

  const isFiltered = selectedBrokerage !== 'ALL' || selectedAccountType !== 'ALL';

  const dayChange = useMemo(
    () => computeDayChange({ holdings: summary.holdings, quotes: liveQuotes }),
    [summary.holdings, liveQuotes]
  );
  const marketDay = dayChange?.day ?? null;
  const isMarketToday = isFromToday(marketDay);
  const marketDayText = marketDayName(marketDay);
  const dayReturnLabel = isMarketToday ? "Today's return" : 'Last market day';

  const scopedAccountIds = useMemo(() => new Set(scopedAccounts.map((a) => a.id)), [scopedAccounts]);

  // Same calculation as the Dividends page, so the two always agree.
  const [dividendPeriod, setDividendPeriod] = useState('ALL');
  const dividends = useMemo(() => {
    const analytics = buildDividendAnalytics({
      transactions: isFiltered
        ? transactions.filter((tx) => scopedAccountIds.has(tx.accountId))
        : transactions,
      holdings: scopedHoldings,
      fxRate,
      displayCurrency,
    });
    const bySymbol = new Map();
    for (const payout of analytics.payouts) {
      if (!payout.rawTicker) continue;
      bySymbol.set(payout.symbol, (bySymbol.get(payout.symbol) || 0) + payout.displayAmount);
    }
    return { ...analytics, bySymbol };
  }, [transactions, isFiltered, scopedAccountIds, scopedHoldings, fxRate, displayCurrency]);

  const allTimeReturn = useMemo(() => {
    return computeInvestmentReturn({
      accounts: scopedAccounts,
      holdings: scopedHoldings,
      transactions: isFiltered
        ? fillTransferAmounts(transactions).filter((tx) => scopedAccountIds.has(tx.accountId))
        : transactions,
      fxRate,
      displayCurrency,
    });
  }, [
    scopedAccounts,
    scopedAccountIds,
    scopedHoldings,
    transactions,
    isFiltered,
    fxRate,
    displayCurrency,
  ]);

  // Value over the selected period, without deposits
  const periodKpi = useMemo(() => {
    if (returnPeriod === 'TODAY') {
      return dayChange
        ? { gain: dayChange.amount, pct: dayChange.pct, note: marketDayText }
        : { gain: null, pct: null, note: 'Prices unavailable' };
    }
    // Past values are recorded for the whole portfolio only.
    if (isFiltered) return { gain: null, pct: null, note: 'Only for all accounts together' };
    const result = computePeriodReturn({
      snapshots,
      transactions,
      currency: displayCurrency,
      usdToCadRate: fxRate?.rate || null,
      days: PERIOD_OPTIONS.find((opt) => opt.value === returnPeriod)?.days,
      // A group plan added by hand: its value is money put in, not a gain
      handAdded: handAddedBrokerages(holdings),
      handAddedGrowth: statementGrowthOf(holdings),
    });
    return result
      ? { ...result, note: `since ${formatShortDate(result.since)}` }
      : { gain: null, pct: null, note: 'Not enough history yet' };
  }, [
    returnPeriod,
    dayChange,
    marketDayText,
    isFiltered,
    snapshots,
    transactions,
    displayCurrency,
    fxRate,
    holdings,
  ]);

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
        // A group plan's fund: its mix by asset class, and its name for the breakdown
        assetMix: h.assetMix || null,
        focusLabel: planFundOf(h)?.name || null,
        brokerages: new Set(),
        // The year's low and high from the live quote, with its price: null until one is in
        range52: null,
      };

      const mvDisp = Number(h.marketValueDisplay || 0);
      prev.quantity += Number(h.quantity || 0);
      prev.marketValueDisplay += mvDisp;
      if (h.brokerageName) prev.brokerages.add(h.brokerageName);

      // One whose market was closed that day shows its own last market day's change, named
      const change = findDayChange(h, liveQuotes);
      const quote = liveQuotes[quoteSymbolOf(h)];
      if (!prev.range52 && quote && quote.currency === h.currency) {
        const low = Number(quote.fiftyTwoWeekLow);
        const high = Number(quote.fiftyTwoWeekHigh);
        const price = Number(quote.price);
        if (low > 0 && high > low && price > 0) {
          prev.range52 = { low, high, price, currency: quote.currency };
        }
      }
      if (change && mvDisp > 0 && (!prev.dayOf || prev.dayOf === change.day)) {
        const prevMv = mvDisp / (1 + change.pct / 100);
        prev.dayGainDisplay += mvDisp - prevMv;
        prev.hasDayChange = true;
        prev.dayOf = change.day;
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

      // Today's Return per row (only when real per-symbol daily change is available)
      let todayGainDisplay = null;
      let todayGainPct = null;
      if (item.hasDayChange) {
        todayGainDisplay = item.dayGainDisplay;
        const base = item.marketValueDisplay - item.dayGainDisplay;
        todayGainPct = base > 0 ? (item.dayGainDisplay / base) * 100 : 0;
      }

      // All-Time Return per row
      let allTimeGainDisplay = null;
      let allTimeGainPct = null;
      if (item.hasReliableCost) {
        allTimeGainDisplay = item.allTimeGainAccum;
        allTimeGainPct = item.costDisplay > 0 ? (item.allTimeGainAccum / item.costDisplay) * 100 : null;
      }

      return {
        ...item,
        dividendsEarned: dividends.bySymbol.get(item.symbol) || 0,
        brokeragesList: Array.from(item.brokerages),
        weightPct,
        todayGainDisplay: todayGainDisplay ?? 0,
        todayGainPct,
        hasTodayPnl: todayGainDisplay !== null,
        // The day of the change, when not the day the rest are from
        todayOtherDay:
          todayGainDisplay !== null && item.dayOf !== marketDay ? marketDayName(item.dayOf) : null,
        allTimeGainDisplay: allTimeGainDisplay ?? 0,
        allTimeGainPct,
        hasAllTimePnl: allTimeGainDisplay !== null,
        // Keep gainDisplay/gainPct mapped to All-Time for ring hover & sorting
        gainDisplay: allTimeGainDisplay ?? 0,
        gainPct: allTimeGainPct,
        hasDisplayPnl: allTimeGainDisplay !== null,
      };
    });
  }, [summary.holdings, summary.totals.totalPortfolioDisplay, liveQuotes, marketDay, dividends]);

  const sortedHoldings = useMemo(() => {
    const { value } = SORTS[sort.by];
    const direction = sort.dir === 'asc' ? 1 : -1;
    return [...consolidatedHoldings].sort((a, b) => {
      const [left, right] = [value(a), value(b)];
      // Without a known return it goes last, whichever way the list is sorted.
      if (left == null || right == null) return (left == null) - (right == null);
      return direction * (typeof left === 'string' ? left.localeCompare(right) : left - right);
    });
  }, [consolidatedHoldings, sort]);

  const cashTotal = Math.max(0, Number(summary.totals.totalCashDisplay || 0));
  const wholeTotal =
    cashTotal + consolidatedHoldings.reduce((sum, h) => sum + Math.max(0, h.marketValueDisplay), 0);
  const typeFilters = useMemo(() => {
    const values = { etf: 0, equity: 0, other: cashTotal };
    for (const h of consolidatedHoldings) {
      values[typeFilterOf(h)] += Math.max(0, h.marketValueDisplay);
    }
    // Less than a cent would read "$0.00".
    const shown = TYPE_FILTERS.filter(({ key }) => values[key] >= 0.005);
    return shown.length > 1 ? [TYPE_FILTERS[0], ...shown] : [];
  }, [consolidatedHoldings, cashTotal]);
  // Belongs to the "By investment" ring, and an account filter can leave nothing of the type.
  const typeFilter =
    (ringView !== 'focus' && typeFilters.find(({ key }) => key === typeChoice)) || TYPE_FILTERS[0];
  const typeKey = typeFilter.key;

  const query = search.trim().toLowerCase();
  const fundOf = (h) => isMutualFund({ ticker: h.rawTicker || h.symbol, assetType: h.assetType });
  const hasFunds = sortedHoldings.some(fundOf);
  const typeHoldings = (
    typeKey === 'all' ? sortedHoldings : sortedHoldings.filter((h) => typeFilterOf(h) === typeKey)
  ).filter((h) => fundsShown || !fundOf(h));
  const visibleHoldings = query
    ? typeHoldings.filter((item) =>
        [item.symbol, item.rawTicker, item.securityName].some((text) =>
          String(text || '').toLowerCase().includes(query)
        )
      )
    : typeHoldings;

  const focusSlices = useMemo(
    () =>
      buildFocusBreakdown({
        holdings: consolidatedHoldings,
        cash: Number(summary.totals.totalCashDisplay || 0),
      }).map((group) => ({
        ...group,
        detail: group.symbols.join(', '),
        pct: group.share * 100,
        color: FOCUS_COLORS[group.key] || sliceColor(group.colorIndex),
      })),
    [consolidatedHoldings, summary.totals.totalCashDisplay]
  );

  // Build Donut Ring Slices (Top 4 symbols + OTHER + CASH)
  const ringGeometry = useMemo(() => {
    const byValue = [...consolidatedHoldings]
      .filter((h) => h.marketValueDisplay > 0 && (typeKey === 'all' || typeFilterOf(h) === typeKey))
      .sort((a, b) => b.marketValueDisplay - a.marketValueDisplay);

    const cashDisplay = typeKey === 'all' || typeKey === 'other' ? cashTotal : 0;
    const total =
      byValue.reduce((sum, h) => sum + h.marketValueDisplay, 0) + cashDisplay;

    if (total <= 0) return null;

    // A single investment left over is shown itself, not as "Other".
    const MAX_MAIN_SLICES = byValue.length === 5 ? 5 : 4;
    const rawSlices = [];
    let others = [];

    byValue.slice(0, MAX_MAIN_SLICES).forEach((h, idx) => {
      rawSlices.push({
        label: h.symbol,
        rawTicker: h.rawTicker,
        assetType: h.assetType,
        securityName: h.securityName,
        value: h.marketValueDisplay,
        pct: (h.marketValueDisplay / total) * 100,
        color: sliceColor(idx),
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
          color: OTHER_SLICE_COLOR,
          gainDisplay: null,
          gainPct: null,
        });
        others = rest.map((h, idx) => ({
          key: h.symbol,
          label: h.symbol,
          detail: h.securityName,
          value: h.marketValueDisplay,
          share: h.marketValueDisplay / otherVal,
          pct: (h.marketValueDisplay / total) * 100,
          color: sliceColor(idx),
          href: positionHref(h.rawTicker || h.symbol),
        }));
      }
    }

    if (cashDisplay > 0 && (cashDisplay / total) * 100 >= 0.4) {
      rawSlices.push({
        label: 'CASH',
        value: cashDisplay,
        pct: (cashDisplay / total) * 100,
        color: 'var(--slice-cash)',
        gainDisplay: null,
        gainPct: null,
      });
    }

    const cx = 200;
    const cy = 190;
    const r = 122;

    let cumulativePct = 0;
    const slices = rawSlices.filter((s) => s.pct >= MIN_SHOWN_PCT).map((s, index) => {
      const share = s.value / total;
      const midDeg = -90 + (cumulativePct + share / 2) * 360;
      const midRad = (midDeg * Math.PI) / 180;
      cumulativePct += share;

      const pillRadius = r + 24;
      // Moves the labels at the sides outwards, off the amount in the middle.
      const pillShift = Math.cos(midRad) * 20;
      const pillX = cx + Math.cos(midRad) * pillRadius;
      const pillY = cy + Math.sin(midRad) * pillRadius;

      return {
        ...s,
        index,
        share,
        pillLeftPct: (pillX / 400) * 100,
        pillShift,
        pillTopPct: (pillY / 380) * 100,
      };
    });

    return {
      cx,
      cy,
      r,
      total,
      slices,
      others,
    };
  }, [consolidatedHoldings, cashTotal, typeKey]);

  // Each US holding's dividend yield, live from Yahoo
  const fundProfiles = useFundProfiles((summary.holdings || []).map((h) => h.ticker));
  const taxAnalysis = useMemo(
    () =>
      analyzeTaxLocation({
        holdings: summary.holdings,
        fxRate,
        displayCurrency,
        profiles: fundProfiles,
      }),
    [summary.holdings, fxRate, displayCurrency, fundProfiles]
  );

  const [taxExpanded, setTaxExpanded] = useState(false);
  const [pageView, pickPageView] = usePageView();

  // "View all" on the Dashboard links to #holdings, which is not on the page yet while it loads.
  const holdingsRef = useRef(null);
  // What is above the list differs per brokerage, so without this the list would jump away.
  const holdingsTop = useRef(null);
  const changeBrokerage = (name) => {
    const top = holdingsRef.current?.getBoundingClientRect().top;
    holdingsTop.current = top < window.innerHeight / 2 ? top : null;
    setSelectedBrokerage(name);
  };
  useLayoutEffect(() => {
    if (holdingsTop.current === null) return;
    const moved = holdingsRef.current.getBoundingClientRect().top - holdingsTop.current;
    holdingsTop.current = null;
    if (moved) window.scrollBy({ top: moved, behavior: 'instant' });
  }, [selectedBrokerage]);

  const maskOrFormat = (val, curr = displayCurrency, opts = {}) => {
    if (hideBalances) return '$••••••';
    return formatCurrency(val, curr, opts);
  };

  // A filter can leave nothing to group as "Other".
  const showOthers = ringView === 'other' && ringGeometry?.others.length > 0;
  const openRing = (view) => {
    setRingView(view);
    setHoveredSlice(null);
  };

  const typeSharePct = wholeTotal > 0 ? ((ringGeometry?.total || 0) / wholeTotal) * 100 : 0;

  const activeSlice =
    hoveredSlice !== null && ringGeometry?.slices[hoveredSlice]
      ? ringGeometry.slices[hoveredSlice]
      : null;

  const centerAmount = activeSlice
    ? activeSlice.value
    : typeKey === 'all'
      ? summary.totals.totalPortfolioDisplay
      : ringGeometry?.total || 0;

  const activeAccountTypeLabel =
    ACCOUNT_TYPE_OPTIONS.find((opt) => opt.value === selectedAccountType)?.label ||
    'All accounts';

  const allTimeEstimate = allTimeReturn.estimate;
  // Today's figure waits for prices; the longer periods for the transaction history.
  const periodLoading = returnPeriod === 'TODAY' ? quotesLoading : transactionsLoading;
  const periodDividends = dividendsForPeriod(dividends, dividendPeriod);
  // Explains why the holdings below can add up to less than the total.
  const heldSymbols = new Set(consolidatedHoldings.map((h) => h.symbol));
  const dividendsNotHeld = periodDividends.payouts
    .filter((p) => !p.rawTicker || !heldSymbols.has(p.symbol))
    .reduce((sum, p) => sum + p.displayAmount, 0);

  // A phone has room for the columns of Top holdings on the Dashboard. Dividends take the
  // place of the day when the list is sorted by them.
  const sortedColumn = SORTS[sort.by].column;
  const phoneColumn = sortedColumn === 'dividends' ? 'dividends' : 'today';
  const chooseSort = (by) => {
    const { column } = SORTS[by];
    setSort({ by, dir: firstDirection(by) });
    setOnlyReturn(column === 'today' || column === 'allTime' ? column : null);
  };
  // A second tap on a heading turns the order around, so the worst come first.
  const sortByColumn = (by) => {
    if (SORTS[by].column === sortedColumn) {
      setSort({ by: sort.by, dir: sort.dir === 'asc' ? 'desc' : 'asc' });
      return;
    }
    setSort({ by, dir: firstDirection(by) });
    setOnlyReturn(null);
  };
  const heading = (label, phoneLabel) => (
    <>
      <span className={styles.wideLabel}>{label}</span>
      <span className={styles.phoneLabel} aria-hidden="true">
        {phoneLabel}
      </span>
    </>
  );

  const sortHeading = (by, label, phoneLabel) => {
    const isSorted = SORTS[by].column === sortedColumn;
    const Arrow = sort.dir === 'asc' ? ArrowUp : ArrowDown;
    return (
      <button
        type="button"
        className={`${styles.sortHeading} ${isSorted ? styles.sortHeadingActive : ''}`}
        aria-pressed={isSorted}
        onClick={() => sortByColumn(by)}
      >
        {heading(label, phoneLabel)}
        {isSorted && (
          <>
            <Arrow size={12} aria-hidden="true" />
            <span className="sr-only">{sort.dir === 'asc' ? 'lowest first' : 'highest first'}</span>
          </>
        )}
      </button>
    );
  };

  // The quick view steps through the holdings as the table lists them (those with a market price)
  const quickList = visibleHoldings.filter((h) => positionHref(h.rawTicker || h.symbol));
  const quickAt = quickView ? quickList.findIndex((h) => h.symbol === quickView.symbol) : -1;
  const quickStep = (at) =>
    quickAt >= 0 && quickList[at]
      ? { symbol: quickList[at].rawTicker || quickList[at].symbol, open: () => setQuickView(quickList[at]) }
      : null;
  const pageViewCounts = { holdings: typeHoldings.length };
  return (
    <SideRailLayout
      label="Portfolio views"
      groups={[
        {
          items: PAGE_VIEWS.map(([value, label]) => ({
            id: value,
            label,
            icon: value === 'holdings' ? Rows3 : PieChart,
            href: value === 'holdings' ? '/portfolio#holdings' : '/portfolio',
            count: pageViewCounts[value],
            active: pageView === value,
            onSelect: () => pickPageView(value),
          })),
        },
      ]}
    >
    <div className={styles.page}>
      <PageHeader title="Portfolio" isSample={isSample}>
        {!currencyInRow && <CurrencySwitch value={displayCurrency} onChange={setDisplayCurrency} />}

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
      </PageHeader>

      <BrokerageTabs
        brokerages={brokerageTabs}
        value={selectedBrokerage}
        onChange={changeBrokerage}
        end={currencyInRow ? <CurrencySwitch value={displayCurrency} onChange={setDisplayCurrency} /> : null}
      />

      {/* Narrower than a laptop there is no side menu: the two views as tabs */}
      <div className={styles.pageViewTabs}>
        <PillSwitch
          label="Portfolio view"
          value={pageView}
          options={PAGE_VIEWS.map(([value, label]) => [value, label, pageViewCounts[value]])}
          onChange={pickPageView}
        />
      </div>

      {pageView === 'overview' && (
      <>

      {/* Bento Summary Grid: Donut Card Left, Return and Dividend KPIs Right */}
      <section className={styles.bentoGrid} aria-label="Portfolio overview">
        {/* Left: Interactive Donut Card */}
        <div className={styles.donutCard}>
          <span className="sr-only">Portfolio breakdown</span>
          {ringGeometry && (
            <div className={styles.ringSwitch} role="group" aria-label="Group the portfolio">
              {[
                ['investment', 'By investment'],
                ['focus', 'By focus'],
              ].map(([view, label]) => (
                <button
                  key={view}
                  type="button"
                  aria-pressed={(ringView === 'focus' ? 'focus' : 'investment') === view}
                  onClick={() => openRing(view)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {ringView !== 'focus' && typeFilters.length > 0 && (
            <div className={styles.typeFilter} role="group" aria-label="Show on the chart and list">
              {typeFilters.map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={typeKey === key}
                  onClick={() => {
                    setTypeChoice(key);
                    openRing('investment');
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {!ringGeometry ? (
            <EmptyState
              title="No holdings in this portfolio filter"
              description="Switch brokerage tabs, pick another account type, or add a holding."
            />
          ) : ringView === 'focus' ? (
            <BreakdownRing
              slices={focusSlices}
              title="Portfolio value"
              ariaLabel="Portfolio by focus donut chart"
              note={
                focusSlices.some((slice) => slice.key === 'world')
                  ? 'World funds also hold many US companies.'
                  : null
              }
              formatAmount={(value) => maskOrFormat(value)}
            />
          ) : showOthers ? (
            <>
              <button
                type="button"
                className={styles.ringBack}
                autoFocus
                onClick={() => openRing('investment')}
              >
                <ArrowLeft size={14} aria-hidden="true" />
                All investments
              </button>
              <BreakdownRing
                slices={ringGeometry.others}
                title={`${ringGeometry.others.length} other investments`}
                ariaLabel="Other investments donut chart"
                note={`Percentages are of ${typeFilter.of}.`}
                formatAmount={(value) => maskOrFormat(value)}
              />
            </>
          ) : (
            <div className={styles.ringContainer}>
              <svg
                viewBox="0 0 400 380"
                className={styles.ringSvg}
                role="img"
                aria-label="Portfolio breakdown donut chart"
              >
                <RingSlices
                  slices={ringGeometry.slices}
                  cx={ringGeometry.cx}
                  cy={ringGeometry.cy}
                  radius={ringGeometry.r}
                  activeIndex={hoveredSlice}
                  onActiveChange={setHoveredSlice}
                  onSelect={(slice) => {
                    const href = getSliceHref(slice);
                    if (href) {
                      router.push(href);
                    } else if (slice.label === 'OTHER') {
                      openRing('other');
                    } else {
                      setHoveredSlice((prev) => (prev === slice.index ? null : slice.index));
                    }
                  }}
                />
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
                        {slice.label === 'CASH' ? '$' : `+${ringGeometry.others.length}`}
                      </span>
                    )}
                    <span className={`${styles.pillText} tabular-nums`}>
                      <strong>{PILL_NAMES[slice.label] || slice.label}</strong>
                      {slice.pct.toFixed(1)}%
                    </span>
                    {slice.label === 'OTHER' && <ChevronRight size={12} className={styles.pillArrow} aria-hidden="true" />}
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
                        left: `${slice.pillLeftPct.toFixed(3)}%`,
                        top: `${slice.pillTopPct.toFixed(3)}%`,
                        '--pill-shift': `${Number(slice.pillShift).toFixed(3)}%`,
                      }}
                      aria-label={`${slice.label} ${slice.pct.toFixed(1)}% — view details`}
                      {...hoverProps(setHoveredSlice, slice.index)}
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
                      left: `${slice.pillLeftPct.toFixed(3)}%`,
                      top: `${slice.pillTopPct.toFixed(3)}%`,
                      '--pill-shift': `${Number(slice.pillShift).toFixed(3)}%`,
                    }}
                    {...hoverProps(setHoveredSlice, slice.index)}
                    aria-label={`Other ${slice.pct.toFixed(1)}% — show these ${ringGeometry.others.length} investments`}
                    onClick={() => openRing('other')}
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
                    : typeKey === 'all'
                      ? 'Portfolio value'
                      : typeSharePct < MIN_SHOWN_PCT
                        ? typeFilter.label
                        : `${typeFilter.label} · ${typeSharePct.toFixed(1)}% of total`}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Right: 2 Return KPI Cards + Dividends Card */}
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
                  label: opt.label || dayReturnLabel,
                }))}
                onChange={setReturnPeriod}
              />

              <span className={`${styles.kpiValue} ${gainTone(periodKpi.gain)} tabular-nums`}>
                {hideBalances
                  ? '$••••••'
                  : periodLoading
                    ? <Skeleton width={120} height={28} />
                    : periodKpi.gain === null
                    ? '—'
                    : formatSignedCurrency(periodKpi.gain, displayCurrency)}
              </span>

              <div className={`${styles.kpiSubLine} tabular-nums`}>
                {hideBalances ? (
                  <span className={styles.kpiSubMuted}>••••</span>
                ) : periodLoading ? (
                  <Skeleton width={90} />
                ) : (
                  <>
                    {periodKpi.pct !== null && (
                      <span className={gainTone(periodKpi.gain)}>
                        {formatPercent(periodKpi.pct, { signed: true, decimals: 2 })}
                      </span>
                    )}
                    <span className={styles.kpiSubMuted}>{periodKpi.note}</span>
                  </>
                )}
              </div>
            </div>

            {/* Card 2: All-Time Return */}
            <div className={styles.kpiCard}>
              <span className={styles.kpiTitle}>All-time return</span>

              <span
                className={`${styles.kpiValue} ${gainTone(allTimeEstimate?.totalReturnValue)} tabular-nums`}
              >
                {hideBalances
                  ? '$••••••'
                  : transactionsLoading
                    ? <Skeleton width={120} height={28} />
                    : allTimeEstimate
                    ? formatSignedCurrency(allTimeEstimate.totalReturnValue, displayCurrency)
                    : '—'}
              </span>

              <div className={`${styles.kpiSubLine} tabular-nums`}>
                {hideBalances ? (
                  <span className={styles.kpiSubMuted}>••••</span>
                ) : transactionsLoading ? (
                  <Skeleton width={90} />
                ) : allTimeEstimate ? (
                  <>
                    <span className={gainTone(allTimeEstimate.totalReturnValue)}>
                      {formatPercent(allTimeEstimate.totalReturnPct, { signed: true, decimals: 2 })}
                    </span>
                    <span className={styles.kpiSubMuted}>
                      {allTimeReturn.since ? `since ${formatShortDate(allTimeReturn.since)}` : 'All time'}
                    </span>
                  </>
                ) : (
                  <span className={styles.kpiSubMuted}>
                    {RETURN_UNAVAILABLE_REASONS[allTimeReturn.status]}
                  </span>
                )}
              </div>
            </div>
          </div>

          <section
            aria-label="Dividends"
            className={`${styles.kpiCard} ${styles.dividendsCard} tabular-nums`}
          >
            <DividendsHeading
              analytics={dividends}
              period={dividendPeriod}
              onChange={setDividendPeriod}
              linked
            />
            {transactionsLoading ? (
              <LoadingSpinner />
            ) : (
              <>
            <span className={`${styles.kpiValue} ${styles.dividendsValue}`}>
              {maskOrFormat(periodDividends.total)}
            </span>
            <div className={styles.dividendsChart}>
              <DividendBreakdown
                symbols={periodDividends.payers}
                max={5}
                formatAmount={(value) => maskOrFormat(value)}
              />
            </div>
            <span className={styles.kpiSubMuted}>
              {dividendPeriod === 'ALL'
                ? `${maskOrFormat(dividends.totals.totalEarnedYtd)} in ${
                    dividends.currentYear
                  } · ${maskOrFormat(dividends.totals.expectedNextYear)} expected in ${
                    dividends.nextYear
                  }`
                : dividendPeriod === EXPECTED_PERIOD
                  ? 'Estimate from the last 12 months'
                  : formatPayoutCount(periodDividends.payouts.length)}
            </span>
            {dividendsNotHeld >= 0.01 && (
              <span className={styles.kpiSubMuted}>
                Includes {maskOrFormat(dividendsNotHeld)} from investments you no longer hold
              </span>
            )}
              </>
            )}
          </section>
        </div>
      </section>

      {/* Where to put new money lives on Plan, beside the plan and the saved mixes */}
      {!isFiltered && summary.holdings.length > 0 && (
        <Link href="/plan#new-money" className={styles.newMoneyLink}>
          Where to put new money is now on Plan <ChevronRight size={14} aria-hidden="true" />
        </Link>
      )}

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
                US tax on dividends
              </h2>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '2px 0 0' }}>
                The US takes 15% of dividends from US-listed stocks and ETFs, but not in an RRSP. In a TFSA, FHSA or RESP you cannot get it back.
              </p>
            </div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <Badge tone="emerald">
                No US tax in RRSP: {maskOrFormat(taxAnalysis.rrspUsValue)}
              </Badge>
              {taxAnalysis.unrecoverableUsValue > 0 && (
                <Badge tone="amber">
                  TFSA/FHSA/RESP: {maskOrFormat(taxAnalysis.unrecoverableUsValue)} (about{' '}
                  {maskOrFormat(taxAnalysis.estAnnualWithholdingDrag)} tax a year)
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
                    <span style={{ color: 'var(--text-muted)' }}>· {pos.accountName || pos.accountType}</span>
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

      </>
      )}

      {/* Holdings Table */}
      {pageView === 'holdings' && (
      <section
        id="holdings"
        ref={holdingsRef}
        className={styles.holdingsSection}
        aria-label="Consolidated holdings"
      >
        <div className={styles.holdingsHeader}>
          <h2 className={styles.sectionTitle}>
            {typeKey === 'all' ? 'Holdings' : `Holdings · ${typeFilter.label}`}
          </h2>

          {/* The chart's type choice, here too: one choice for both views */}
          {typeFilters.length > 0 && (
            <div className={styles.holdingsTypes} role="group" aria-label="Show in the list">
              {typeFilters.map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={typeKey === key}
                  onClick={() => {
                    setTypeChoice(key);
                    openRing('investment');
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <div className={styles.searchWrap}>
            <Search size={15} className={styles.searchIcon} aria-hidden="true" />
            <input
              type="search"
              aria-label="Search holdings"
              placeholder="Search symbol or name"
              className={styles.searchInput}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <FilterPillDropdown
            prefix="Sort:"
            ariaLabel="Sort holdings"
            isActive={sort.by !== 'value'}
            value={sort.by}
            options={[
              { value: 'value', label: 'Total value' },
              { value: 'today_pct', label: `${dayReturnLabel} (%)` },
              { value: 'today', label: `${dayReturnLabel} ($)` },
              { value: 'pct', label: 'All-time return (%)' },
              { value: 'gain', label: 'All-time return ($)' },
              { value: 'dividends', label: 'Dividends earned' },
              { value: 'range', label: '52-week range (near high)' },
              { value: 'symbol', label: 'Symbol (A–Z)' },
            ]}
            onChange={chooseSort}
          />
          {hasFunds && (
            <FilterPillDropdown
              prefix="Show:"
              ariaLabel="Mutual funds"
              isActive={fundsShown}
              value={fundsShown ? 'with' : 'without'}
              options={[
                { value: 'without', label: 'Without mutual funds' },
                { value: 'with', label: 'With mutual funds' },
              ]}
              onChange={(value) => setFundsShown(value === 'with')}
            />
          )}
          <CompareButton select={compare} />
        </div>

        {visibleHoldings.length === 0 ? (
          <div className={styles.emptyCard}>
            <EmptyState
              title="No ETFs or stocks found"
              description={
                query && sortedHoldings.length > 0
                  ? `Nothing here matches “${search.trim()}”.`
                  : typeKey !== 'all'
                    ? 'This group only has cash.'
                    : 'No positions match the selected brokerage or account type.'
              }
            />
          </div>
        ) : (
          <div className={styles.table} data-phone-column={phoneColumn} data-only={onlyReturn}>
            <div className={styles.tableHeader} role="row">
              <span>{sortHeading('symbol', 'Holdings', 'Holding')}</span>
              <span className={styles.colRight} data-col="weight">
                % of portfolio
              </span>
              <span className={styles.colRight} data-col="value">
                {sortHeading('value', 'Position', 'Value')}
              </span>
              <span className={styles.colRight} data-col="today">
                {sortHeading(
                  'today_pct',
                  isMarketToday ? dayReturnLabel : marketDayText,
                  marketDayText
                )}
              </span>
              <span data-col="range">
                {sortHeading(
                  'range',
                  <>
                    <span data-part="end">52-week range</span>
                    <span data-part="short" title="52-week range">52 wk</span>
                  </>,
                  '52 wk'
                )}
              </span>
              <span className={styles.colRight} data-col="allTime">
                {sortHeading('pct', 'All-time return', 'All time')}
              </span>
              <span className={styles.colRight} data-col="dividends">
                {sortHeading('dividends', 'Dividends earned', 'Dividends')}
              </span>
            </div>

            <div className={styles.tableBody}>
              {visibleHoldings.map((item) => {
                const showSecurityName =
                  item.securityName &&
                  item.securityName.trim().toUpperCase() !== item.symbol.toUpperCase();

                const ticker = item.rawTicker || item.symbol;
                return (
                  // The row opens the holding's page; the quick view's button sits at its end
                  <div key={item.symbol} className={styles.rowWrap}>
                    <PositionLink
                      ticker={ticker}
                      className={styles.tableRow}
                      {...pickProps(compare, item.rawTicker || item.symbol)}
                    >
                      {/* Col 1: Holdings */}
                      <div className={styles.cellHolding}>
                        <PickMark select={compare} ticker={item.rawTicker || item.symbol} />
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
                          {item.weightPct >= MIN_SHOWN_PCT && (
                            <span className={`${styles.phoneMeta} tabular-nums`}>
                              {item.weightPct.toFixed(1)}%
                              <span className={styles.ofTotal}> of total</span>
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Col 2: % of portfolio */}
                      <div data-col="weight" className={`${styles.cellMetric} ${styles.colRight} tabular-nums`}>
                        <span className={styles.mobileColLabel}>Portfolio</span>
                        <span className={styles.weightText}>{item.weightPct.toFixed(2)}%</span>
                      </div>

                      {/* Col 3: Position */}
                      <div data-col="value" className={`${styles.cellStack} ${styles.colRight} tabular-nums`}>
                        <span className={styles.holdingValue}>
                          {hideBalances
                            ? '$••••••'
                            : formatCurrency(item.marketValueDisplay, displayCurrency)}
                          {!hideBalances && <span className={styles.valueCurrency}> {displayCurrency}</span>}
                        </span>
                        <span className={styles.sharesBadge}>
                          {formatQuantity(item.quantity)} shares
                        </span>
                      </div>

                      {/* Col 4: Today's Return */}
                      <div data-col="today" className={`${styles.cellStack} ${styles.colRight} tabular-nums`}>
                        <span className={styles.mobileColLabel}>{marketDayText}</span>
                        {hideBalances ? (
                          <span className={styles.holdingPnlMuted}>••••</span>
                        ) : quotesLoading ? (
                          <Skeleton width={64} />
                        ) : item.hasTodayPnl ? (
                          <>
                            <span
                              className={`${styles.pnlPrimary} ${gainTone(item.todayGainDisplay)}`}
                            >
                              {formatSignedCurrency(item.todayGainDisplay, displayCurrency)}
                            </span>
                            {item.todayGainPct !== null && (
                              <span
                                className={`${styles.pnlSecondary} ${gainTone(item.todayGainDisplay)}`}
                              >
                                {formatPercent(item.todayGainPct, { signed: true, decimals: 2 })}
                              </span>
                            )}
                            {item.todayOtherDay && (
                              <span className={styles.holdingPnlMuted}>{item.todayOtherDay}</span>
                            )}
                          </>
                        ) : (
                          <span className={styles.holdingPnlMuted}>—</span>
                        )}
                      </div>

                      {/* Col 5: 52-week range, from the live quote */}
                      <div data-col="range">
                        <WeekRange
                          low={item.range52?.low}
                          high={item.range52?.high}
                          price={item.range52?.price}
                          currency={item.range52?.currency}
                          displayCurrency={displayCurrency}
                          usdToCad={fxRate?.rate}
                          caption={false}
                        />
                      </div>

                      {/* Col 6: All-Time Return */}
                      <div data-col="allTime" className={`${styles.cellStack} ${styles.colRight} tabular-nums`}>
                        <span className={styles.mobileColLabel}>All-time</span>
                        {hideBalances ? (
                          <span className={styles.holdingPnlMuted}>••••</span>
                        ) : item.hasAllTimePnl ? (
                          <>
                            <span
                              className={`${styles.pnlPrimary} ${gainTone(item.allTimeGainDisplay)}`}
                            >
                              {formatSignedCurrency(item.allTimeGainDisplay, displayCurrency)}
                            </span>
                            {item.allTimeGainPct !== null && (
                              <span
                                className={`${styles.pnlSecondary} ${gainTone(item.allTimeGainDisplay)}`}
                              >
                                {formatPercent(item.allTimeGainPct, { signed: true, decimals: 2 })}
                              </span>
                            )}
                          </>
                        ) : (
                          <span className={styles.holdingPnlMuted}>—</span>
                        )}
                      </div>

                      {/* Col 7: Dividends earned */}
                      <div data-col="dividends" className={`${styles.cellStack} ${styles.colRight} tabular-nums`}>
                        <span className={styles.mobileColLabel}>Dividends</span>
                        {transactionsLoading ? (
                          <Skeleton width={56} />
                        ) : (
                          <span
                            className={
                              item.dividendsEarned > 0 ? styles.holdingDividends : styles.holdingPnlMuted
                            }
                          >
                            {maskOrFormat(item.dividendsEarned)}
                          </span>
                        )}
                      </div>
                    </PositionLink>
                    {positionHref(ticker) && (
                      <QuickViewButton
                        symbol={ticker}
                        className={styles.rowQuickView}
                        onOpen={() => setQuickView(item)}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
        <p className={styles.holdingsNote}>
          All-time return here covers the shares you hold now, without dividends or past sales.
        </p>
      </section>
      )}
      <CompareBar select={compare} />
      <SymbolQuickView
        open={Boolean(quickView)}
        compareSelect={compare}
        symbol={quickView ? quickView.rawTicker || quickView.symbol : null}
        href={quickView ? positionHref(quickView.rawTicker || quickView.symbol) : null}
        onClose={() => setQuickView(null)}
        previous={quickStep(quickAt - 1)}
        next={quickStep(quickAt + 1)}
        position={
          quickView && [
            [
              'Value',
              hideBalances
                ? '$••••••'
                : `${formatCurrency(quickView.marketValueDisplay, displayCurrency)} ${displayCurrency}`,
            ],
            ['Shares', formatQuantity(quickView.quantity)],
            ['Of your portfolio', `${quickView.weightPct.toFixed(2)}%`],
            [
              'All-time return',
              hideBalances
                ? '••••'
                : quickView.hasAllTimePnl
                  ? `${formatSignedCurrency(quickView.allTimeGainDisplay, displayCurrency)}${
                      quickView.allTimeGainPct !== null
                        ? ` (${formatPercent(quickView.allTimeGainPct, { signed: true, decimals: 2 })})`
                        : ''
                    }`
                  : null,
            ],
          ]
        }
      />
    </div>
    </SideRailLayout>
  );
}
