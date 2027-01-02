'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ChartCandlestick,
  ChartLine,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { CurrencySwitch } from '@/components/common/CurrencySwitch';
import { ActivityFeed } from '@/components/common/ActivityFeed';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { CheaperTwinNote, CheapestTwinNote } from '@/components/common/CheaperTwinNote';
import { EmptyState } from '@/components/common/EmptyState';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { SectorPieChart } from '@/components/charts/SectorPieChart';
import { useFundProfiles } from '@/lib/market/useFundProfiles';
import { computePortfolioSectorBreakdown } from '@/lib/portfolio/sectorBreakdown';
import { profileFor } from '@/lib/market/profileFor';
import { holdingLabel, shownTicker } from '@/lib/market/holdingLabel';
import { WatchButton } from '@/components/watchlist/WatchButton';
import { FullHoldingsList, HoldingsSearch } from './FullHoldingsList';
import { GroupStocks } from './GroupStocks';
import { PriceAlertButton } from './PriceAlertButton';
import { usePreferences, useBrokerageLabel } from '@/components/layout/PreferencesContext';
import { useCompactViewport } from '@/lib/hooks/useCompactViewport';
import { getAvailableChartRanges } from '@/lib/market/analyseMetrics';
import { getInstrumentCatalogProfile } from '@/lib/market/etfCatalog';
import { cheaperTwin, cheapestOfTwins, twinSymbols } from '@/lib/market/fundTwins';
import { loadProfiles } from '@/components/watchlist/useWatchlistRows';
import { buildPortfolioSummary, convertCurrency } from '@/lib/portfolio/calculator';
import { isDividendTransaction } from '@/lib/portfolio/dividends';
import {
  formatCurrency,
  formatPercent,
  formatQuantity,
  formatShortDate,
  formatSignedCurrency,
  formatSymbol,
  HIDDEN_AMOUNT,
  inView,
  sizeLabelInView,
} from '@/utils/format';
import { marketDayName, marketDayOf, quoteSymbolOf } from '@/lib/portfolio/dayChange';
import { assetMixText, documentedGain, planFundOf, statementDate } from '@/lib/portfolio/planAccounts';
import { useMarketRefresh } from '@/lib/hooks/useMarketRefresh';
import { allTimeHigh } from '@/lib/market/allTimeHigh';
import { addTrade, barToPoint, groupByClock, groupByMinutes, toCandles } from '@/lib/market/candles';
import HeldByFunds from '@/components/holdings/HeldByFunds';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { dividendFrequency } from '@/lib/market/dividendFrequency';
import { missingDetails } from '@/lib/market/missingDetails';
import { MissingDetails } from './MissingDetails';
import { lastTrade, latestDay, noTradeSince, rangesWithTrades } from '@/lib/market/tradedHistory';
import styles from './HoldingDetailClient.module.css';

/** An ex-dividend date ('2026-12-15') as 'Dec 15, 2026', kept on one line; anything else as given. */
function exDivLabel(date) {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T12:00:00Z`) : NaN;
  if (!Number.isFinite(t)) return date;
  return new Date(t)
    .toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    .replace(/ /g, '\u00a0');
}

const ACTIVITY_PREVIEW = 6;
const INSIDE_PREVIEW = 5;
// How much of the 1D chart to show at once (the latest first; ‹ › or a drag moves it)
const DAY_WINDOWS = [
  { value: 'all', label: 'Full day' },
  { value: 120, label: '2 hours' },
  { value: 60, label: '1 hour' },
  { value: 30, label: '30 min' },
];
const FULL_VIEW = { span: 1, end: 1 };

// The 1D chart's intervals, in minutes, as trading apps offer them; 1 second is live: the price
// read each second while the page is open (Yahoo keeps nothing finer than a minute)
// Live candles of 1, 5 or 10 seconds or 1 minute, built from a price read each second (the
// 1-minute one adds today's earlier minutes before them); each is its length in minutes
const LIVE_STEPS = { 'live-1s': 1 / 60, 'live-5s': 5 / 60, 'live-10s': 10 / 60, 'live-1m': 1 };
const LIVE_TICK_MS = 1000;
const LIVE_MAX_TICKS = 3600;
const DAY_INTERVALS = [
  { value: 'live-1s', label: '1 sec (live)' },
  { value: 'live-5s', label: '5 sec (live)' },
  { value: 'live-10s', label: '10 sec (live)' },
  { value: 'live-1m', label: '1 min (live)' },
  ...[1, 2, 5, 10, 15, 30, 60].map((minutes) => ({
    value: minutes,
    label: minutes === 60 ? '1 hour' : `${minutes} min`,
  })),
];

const CHART_RANGES = [
  { value: '1D', label: '1D', days: 1 },
  { value: '1W', label: '1W', days: 7 },
  { value: '1M', label: '1M', days: 30 },
  { value: '3M', label: '3M', days: 90 },
  { value: '6M', label: '6M', days: 180 },
  { value: '1Y', label: '1Y', days: 365 },
  { value: '5Y', label: '5Y', days: 1825 },
  { value: '10Y', label: '10Y', days: 3650 },
  { value: 'MAX', label: 'MAX', days: null },
];

function formatIntradayTime(isoStr, withSeconds = false) {
  if (!isoStr) return '—';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return String(isoStr);
  return new Intl.DateTimeFormat('en-CA', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    ...(withSeconds ? { second: '2-digit' } : {}),
  }).format(dt);
}

function formatXAxisTick(dateStr, rangeKey, isIntraday) {
  if (!dateStr) return '';
  const dt = new Date(
    String(dateStr).length === 10 ? `${dateStr}T00:00:00Z` : String(dateStr)
  );
  if (Number.isNaN(dt.getTime())) return String(dateStr);
  if (isIntraday) {
    return new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
    }).format(dt);
  }
  if (rangeKey === '5Y' || rangeKey === '10Y' || rangeKey === 'MAX') {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(dt);
  }
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

function downsampleHistory(points, maxPoints = 260) {
  if (!Array.isArray(points) || points.length <= maxPoints) return points;
  const result = [];
  const step = (points.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i += 1) {
    const idx = i === maxPoints - 1 ? points.length - 1 : Math.round(i * step);
    result.push(points[idx]);
  }
  return result;
}

const BAR_PALETTE = [
  '#2dd4bf',
  '#b197fc',
  '#38bdf8',
  '#4cd964',
  '#fbbf24',
  '#fb7185',
  '#a5b4fc',
  '#94a3b8',
];

function filterPriceHistory(history, rangeKey) {
  if (!Array.isArray(history) || history.length === 0) return [];
  const cfg = CHART_RANGES.find((r) => r.value === rangeKey) || CHART_RANGES[2];
  if (rangeKey === 'MAX' || !cfg.days) {
    return history;
  }
  const latestStr = history[history.length - 1].date;
  const cutoff = new Date(`${latestStr}T00:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() - cfg.days);
  const cutoffStr = cutoff.toISOString().slice(0, 10);
  const subset = history.filter((pt) => pt.date >= cutoffStr);
  return subset.length >= 2 ? subset : history;
}

export function HoldingDetailClient({
  symbol = '',
  accounts = [],
  holdings = [],
  transactions = [],
  fxRate = null,
  isSample = false,
}) {
  const brokerageLabel = useBrokerageLabel();
  const { displayCurrency: globalDisplayCurrency, hideBalances } = usePreferences();
  // The price chart opens on today (1D); with no prices for today, on 3M
  const [chartRange, setChartRange] = useState('1D');
  const [hoverIdx, setHoverIdx] = useState(null);
  // The price chart as a line or as candlesticks (each bar's open, high, low and close)
  const [chartType, setChartType] = useState('line');
  // The 1D chart's interval in minutes (the day comes minute by minute and is grouped)
  const [dayInterval, setDayInterval] = useState(5);
  // The part of the chart shown: `span` of it (1 = all), ending `end` of the way along
  const [view, setView] = useState(FULL_VIEW);
  const chartDragRef = useRef(null);
  const isCompact = useCompactViewport(640);
  const isMedium = useCompactViewport(960);
  const chartTouchRef = useRef({ x: 0, y: 0, scrubbing: false });
  const [underlyingTab, setUnderlyingTab] = useState('stocks');
  const [activityTab, setActivityTab] = useState(null);
  const [showAllInside, setShowAllInside] = useState(false);
  // Every holding of the fund is showing (asked for), in place of the top ones
  const [fullListOpen, setFullListOpen] = useState(false);
  // The search above a fund's stocks: it searches every holding (the full list shows the
  // matches, so the top rows hide), or only the top rows when there is no full list
  const [insideQuery, setInsideQuery] = useState('');
  const [fullUnavailable, setFullUnavailable] = useState(false);
  // A sector or region opened to show its holdings: { kind, name }
  const [openGroup, setOpenGroup] = useState(null);
  const [showAllActivity, setShowAllActivity] = useState(false);
  const [marketState, setMarketState] = useState({ ticker: null, data: null });
  const [currencyOverride, setCurrencyOverride] = useState({ ticker: null, currency: null });
  const gradientId = useId();

  const targetUpper = String(symbol || '').trim().toUpperCase();
  const targetBareUpper = formatSymbol(targetUpper);

  // Match raw holdings first to determine lookupTicker & native security currency
  const rawMatchedHoldings = useMemo(
    () =>
      holdings.filter((h) => {
        const hUpper = String(h.ticker || '').trim().toUpperCase();
        const hBare = formatSymbol(hUpper);
        return (
          (targetUpper && hUpper === targetUpper) ||
          (targetBareUpper && targetBareUpper !== '—' && hBare === targetBareUpper)
        );
      }),
    [holdings, targetUpper, targetBareUpper]
  );

  const primaryRawHolding = rawMatchedHoldings[0] || null;
  const lookupTicker = primaryRawHolding?.ticker || targetUpper;
  const catalogProfile = useMemo(
    () => getInstrumentCatalogProfile(lookupTicker) || getInstrumentCatalogProfile(targetUpper),
    [lookupTicker, targetUpper]
  );

  // Fetch live quote & 1Y history from /api/instruments/[symbol]
  const marketRefresh = useMarketRefresh();
  // Bumped when a fund's missing details were just filled: its data is read again
  const [detailsVersion, setDetailsVersion] = useState(0);
  const onDetailsFilled = useCallback(() => setDetailsVersion((v) => v + 1), []);
  useEffect(() => {
    if (!lookupTicker) return undefined;
    let cancelled = false;
    const controller = new AbortController();

    // `v` changes with what the data holds, so the browser's saved copy is not used
    fetch(`/api/instruments/${encodeURIComponent(lookupTicker)}?v=13&d=${detailsVersion}`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null)
      .then((payload) => {
        if (cancelled) return;
        // A failed refresh keeps the prices already shown.
        setMarketState((prev) =>
          !payload && prev.ticker === lookupTicker ? prev : { ticker: lookupTicker, data: payload }
        );
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [lookupTicker, marketRefresh, detailsVersion]);

  const isLoadingLive = Boolean(lookupTicker) && marketState.ticker !== lookupTicker;
  const liveData = marketState.ticker === lookupTicker ? marketState.data : null;
  const liveQuote = liveData?.quote || null;
  const liveFundamentals = liveData?.fundamentals || null;
  // What Yahoo doesn't give, from the fund_details table (read from the fund company), over the
  // app's built-in list; labelled with its source and date
  const referenceProfile = useMemo(() => {
    const row = liveData?.fundDetails;
    if (!row) return catalogProfile;
    const date = row.sourceDate ? formatShortDate(row.sourceDate) : 'date unknown';
    // The values the fund company's reader filled: these win over Yahoo's
    const readKeys = row.status === 'no_reader' ? [] : row.data?.autoFields || [];
    return { ...(catalogProfile || {}), ...row.data, readKeys, source: `${row.sourceLabel || 'Fund details'}, ${date}` };
  }, [catalogProfile, liveData]);
  const liveHistory = useMemo(
    () => (Array.isArray(liveData?.history) ? liveData.history : []),
    [liveData]
  );
  const liveIntraday = useMemo(
    () => (Array.isArray(liveData?.intradayHistory) ? liveData.intradayHistory : []),
    [liveData]
  );
  // Live (1 second): the price read each second while the page shows today's chart
  const liveStep = LIVE_STEPS[dayInterval];
  const isLive = liveStep !== undefined;
  const [liveTicks, setLiveTicks] = useState({ ticker: null, ticks: [], marketState: null });
  // Crypto: this second's trades from Coinbase's trade stream (in US dollars) and the last
  // trade's price, which with each second's price in the listing's currency converts them
  const streamBarRef = useRef(null);
  const lastTradeRef = useRef(null);
  useEffect(() => {
    if (!isLive || chartRange !== '1D' || !lookupTicker) return undefined;
    let cancelled = false;
    let busy = false;
    const read = async () => {
      if (busy || document.visibilityState === 'hidden') return;
      busy = true;
      try {
        const res = await fetch(`/api/instruments/${encodeURIComponent(lookupTicker)}/tick`, {
          cache: 'no-store',
        });
        const tick = res.ok ? await res.json() : null;
        if (cancelled || !Number.isFinite(tick?.price)) return;
        const date = new Date().toISOString();
        // With trades this second: its open, high, low and close, at the price now; the next
        // second opens where this one closed
        const bar = streamBarRef.current;
        const point =
          bar && lastTradeRef.current > 0
            ? barToPoint(bar, tick.price / lastTradeRef.current, date)
            : null;
        if (bar) {
          streamBarRef.current = { open: bar.close, high: bar.close, low: bar.close, close: bar.close };
        }
        setLiveTicks((prev) => {
          const ticks = prev.ticker === lookupTicker ? prev.ticks : [];
          const next = [...ticks, point || { date, close: tick.price }];
          return {
            ticker: lookupTicker,
            ticks: next.slice(-LIVE_MAX_TICKS),
            marketState: tick.marketState || null,
            streamed: Boolean(point) || (prev.ticker === lookupTicker && prev.streamed),
          };
        });
      } catch {
        // A missed second is skipped; the next one is read as usual
      } finally {
        busy = false;
      }
    };
    read();
    const timer = setInterval(read, LIVE_TICK_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [isLive, chartRange, lookupTicker]);
  const ticksNow = useMemo(
    () => (liveTicks.ticker === lookupTicker ? liveTicks.ticks : []),
    [liveTicks, lookupTicker]
  );

  // The past week every 30 minutes, for the 1W chart
  const liveWeek = useMemo(
    () => (Array.isArray(liveData?.weekHistory) ? liveData.weekHistory : []),
    [liveData]
  );

  // The funds a fund of funds holds: their sectors and top holdings, to look through to
  const innerFundSymbols = useMemo(
    () => (Array.isArray(referenceProfile?.underlyingEtfs) ? referenceProfile.underlyingEtfs.map((e) => e?.symbol).filter(Boolean) : []),
    [referenceProfile]
  );
  const innerProfiles = useFundProfiles(innerFundSymbols);

  // Merge static catalog metadata with live Yahoo Finance quoteSummary fundamentals
  const effectiveProfile = useMemo(() => {
    const base = referenceProfile || {};
    const live = liveFundamentals || {};
    // A fund checked against its issuer's page: those figures win over Yahoo's
    const checked = Boolean(base.source);
    // A value the fund company's reader gave is used first; Yahoo only fills what it didn't give
    const read = new Set(base.readKeys || []);
    const filled = (value) => value !== null && value !== undefined && !(Array.isArray(value) && value.length === 0);
    const fromReader = (key) => read.has(key) && filled(base[key]);

    let mergedUnderlyingEtfs = base.underlyingEtfs || null;
    let mergedTopHoldings = base.topHoldings || null;

    if (Array.isArray(live.topHoldings) && live.topHoldings.length > 0) {
      if (Array.isArray(base.underlyingEtfs) && base.underlyingEtfs.length > 0) {
        const baseEtfBares = new Set(base.underlyingEtfs.map((e) => formatSymbol(e.symbol)));
        const matchesFundOfFunds =
          live.topHoldings.length <= 6 &&
          live.topHoldings.some((item) => baseEtfBares.has(formatSymbol(item.symbol)));

        if (matchesFundOfFunds) {
          const regionByBare = new Map(
            base.underlyingEtfs.map((e) => [formatSymbol(e.symbol), e.region])
          );
          mergedUnderlyingEtfs = live.topHoldings.map((item) => ({
            ...item,
            region: regionByBare.get(formatSymbol(item.symbol)) || item.sector || 'ETF',
          }));
          mergedTopHoldings = base.topHoldings;
        } else {
          mergedTopHoldings = live.topHoldings;
        }
      } else {
        mergedTopHoldings = live.topHoldings;
      }
    }

    // The reader's own lists, where it gave them
    // Biggest first (a fund company's file can list them in its own order, A to Z, say)
    const byWeight = (list) => [...list].sort((a, b) => (Number(b.weightPct) || 0) - (Number(a.weightPct) || 0));
    if (fromReader('underlyingEtfs')) mergedUnderlyingEtfs = byWeight(base.underlyingEtfs);
    if (fromReader('topHoldings')) mergedTopHoldings = byWeight(base.topHoldings);

    let mergedSectors = fromReader('sectorAllocation')
      ? base.sectorAllocation
      : Array.isArray(live.sectorAllocation) && live.sectorAllocation.length > 0
        ? live.sectorAllocation
        : base.sectorAllocation || null;

    // A fund of funds with no sectors or stocks of its own listed: looked through to the funds it
    // holds, each weighted by its share. An estimate (each fund's top 10 only, for the stocks)
    const innerFunds = (Array.isArray(mergedUnderlyingEtfs) ? mergedUnderlyingEtfs : []).filter(
      (e) => e?.symbol && Number(e.weightPct) > 0
    );
    const innerOf = (e) => profileFor(innerProfiles, e.symbol);
    let sectorsEstimated = false;
    let stocksEstimated = false;
    if (innerFunds.length > 0 && !(Array.isArray(mergedSectors) && mergedSectors.length > 0)) {
      // Only when every fund inside has its sector mix, so no part is guessed
      if (innerFunds.every((e) => innerOf(e)?.sectorAllocation?.length > 0)) {
        const rows = computePortfolioSectorBreakdown(
          innerFunds.map((e) => ({ ticker: e.symbol, securityName: e.name, marketValueDisplay: Number(e.weightPct) })),
          innerProfiles
        );
        const total = rows.reduce((sum, r) => sum + r.value, 0);
        if (total > 0) {
          mergedSectors = rows.map((r) => ({ name: r.label, weightPct: Number(((r.value / total) * 100).toFixed(1)) }));
          sectorsEstimated = true;
        }
      }
    }
    const innerBares = new Set(innerFunds.map((e) => formatSymbol(e.symbol)));
    const topIsFunds =
      Array.isArray(mergedTopHoldings) &&
      mergedTopHoldings.length > 0 &&
      mergedTopHoldings.every((h) => h?.symbol && innerBares.has(formatSymbol(h.symbol)));
    if (innerFunds.length > 0 && topIsFunds) {
      const stocks = new Map();
      for (const fund of innerFunds) {
        for (const h of innerOf(fund)?.topHoldings || []) {
          const key = h?.symbol ? formatSymbol(h.symbol) : h?.name;
          if (!key || !(Number(h.weightPct) > 0)) continue;
          const part = (Number(h.weightPct) * Number(fund.weightPct)) / 100;
          const prev = stocks.get(key);
          stocks.set(key, prev ? { ...prev, weightPct: prev.weightPct + part } : { ...h, weightPct: part });
        }
      }
      if (stocks.size > 0) {
        mergedTopHoldings = [...stocks.values()]
          .sort((a, b) => b.weightPct - a.weightPct)
          .slice(0, 10)
          .map((h) => ({ ...h, weightPct: Number(h.weightPct.toFixed(2)) }));
        stocksEstimated = true;
      }
    }

    return {
      ...base,
      name: live.name || base.name || null,
      exchange: live.exchange || base.exchange || null,
      currency: live.currency || base.currency || null,
      merPct: fromReader('merPct')
        ? base.merPct
        : live.merPct !== null && live.merPct !== undefined
          ? live.merPct
          : (base.merPct ?? null),
      // The yield was worked out from the payments, not published: shown as an estimate
      dividendYieldEstimated: !fromReader('dividendYieldPct') && live.dividendYieldPct != null && Boolean(live.dividendYieldEstimated),
      dividendYieldPct: fromReader('dividendYieldPct')
        ? base.dividendYieldPct
        : live.dividendYieldPct !== null && live.dividendYieldPct !== undefined
          ? live.dividendYieldPct
          : (base.dividendYieldPct ?? null),
      dividendRate: live.dividendRate ?? null,
      exDividendDate: live.exDividendDate || null,
      aumLabel: (checked || fromReader('aumLabel') ? base.aumLabel || live.aumLabel : live.aumLabel || base.aumLabel) || null,
      marketCapLabel: live.marketCapLabel || base.marketCapLabel || null,
      trailingPE: live.trailingPE ?? null,
      beta: live.beta ?? null,
      category: (checked ? base.category || live.category : live.category || base.category) || null,
      issuer: (checked ? base.issuer || live.issuer : live.issuer || base.issuer) || null,
      sector: live.sector || base.sector || null,
      industry: live.industry || base.industry || null,
      headquarters: live.headquarters || base.headquarters || null,
      description: (checked ? base.description || live.description : live.description || base.description) || null,
      underlyingEtfs: mergedUnderlyingEtfs,
      topHoldings: mergedTopHoldings,
      sectorAllocation: mergedSectors,
      // Looked through to the funds inside: estimates
      sectorsEstimated,
      stocksEstimated,
      // "Top stocks" would only repeat the funds listed under ETFs
      topIsOnlyFunds: topIsFunds && !stocksEstimated,
      geographicAllocation: base.geographicAllocation || null,
      // Lists that still come from the app's own catalog rather than the live feed.
      referenceLists: {
        stocks: !stocksEstimated && (fromReader('topHoldings') || mergedTopHoldings === (base.topHoldings || null)),
        etfs: fromReader('underlyingEtfs') || mergedUnderlyingEtfs === (base.underlyingEtfs || null),
        sectors: !sectorsEstimated && mergedSectors === (base.sectorAllocation || null),
      },
    };
  }, [referenceProfile, liveFundamentals, innerProfiles]);

  const nativeCurrency = (
    catalogProfile?.currency ||
    primaryRawHolding?.currency ||
    liveQuote?.currency ||
    'CAD'
  ).toUpperCase();

  // Default to USD automatically when inspecting a US-denominated stock/ETF
  const displayCurrency =
    currencyOverride.ticker === lookupTicker && currencyOverride.currency
      ? currencyOverride.currency
      : nativeCurrency === 'USD'
        ? 'USD'
        : globalDisplayCurrency;

  // The security's prices as the page shows them: in its own currency, or with the page in USD, a
  // CAD one in US dollars
  const priceIn = (value) => inView(value, nativeCurrency, displayCurrency, fxRate?.rate);
  const priceCurrency = priceIn(1).currency || nativeCurrency;
  const priceMoney = (value, options) => {
    const v = priceIn(value);
    return formatCurrency(v.amount, v.currency || nativeCurrency, options);
  };
  const priceSigned = (value, options) => {
    const v = priceIn(value);
    return formatSignedCurrency(v.amount, v.currency || nativeCurrency, options);
  };

  // Build full portfolio summary so we get converted values & portfolio weight %
  const fullSummary = useMemo(
    () =>
      buildPortfolioSummary({
        holdings,
        accounts,
        fxRate,
        displayCurrency,
      }),
    [holdings, accounts, fxRate, displayCurrency]
  );

  const accountById = useMemo(
    () => new Map(accounts.map((a) => [a.id, a])),
    [accounts]
  );

  // Match all user positions matching either exact ticker (e.g. XEQT.TO) or base symbol (XEQT)
  const matchedPositions = useMemo(() => {
    const rows = fullSummary.holdings.filter((h) => {
      const hUpper = String(h.ticker || '').trim().toUpperCase();
      const hBare = formatSymbol(hUpper);
      return (
        (targetUpper && hUpper === targetUpper) ||
        (targetBareUpper && targetBareUpper !== '—' && hBare === targetBareUpper)
      );
    });
    return rows.sort((a, b) => (b.marketValueDisplay ?? 0) - (a.marketValueDisplay ?? 0));
  }, [fullSummary.holdings, targetUpper, targetBareUpper]);

  const primaryHolding = matchedPositions[0] || primaryRawHolding;
  // A group plan's fund (added from its statement): no market price, its unit price, gain and mix
  // are the statement's
  const planFund = planFundOf(primaryRawHolding);
  const planGain = useMemo(() => {
    if (!planFund || !primaryRawHolding) return null;
    return documentedGain(holdings.filter((h) => h.accountId === primaryRawHolding.accountId));
  }, [planFund, primaryRawHolding, holdings]);
  const planMix = planFund ? primaryRawHolding?.assetMix || [] : [];

  // Aggregate user position across all accounts holding this symbol
  const positionTotals = useMemo(() => {
    if (matchedPositions.length === 0) return null;

    let totalQty = 0;
    let totalMvDisplay = 0;
    let reliableCostNativeSum = 0;
    let reliableQtySum = 0;
    let gainDisplay = 0;
    let reliableMvDisplay = 0;
    let gainCount = 0;

    const nativeCurrency = primaryHolding?.currency || catalogProfile?.currency || 'CAD';

    for (const pos of matchedPositions) {
      const q = Number(pos.quantity || 0);
      totalQty += q;
      totalMvDisplay += Number(pos.marketValueDisplay || 0);

      if (pos.costBasisReliable && pos.costTotalNative !== null) {
        reliableCostNativeSum += Number(pos.costTotalNative || 0);
        reliableQtySum += q;
      }
      if (pos.costBasisReliable && pos.unrealizedGainDisplay !== null) {
        gainCount += 1;
        gainDisplay += Number(pos.unrealizedGainDisplay);
        reliableMvDisplay += Number(pos.marketValueDisplay || 0);
      }
    }

    const totalPortfolioVal = Number(fullSummary.totals.totalPortfolioDisplay || 0);
    const portfolioWeightPct =
      totalPortfolioVal > 0 ? (totalMvDisplay / totalPortfolioVal) * 100 : 0;

    // An average across two currencies (e.g. TD in Toronto and New York) would be meaningless.
    const sameCurrency = matchedPositions.every((pos) => pos.currency === nativeCurrency);
    const weightedAvgCostNative =
      sameCurrency && reliableQtySum > 0 ? reliableCostNativeSum / reliableQtySum : null;
    const gainCostDisplay = reliableMvDisplay - gainDisplay;
    return {
      totalQty,
      totalMvDisplay,
      nativeCurrency,
      portfolioWeightPct,
      weightedAvgCostNative,
      sameCurrency,
      gainCount,
      gainDisplay: gainCount > 0 ? gainDisplay : null,
      gainPct: gainCostDisplay > 0 ? (gainDisplay / gainCostDisplay) * 100 : null,
    };
  }, [
    matchedPositions,
    primaryHolding,
    catalogProfile,
    fullSummary.totals.totalPortfolioDisplay,
  ]);

  // The fees of the funds that do the same job, for a cheaper twin
  const [twinFees, setTwinFees] = useState({});
  useEffect(() => {
    const twins = twinSymbols([targetUpper]);
    if (!twins.length) return undefined;
    let active = true;
    loadProfiles(twins)
      .then((loaded) => {
        if (active) setTwinFees(loaded);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [targetUpper]);
  const twinMerOf = (s) =>
    formatSymbol(s) === targetBareUpper && Number.isFinite(effectiveProfile?.merPct)
      ? effectiveProfile.merPct
      : (twinFees[s.toUpperCase()]?.merPct ?? null);
  const twin = cheaperTwin(targetUpper, twinMerOf, {
    amount: hideBalances ? null : positionTotals?.totalMvDisplay,
  });
  const cheapest = twin ? null : cheapestOfTwins(targetUpper, twinMerOf);

  // Filter symbol dividends & trade transactions
  const {
    symbolDividends,
    symbolTrades,
    lifetimeDividendsDisplay,
    trailing12mDividendsDisplay,
  } =
    useMemo(() => {
      const matchingTx = transactions.filter((tx) => {
        const txTicker = String(tx.ticker || '').trim().toUpperCase();
        if (!txTicker) return false;
        return (
          txTicker === targetUpper ||
          (targetBareUpper && targetBareUpper !== '—' && formatSymbol(txTicker) === targetBareUpper)
        );
      });

      const divs = [];
      const trades = [];
      let lifetimeSum = 0;
      let t12mSum = 0;

      const cutoffDate = new Date();
      cutoffDate.setUTCFullYear(cutoffDate.getUTCFullYear() - 1);
      const cutoffStr = cutoffDate.toISOString().slice(0, 10);

      for (const tx of matchingTx) {
        const converted = convertCurrency(
          Math.abs(Number(tx.totalAmount || 0)),
          tx.currency || 'CAD',
          displayCurrency,
          fxRate?.rate || null
        );
        const acct = accountById.get(tx.accountId);
        const enriched = {
          ...tx,
          accountName: acct?.accountName || tx.accountName || 'Account',
          brokerageName: acct?.brokerageName || tx.brokerageName || '',
          amountDisplay: converted ?? Math.abs(Number(tx.totalAmount || 0)),
        };

        if (isDividendTransaction(tx)) {
          divs.push(enriched);
          if (converted !== null) {
            lifetimeSum += converted;
            if (String(tx.transactionDate || '') >= cutoffStr) {
              t12mSum += converted;
            }
          }
        } else {
          trades.push(enriched);
        }
      }

      return {
        symbolDividends: divs,
        symbolTrades: trades,
        lifetimeDividendsDisplay: lifetimeSum,
        trailing12mDividendsDisplay: t12mSum,
      };
    }, [transactions, targetUpper, targetBareUpper, displayCurrency, fxRate, accountById]);

  const effectiveDividendYieldPct = effectiveProfile?.dividendYieldPct ?? null;
  // How often it pays: from its recent payments, else the fund catalog's word for it.
  const paidHowOften = useMemo(
    () =>
      // The fund company's own payout first, when its reader gave one; else from the payments
      (effectiveProfile?.readKeys?.includes('dividendFrequency') && effectiveProfile?.dividendFrequency) ||
      (dividendFrequency(liveData?.dividends) ?? effectiveProfile?.dividendFrequency ?? null),
    [liveData, effectiveProfile]
  );
  const estimatedAnnualIncomeDisplay = useMemo(() => {
    if (!positionTotals || positionTotals.totalMvDisplay <= 0) return 0;
    if (effectiveDividendYieldPct !== null && effectiveDividendYieldPct > 0) {
      return positionTotals.totalMvDisplay * (effectiveDividendYieldPct / 100);
    }
    return trailing12mDividendsDisplay;
  }, [positionTotals, effectiveDividendYieldPct, trailing12mDividendsDisplay]);

  // Resolved display metadata
  const displaySymbol =
    formatSymbol(effectiveProfile?.symbol || lookupTicker) || targetBareUpper || targetUpper;
  const rawBadgeSymbol = effectiveProfile?.symbol || lookupTicker || targetUpper;
  const securityName =
    catalogProfile?.name ||
    primaryHolding?.securityName ||
    effectiveProfile?.name ||
    liveQuote?.longName ||
    displaySymbol;
  const assetType =
    effectiveProfile?.assetType ||
    primaryHolding?.assetType ||
    (liveQuote?.instrumentType === 'ETF' ||
    (effectiveProfile?.merPct !== null && effectiveProfile?.merPct !== undefined)
      ? 'ETF'
      : 'Equity');
  const feeOnly =
    assetType === 'ETF' &&
    (effectiveProfile?.merPct === null || effectiveProfile?.merPct === undefined) &&
    Number.isFinite(effectiveProfile?.managementFeePct);
  // What the page misses, once Yahoo has answered (not while it loads, or when it failed)
  const missing = useMemo(
    () =>
      liveData
        ? missingDetails({ assetType, profile: effectiveProfile, dividends: liveData.dividends })
        : [],
    [liveData, assetType, effectiveProfile]
  );
  const exchangeLabel =
    catalogProfile?.exchange || effectiveProfile?.exchange || liveQuote?.exchangeName || 'Market';
  const issuerLabel = effectiveProfile?.issuer || null;

  const syncedPrice = primaryHolding?.currentPrice ?? null;
  // Crypto, live: every trade from Coinbase's public trade stream (no account), so each second's
  // candle has its true high and low. Coinbase trades coins in US dollars; each second's price
  // in the listing's currency converts them. Without the stream, seconds are the prices read.
  const streamProduct =
    assetType === 'Crypto' && lookupTicker
      ? `${lookupTicker.split(/[-.]/)[0].toUpperCase()}-USD`
      : null;
  useEffect(() => {
    if (!isLive || chartRange !== '1D' || !streamProduct || typeof WebSocket === 'undefined') {
      return undefined;
    }
    streamBarRef.current = null;
    lastTradeRef.current = null;
    let socket;
    try {
      socket = new WebSocket('wss://ws-feed.exchange.coinbase.com');
    } catch {
      return undefined;
    }
    socket.onopen = () => {
      socket.send(
        JSON.stringify({ type: 'subscribe', product_ids: [streamProduct], channels: ['matches'] })
      );
    };
    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type !== 'match' && msg.type !== 'last_match') return;
        const price = Number(msg.price);
        if (!(price > 0)) return;
        lastTradeRef.current = price;
        if (msg.type === 'match') streamBarRef.current = addTrade(streamBarRef.current, price);
      } catch {
        // A message that is not a trade is ignored
      }
    };
    return () => {
      socket.onmessage = null;
      socket.onopen = null;
      socket.close();
      streamBarRef.current = null;
      lastTradeRef.current = null;
    };
  }, [isLive, chartRange, streamProduct]);

  // Live (1 second): the price and today's change follow the latest second read
  const lastTick = isLive && chartRange === '1D' ? ticksNow.at(-1) || null : null;
  const quotedPrice =
    liveQuote?.price !== null && liveQuote?.price !== undefined ? liveQuote.price : syncedPrice;
  const priorClose =
    liveQuote?.previousClose ??
    (Number.isFinite(liveQuote?.price) && Number.isFinite(liveQuote?.dayChange)
      ? liveQuote.price - liveQuote.dayChange
      : null);
  const headlinePrice = lastTick ? lastTick.close : quotedPrice;
  const dayChange =
    lastTick && priorClose > 0 ? lastTick.close - priorClose : (liveQuote?.dayChange ?? null);
  const dayName = marketDayName(liveQuote?.marketTime ? marketDayOf(liveQuote.marketTime) : null);
  const dayChangePct =
    lastTick && priorClose > 0
      ? (dayChange / priorClose) * 100
      : (liveQuote?.dayChangePct ?? primaryHolding?.dayChangePct ?? null);

  // 52-week range position
  const week52Progress = useMemo(() => {
    const low = liveQuote?.fiftyTwoWeekLow;
    const high = liveQuote?.fiftyTwoWeekHigh;
    if (
      low === null ||
      low === undefined ||
      high === null ||
      high === undefined ||
      headlinePrice === null ||
      high <= low
    ) {
      return null;
    }
    const pct = Math.max(0, Math.min(100, ((headlinePrice - low) / (high - low)) * 100));
    return { low, high, pct };
  }, [liveQuote, headlinePrice]);

  // The highest close in the whole history (weekly closes before the last 10 years)
  const highEver = useMemo(
    () => allTimeHigh(liveHistory, headlinePrice),
    [liveHistory, headlinePrice]
  );

  // The last day it really traded: a thinly traded stock's price is repeated every day after it.
  const lastTraded = useMemo(() => lastTrade(liveHistory, liveIntraday), [liveHistory, liveIntraday]);
  const latestPriceDay = useMemo(() => latestDay(liveHistory, liveIntraday), [liveHistory, liveIntraday]);
  // Only the ranges with a real trade in them, so none is a flat line of one repeated price.
  const visibleChartRanges = useMemo(
    () =>
      rangesWithTrades(
        getAvailableChartRanges(CHART_RANGES, liveHistory, {
          dateField: 'date',
          hasIntraday: liveIntraday.length >= 2,
        }),
        lastTraded,
        latestPriceDay
      ),
    [liveHistory, liveIntraday.length, lastTraded, latestPriceDay]
  );
  // No trade in the last few days: a day change would be a made-up 0.00%.
  const noRecentTrade = noTradeSince(lastTraded, latestPriceDay);

  const effectiveChartRange = visibleChartRanges.some((r) => r.value === chartRange)
    ? chartRange
    : (visibleChartRanges.find((r) => r.value === '3M') ||
        // The shortest longer one with trades, else the longest there is
        visibleChartRanges.find((r) => r.days == null || r.days > 90) ||
        visibleChartRanges[visibleChartRanges.length - 1])?.value || '1D';

  // Price chart SVG geometry
  const chartData = useMemo(() => {
    const isIntradayMode = effectiveChartRange === '1D';
    let filtered = [];
    // Live: candles from the seconds read (with today's earlier minutes for 1 minute), once there
    // are two to draw; until then, the day's minutes
    let liveRows = null;
    if (isIntradayMode && isLive && ticksNow.length >= 2) {
      const seconds = groupByClock(
        ticksNow.map((pt) => ({ ...pt, isIntraday: true, isLive: true })),
        Math.round(liveStep * 60)
      );
      const firstLive = Math.floor(Date.parse(ticksNow[0].date) / 60000) * 60000;
      const earlier =
        liveStep === 1
          ? liveIntraday
              .filter((pt) => Date.parse(pt.timestamp) < firstLive)
              .map((pt) => ({
                date: pt.timestamp,
                close: pt.close,
                open: pt.open,
                high: pt.high,
                low: pt.low,
                volume: pt.volume,
                isIntraday: true,
              }))
          : [];
      if (earlier.length + seconds.length >= 2) liveRows = [...earlier, ...seconds];
    }
    const liveNow = Boolean(liveRows);
    const stepMinutes = liveNow ? liveStep : isLive ? 1 : Math.max(1, dayInterval);
    if (liveNow) {
      filtered = liveRows;
    } else if (isIntradayMode) {
      if (liveIntraday.length >= 2) {
        filtered = groupByMinutes(
          liveIntraday.map((pt) => ({
            date: pt.timestamp,
            close: pt.close,
            open: pt.open,
            high: pt.high,
            low: pt.low,
            isIntraday: true,
          })),
          stepMinutes
        );
      } else if (liveHistory.length >= 2) {
        filtered = liveHistory.slice(-2).map((pt) => ({
          ...pt,
          isIntraday: false,
        }));
      }
    } else if (effectiveChartRange === '1W' && liveWeek.length >= 2) {
      filtered = liveWeek.map((pt) => ({
        date: pt.timestamp,
        close: pt.close,
        open: pt.open,
        high: pt.high,
        low: pt.low,
        isWeek: true,
      }));
    } else {
      filtered = filterPriceHistory(liveHistory, effectiveChartRange);
    }

    if (filtered.length < 2) return null;

    // Zoomed in: only the window of the points (before long ranges are grouped, so a zoom shows
    // more detail)
    const zoomed = view.span < 1;
    let fullMinutes = null;
    if (isIntradayMode && filtered[0].isIntraday) {
      fullMinutes = (Date.parse(filtered.at(-1).date) - Date.parse(filtered[0].date)) / 60000;
    }
    const totalPoints = filtered.length;
    if (zoomed) {
      const n = filtered.length;
      const count = Math.max(2, Math.round(view.span * n));
      const endIdx = Math.max(count, Math.min(n, Math.round(view.end * n)));
      filtered = filtered.slice(endIdx - count, endIdx);
    }

    const width = isCompact ? 380 : isMedium ? 720 : 1080;
    const asCandles = chartType === 'candles';
    const sampled = asCandles
      ? // The 1D chart draws the interval chosen; longer ranges group bars to stay readable
        toCandles(filtered, isIntradayMode ? Infinity : isCompact ? 40 : isMedium ? 60 : 80)
      : downsampleHistory(filtered, 260);
    const height = isCompact ? 210 : 250;
    const padX = isCompact ? 6 : 8;
    const padTop = 14;
    const padBottom = 28;
    const plotH = height - padTop - padBottom;

    const baseClose =
      isIntradayMode && !zoomed
        ? (liveQuote?.previousClose ?? filtered[0].close)
        : filtered[0].close;

    const prices = asCandles
      ? sampled.flatMap((d) => [d.high, d.low])
      : sampled.map((d) => d.close);
    // Live seconds move by cents: the scale fits them, without stretching to the last close
    if (isIntradayMode && !zoomed && !liveNow && Number.isFinite(baseClose) && baseClose > 0) {
      prices.push(baseClose);
    }
    // Prices that all match sit mid-chart, with a little room above and below
    const lowest = Math.min(...prices);
    const highest = Math.max(...prices);
    const flatPad = highest > lowest ? 0 : Math.max(highest * 0.0005, 0.01);
    const minPrice = lowest - flatPad;
    const maxPrice = highest + flatPad;
    const span = maxPrice - minPrice || 1;

    const toY = (val) => padTop + plotH - ((val - minPrice) / span) * plotH;

    // Price scale: about four round prices across the chart's range
    const rawStep = span / 4;
    const magnitude = 10 ** Math.floor(Math.log10(rawStep));
    const yStep =
      [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((m) => m >= rawStep) || 10 * magnitude;
    // Cents, or finer when the steps are smaller than a cent (a penny stock)
    const priceDecimals = yStep >= 0.01 ? 2 : Math.min(4, Math.ceil(-Math.log10(yStep)));
    const yTicks = [];
    for (let v = Math.ceil(minPrice / yStep - 1e-9) * yStep; v <= maxPrice + 1e-9; v += yStep) {
      yTicks.push({
        y: toY(v),
        label: v.toLocaleString('en-CA', {
          minimumFractionDigits: priceDecimals,
          maximumFractionDigits: priceDecimals,
        }),
      });
    }

    // A day's points sit at their time, so each 5 minutes is as wide as the next (a minute with
    // no trade, which Yahoo leaves out, is a gap); other charts put points side by side. Candles
    // sit in equal slots, the first and last a half slot in from the edges.
    // Room on the right for the price scale
    const axisW = isCompact ? 44 : 58;
    const plotW = width - padX * 2 - axisW;
    const byTime = isIntradayMode && sampled[0]?.isIntraday && sampled.length > 1;
    const t0 = byTime ? Date.parse(sampled[0].date) : 0;
    const stepMs = stepMinutes * 60000;
    const slotCount = byTime
      ? Math.round((Date.parse(sampled.at(-1).date) - t0) / stepMs) + 1
      : sampled.length;
    const slot = plotW / slotCount;
    const points = sampled.map((pt, index) => {
      const at = byTime ? (Date.parse(pt.date) - t0) / stepMs : index;
      const x = asCandles
        ? padX + slot * (Math.round(at) + 0.5)
        : byTime
          ? padX + (at / Math.max(1e-9, slotCount - 1)) * plotW
          : padX + (index / (sampled.length - 1)) * plotW;
      const y = toY(pt.close);
      return asCandles
        ? { ...pt, x, y, index, yOpen: toY(pt.open), yHigh: toY(pt.high), yLow: toY(pt.low) }
        : { ...pt, x, y, index };
    });
    const candleWidth = asCandles ? Math.max(1.5, Math.min(14, slot * 0.62)) : 0;

    const linePath = points
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
      .join(' ');
    const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(2)} ${(
      height - padBottom
    ).toFixed(2)} L ${points[0].x.toFixed(2)} ${(height - padBottom).toFixed(2)} Z`;

    const tickCount = Math.min(5, points.length);
    const xTicks = [];
    const seenTickIdx = new Set();
    // A day's axis marks the clock every 5 to 120 minutes (10:00, 10:30…): the finest step whose
    // labels have room to read easily, so a zoomed-in hour shows every 5 or 10 minutes
    const hourTicks = [];
    if (isIntradayMode && points.length > 2 && points[0].isIntraday) {
      // In seconds of the day; the live chart can mark every 5 seconds (10:05:05), a day's
      // minutes every 5 minutes at the finest
      // Counted in local time without wrapping at midnight (crypto's 24 hours cross it)
      const secondOf = (date) => {
        const ms = Date.parse(date);
        return Math.floor((ms - new Date(ms).getTimezoneOffset() * 60000) / 1000);
      };
      const first = secondOf(points[0].date);
      const span = secondOf(points[points.length - 1].date) - first;
      const labelWidth = liveNow ? 80 : 64;
      const steps = liveNow
        ? [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600]
        : [300, 600, 900, 1800, 3600, 7200];
      const step = steps.find((sec) => (span / sec) * labelWidth <= plotW) || 10800;
      let prev = Math.floor(first / step);
      for (const pt of points.slice(1)) {
        const bucket = Math.floor(secondOf(pt.date) / step);
        if (bucket !== prev) {
          const at = bucket * step;
          const hour12 = Math.floor((at % 86400) / 3600) % 12 || 12;
          const mm = String(Math.floor(at / 60) % 60).padStart(2, '0');
          const ss = step < 60 || at % 60 ? `:${String(at % 60).padStart(2, '0')}` : '';
          // At its own time when the day is placed by time, else on the first point after it
          const sinceStart = (at - first) / (stepMinutes * 60);
          const x = !byTime
            ? pt.x
            : asCandles
              ? padX + slot * (sinceStart + 0.5)
              : padX + (sinceStart / Math.max(1e-9, slotCount - 1)) * plotW;
          hourTicks.push({ x, label: `${hour12}:${mm}${ss}` });
          prev = bucket;
        }
      }
    }
    const shownHours = hourTicks;
    if (shownHours.length >= 2) {
      const edge = 16;
      for (const tick of shownHours) {
        xTicks.push({
          ...tick,
          anchor: tick.x < edge ? 'start' : tick.x > width - edge ? 'end' : 'middle',
        });
      }
    }
    for (let i = 0; i < (shownHours.length >= 2 ? 0 : tickCount); i += 1) {
      const idx =
        tickCount === 1 ? 0 : Math.round((i / (tickCount - 1)) * (points.length - 1));
      if (seenTickIdx.has(idx)) continue;
      seenTickIdx.add(idx);
      const pt = points[idx];
      xTicks.push({
        x: pt.x,
        label: formatXAxisTick(pt.date, effectiveChartRange, Boolean(pt.isIntraday)),
        anchor: i === 0 ? 'start' : i === tickCount - 1 ? 'end' : 'middle',
      });
    }

    const lastClose = filtered[filtered.length - 1].close;
    const periodDelta = lastClose - baseClose;
    const periodPct = baseClose > 0 ? (periodDelta / baseClose) * 100 : 0;

    let rangeLabel;
    if (isIntradayMode) {
      rangeLabel = assetType === 'Crypto' ? 'Past 24h' : marketDayName(marketDayOf(filtered.at(-1).date));
    } else if (effectiveChartRange === 'MAX') {
      rangeLabel = `Since ${formatShortDate(filtered[0].date)}`;
    } else {
      const cfg = CHART_RANGES.find((r) => r.value === effectiveChartRange) || CHART_RANGES[2];
      const latestDate = new Date(`${filtered[filtered.length - 1].date}T00:00:00Z`);
      const firstDate = new Date(`${filtered[0].date}T00:00:00Z`);
      const expectedCutoff = new Date(latestDate);
      expectedCutoff.setUTCDate(expectedCutoff.getUTCDate() - cfg.days);
      const shortfallDays =
        (firstDate.getTime() - expectedCutoff.getTime()) / (1000 * 60 * 60 * 24);
      rangeLabel =
        shortfallDays > 180
          ? `Since ${formatShortDate(filtered[0].date)}`
          : `Past ${effectiveChartRange}`;
    }

    const prevCloseY =
      isIntradayMode && !zoomed && !liveNow && Number.isFinite(baseClose) && baseClose > 0
        ? toY(baseClose)
        : null;
    // A zoomed chart's change runs across the window shown
    if (zoomed) {
      const fmt = (pt) =>
        pt.isIntraday || pt.isWeek ? formatIntradayTime(pt.date, pt.isLive) : formatShortDate(pt.date);
      rangeLabel = `${fmt(filtered[0])} to ${fmt(filtered.at(-1))}`;
    }

    return {
      width,
      height,
      padBottom,
      points,
      linePath,
      areaPath,
      asCandles,
      candleWidth,
      zoomed,
      fullMinutes,
      totalPoints,
      xTicks,
      yTicks,
      gridRight: width - axisW - padX,
      minPrice,
      maxPrice,
      baseClose,
      periodDelta,
      periodPct,
      isPositive: periodDelta >= 0,
      rangeLabel,
      prevCloseY,
      liveNow,
      liveSince: liveNow ? ticksNow[0].date : null,
      isDay: isIntradayMode && Boolean(filtered[0]?.isIntraday),
    };
  }, [liveHistory, liveIntraday, liveWeek, ticksNow, isLive, liveStep, effectiveChartRange, liveQuote, assetType, isCompact, isMedium, chartType, dayInterval, view]);

  // Zoom: narrow or widen the window (to no fewer than about 10 points), or move it along
  const clampView = (span, end) => {
    const least = Math.min(1, 10 / Math.max(1, chartData?.totalPoints || 1));
    const nextSpan = Math.max(least, Math.min(1, span));
    if (nextSpan >= 1) return FULL_VIEW;
    return { span: nextSpan, end: Math.max(nextSpan, Math.min(1, end)) };
  };
  const zoomBy = (factor) => {
    setView((v) => clampView(v.span * factor, v.end));
    setHoverIdx(null);
  };
  const panBy = (direction) => {
    setView((v) => clampView(v.span, v.end + (direction * v.span) / 2));
    setHoverIdx(null);
  };
  const dayWindowValue = (() => {
    if (view.span >= 1) return 'all';
    const minutes = chartData?.fullMinutes ? view.span * chartData.fullMinutes : null;
    const preset = DAY_WINDOWS.find(
      (w) => w.value !== 'all' && minutes && Math.abs(w.value - minutes) < 2
    );
    return preset ? preset.value : 'zoomed';
  })();
  const dayWindowOptions =
    dayWindowValue === 'zoomed' ? [...DAY_WINDOWS, { value: 'zoomed', label: 'Zoomed' }] : DAY_WINDOWS;

  // The point under the pointer: the candle whose slot it is in, else the nearest point
  const pointIndexAt = (ratio) => {
    const points = chartData?.points || [];
    if (!points.length) return null;
    // The point nearest the pointer (points can sit unevenly: a day's are placed by time)
    const x = ratio * chartData.width;
    let best = 0;
    for (let i = 1; i < points.length; i += 1) {
      if (Math.abs(points[i].x - x) < Math.abs(points[best].x - x)) best = i;
    }
    return best;
  };

  const activeHoverPoint =
    hoverIdx !== null && chartData?.points[hoverIdx] ? chartData.points[hoverIdx] : null;
  const shownPrice = activeHoverPoint ? activeHoverPoint.close : headlinePrice;
  // Over the chart, the change line follows the pointer: from the start of the range to there
  const shownPeriod = useMemo(() => {
    if (!chartData) return null;
    const base = chartData.baseClose;
    // Today's chart, untouched: the change since the last close is already under the price, so
    // live shows the move since live began, and the day its low and high
    if (!activeHoverPoint && chartData.isDay && !chartData.zoomed) {
      const pts = chartData.points;
      if (chartData.liveNow) {
        const start = pts.find((p) => p.isLive) || pts[0];
        const delta = pts.at(-1).close - start.close;
        return {
          delta,
          pct: start.close > 0 ? (delta / start.close) * 100 : 0,
          label: `Since live began at ${formatIntradayTime(start.date, true)}`,
        };
      }
      const lows = pts.map((p) => (Number.isFinite(p.low) ? p.low : p.close));
      const highs = pts.map((p) => (Number.isFinite(p.high) ? p.high : p.close));
      return { low: Math.min(...lows), high: Math.max(...highs), label: chartData.rangeLabel };
    }
    if (!activeHoverPoint || !(base > 0)) {
      return {
        delta: chartData.periodDelta,
        pct: chartData.periodPct,
        label: chartData.rangeLabel,
      };
    }
    const delta = activeHoverPoint.close - base;
    const first = chartData.points[0];
    return {
      delta,
      pct: (delta / base) * 100,
      label: activeHoverPoint.isIntraday
        ? `Since the last close, to ${formatIntradayTime(activeHoverPoint.date, activeHoverPoint.isLive)}`
        : activeHoverPoint.isWeek
          ? `${formatIntradayTime(first.date, first.isLive)} to ${formatIntradayTime(activeHoverPoint.date, activeHoverPoint.isLive)}`
          : `${formatShortDate(first.date)} to ${formatShortDate(activeHoverPoint.date)}`,
    };
  }, [chartData, activeHoverPoint]);

  const hasUnderlyingStocks = Boolean(effectiveProfile?.topHoldings?.length) && !effectiveProfile?.topIsOnlyFunds;
  const hasUnderlyingEtfs = Boolean(effectiveProfile?.underlyingEtfs?.length);
  const hasSectors = Boolean(effectiveProfile?.sectorAllocation?.length);
  const hasGeography = Boolean(effectiveProfile?.geographicAllocation?.length);
  const underlyingTabOptions = [
    ...(hasUnderlyingStocks ? [{ key: 'stocks', label: 'Top stocks' }] : []),
    ...(hasUnderlyingEtfs ? [{ key: 'etfs', label: 'ETFs' }] : []),
    ...(hasSectors || hasGeography
      ? // The tab names only what the fund's data has
        [{ key: 'allocation', label: hasSectors && hasGeography ? 'Sectors & regions' : hasSectors ? 'Sectors' : 'Regions' }]
      : []),
  ];
  const activeUnderlyingView =
    underlyingTabOptions.some((t) => t.key === underlyingTab)
      ? underlyingTab
      : underlyingTabOptions[0]?.key || null;

  if (!targetUpper) {
    return (
      <div className={styles.page}>
        <EmptyState
          title="Holding not specified"
          description="Select any holding from your Portfolio or Holdings list to inspect its details."
        />
      </div>
    );
  }

  const money = (value) => (hideBalances ? HIDDEN_AMOUNT : formatCurrency(value, displayCurrency));
  // "-$274.04 (-0.90%)", or only the percentage when balances are hidden.
  const gainLabel = (value, pct) => {
    const parts = [
      hideBalances ? null : formatSignedCurrency(value, displayCurrency),
      pct !== null && pct !== undefined
        ? formatPercent(pct, { signed: true, decimals: 2 })
        : null,
    ].filter(Boolean);
    if (parts.length === 0) return HIDDEN_AMOUNT;
    return parts.length === 2 ? `${parts[0]} (${parts[1]})` : parts[0];
  };
  const gainTone = (value) => (value > 0 ? styles.gainGreen : value < 0 ? styles.gainRed : '');

  const avgCost = positionTotals?.weightedAvgCostNative ?? null;
  // The live price is quoted in the listing's currency, so only compare like with like.
  const canComparePrice =
    Boolean(positionTotals?.sameCurrency) && positionTotals.nativeCurrency === nativeCurrency;
  const livePriceDiffers =
    canComparePrice &&
    syncedPrice !== null &&
    headlinePrice !== null &&
    Math.abs(headlinePrice - syncedPrice) >= 0.005;

  // Today's move in the share price times the shares held, in the display currency.
  const getDayGain = (pos) =>
    dayChange !== null && pos.currency === nativeCurrency
      ? convertCurrency(
          Number(pos.quantity || 0) * dayChange,
          nativeCurrency,
          displayCurrency,
          fxRate?.rate || null
        )
      : null;
  const dayGains = matchedPositions.map(getDayGain);
  const totalDayGain =
    dayGains.length > 0 && dayGains.every((gain) => gain !== null)
      ? dayGains.reduce((sum, gain) => sum + gain, 0)
      : null;

  const insideRows =
    (activeUnderlyingView === 'etfs'
      ? effectiveProfile?.underlyingEtfs
      : effectiveProfile?.topHoldings) || [];
  // The top rows the page shows above the full list (the latest; the full list can be older)
  // A fund's stocks show all the latest top holdings the market data gives (its top 10); the
  // full list then goes on below them
  const topCount =
    activeUnderlyingView === 'stocks' && assetType === 'ETF' ? insideRows.length : INSIDE_PREVIEW;
  const fullTopRows = insideRows.slice(0, topCount);
  // The rows shown are all the fund holds: its holdings count says so, or they already come to
  // about all of the fund (YNVD: NVIDIA at 120%), or no fuller list can be read for it. Then there
  // is no "Show more" and no search of a full list
  const shownWeight = insideRows.reduce((sum, row) => sum + (Number(row.weightPct) || 0), 0);
  const listsEverything =
    insideRows.length > 0 &&
    (Number(String(effectiveProfile?.holdingsCountLabel || '').replace(/,/g, '')) === insideRows.length ||
      shownWeight >= 99.5 ||
      liveData?.hasFullList === false);
  const searchesFullList = activeUnderlyingView === 'stocks' && assetType === 'ETF' && !listsEverything;
  const activeActivityTab = activityTab || (symbolDividends.length > 0 ? 'dividends' : 'trades');
  const activityItems = activeActivityTab === 'dividends' ? symbolDividends : symbolTrades;
  const referenceLists = effectiveProfile.referenceLists;
  const showsReferenceList =
    activeUnderlyingView === 'allocation'
      ? hasGeography || referenceLists.sectors
      : referenceLists[activeUnderlyingView];

  // One look for every row of what a fund holds: its top rows and the full list after them
  const renderInsideRow = ({ key, rank, logoSymbol, title, tag, name, weightPct, href }) => {
    const barScale = activeUnderlyingView === 'etfs' ? 1 : 4;
    const widthPct = Math.min(100, Math.max(4, weightPct * barScale));
    const body = (
      <>
        <div className={styles.underlyingLeft}>
          <span className={`${styles.rankNum} tabular-nums`}>{rank}</span>
          {logoSymbol ? (
            <InstrumentLogo
              symbol={logoSymbol}
              assetType={activeUnderlyingView === 'etfs' ? 'ETF' : 'Equity'}
              securityName={name}
              size={34}
            />
          ) : (
            // A holding with no ticker (a bank account): the same space, no made-up logo
            <span style={{ width: 34, height: 34, flex: '0 0 34px' }} aria-hidden="true" />
          )}
          <div className={styles.underlyingMeta}>
            <div className={styles.underlyingSymbolRow}>
              <span className={styles.underlyingSymbol}>{title}</span>
              {tag && <span className={styles.underlyingTag}>{tag}</span>}
            </div>
            {name && <span className={styles.underlyingName}>{name}</span>}
          </div>
        </div>

        <div className={styles.underlyingRight}>
          <div className={styles.weightBarTrack} aria-hidden="true">
            <div
              className={styles.weightBarFill}
              style={{
                width: `${widthPct}%`,
                backgroundColor: BAR_PALETTE[(rank - 1) % BAR_PALETTE.length],
              }}
            />
          </div>
          <span className={`${styles.underlyingPct} tabular-nums`}>{weightPct.toFixed(2)}%</span>
          {href ? (
            <ChevronRight size={15} className={styles.rowChevron} aria-hidden="true" />
          ) : (
            <span className={styles.rowChevron} aria-hidden="true" style={{ width: 15 }} />
          )}
        </div>
      </>
    );
    return href ? (
      <Link key={key} href={href} className={styles.underlyingRow}>
        {body}
      </Link>
    ) : (
      <div key={key} className={styles.underlyingRow}>
        {body}
      </div>
    );
  };

  return (
    <div className={styles.page}>
      <div className={styles.topRow}>
        <Link href="/positions" className={styles.backLink}>
          <ArrowLeft size={16} aria-hidden="true" />
          <span>Positions</span>
        </Link>
        <div className={styles.topRight}>
          {isSample && <Badge tone="amber">Sample data</Badge>}
          {!isSample && shownPrice > 0 && (
            <WatchButton
              symbol={quoteSymbolOf({
                ticker: lookupTicker,
                assetType,
                currency: nativeCurrency,
              })}
            />
          )}
          {!isSample && shownPrice > 0 && (
            <PriceAlertButton
              key={lookupTicker}
              symbol={quoteSymbolOf({
                ticker: lookupTicker,
                assetType,
                currency: nativeCurrency,
              })}
              currency={nativeCurrency}
              price={Number(shownPrice)}
              usdToCad={fxRate?.rate}
              pageCurrency={displayCurrency}
            />
          )}
          <CurrencySwitch
            value={displayCurrency}
            onChange={(currency) => setCurrencyOverride({ ticker: lookupTicker, currency })}
          />
        </div>
      </div>

      <section className={styles.hero} aria-label="Security overview">
        <div className={styles.identityBlock}>
          <InstrumentLogo
            symbol={rawBadgeSymbol}
            assetType={assetType}
            securityName={securityName}
            size={44}
          />
          <div className={styles.identityMeta}>
            <h1 className={styles.heroSymbol}>{displaySymbol}</h1>
            <p className={styles.heroName}>
              {[securityName !== displaySymbol ? securityName : null, assetType, exchangeLabel]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
        </div>

        <div className={`${styles.priceValue} tabular-nums`}>
          {shownPrice !== null && shownPrice !== undefined
            ? priceMoney(shownPrice)
            : '—'}
          <span className={styles.priceCcy}> {priceCurrency}</span>
        </div>
        {activeHoverPoint ? (
          <div className={styles.priceSub}>
            {activeHoverPoint.isIntraday || activeHoverPoint.isWeek
              ? formatIntradayTime(activeHoverPoint.date, activeHoverPoint.isLive)
              : chartData?.asCandles && activeHoverPoint.from && activeHoverPoint.from !== activeHoverPoint.date
                ? `${formatShortDate(activeHoverPoint.from)} – ${formatShortDate(activeHoverPoint.date)}`
                : `Close on ${formatShortDate(activeHoverPoint.date)}`}
          </div>
        ) : noRecentTrade ? (
          <div className={styles.priceSub}>
            Last traded {formatShortDate(lastTraded.date)} at{' '}
            {priceMoney(lastTraded.close)}: no trades since
          </div>
        ) : dayChangePct !== null && dayChangePct !== undefined ? (
          <div
            className={`${styles.priceChange} ${
              Number(dayChangePct) >= 0 ? styles.gainGreen : styles.gainRed
            } tabular-nums`}
          >
            {Number(dayChangePct) >= 0 ? (
              <TrendingUp size={14} aria-hidden="true" />
            ) : (
              <TrendingDown size={14} aria-hidden="true" />
            )}
            {dayChange !== null ? `${priceSigned(dayChange)} ` : ''}(
            {formatPercent(Number(dayChangePct), { signed: true, decimals: 2 })}) {dayName}
          </div>
        ) : (
          <div className={styles.priceSub}>
            {planFund
              ? `Unit price from the statement${planFund.asOf ? ` of ${statementDate(planFund.asOf)}` : ''}`
              : isLoadingLive
                ? 'Loading live quote…'
                : 'Synced brokerage price'}
          </div>
        )}
      </section>

      <section aria-label="Price history">
        {chartData ? (
          <>
            {/* The periods first, above the chart, as on every chart in the app */}
            <div className={styles.rangeRow} role="group" aria-label="Price chart range">
              {visibleChartRanges.map((range) => (
                <button
                  key={range.value}
                  type="button"
                  className={`${styles.rangeBtn} ${
                    effectiveChartRange === range.value ? styles.rangeBtnActive : ''
                  }`}
                  aria-pressed={effectiveChartRange === range.value}
                  onClick={() => {
                    setChartRange(range.value);
                    setHoverIdx(null);
                    setView(FULL_VIEW);
                  }}
                >
                  {range.label}
                </button>
              ))}
            </div>
            <div className={styles.chartPeriodMeta}>
              {shownPeriod.low !== undefined ? (
                <>
                  <span className={`${styles.chartDayRange} tabular-nums`}>
                    <span className={styles.chartRangeLabel}>Low</span>{' '}
                    {priceMoney(shownPeriod.low)}
                    <span className={styles.chartRangeLabel}> · High</span>{' '}
                    {priceMoney(shownPeriod.high)}
                  </span>
                  <span className={styles.chartRangeLabel}>{shownPeriod.label}</span>
                </>
              ) : (
                <>
                  <span
                    className={`${
                      shownPeriod.delta >= 0 ? styles.gainGreen : styles.gainRed
                    } ${styles.chartReturnText} tabular-nums`}
                  >
                    {priceSigned(shownPeriod.delta)} (
                    {formatPercent(shownPeriod.pct, { signed: true, decimals: 2 })})
                  </span>
                  <span className={styles.chartRangeLabel}>{shownPeriod.label}</span>
                </>
              )}
              <div className={styles.chartControls}>
                {effectiveChartRange === '1D' && liveIntraday.length >= 2 && (!chartData.liveNow || liveStep === 1) && (
                  <FilterPillDropdown
                    prefix="Show:"
                    ariaLabel="How much of the day"
                    compact
                    isActive={false}
                    value={dayWindowValue}
                    options={dayWindowOptions}
                    onChange={(value) => {
                      if (value === 'zoomed') return;
                      setHoverIdx(null);
                      setView(
                        value === 'all' || !chartData?.fullMinutes
                          ? FULL_VIEW
                          : clampView(value / chartData.fullMinutes, 1)
                      );
                    }}
                  />
                )}
                <div className={styles.zoomGroup} role="group" aria-label="Zoom">
                  <button
                    type="button"
                    className={styles.zoomBtn}
                    aria-label="Zoom in"
                    title="Zoom in"
                    onClick={() => zoomBy(0.5)}
                    disabled={chartData?.zoomed && view.span <= 10 / Math.max(1, chartData.totalPoints)}
                  >
                    <ZoomIn size={15} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={styles.zoomBtn}
                    aria-label="Zoom out"
                    title="Zoom out"
                    onClick={() => zoomBy(2)}
                    disabled={!chartData?.zoomed}
                  >
                    <ZoomOut size={15} aria-hidden="true" />
                  </button>
                  {chartData?.zoomed && (
                    <>
                      <button
                        type="button"
                        className={styles.zoomBtn}
                        aria-label="Earlier"
                        title="Earlier"
                        onClick={() => panBy(-1)}
                        disabled={view.end <= view.span + 1e-9}
                      >
                        <ChevronLeft size={15} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className={styles.zoomBtn}
                        aria-label="Later"
                        title="Later"
                        onClick={() => panBy(1)}
                        disabled={view.end >= 1}
                      >
                        <ChevronRight size={15} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className={styles.zoomBtn}
                        aria-label="Show all"
                        title="Show all"
                        onClick={() => {
                          setView(FULL_VIEW);
                          setHoverIdx(null);
                        }}
                      >
                        <RotateCcw size={14} aria-hidden="true" />
                      </button>
                    </>
                  )}
                </div>
                {effectiveChartRange === '1D' && liveIntraday.length >= 2 && (
                  <FilterPillDropdown
                    prefix="Interval:"
                    ariaLabel="Interval"
                    compact
                    isActive={false}
                    value={dayInterval}
                    options={DAY_INTERVALS}
                    onChange={(minutes) => {
                      setDayInterval(minutes);
                      setHoverIdx(null);
                    }}
                  />
                )}
              <div className={styles.chartTypeSwitch} role="group" aria-label="Chart type">
                {[
                  { value: 'line', label: 'Line', Icon: ChartLine },
                  { value: 'candles', label: 'Candles', Icon: ChartCandlestick },
                ].map(({ value, label, Icon }) => (
                  <button
                    key={value}
                    type="button"
                    className={`${styles.rangeBtn} ${styles.chartTypeBtn} ${
                      chartType === value ? styles.rangeBtnActive : ''
                    }`}
                    aria-pressed={chartType === value}
                    aria-label={label}
                    title={label === 'Candles' ? 'Candlesticks: each bar’s open, high, low and close' : 'Line'}
                    onClick={() => {
                      setChartType(value);
                      setHoverIdx(null);
                    }}
                  >
                    <Icon size={14} aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
              </div>
            </div>
            {isLive && effectiveChartRange === '1D' && (
              <div className={styles.liveNote} role="status" aria-label="Live prices">
                <span
                  className={`${styles.liveDot} ${
                    ['REGULAR', 'PRE', 'POST'].includes(liveTicks.marketState)
                      ? styles.liveDotOn
                      : ''
                  }`}
                  aria-hidden="true"
                />
                {!chartData.liveNow
                  ? 'Live: reading the price each second; the chart starts in a moment'
                  : liveTicks.marketState === 'PRE' || liveTicks.marketState === 'POST'
                    ? `${
                        liveTicks.marketState === 'PRE' ? 'Pre-market (4 to 9:30 AM ET)' : 'After hours (4 to 8 PM ET)'
                      }: the latest trade each second (${ticksNow.length.toLocaleString('en-CA')} so far). Fewer shares trade now, so a price can stay put for a while.`
                    : liveTicks.marketState === 'REGULAR'
                    ? `Live: ${
                        liveStep === 1 / 60
                          ? 'a price each second'
                          : `${liveStep === 1 ? '1-minute' : `${Math.round(liveStep * 60)}-second`} candles from a price read each second`
                      } since you chose it (${ticksNow.length.toLocaleString('en-CA')} so far)${
                        assetType === 'Crypto'
                          ? liveTicks.streamed
                            ? ', with every trade from Coinbase.'
                            : ', from Coinbase.'
                          : '. The quote can trail the market by a few minutes.'
                      }`
                    : 'The market is closed, so the price is not moving now'}
              </div>
            )}
            {chartData.asCandles && (
              <div
                className={`${styles.candleStrip} ${
                  activeHoverPoint
                    ? activeHoverPoint.close >= activeHoverPoint.open
                      ? styles.candleStripUp
                      : styles.candleStripDown
                    : ''
                } tabular-nums`}
                role="status"
                aria-label="Candle details"
              >
                {activeHoverPoint ? (() => {
                  const pt = activeHoverPoint;
                  const change = pt.close - pt.open;
                  const changePct = pt.open > 0 ? (change / pt.open) * 100 : null;
                  const when =
                    pt.isIntraday || pt.isWeek
                      ? formatIntradayTime(pt.date, pt.isLive)
                      : pt.from && pt.from !== pt.date
                        ? `${formatShortDate(pt.from)} – ${formatShortDate(pt.date)}`
                        : formatShortDate(pt.date);
                  return (
                    <>
                      <span className={styles.candleStripWhen}>{when}</span>
                      <dl>
                        <div><dt>Open</dt><dd>{priceMoney(pt.open)}</dd></div>
                        <div><dt>High</dt><dd>{priceMoney(pt.high)}</dd></div>
                        <div><dt>Low</dt><dd>{priceMoney(pt.low)}</dd></div>
                        <div><dt>Close</dt><dd>{priceMoney(pt.close)}</dd></div>
                        <div>
                          <dt>Change</dt>
                          <dd className={change >= 0 ? styles.gainGreen : styles.gainRed}>
                            {priceSigned(change)}
                            {changePct !== null &&
                              ` (${formatPercent(changePct, { signed: true, decimals: 2 })})`}
                          </dd>
                        </div>
                        {Number.isFinite(pt.volume) && (
                          <div><dt>Volume</dt><dd>{pt.volume.toLocaleString('en-CA')}</dd></div>
                        )}
                      </dl>
                    </>
                  );
                })() : (
                  <span className={styles.candleStripHint}>
                    Move over a candle to see its open, high, low, close and volume
                  </span>
                )}
              </div>
            )}
            <div className={styles.chartBox}>
              <svg
                viewBox={`0 0 ${chartData.width} ${chartData.height}`}
                className={`${styles.chartSvg} ${chartData.zoomed ? styles.chartPannable : ''}`}
                role="img"
                aria-label={`${displaySymbol} ${effectiveChartRange} price history chart`}
                onMouseLeave={() => {
                  setHoverIdx(null);
                  chartDragRef.current = null;
                }}
                onMouseDown={(e) => {
                  // Zoomed in, a drag moves the window along (earlier to the right)
                  if (!chartData.zoomed) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  chartDragRef.current = { x: e.clientX, end: view.end, width: rect.width };
                }}
                onMouseUp={() => {
                  chartDragRef.current = null;
                }}
                onMouseMove={(e) => {
                  const drag = chartDragRef.current;
                  if (drag && drag.width > 0) {
                    const moved = (e.clientX - drag.x) / drag.width;
                    setView((v) => clampView(v.span, drag.end - moved * v.span));
                    setHoverIdx(null);
                    return;
                  }
                  const rect = e.currentTarget.getBoundingClientRect();
                  if (rect.width <= 0) return;
                  const ratio = Math.max(
                    0,
                    Math.min(1, (e.clientX - rect.left) / rect.width)
                  );
                  const idx = pointIndexAt(ratio);
                  setHoverIdx(idx);
                }}
                onTouchStart={(e) => {
                  const touch = e.touches?.[0];
                  if (!touch) return;
                  chartTouchRef.current = { x: touch.clientX, y: touch.clientY, scrubbing: false };
                  // A tap shows the price at that time straight away
                  const rect = e.currentTarget.getBoundingClientRect();
                  if (rect.width > 0) {
                    setHoverIdx(
                      pointIndexAt(Math.max(0, Math.min(1, (touch.clientX - rect.left) / rect.width)))
                    );
                  }
                }}
                onTouchMove={(e) => {
                  const touch = e.touches?.[0];
                  if (!touch) return;
                  if (!chartTouchRef.current.scrubbing) {
                    const dx = Math.abs(touch.clientX - chartTouchRef.current.x);
                    const dy = Math.abs(touch.clientY - chartTouchRef.current.y);
                    // Scrolling the page: no price under the finger
                    if (dy > 6 && dy >= dx) {
                      setHoverIdx(null);
                      return;
                    }
                    if (dx > 6 && dx > dy) {
                      chartTouchRef.current.scrubbing = true;
                    } else {
                      return;
                    }
                  }
                  const rect = e.currentTarget.getBoundingClientRect();
                  if (rect.width <= 0) return;
                  const ratio = Math.max(
                    0,
                    Math.min(1, (touch.clientX - rect.left) / rect.width)
                  );
                  setHoverIdx(pointIndexAt(ratio));
                }}
                onTouchEnd={() => {
                  chartTouchRef.current.scrubbing = false;
                  setHoverIdx(null);
                }}
                onTouchCancel={() => {
                  chartTouchRef.current.scrubbing = false;
                  setHoverIdx(null);
                }}
              >
                <defs>
                  <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="0%"
                      stopColor={chartData.isPositive ? '#4cd964' : '#f43f5e'}
                      stopOpacity="0.28"
                    />
                    <stop
                      offset="100%"
                      stopColor={chartData.isPositive ? '#4cd964' : '#f43f5e'}
                      stopOpacity="0.0"
                    />
                  </linearGradient>
                </defs>

                {chartData.prevCloseY !== null && (
                  <line
                    x1={8}
                    y1={chartData.prevCloseY}
                    x2={chartData.gridRight}
                    y2={chartData.prevCloseY}
                    stroke="rgba(255, 255, 255, 0.22)"
                    strokeDasharray="4 4"
                    strokeWidth="1"
                  />
                )}

                {chartData.asCandles ? (
                  <g aria-hidden="true">
                    {chartData.points.map((pt) => {
                      const up = pt.close >= pt.open;
                      const color = up ? '#4cd964' : '#f43f5e';
                      // A bar whose price did not move (open = close) still shows, as a thick dash
                      const bodyH = Math.max(2.5, Math.abs(pt.yOpen - pt.y));
                      const top = Math.min(pt.yOpen, pt.y) - (bodyH - Math.abs(pt.yOpen - pt.y)) / 2;
                      return (
                        <g key={`candle-${pt.index}`} data-candle={up ? 'up' : 'down'}>
                          <line
                            x1={pt.x}
                            x2={pt.x}
                            y1={pt.yHigh}
                            y2={pt.yLow}
                            stroke={color}
                            strokeWidth="1"
                          />
                          <rect
                            x={pt.x - chartData.candleWidth / 2}
                            y={top}
                            width={chartData.candleWidth}
                            height={bodyH}
                            rx="1"
                            fill={color}
                          />
                        </g>
                      );
                    })}
                  </g>
                ) : (
                  <>
                    <path d={chartData.areaPath} fill={`url(#${gradientId})`} />
                    <path
                      d={chartData.linePath}
                      fill="none"
                      stroke={chartData.isPositive ? '#4cd964' : '#f43f5e'}
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </>
                )}

                {chartData.yTicks.map((tick, idx) => (
                  <g key={`ytick-${idx}`} data-price-tick>
                    <line
                      x1={0}
                      x2={chartData.gridRight}
                      y1={tick.y}
                      y2={tick.y}
                      stroke="rgba(255, 255, 255, 0.07)"
                    />
                    <text
                      x={chartData.width - 2}
                      y={tick.y + 4}
                      textAnchor="end"
                      fill="#8e8e93"
                      fontSize="12"
                    >
                      {tick.label}
                    </text>
                  </g>
                ))}

                {chartData.xTicks.map((tick, idx) => (
                  <text
                    key={`xtick-${idx}`}
                    data-time-tick
                    x={tick.x}
                    y={chartData.height - 6}
                    textAnchor={tick.anchor}
                    fill="#8e8e93"
                    fontSize="12"
                    suppressHydrationWarning
                  >
                    {tick.label}
                  </text>
                ))}

                {activeHoverPoint && (
                  <>
                    <line
                      x1={activeHoverPoint.x}
                      y1={8}
                      x2={activeHoverPoint.x}
                      y2={chartData.height - chartData.padBottom}
                      stroke="rgba(255, 255, 255, 0.25)"
                      strokeDasharray="3 3"
                    />
                    <circle
                      cx={activeHoverPoint.x}
                      cy={activeHoverPoint.y}
                      r="5"
                      fill={chartData.isPositive ? '#4cd964' : '#f43f5e'}
                      stroke="#0a0a0a"
                      strokeWidth="2"
                    />
                  </>
                )}
              </svg>
            </div>
          </>
        ) : (
          <div className={styles.chartNotice}>
            {planFund
              ? 'A group plan fund has no market price history: its value comes from each quarterly statement you upload.'
              : isLoadingLive
                ? 'Loading price history…'
                : 'Price history is unavailable right now. Showing the last synced details.'}
          </div>
        )}

        <dl className={`${styles.stats} ${styles.priceStats} tabular-nums`}>
          {/* Only for a stock that traded lately, and around today's price: Yahoo keeps an old
              range for one that did not */}
          {liveQuote?.dayLow > 0 &&
            liveQuote?.dayHigh > 0 &&
            !noRecentTrade &&
            !(headlinePrice > 0 &&
              (headlinePrice < liveQuote.dayLow * 0.99 || headlinePrice > liveQuote.dayHigh * 1.01)) && (
            <div>
              <dt>Day range</dt>
              <dd>
                {priceMoney(liveQuote.dayLow)} –{' '}
                {priceMoney(liveQuote.dayHigh)}
              </dd>
            </div>
          )}
          {/* Not for a stock with no trade in the past year: its range is a repeated old price */}
          {week52Progress && !noTradeSince(lastTraded, latestPriceDay, 365) && (
            <>
              <div>
                <dt>52-week range</dt>
                <dd>
                  {priceMoney(week52Progress.low)} –{' '}
                  {priceMoney(week52Progress.high)}
                </dd>
              </div>
              <div>
                <dt>From 52-week high</dt>
                <dd>
                  {formatPercent(
                    ((headlinePrice - week52Progress.high) / week52Progress.high) * 100,
                    { signed: true, decimals: 2 }
                  )}
                </dd>
              </div>
            </>
          )}
          {highEver && (
            <>
              <div>
                <dt>All-time high</dt>
                <dd title="The highest closing price, adjusted for splits">
                  {priceMoney(highEver.price)}
                  {highEver.date
                    ? ` · ${formatShortDate(highEver.date).replace(/ /g, '\u00a0')}`
                    : highEver.atHigh
                      ? ' · today'
                      : ''}
                </dd>
              </div>
              {highEver.fromHighPct !== null && (
                <div>
                  <dt>From all-time high</dt>
                  <dd>
                    {highEver.atHigh
                      ? 'At its high'
                      : formatPercent(highEver.fromHighPct, { signed: true, decimals: 2 })}
                  </dd>
                </div>
              )}
            </>
          )}
          {avgCost > 0 && canComparePrice && headlinePrice > 0 && (
            <div>
              <dt>Price vs. your average cost</dt>
              <dd className={gainTone(headlinePrice - avgCost)}>
                {formatPercent(((headlinePrice - avgCost) / avgCost) * 100, {
                  signed: true,
                  decimals: 2,
                })}
              </dd>
            </div>
          )}
        </dl>
      </section>

      <Card
        title={`About ${displaySymbol}`}
        actions={
          <span className={styles.note}>
            {referenceProfile?.source
              ? liveData?.liveAvailable
                ? `${referenceProfile.source} · Yahoo prices`
                : referenceProfile.source
              : liveData?.fundamentalsLive
              ? 'Live Yahoo Finance'
              : liveData?.liveAvailable
                ? 'Live Yahoo prices'
                : 'Synced brokerage data'}
          </span>
        }
      >
        <div className={styles.metricsGrid}>
          <div className={styles.metricTile}>
            {/* A new fund has no MER until its first full year: its management fee instead */}
            <span className={styles.metricLabel}>{feeOnly ? 'Management fee' : 'Expense Ratio (MER)'}</span>
            <span className={`${styles.metricValue} tabular-nums`}>
              {feeOnly
                ? `${effectiveProfile.managementFeePct.toFixed(2)}%`
                : effectiveProfile?.merPct !== null && effectiveProfile?.merPct !== undefined
                ? `${effectiveProfile.merPct.toFixed(2)}%`
                : assetType === 'ETF'
                  ? 'N/A'
                  : '0.00%'}
            </span>
            <span className={styles.metricNote}>
              {feeOnly
                ? 'MER comes after its first full year'
                : effectiveProfile?.managementFeePct !== null &&
              effectiveProfile?.managementFeePct !== undefined
                ? `Mgmt fee: ${effectiveProfile.managementFeePct.toFixed(2)}%`
                : assetType === 'ETF'
                  ? 'Annual fund MER'
                  : `Direct ${assetType.toLowerCase()} (no MER)`}
            </span>
          </div>

          <div className={styles.metricTile}>
            <span className={styles.metricLabel}>Dividend yield</span>
            <span className={`${styles.metricValue} tabular-nums`}>
              {effectiveDividendYieldPct !== null && effectiveDividendYieldPct !== undefined
                ? `${effectiveProfile?.dividendYieldEstimated ? '~' : ''}${effectiveDividendYieldPct.toFixed(2)}%`
                : '—'}
            </span>
            {effectiveProfile?.dividendYieldEstimated && effectiveDividendYieldPct != null && (
              <span className={styles.metricNote}>Estimate, from its latest payments</span>
            )}
            <span className={styles.metricNote}>
              {paidHowOften || effectiveProfile?.exDividendDate
                ? [
                    paidHowOften && `Paid ${paidHowOften.toLowerCase()}`.replace(/ /g, '\u00a0'),
                    effectiveProfile?.exDividendDate && `Ex-div: ${exDivLabel(effectiveProfile.exDividendDate)}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : symbolDividends.length > 0
                    ? `${symbolDividends.length} payouts recorded`
                    : liveData?.dividends?.length > 0
                      ? `Last paid ${exDivLabel(liveData.dividends[liveData.dividends.length - 1].date)}`
                      : 'Not known yet'}
            </span>
          </div>

          <div className={styles.metricTile}>
            <span className={styles.metricLabel}>
              {assetType === 'ETF'
                ? 'Fund Size (AUM)'
                : assetType === 'Crypto'
                  ? 'Max supply'
                  : effectiveProfile?.marketCapLabel
                    ? 'Market cap'
                    : 'Exchange'}
            </span>
            <span className={styles.metricValue}>
              {sizeLabelInView(
                assetType === 'ETF'
                  ? effectiveProfile?.aumLabel || '—'
                  : assetType === 'Crypto'
                    ? effectiveProfile?.maxSupply || effectiveProfile?.marketCapLabel || '—'
                    : effectiveProfile?.marketCapLabel || exchangeLabel,
                displayCurrency,
                fxRate?.rate
              )}
            </span>
            <span className={styles.metricNote}>
              {assetType === 'ETF'
                ? effectiveProfile?.trailingPE !== null && effectiveProfile?.trailingPE !== undefined
                  ? `P/E: ${effectiveProfile.trailingPE} · Inception: ${effectiveProfile?.inceptionYear || '—'}`
                  : `Inception: ${effectiveProfile?.inceptionYear || '—'}`
                : effectiveProfile?.trailingPE !== null && effectiveProfile?.trailingPE !== undefined
                  ? `P/E: ${effectiveProfile.trailingPE} · ${effectiveProfile?.headquarters || exchangeLabel}`
                  : effectiveProfile?.headquarters || `Trades in ${nativeCurrency === 'CAD' ? 'Canadian' : nativeCurrency === 'USD' ? 'US' : nativeCurrency} dollars`}
            </span>
          </div>

          <div className={styles.metricTile}>
            <span className={styles.metricLabel}>
              {assetType === 'ETF'
                ? 'Holdings count'
                : assetType === 'Crypto'
                  ? 'Consensus'
                  : 'Category / Sector'}
            </span>
            <span className={styles.metricValue}>
              {assetType === 'ETF'
                ? effectiveProfile?.holdingsCountLabel ||
                  (effectiveProfile?.topHoldings?.length
                    ? `Top ${effectiveProfile.topHoldings.length} tracked`
                    : '—')
                : assetType === 'Crypto'
                  ? effectiveProfile?.consensus || 'Decentralized'
                  : effectiveProfile?.sector || effectiveProfile?.category || 'Equity'}
            </span>
            <span className={styles.metricNote}>
              {assetType === 'ETF'
                ? effectiveProfile?.category || '—'
                : effectiveProfile?.industry || effectiveProfile?.benchmark || exchangeLabel}
            </span>
          </div>
        </div>
        {cheapest && (
          <div className={styles.twinNote}>
            <CheapestTwinNote cheapest={cheapest} symbol={targetUpper} />
          </div>
        )}
        {twin && (
          <div className={styles.twinNote}>
            <CheaperTwinNote
              twin={twin}
              symbol={targetUpper}
              held={matchedPositions.length > 0}
              currency={displayCurrency}
            />
          </div>
        )}
        {(issuerLabel ||
          effectiveProfile?.description ||
          effectiveProfile?.highlights?.length > 0) && (
          <div className={styles.descriptionBlock}>
            {issuerLabel && issuerLabel !== securityName && <p>Issuer: {issuerLabel}</p>}
            {effectiveProfile?.benchmark && assetType === 'ETF' && (
              <p>Benchmark: {effectiveProfile.benchmark}</p>
            )}
            {effectiveProfile?.description && <p>{effectiveProfile.description}</p>}
            {Array.isArray(effectiveProfile?.highlights) &&
              effectiveProfile.highlights.length > 0 && (
                <ul className={styles.highlightsList}>
                  {effectiveProfile.highlights.map((bullet) => (
                    <li key={bullet}>{bullet}</li>
                  ))}
                </ul>
              )}
          </div>
        )}
        <MissingDetails
          symbol={lookupTicker}
          missing={missing}
          enabled={!isSample && !isLoadingLive && assetType === 'ETF'}
          issuer={liveFundamentals?.issuer || null}
          onFilled={onDetailsFilled}
        />
      </Card>

      {underlyingTabOptions.length > 0 && (
        <section className={styles.listSection} aria-labelledby="holding-contents">
          <div className={styles.sectionHeader}>
            <h2 id="holding-contents" className={styles.sectionTitle}>
              What’s inside
            </h2>
            {underlyingTabOptions.length > 1 && (
              <div
                className={styles.segmentGroup}
                role="tablist"
                aria-label="Holdings and allocation view"
              >
                {underlyingTabOptions.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    role="tab"
                    aria-selected={activeUnderlyingView === opt.key}
                    className={`${styles.segmentBtn} ${
                      activeUnderlyingView === opt.key ? styles.segmentBtnActive : ''
                    }`}
                    onClick={() => {
                      setUnderlyingTab(opt.key);
                      setShowAllInside(false);
                      // A sector or region list opens only from a tap on it, not with the tab
                      setOpenGroup(null);
                      setInsideQuery('');
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          {/* Lists from the fund_details table: where they were read, and when */}
          {/* Looked through to the funds inside: said to be an estimate */}
          {((activeUnderlyingView === 'stocks' && effectiveProfile.stocksEstimated) ||
            (activeUnderlyingView === 'allocation' && effectiveProfile.sectorsEstimated)) && (
            <p className={styles.note}>
              {activeUnderlyingView === 'stocks'
                ? 'Estimate: the top 10 holdings of each fund inside, weighted by its share.'
                : 'Sectors are an estimate: each fund inside, weighted by its share.'}
            </p>
          )}
          {showsReferenceList && referenceProfile?.source && (
            <p className={styles.note}>
              {activeUnderlyingView === 'allocation' && !referenceLists.sectors
                ? `Regions from ${referenceProfile.source}.`
                : `From ${referenceProfile.source}.`}
            </p>
          )}

          {(activeUnderlyingView === 'stocks' || activeUnderlyingView === 'etfs') && (
            <div className={styles.insideList}>
            {searchesFullList && (
              <HoldingsSearch value={insideQuery} onChange={setInsideQuery} />
            )}
            {!(searchesFullList && insideQuery.trim() && !fullUnavailable) && (insideQuery.trim() && searchesFullList ? insideRows.filter((row) => `${row.symbol} ${row.name}`.toLowerCase().includes(insideQuery.trim().toLowerCase())) : showAllInside ? insideRows : insideRows.slice(0, topCount)).map((row, idx) =>
              renderInsideRow({
                key: `${activeUnderlyingView}-${row.symbol || row.name}`,
                rank: idx + 1,
                // A number-only code (2603.TW, 00939) says nothing: the name in bold instead, as in
                // the full list. A holding with no ticker (a bank account) has no page to open
                logoSymbol: shownTicker(row) ? row.symbol : row.symbol ? row.name : null,
                title: shownTicker(row) ? formatSymbol(row.symbol) : holdingLabel(row).title,
                tag: row.sector || row.region,
                name: shownTicker(row) ? holdingLabel(row).name || row.name : null,
                weightPct: row.weightPct,
                href: row.symbol && (shownTicker(row) || /\.[A-Z]{1,4}$/i.test(row.symbol)) ? `/positions/${encodeURIComponent(row.symbol)}` : null,
              })
            )}
            {!(activeUnderlyingView === 'stocks' && assetType === 'ETF' && !showAllInside) && !(fullListOpen && activeUnderlyingView === 'stocks') && insideRows.length > INSIDE_PREVIEW && (
              <button
                type="button"
                className={styles.showAll}
                aria-expanded={showAllInside}
                onClick={() => setShowAllInside((open) => !open)}
              >
                {showAllInside ? 'Show less' : `Show all (${insideRows.length})`}
              </button>
            )}
            {activeUnderlyingView === 'stocks' && assetType === 'ETF' && !listsEverything && (
              <FullHoldingsList
                symbol={targetUpper}
                topRows={fullTopRows}
                onOpen={setFullListOpen}
                query={insideQuery}
                renderRow={renderInsideRow}
                onUnavailable={() => {
                  setShowAllInside(true);
                  setFullUnavailable(true);
                }}
              />
            )}
            </div>
          )}

          {activeUnderlyingView === 'allocation' && (
            <div className={`${styles.allocGrid} ${hasSectors && hasGeography ? '' : styles.allocGridSingle}`.trim()}>
              {hasSectors && (
                <Card title="Sectors">
                  <SectorPieChart
                    sectors={effectiveProfile.sectorAllocation}
                    ariaLabel="Sector breakdown pie chart"
                    {...(assetType === 'ETF'
                      ? {
                          onSelect: (name) =>
                            setOpenGroup((g) =>
                              g?.kind === 'sector' && g.name === name ? null : { kind: 'sector', name }
                            ),
                          selected: openGroup?.kind === 'sector' ? openGroup.name : null,
                        }
                      : {})}
                  />
                </Card>
              )}
              {hasGeography && (
                <Card title="Regions">
                  <div className={styles.allocList}>
                    {effectiveProfile.geographicAllocation.map((geo, idx) => {
                      const RegionRow = assetType === 'ETF' ? 'button' : 'div';
                      return (
                      <RegionRow
                        key={geo.name}
                        className={`${styles.allocRow} ${assetType === 'ETF' ? styles.allocRowPressable : ''} ${
                          openGroup?.kind === 'region' && openGroup.name === geo.name ? styles.allocRowOpen : ''
                        }`}
                        {...(assetType === 'ETF'
                          ? {
                              type: 'button',
                              'aria-expanded': openGroup?.kind === 'region' && openGroup.name === geo.name,
                              title: `See the holdings in ${geo.name}`,
                              onClick: () =>
                                setOpenGroup((g) =>
                                  g?.kind === 'region' && g.name === geo.name
                                    ? null
                                    : { kind: 'region', name: geo.name }
                                ),
                            }
                          : {})}
                      >
                        <div className={styles.allocLabelRow}>
                          <span className={styles.allocName}>{geo.name}</span>
                          <span className={`${styles.allocPct} tabular-nums`}>
                            {geo.weightPct.toFixed(1)}%
                          </span>
                        </div>
                        <div className={styles.allocTrack}>
                          <div
                            className={styles.allocFill}
                            style={{
                              width: `${Math.min(100, geo.weightPct)}%`,
                              backgroundColor: BAR_PALETTE[(idx + 2) % BAR_PALETTE.length],
                            }}
                          />
                        </div>
                      </RegionRow>
                      );
                    })}
                  </div>
                </Card>
              )}
            </div>
          )}
          {activeUnderlyingView === 'allocation' && openGroup && assetType === 'ETF' && (
            <GroupStocks
              key={`${openGroup.kind}-${openGroup.name}`}
              symbol={targetUpper}
              kind={openGroup.kind}
              name={openGroup.name}
              onClose={() => setOpenGroup(null)}
            />
          )}
        </section>
      )}

      {positionTotals && (
        <Card title="Your position">
          <div className={styles.positionValue}>
            <span className={`${styles.positionAmount} tabular-nums`}>
              {money(positionTotals.totalMvDisplay)}
            </span>
            <span className={styles.priceCcy}>{displayCurrency}</span>
          </div>
          <p className={`${styles.note} tabular-nums`}>
            {[
              hideBalances
                ? null
                : `${formatQuantity(positionTotals.totalQty)} shares${
                    canComparePrice && syncedPrice !== null
                      ? ` @ ${priceMoney(syncedPrice)}`
                      : ''
                  }`,
              `${positionTotals.portfolioWeightPct.toFixed(2)}% of portfolio`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {livePriceDiffers && (
            <p className={styles.note}>
              Your value and gain use the last synced price, so they can differ from the live price
              above.
            </p>
          )}
          <dl className={`${styles.stats} tabular-nums`}>
            <div>
              <dt>{planGain?.estimate != null ? 'Gain in this plan' : 'Gain on shares you hold'}</dt>
              <dd className={gainTone(planGain?.estimate ?? positionTotals.gainDisplay)}>
                {planGain?.estimate != null
                  ? `${gainLabel(planGain.estimate, planGain.putIn > 0 ? (planGain.estimate / planGain.putIn) * 100 : null)}${planGain.approximate ? ' (approx.)' : ''}`
                  : positionTotals.gainDisplay !== null
                    ? gainLabel(positionTotals.gainDisplay, positionTotals.gainPct)
                    : 'No cost data'}
              </dd>
              {planGain?.estimate != null && (
                <dd className={styles.statNote}>
                  {money(planGain.putIn)} put in
                  {planGain.returns?.firstContribution
                    ? ` since ${statementDate(planGain.returns.firstContribution)}`
                    : ''}
                </dd>
              )}
              {planGain?.estimate != null && planGain.returns?.oneYear != null && (
                <dd className={styles.statNote}>
                  {planGain.returns.oneYear}% return in 1 year (statement)
                </dd>
              )}
              {positionTotals.gainCount > 0 &&
                positionTotals.gainCount < matchedPositions.length && (
                  <dd className={styles.statNote}>
                    on {positionTotals.gainCount} of {matchedPositions.length} positions
                  </dd>
                )}
            </div>
            <div>
              <dt>Average cost</dt>
              <dd>
                {avgCost === null
                  ? '—'
                  : hideBalances
                    ? HIDDEN_AMOUNT
                    : (() => {
                        const v = inView(
                          avgCost,
                          positionTotals.nativeCurrency,
                          displayCurrency,
                          fxRate?.rate
                        );
                        return `${formatCurrency(v.amount, v.currency)} ${v.currency}`;
                      })()}
              </dd>
            </div>
            <div>
              <dt>Dividends received</dt>
              <dd>{money(lifetimeDividendsDisplay)}</dd>
            </div>
            <div>
              <dt>Expected dividends per year</dt>
              <dd>{money(estimatedAnnualIncomeDisplay)}</dd>
            </div>
          </dl>
          <p className={styles.note}>
            Gain and all-time returns do not include dividends or shares you have sold.
          </p>
        </Card>
      )}

      {planMix.length > 0 && (
        <Card title="Asset mix">
          <div className={styles.allocList}>
            {planMix.map((row, idx) => (
              <div key={row.name} className={styles.allocRow}>
                <div className={styles.allocLabelRow}>
                  <span className={styles.allocName}>{row.name}</span>
                  <span className={`${styles.allocPct} tabular-nums`}>{Number(row.pct).toFixed(1)}%</span>
                </div>
                <div className={styles.allocTrack}>
                  <div
                    className={styles.allocFill}
                    style={{
                      width: `${Math.min(100, Number(row.pct))}%`,
                      backgroundColor: BAR_PALETTE[idx % BAR_PALETTE.length],
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
          <p className={styles.note}>
            From the statement{planFund?.asOf ? ` of ${statementDate(planFund.asOf)}` : ''}: {assetMixText(planMix)}.
          </p>
        </Card>
      )}

      {assetType === 'Equity' && !planFund && lookupTicker && (
        <HeldByFunds symbol={lookupTicker} displaySymbol={displaySymbol} />
      )}

      {matchedPositions.length > 0 && (
        <section className={styles.listSection} aria-labelledby="holding-accounts">
          <div className={styles.sectionHeader}>
            <h2 id="holding-accounts" className={styles.sectionTitle}>
              Your accounts ({matchedPositions.length})
            </h2>
            {matchedPositions.length > 1 && (
              <div className={`${styles.returnTotals} tabular-nums`}>
                {totalDayGain !== null && (
                  <span>
                    {dayName}{' '}
                    <span className={gainTone(totalDayGain)}>
                      {gainLabel(totalDayGain, dayChangePct)}
                    </span>
                  </span>
                )}
                {positionTotals.gainDisplay !== null && (
                  <span>
                    All time{' '}
                    <span className={gainTone(positionTotals.gainDisplay)}>
                      {gainLabel(positionTotals.gainDisplay, positionTotals.gainPct)}
                    </span>
                  </span>
                )}
              </div>
            )}
          </div>
          <ul className={styles.list}>
            {matchedPositions.map((pos, index) => {
              const dayGain = dayGains[index];
              const content = (
                <>
                  <div className={styles.rowText}>
                    <div className={styles.rowTitle}>{pos.accountName}</div>
                    <div className={`${styles.rowSub} tabular-nums`}>
                      {[
                        brokerageLabel(pos.brokerageName),
                        hideBalances ? null : `${formatQuantity(pos.quantity)} shares`,
                        !hideBalances && pos.costBasisReliable && pos.averageCost !== null
                          ? `avg ${formatCurrency(pos.averageCost, pos.currency)}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </div>
                  <div className={`${styles.rowRight} tabular-nums`}>
                    <span className={styles.rowValue}>{money(pos.marketValueDisplay)}</span>
                    {dayGain !== null && (
                      <span className={styles.rowSub}>
                        {dayName}{' '}
                        <span className={gainTone(dayGain)}>{gainLabel(dayGain, dayChangePct)}</span>
                      </span>
                    )}
                    <span className={styles.rowSub}>
                      {pos.costBasisReliable && pos.unrealizedGainDisplay !== null ? (
                        <>
                          All time{' '}
                          <span className={gainTone(pos.unrealizedGainDisplay)}>
                            {gainLabel(pos.unrealizedGainDisplay, pos.unrealizedGainPct)}
                          </span>
                        </>
                      ) : (
                        'No cost data'
                      )}
                    </span>
                  </div>
                </>
              );
              return (
                <li key={pos.id}>
                  {pos.accountId ? (
                    <Link
                      href={`/accounts/${encodeURIComponent(pos.accountId)}`}
                      className={styles.row}
                    >
                      {content}
                    </Link>
                  ) : (
                    <div className={styles.row}>{content}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {(positionTotals || symbolDividends.length > 0 || symbolTrades.length > 0) && (
        <section className={styles.listSection} aria-labelledby="holding-activity">
          <div className={styles.sectionHeader}>
            <h2 id="holding-activity" className={styles.sectionTitle}>
              Activity
            </h2>
            <div className={styles.segmentGroup} role="tablist" aria-label="Activity filter">
              {[
                ['dividends', `Dividends (${symbolDividends.length})`],
                ['trades', `Orders (${symbolTrades.length})`],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={activeActivityTab === key}
                  className={`${styles.segmentBtn} ${
                    activeActivityTab === key ? styles.segmentBtnActive : ''
                  }`}
                  onClick={() => {
                    setActivityTab(key);
                    setShowAllActivity(false);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {activityItems.length === 0 ? (
            <p className={styles.note}>
              No {activeActivityTab === 'dividends' ? 'dividends' : 'orders'} synced for{' '}
              {displaySymbol} yet.
            </p>
          ) : (
            <ActivityFeed
              fxRate={fxRate}
              transactions={
                showAllActivity ? activityItems : activityItems.slice(0, ACTIVITY_PREVIEW)
              }
              accounts={accounts}
              hideBalances={hideBalances}
              showAccount
            />
          )}
          {activityItems.length > ACTIVITY_PREVIEW && (
            <button
              type="button"
              className={styles.showAll}
              aria-expanded={showAllActivity}
              onClick={() => setShowAllActivity((open) => !open)}
            >
              {showAllActivity ? 'Show less' : `Show all (${activityItems.length})`}
            </button>
          )}
        </section>
      )}
    </div>
  );
}
