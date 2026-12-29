'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ChevronRight, TrendingDown, TrendingUp } from 'lucide-react';
import { CurrencySwitch } from '@/components/common/CurrencySwitch';
import { ActivityFeed } from '@/components/common/ActivityFeed';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { CheaperTwinNote, CheapestTwinNote } from '@/components/common/CheaperTwinNote';
import { EmptyState } from '@/components/common/EmptyState';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { SectorPieChart } from '@/components/charts/SectorPieChart';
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
} from '@/utils/format';
import { marketDayName, marketDayOf, quoteSymbolOf } from '@/lib/portfolio/dayChange';
import { assetMixText, documentedGain, planFundOf, statementDate } from '@/lib/portfolio/planAccounts';
import { useMarketRefresh } from '@/lib/hooks/useMarketRefresh';
import { allTimeHigh } from '@/lib/market/allTimeHigh';
import styles from './HoldingDetailClient.module.css';

const ACTIVITY_PREVIEW = 6;
const INSIDE_PREVIEW = 5;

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

function formatIntradayTime(isoStr) {
  if (!isoStr) return '—';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return String(isoStr);
  return new Intl.DateTimeFormat('en-CA', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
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
  const [chartRange, setChartRange] = useState('3M');
  const [hoverIdx, setHoverIdx] = useState(null);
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
  useEffect(() => {
    if (!lookupTicker) return undefined;
    let cancelled = false;
    const controller = new AbortController();

    // `v` changes with what the data holds, so the browser's saved copy is not used
    fetch(`/api/instruments/${encodeURIComponent(lookupTicker)}?v=2`, {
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
  }, [lookupTicker, marketRefresh]);

  const isLoadingLive = Boolean(lookupTicker) && marketState.ticker !== lookupTicker;
  const liveData = marketState.ticker === lookupTicker ? marketState.data : null;
  const liveQuote = liveData?.quote || null;
  const liveFundamentals = liveData?.fundamentals || null;
  const liveHistory = useMemo(
    () => (Array.isArray(liveData?.history) ? liveData.history : []),
    [liveData]
  );
  const liveIntraday = useMemo(
    () => (Array.isArray(liveData?.intradayHistory) ? liveData.intradayHistory : []),
    [liveData]
  );
  // The past week every 30 minutes, for the 1W chart
  const liveWeek = useMemo(
    () => (Array.isArray(liveData?.weekHistory) ? liveData.weekHistory : []),
    [liveData]
  );

  // Merge static catalog metadata with live Yahoo Finance quoteSummary fundamentals
  const effectiveProfile = useMemo(() => {
    const base = catalogProfile || {};
    const live = liveFundamentals || {};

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

    const mergedSectors =
      Array.isArray(live.sectorAllocation) && live.sectorAllocation.length > 0
        ? live.sectorAllocation
        : base.sectorAllocation || null;

    return {
      ...base,
      name: live.name || base.name || null,
      exchange: live.exchange || base.exchange || null,
      currency: live.currency || base.currency || null,
      merPct: live.merPct !== null && live.merPct !== undefined ? live.merPct : (base.merPct ?? null),
      dividendYieldPct:
        live.dividendYieldPct !== null && live.dividendYieldPct !== undefined
          ? live.dividendYieldPct
          : (base.dividendYieldPct ?? null),
      dividendRate: live.dividendRate ?? null,
      exDividendDate: live.exDividendDate || null,
      aumLabel: live.aumLabel || base.aumLabel || null,
      marketCapLabel: live.marketCapLabel || base.marketCapLabel || null,
      trailingPE: live.trailingPE ?? null,
      beta: live.beta ?? null,
      category: live.category || base.category || null,
      issuer: live.issuer || base.issuer || null,
      sector: live.sector || base.sector || null,
      industry: live.industry || base.industry || null,
      headquarters: live.headquarters || base.headquarters || null,
      description: live.description || base.description || null,
      underlyingEtfs: mergedUnderlyingEtfs,
      topHoldings: mergedTopHoldings,
      sectorAllocation: mergedSectors,
      geographicAllocation: base.geographicAllocation || null,
      // Lists that still come from the app's own catalog rather than the live feed.
      referenceLists: {
        stocks: mergedTopHoldings === (base.topHoldings || null),
        etfs: mergedUnderlyingEtfs === (base.underlyingEtfs || null),
        sectors: mergedSectors === (base.sectorAllocation || null),
      },
    };
  }, [catalogProfile, liveFundamentals]);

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
  const exchangeLabel =
    catalogProfile?.exchange || effectiveProfile?.exchange || liveQuote?.exchangeName || 'Market';
  const issuerLabel = effectiveProfile?.issuer || null;

  const syncedPrice = primaryHolding?.currentPrice ?? null;
  const headlinePrice =
    liveQuote?.price !== null && liveQuote?.price !== undefined ? liveQuote.price : syncedPrice;
  const dayChange = liveQuote?.dayChange ?? null;
  const dayName = marketDayName(liveQuote?.marketTime ? marketDayOf(liveQuote.marketTime) : null);
  const dayChangePct = liveQuote?.dayChangePct ?? primaryHolding?.dayChangePct ?? null;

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

  const visibleChartRanges = useMemo(
    () =>
      getAvailableChartRanges(CHART_RANGES, liveHistory, {
        dateField: 'date',
        hasIntraday: liveIntraday.length >= 2,
      }),
    [liveHistory, liveIntraday.length]
  );

  const effectiveChartRange = visibleChartRanges.some((r) => r.value === chartRange)
    ? chartRange
    : (visibleChartRanges.find((r) => r.value === '3M') ||
        visibleChartRanges[visibleChartRanges.length - 1])?.value || '1D';

  // Price chart SVG geometry
  const chartData = useMemo(() => {
    const isIntradayMode = effectiveChartRange === '1D';
    let filtered = [];
    if (isIntradayMode) {
      if (liveIntraday.length >= 2) {
        filtered = liveIntraday.map((pt) => ({
          date: pt.timestamp,
          close: pt.close,
          isIntraday: true,
        }));
      } else if (liveHistory.length >= 2) {
        filtered = liveHistory.slice(-2).map((pt) => ({
          ...pt,
          isIntraday: false,
        }));
      }
    } else if (effectiveChartRange === '1W' && liveWeek.length >= 2) {
      filtered = liveWeek.map((pt) => ({ date: pt.timestamp, close: pt.close, isWeek: true }));
    } else {
      filtered = filterPriceHistory(liveHistory, effectiveChartRange);
    }

    if (filtered.length < 2) return null;

    const sampled = downsampleHistory(filtered, 260);
    const width = isCompact ? 380 : isMedium ? 720 : 1080;
    const height = isCompact ? 210 : 250;
    const padX = isCompact ? 6 : 8;
    const padTop = 14;
    const padBottom = 28;
    const plotH = height - padTop - padBottom;

    const baseClose = isIntradayMode
      ? (liveQuote?.previousClose ?? filtered[0].close)
      : filtered[0].close;

    const prices = sampled.map((d) => d.close);
    if (isIntradayMode && Number.isFinite(baseClose) && baseClose > 0) {
      prices.push(baseClose);
    }
    const minPrice = Math.min(...prices);
    const maxPrice = Math.max(...prices);
    const span = maxPrice - minPrice || maxPrice * 0.02 || 1;

    const toY = (val) => padTop + plotH - ((val - minPrice) / span) * plotH;

    const points = sampled.map((pt, index) => {
      const x = padX + (index / (sampled.length - 1)) * (width - padX * 2);
      const y = toY(pt.close);
      return { ...pt, x, y, index };
    });

    const linePath = points
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
      .join(' ');
    const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(2)} ${(
      height - padBottom
    ).toFixed(2)} L ${points[0].x.toFixed(2)} ${(height - padBottom).toFixed(2)} Z`;

    const tickCount = Math.min(5, points.length);
    const xTicks = [];
    const seenTickIdx = new Set();
    for (let i = 0; i < tickCount; i += 1) {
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
      isIntradayMode && Number.isFinite(baseClose) && baseClose > 0 ? toY(baseClose) : null;

    return {
      width,
      height,
      padBottom,
      points,
      linePath,
      areaPath,
      xTicks,
      minPrice,
      maxPrice,
      baseClose,
      periodDelta,
      periodPct,
      isPositive: periodDelta >= 0,
      rangeLabel,
      prevCloseY,
    };
  }, [liveHistory, liveIntraday, liveWeek, effectiveChartRange, liveQuote, assetType, isCompact, isMedium]);

  const activeHoverPoint =
    hoverIdx !== null && chartData?.points[hoverIdx] ? chartData.points[hoverIdx] : null;
  const shownPrice = activeHoverPoint ? activeHoverPoint.close : headlinePrice;
  // Over the chart, the change line follows the pointer: from the start of the range to there
  const shownPeriod = useMemo(() => {
    if (!chartData) return null;
    const base = chartData.baseClose;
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
        ? `Since the last close, to ${formatIntradayTime(activeHoverPoint.date)}`
        : activeHoverPoint.isWeek
          ? `${formatIntradayTime(first.date)} to ${formatIntradayTime(activeHoverPoint.date)}`
          : `${formatShortDate(first.date)} to ${formatShortDate(activeHoverPoint.date)}`,
    };
  }, [chartData, activeHoverPoint]);

  const hasUnderlyingStocks = Boolean(effectiveProfile?.topHoldings?.length);
  const hasUnderlyingEtfs = Boolean(effectiveProfile?.underlyingEtfs?.length);
  const hasSectors = Boolean(effectiveProfile?.sectorAllocation?.length);
  const hasGeography = Boolean(effectiveProfile?.geographicAllocation?.length);
  const underlyingTabOptions = [
    ...(hasUnderlyingStocks ? [{ key: 'stocks', label: 'Top stocks' }] : []),
    ...(hasUnderlyingEtfs ? [{ key: 'etfs', label: 'ETFs' }] : []),
    ...(hasSectors || hasGeography
      ? [{ key: 'allocation', label: 'Sectors & regions' }]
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
  const searchesFullList = activeUnderlyingView === 'stocks' && assetType === 'ETF';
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
          <InstrumentLogo
            symbol={logoSymbol}
            assetType={activeUnderlyingView === 'etfs' ? 'ETF' : 'Equity'}
            securityName={name}
            size={34}
          />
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
            ? formatCurrency(shownPrice, nativeCurrency)
            : '—'}
          <span className={styles.priceCcy}> {nativeCurrency}</span>
        </div>
        {activeHoverPoint ? (
          <div className={styles.priceSub}>
            {activeHoverPoint.isIntraday || activeHoverPoint.isWeek
              ? formatIntradayTime(activeHoverPoint.date)
              : `Close on ${formatShortDate(activeHoverPoint.date)}`}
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
            {dayChange !== null ? `${formatSignedCurrency(dayChange, nativeCurrency)} ` : ''}(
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
            <div className={styles.chartPeriodMeta}>
              <span
                className={`${
                  shownPeriod.delta >= 0 ? styles.gainGreen : styles.gainRed
                } ${styles.chartReturnText} tabular-nums`}
              >
                {formatSignedCurrency(shownPeriod.delta, nativeCurrency)} (
                {formatPercent(shownPeriod.pct, { signed: true, decimals: 2 })})
              </span>
              <span className={styles.chartRangeLabel}>{shownPeriod.label}</span>
            </div>
            <div className={styles.chartBox}>
              <svg
                viewBox={`0 0 ${chartData.width} ${chartData.height}`}
                className={styles.chartSvg}
                role="img"
                aria-label={`${displaySymbol} ${effectiveChartRange} price history chart`}
                onMouseLeave={() => setHoverIdx(null)}
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  if (rect.width <= 0) return;
                  const ratio = Math.max(
                    0,
                    Math.min(1, (e.clientX - rect.left) / rect.width)
                  );
                  const idx = Math.round(ratio * (chartData.points.length - 1));
                  setHoverIdx(idx);
                }}
                onTouchStart={(e) => {
                  const touch = e.touches?.[0];
                  if (!touch) return;
                  chartTouchRef.current = { x: touch.clientX, y: touch.clientY, scrubbing: false };
                }}
                onTouchMove={(e) => {
                  const touch = e.touches?.[0];
                  if (!touch) return;
                  if (!chartTouchRef.current.scrubbing) {
                    const dx = Math.abs(touch.clientX - chartTouchRef.current.x);
                    const dy = Math.abs(touch.clientY - chartTouchRef.current.y);
                    if (dy > 6 && dy >= dx) return;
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
                  setHoverIdx(Math.round(ratio * (chartData.points.length - 1)));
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
                    x2={chartData.width - 8}
                    y2={chartData.prevCloseY}
                    stroke="rgba(255, 255, 255, 0.22)"
                    strokeDasharray="4 4"
                    strokeWidth="1"
                  />
                )}

                <path d={chartData.areaPath} fill={`url(#${gradientId})`} />
                <path
                  d={chartData.linePath}
                  fill="none"
                  stroke={chartData.isPositive ? '#4cd964' : '#f43f5e'}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {chartData.xTicks.map((tick, idx) => (
                  <text
                    key={`xtick-${idx}`}
                    x={tick.x}
                    y={chartData.height - 6}
                    textAnchor={tick.anchor}
                    fill="#8e8e93"
                    fontSize="11"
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
                  }}
                >
                  {range.label}
                </button>
              ))}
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
          {liveQuote?.dayLow > 0 && liveQuote?.dayHigh > 0 && (
            <div>
              <dt>Day range</dt>
              <dd>
                {formatCurrency(liveQuote.dayLow, nativeCurrency)} –{' '}
                {formatCurrency(liveQuote.dayHigh, nativeCurrency)}
              </dd>
            </div>
          )}
          {week52Progress && (
            <>
              <div>
                <dt>52-week range</dt>
                <dd>
                  {formatCurrency(week52Progress.low, nativeCurrency)} –{' '}
                  {formatCurrency(week52Progress.high, nativeCurrency)}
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
                  {formatCurrency(highEver.price, nativeCurrency)}
                  {highEver.atHigh ? ' · today' : highEver.date ? ` · ${formatShortDate(highEver.date)}` : ''}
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
            {liveData?.fundamentalsLive
              ? 'Live Yahoo Finance'
              : catalogProfile && liveData?.liveAvailable
                ? 'Live Quote + Reference profile'
                : catalogProfile
                  ? 'Reference profile'
                  : 'Synced brokerage data'}
          </span>
        }
      >
        <div className={styles.metricsGrid}>
          <div className={styles.metricTile}>
            <span className={styles.metricLabel}>Expense Ratio (MER)</span>
            <span className={`${styles.metricValue} tabular-nums`}>
              {effectiveProfile?.merPct !== null && effectiveProfile?.merPct !== undefined
                ? `${effectiveProfile.merPct.toFixed(2)}%`
                : assetType === 'ETF'
                  ? 'N/A'
                  : '0.00%'}
            </span>
            <span className={styles.metricNote}>
              {effectiveProfile?.managementFeePct !== null &&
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
                ? `${effectiveDividendYieldPct.toFixed(2)}%`
                : '—'}
            </span>
            <span className={styles.metricNote}>
              {effectiveProfile?.exDividendDate
                ? `Ex-div: ${effectiveProfile.exDividendDate}`
                : effectiveProfile?.dividendFrequency
                  ? `Distribution: ${effectiveProfile.dividendFrequency}`
                  : symbolDividends.length > 0
                    ? `${symbolDividends.length} payouts recorded`
                    : 'Yield metadata'}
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
              {assetType === 'ETF'
                ? effectiveProfile?.aumLabel || '—'
                : assetType === 'Crypto'
                  ? effectiveProfile?.maxSupply || effectiveProfile?.marketCapLabel || 'Dynamic'
                  : effectiveProfile?.marketCapLabel || exchangeLabel}
            </span>
            <span className={styles.metricNote}>
              {assetType === 'ETF'
                ? effectiveProfile?.trailingPE !== null && effectiveProfile?.trailingPE !== undefined
                  ? `P/E: ${effectiveProfile.trailingPE} · Inception: ${effectiveProfile?.inceptionYear || '—'}`
                  : `Inception: ${effectiveProfile?.inceptionYear || '—'}`
                : effectiveProfile?.trailingPE !== null && effectiveProfile?.trailingPE !== undefined
                  ? `P/E: ${effectiveProfile.trailingPE} · ${effectiveProfile?.headquarters || exchangeLabel}`
                  : effectiveProfile?.headquarters || `Currency: ${nativeCurrency}`}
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
                ? effectiveProfile?.category || 'ETF Portfolio'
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
          {showsReferenceList && (
            <p className={styles.note}>
              {activeUnderlyingView === 'allocation' && !referenceLists.sectors
                ? 'Regions are approximate saved figures, not live data.'
                : 'Approximate saved figures, not live data.'}
            </p>
          )}

          {(activeUnderlyingView === 'stocks' || activeUnderlyingView === 'etfs') && (
            <div className={styles.insideList}>
            {searchesFullList && (
              <HoldingsSearch value={insideQuery} onChange={setInsideQuery} />
            )}
            {!(searchesFullList && insideQuery.trim() && !fullUnavailable) && (insideQuery.trim() && searchesFullList ? insideRows.filter((row) => `${row.symbol} ${row.name}`.toLowerCase().includes(insideQuery.trim().toLowerCase())) : showAllInside ? insideRows : insideRows.slice(0, topCount)).map((row, idx) =>
              renderInsideRow({
                key: `${activeUnderlyingView}-${row.symbol}`,
                rank: idx + 1,
                logoSymbol: row.symbol,
                title: formatSymbol(row.symbol),
                tag: row.sector || row.region,
                name: row.name,
                weightPct: row.weightPct,
                href: `/positions/${encodeURIComponent(row.symbol)}`,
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
            {activeUnderlyingView === 'stocks' && assetType === 'ETF' && (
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
            <div className={styles.allocGrid}>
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
                      ? ` @ ${formatCurrency(syncedPrice, nativeCurrency)}`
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
                    : `${formatCurrency(avgCost, positionTotals.nativeCurrency)} ${
                        positionTotals.nativeCurrency
                      }`}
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
