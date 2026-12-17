'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ChevronRight,
  Globe,
  Layers,
  Percent,
  PieChart,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { EmptyState } from '@/components/common/EmptyState';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { SectorPieChart } from '@/components/charts/SectorPieChart';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { useCompactViewport } from '@/lib/hooks/useCompactViewport';
import { getAvailableChartRanges } from '@/lib/market/analyseMetrics';
import { getInstrumentCatalogProfile } from '@/lib/market/etfCatalog';
import { buildPortfolioSummary, convertCurrency } from '@/lib/portfolio/calculator';
import { isDividendTransaction } from '@/lib/portfolio/dividends';
import {
  formatCurrency,
  formatPercent,
  formatQuantity,
  formatShortDate,
  formatSignedCurrency,
  formatSymbol,
} from '@/utils/format';
import styles from './HoldingDetailClient.module.css';

const CHART_RANGES = [
  { value: '1D', label: '1D', days: 1 },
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
  const { displayCurrency: globalDisplayCurrency } = usePreferences();
  const [chartRange, setChartRange] = useState('3M');
  const [hoverIdx, setHoverIdx] = useState(null);
  const isCompact = useCompactViewport(640);
  const chartTouchRef = useRef({ x: 0, y: 0, scrubbing: false });
  const [underlyingTab, setUnderlyingTab] = useState('stocks');
  const [activityTab, setActivityTab] = useState('dividends');
  const [detailTab, setDetailTab] = useState('overview');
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
  useEffect(() => {
    if (!lookupTicker) return undefined;
    let cancelled = false;
    const controller = new AbortController();

    fetch(`/api/instruments/${encodeURIComponent(lookupTicker)}`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload) => {
        if (!cancelled) {
          setMarketState({ ticker: lookupTicker, data: payload });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMarketState({ ticker: lookupTicker, data: null });
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [lookupTicker]);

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

  // Aggregate user position across all accounts holding this symbol
  const positionTotals = useMemo(() => {
    if (matchedPositions.length === 0) return null;

    let totalQty = 0;
    let totalMvDisplay = 0;
    let totalMvNative = 0;
    let reliableCostNativeSum = 0;
    let reliableQtySum = 0;
    let reliableCostDisplaySum = 0;
    let allTimeGainDisplaySum = 0;
    let hasReliableCost = false;

    const nativeCurrency = primaryHolding?.currency || catalogProfile?.currency || 'CAD';

    for (const pos of matchedPositions) {
      const q = Number(pos.quantity || 0);
      totalQty += q;
      totalMvDisplay += Number(pos.marketValueDisplay || 0);
      totalMvNative += Number(pos.marketValueNative || 0);

      if (pos.costBasisReliable && pos.costTotalNative !== null) {
        hasReliableCost = true;
        reliableCostNativeSum += Number(pos.costTotalNative || 0);
        reliableQtySum += q;
        const costDisp = convertCurrency(
          pos.costTotalNative,
          pos.currency,
          displayCurrency,
          fxRate?.rate || null
        );
        if (costDisp !== null) reliableCostDisplaySum += costDisp;
        if (pos.unrealizedGainDisplay !== null) {
          allTimeGainDisplaySum += Number(pos.unrealizedGainDisplay || 0);
        }
      }
    }

    const totalPortfolioVal = Number(fullSummary.totals.totalPortfolioDisplay || 0);
    const portfolioWeightPct =
      totalPortfolioVal > 0 ? (totalMvDisplay / totalPortfolioVal) * 100 : 0;

    const weightedAvgCostNative =
      hasReliableCost && reliableQtySum > 0 ? reliableCostNativeSum / reliableQtySum : null;
    const allTimeGainPct =
      hasReliableCost && reliableCostDisplaySum > 0
        ? (allTimeGainDisplaySum / reliableCostDisplaySum) * 100
        : null;

    return {
      totalQty,
      totalMvDisplay,
      totalMvNative,
      nativeCurrency,
      portfolioWeightPct,
      hasReliableCost,
      weightedAvgCostNative,
      allTimeGainDisplay: hasReliableCost ? allTimeGainDisplaySum : null,
      allTimeGainPct,
    };
  }, [
    matchedPositions,
    primaryHolding,
    catalogProfile,
    displayCurrency,
    fxRate,
    fullSummary.totals.totalPortfolioDisplay,
  ]);

  // Filter symbol dividends & trade transactions
  const { symbolDividends, symbolTrades, lifetimeDividendsDisplay, trailing12mDividendsDisplay } =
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
    } else {
      filtered = filterPriceHistory(liveHistory, effectiveChartRange);
    }

    if (filtered.length < 2) return null;

    const sampled = downsampleHistory(filtered, 260);
    const width = isCompact ? 380 : 680;
    const height = isCompact ? 210 : 224;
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
      rangeLabel = assetType === 'Crypto' ? 'Past 24h' : 'Today';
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
      periodDelta,
      periodPct,
      isPositive: periodDelta >= 0,
      rangeLabel,
      prevCloseY,
    };
  }, [liveHistory, liveIntraday, effectiveChartRange, liveQuote, assetType, isCompact]);

  const activeHoverPoint =
    hoverIdx !== null && chartData?.points[hoverIdx] ? chartData.points[hoverIdx] : null;
  const shownPrice = activeHoverPoint ? activeHoverPoint.close : headlinePrice;

  const hasUnderlyingStocks = Boolean(effectiveProfile?.topHoldings?.length);
  const hasUnderlyingEtfs = Boolean(effectiveProfile?.underlyingEtfs?.length);
  const hasSectors = Boolean(effectiveProfile?.sectorAllocation?.length);
  const hasGeography = Boolean(effectiveProfile?.geographicAllocation?.length);
  const underlyingTabOptions = [
    ...(hasUnderlyingStocks ? [{ key: 'stocks', label: 'Top Underlying Stocks' }] : []),
    ...(hasUnderlyingEtfs ? [{ key: 'etfs', label: 'Underlying ETFs' }] : []),
    ...(hasSectors || hasGeography
      ? [{ key: 'allocation', label: 'Sector & Geography' }]
      : []),
  ];
  const activeUnderlyingView =
    underlyingTabOptions.some((t) => t.key === underlyingTab)
      ? underlyingTab
      : underlyingTabOptions[0]?.key || null;

  const hasAllocationSection =
    Boolean(effectiveProfile?.sectorAllocation?.length) ||
    Boolean(effectiveProfile?.geographicAllocation?.length);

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

  return (
    <div className={styles.page}>
      {/* Top Breadcrumb & Currency Toggle */}
      <div className={styles.topRow}>
        <div className={styles.navLinks}>
          <Link href="/portfolio" className={styles.backLink}>
            <ArrowLeft size={16} aria-hidden="true" />
            <span>Back to Portfolio</span>
          </Link>
          <span className={styles.navDivider} aria-hidden="true">
            /
          </span>
          <Link href="/holdings" className={styles.secondaryLink}>
            All Holdings
          </Link>
        </div>

        <div className={styles.topRight}>
          {isSample && <Badge tone="amber">Sample Preview</Badge>}
          <div className={styles.currencySwitch} role="group" aria-label="Display currency">
            {['CAD', 'USD'].map((curr) => (
              <button
                key={curr}
                type="button"
                className={`${styles.currencyBtn} ${
                  displayCurrency === curr ? styles.currencyBtnActive : ''
                }`}
                onClick={() => setCurrencyOverride({ ticker: lookupTicker, currency: curr })}
              >
                {curr}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Hero Card: Identity + Live/Synced Price + Interactive Price Chart */}
      <section className={styles.heroCard} aria-label="Security overview">
        <div className={styles.heroTop}>
          <div className={styles.identityBlock}>
            <InstrumentLogo
              symbol={rawBadgeSymbol}
              assetType={assetType}
              securityName={securityName}
              size={56}
              className={styles.heroLogo}
            />
            <div className={styles.identityMeta}>
              <div className={styles.symbolTitleRow}>
                <h1 className={styles.heroSymbol}>{displaySymbol}</h1>
                <Badge tone="blue">{assetType}</Badge>
                <Badge tone="neutral">{exchangeLabel}</Badge>
                <Badge tone="neutral">{nativeCurrency}</Badge>
                {issuerLabel && <Badge tone="neutral">{issuerLabel}</Badge>}
              </div>
              <p className={styles.heroName}>{securityName}</p>
            </div>
          </div>

          <div className={styles.priceBlock}>
            <div className={`${styles.priceValue} tabular-nums`}>
              {shownPrice !== null && shownPrice !== undefined
                ? formatCurrency(shownPrice, nativeCurrency)
                : '—'}
              <span className={styles.priceCcy}> {nativeCurrency}</span>
            </div>

            {activeHoverPoint ? (
              <div className={styles.priceSub}>
                {activeHoverPoint.isIntraday
                  ? formatIntradayTime(activeHoverPoint.date)
                  : `Close on ${formatShortDate(activeHoverPoint.date)}`}
              </div>
            ) : dayChangePct !== null && dayChangePct !== undefined ? (
              <div
                className={`${styles.priceChangeBadge} ${
                  Number(dayChangePct) >= 0 ? styles.gainGreen : styles.gainRed
                } tabular-nums`}
              >
                {Number(dayChangePct) >= 0 ? (
                  <TrendingUp size={14} aria-hidden="true" />
                ) : (
                  <TrendingDown size={14} aria-hidden="true" />
                )}
                {dayChange !== null
                  ? `${formatSignedCurrency(dayChange, nativeCurrency)} `
                  : ''}
                ({formatPercent(Number(dayChangePct), { signed: true, decimals: 2 })}) Today
              </div>
            ) : (
              <div className={styles.priceSub}>
                {isLoadingLive ? 'Loading live quote…' : 'Synced brokerage price'}
              </div>
            )}
          </div>
        </div>

        {/* Interactive Historical Price Chart */}
        {chartData ? (
          <div className={styles.chartSection}>
            <div className={styles.chartControls}>
              <div className={styles.chartPeriodMeta}>
                <span
                  className={`${
                    chartData.isPositive ? styles.gainGreen : styles.gainRed
                  } ${styles.chartReturnText} tabular-nums`}
                >
                  {formatSignedCurrency(chartData.periodDelta, nativeCurrency)} (
                  {formatPercent(chartData.periodPct, { signed: true, decimals: 2 })})
                </span>
                <span className={styles.chartRangeLabel}>{chartData.rangeLabel}</span>
              </div>

              <div className={styles.rangePills} role="group" aria-label="Price chart range">
                {visibleChartRanges.map((r) => (
                  <button
                    key={r.value}
                    type="button"
                    className={`${styles.rangeBtn} ${
                      effectiveChartRange === r.value ? styles.rangeBtnActive : ''
                    }`}
                    onClick={() => {
                      setChartRange(r.value);
                      setHoverIdx(null);
                    }}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.chartBox}>
              <svg
                viewBox={`0 0 ${chartData.width} ${chartData.height}`}
                className={styles.chartSvg}
                role="img"
                aria-label={`${displaySymbol} ${chartRange} price history chart`}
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
          </div>
        ) : (
          !isLoadingLive && (
            <div className={styles.liveNotice}>
              Live historical chart unavailable right now — displaying synced brokerage &amp; reference fund metrics.
            </div>
          )
        )}

        {/* Compact Key-Price Strip */}
        {(week52Progress ||
          (liveQuote?.dayLow > 0 && liveQuote?.dayHigh > 0) ||
          (positionTotals?.avgCostNative > 0 && headlinePrice > 0)) && (
          <div className={styles.keyPriceStrip}>
            {liveQuote?.dayLow > 0 && liveQuote?.dayHigh > 0 && (
              <div className={styles.keyPriceItem}>
                <span className={styles.keyPriceLabel}>Day Range</span>
                <span className={`${styles.keyPriceValue} tabular-nums`}>
                  {formatCurrency(liveQuote.dayLow, nativeCurrency)} –{' '}
                  {formatCurrency(liveQuote.dayHigh, nativeCurrency)}
                </span>
              </div>
            )}

            {week52Progress && (
              <>
                <div className={styles.keyPriceItem}>
                  <span className={styles.keyPriceLabel}>52W Range</span>
                  <span className={`${styles.keyPriceValue} tabular-nums`}>
                    52W Low: {formatCurrency(week52Progress.low, nativeCurrency)} · High:{' '}
                    {formatCurrency(week52Progress.high, nativeCurrency)}
                  </span>
                </div>
                {headlinePrice > 0 && week52Progress.high > 0 && (
                  <div className={styles.keyPriceItem}>
                    <span className={styles.keyPriceLabel}>From 52W High</span>
                    <span
                      className={`${styles.keyPriceValue} ${
                        headlinePrice >= week52Progress.high ? styles.gainGreen : styles.gainRed
                      } tabular-nums`}
                    >
                      {formatPercent(
                        ((headlinePrice - week52Progress.high) / week52Progress.high) * 100,
                        { signed: true, decimals: 2 }
                      )}
                    </span>
                  </div>
                )}
              </>
            )}

            {positionTotals?.avgCostNative > 0 && headlinePrice > 0 && (
              <div className={styles.keyPriceItem}>
                <span className={styles.keyPriceLabel}>vs. Avg Cost</span>
                <span
                  className={`${styles.keyPriceValue} ${
                    headlinePrice >= positionTotals.avgCostNative ? styles.gainGreen : styles.gainRed
                  } tabular-nums`}
                >
                  {formatPercent(
                    ((headlinePrice - positionTotals.avgCostNative) /
                      positionTotals.avgCostNative) *
                      100,
                    { signed: true, decimals: 2 }
                  )}{' '}
                  ({formatCurrency(positionTotals.avgCostNative, nativeCurrency)})
                </span>
              </div>
            )}
          </div>
        )}
      </section>

      {/* User's Position Bento (when user owns this holding) */}
      {positionTotals && (
        <section className={styles.positionGrid} aria-label="Your position summary">
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Your Market Value</span>
            <span className={`${styles.kpiValue} tabular-nums`}>
              {formatCurrency(positionTotals.totalMvDisplay, displayCurrency)} {displayCurrency}
            </span>
            <span className={`${styles.kpiSub} tabular-nums`}>
              {formatQuantity(positionTotals.totalQty)} shares ·{' '}
              <strong>{positionTotals.portfolioWeightPct.toFixed(2)}%</strong> of portfolio
            </span>
          </div>

          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Avg Cost vs Current Price</span>
            <span className={`${styles.kpiValue} tabular-nums`}>
              {positionTotals.weightedAvgCostNative !== null
                ? formatCurrency(positionTotals.weightedAvgCostNative, positionTotals.nativeCurrency)
                : 'Unavailable'}
            </span>
            <span className={`${styles.kpiSub} tabular-nums`}>
              Current:{' '}
              {headlinePrice !== null && headlinePrice !== undefined
                ? `${formatCurrency(headlinePrice, nativeCurrency)} ${nativeCurrency}`
                : '—'}
            </span>
          </div>

          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>All-Time Unrealized P&amp;L</span>
            <span
              className={`${styles.kpiValue} ${
                positionTotals.allTimeGainDisplay !== null
                  ? positionTotals.allTimeGainDisplay >= 0
                    ? styles.gainGreen
                    : styles.gainRed
                  : ''
              } tabular-nums`}
            >
              {positionTotals.allTimeGainDisplay !== null
                ? formatSignedCurrency(positionTotals.allTimeGainDisplay, displayCurrency)
                : '—'}
            </span>
            <span className={`${styles.kpiSub} tabular-nums`}>
              {positionTotals.allTimeGainPct !== null ? (
                <span
                  className={
                    positionTotals.allTimeGainDisplay >= 0 ? styles.gainGreen : styles.gainRed
                  }
                >
                  {formatPercent(positionTotals.allTimeGainPct, { signed: true, decimals: 2 })} all time
                </span>
              ) : (
                'Cost basis unavailable'
              )}
            </span>
          </div>

          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Your Dividends ({displaySymbol})</span>
            <span className={`${styles.kpiValue} ${styles.gainGreen} tabular-nums`}>
              {formatCurrency(lifetimeDividendsDisplay, displayCurrency)}
            </span>
            <span className={`${styles.kpiSub} tabular-nums`}>
              Est. annual: {formatCurrency(estimatedAnnualIncomeDisplay, displayCurrency)}/yr
              {effectiveProfile?.dividendFrequency &&
              effectiveProfile.dividendFrequency !== 'None'
                ? ` · ${effectiveProfile.dividendFrequency}`
                : ''}
            </span>
          </div>
        </section>
      )}

      <div className={styles.viewTabs} role="tablist" aria-label="Security detail sections">
        <button
          type="button"
          role="tab"
          aria-selected={detailTab === 'overview'}
          className={`${styles.viewTab} ${detailTab === 'overview' ? styles.viewTabActive : ''}`}
          onClick={() => setDetailTab('overview')}
        >
          Overview
        </button>
        {(hasUnderlyingStocks || hasUnderlyingEtfs || hasAllocationSection) && (
          <button
            type="button"
            role="tab"
            aria-selected={detailTab === 'holdings'}
            className={`${styles.viewTab} ${detailTab === 'holdings' ? styles.viewTabActive : ''}`}
            onClick={() => setDetailTab('holdings')}
          >
            Holdings &amp; Sectors
          </button>
        )}
        <button
          type="button"
          role="tab"
          aria-selected={detailTab === 'accounts'}
          className={`${styles.viewTab} ${detailTab === 'accounts' ? styles.viewTabActive : ''}`}
          onClick={() => setDetailTab('accounts')}
        >
          Accounts &amp; Metrics ({matchedPositions.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={detailTab === 'activity'}
          className={`${styles.viewTab} ${detailTab === 'activity' ? styles.viewTabActive : ''}`}
          onClick={() => setDetailTab('activity')}
        >
          Dividends &amp; Orders ({symbolDividends.length + symbolTrades.length})
        </button>
      </div>

      {/* Key Fund / Security Details + Overview */}
      {(detailTab === 'overview' || detailTab === 'accounts') && (
      <section className={styles.sectionCard} aria-label="Fund and security metrics">
        <div className={styles.sectionHeader}>
          <div className={styles.sectionTitleGroup}>
            <Percent size={18} className={styles.sectionIcon} aria-hidden="true" />
            <h2 className={styles.sectionTitle}>Key Details &amp; Expense Ratio</h2>
          </div>
          <span className={styles.sourceTag}>
            {liveData?.fundamentalsLive
              ? 'Live Yahoo Finance'
              : catalogProfile && liveData?.liveAvailable
                ? 'Live Quote + Reference Profile'
                : catalogProfile
                  ? 'Reference Profile'
                  : 'Synced Brokerage Metadata'}
          </span>
        </div>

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
            <span className={styles.metricLabel}>Dividend Yield</span>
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
                  ? 'Max Supply'
                  : effectiveProfile?.marketCapLabel
                    ? 'Market Cap'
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
                ? 'Holdings Count'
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

        {(effectiveProfile?.description || effectiveProfile?.highlights?.length) && (
          <div className={styles.descriptionBlock}>
            {effectiveProfile?.benchmark && assetType === 'ETF' && (
              <div className={styles.benchmarkPill}>
                <strong>Benchmark:</strong> {effectiveProfile.benchmark}
              </div>
            )}
            {effectiveProfile?.description && (
              <p className={styles.descriptionText}>{effectiveProfile.description}</p>
            )}
            {Array.isArray(effectiveProfile?.highlights) && effectiveProfile.highlights.length > 0 && (
              <ul className={styles.highlightsList}>
                {effectiveProfile.highlights.map((bullet) => (
                  <li key={bullet}>{bullet}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
      )}

      {/* Underlying Stocks, ETFs, Sector Breakdown & Geographic Exposure */}
      {(detailTab === 'overview' || detailTab === 'holdings') &&
        underlyingTabOptions.length > 0 && (
        <section className={styles.sectionCard} aria-label="Underlying holdings and allocation">
          <div className={styles.sectionHeader}>
            <div className={styles.sectionTitleGroup}>
              {activeUnderlyingView === 'allocation' ? (
                <PieChart size={18} className={styles.sectionIcon} aria-hidden="true" />
              ) : (
                <Layers size={18} className={styles.sectionIcon} aria-hidden="true" />
              )}
              <h2 className={styles.sectionTitle}>
                {underlyingTabOptions.find((t) => t.key === activeUnderlyingView)?.label ||
                  'Holdings & Allocation'}
              </h2>
            </div>

            {underlyingTabOptions.length > 1 && (
              <div className={styles.segmentGroup} role="tablist" aria-label="Holdings and allocation view">
                {underlyingTabOptions.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    role="tab"
                    aria-selected={activeUnderlyingView === opt.key}
                    className={`${styles.segmentBtn} ${
                      activeUnderlyingView === opt.key ? styles.segmentBtnActive : ''
                    }`}
                    onClick={() => setUnderlyingTab(opt.key)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {(activeUnderlyingView === 'stocks' || activeUnderlyingView === 'etfs') && (
          <div className={styles.underlyingList}>
            {(activeUnderlyingView === 'etfs'
              ? effectiveProfile.underlyingEtfs
              : effectiveProfile.topHoldings
            ).map((row, idx) => {
              const barScale = activeUnderlyingView === 'etfs' ? 1 : 4;
              const widthPct = Math.min(100, Math.max(4, row.weightPct * barScale));

              return (
                <Link
                  key={`${activeUnderlyingView}-${row.symbol}`}
                  href={`/holdings/${encodeURIComponent(row.symbol)}`}
                  className={styles.underlyingRow}
                >
                  <div className={styles.underlyingLeft}>
                    <span className={`${styles.rankNum} tabular-nums`}>{idx + 1}</span>
                    <InstrumentLogo
                      symbol={row.symbol}
                      assetType={activeUnderlyingView === 'etfs' ? 'ETF' : 'Equity'}
                      securityName={row.name}
                      size={34}
                    />
                    <div className={styles.underlyingMeta}>
                      <div className={styles.underlyingSymbolRow}>
                        <span className={styles.underlyingSymbol}>
                          {formatSymbol(row.symbol)}
                        </span>
                        {(row.sector || row.region) && (
                          <span className={styles.underlyingTag}>
                            {row.sector || row.region}
                          </span>
                        )}
                      </div>
                      <span className={styles.underlyingName}>{row.name}</span>
                    </div>
                  </div>

                  <div className={styles.underlyingRight}>
                    <div className={styles.weightBarTrack} aria-hidden="true">
                      <div
                        className={styles.weightBarFill}
                        style={{
                          width: `${widthPct}%`,
                          backgroundColor: BAR_PALETTE[idx % BAR_PALETTE.length],
                        }}
                      />
                    </div>
                    <span className={`${styles.underlyingPct} tabular-nums`}>
                      {row.weightPct.toFixed(2)}%
                    </span>
                    <ChevronRight size={15} className={styles.rowChevron} aria-hidden="true" />
                  </div>
                </Link>
              );
            })}
          </div>
          )}

          {activeUnderlyingView === 'allocation' && (hasSectors || hasGeography) && (
            <div className={styles.allocGrid}>
              {hasSectors && (
                <div>
                  <div className={styles.sectionTitleGroup} style={{ marginBottom: 12 }}>
                    <PieChart size={16} className={styles.sectionIcon} aria-hidden="true" />
                    <h3 style={{ fontSize: 14, fontWeight: 600, margin: 0 }}>Sector Breakdown</h3>
                  </div>
                  <SectorPieChart
                    sectors={effectiveProfile.sectorAllocation}
                    ariaLabel="Sector breakdown pie chart"
                  />
                </div>
              )}

              {hasGeography && (
                <div>
                  <div className={styles.sectionTitleGroup} style={{ marginBottom: 12 }}>
                    <Globe size={16} className={styles.sectionIcon} aria-hidden="true" />
                    <h3 style={{ fontSize: 14, fontWeight: 600, margin: 0 }}>Geographic Exposure</h3>
                  </div>
                  <div className={styles.allocList}>
                    {effectiveProfile.geographicAllocation.map((geo, idx) => (
                      <div key={geo.name} className={styles.allocRow}>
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
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Held Across Your Accounts */}
      {(detailTab === 'overview' || detailTab === 'accounts') && matchedPositions.length > 0 && (
        <section className={styles.sectionCard} aria-label="Accounts holding this security">
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>
              Held Across Your Accounts ({matchedPositions.length})
            </h2>
          </div>

          <div className={styles.accountsList}>
            {matchedPositions.map((pos) => {
              const isGain = (pos.unrealizedGainDisplay ?? 0) >= 0;
              return (
                <Link
                  key={pos.id}
                  href={`/accounts/${encodeURIComponent(pos.accountId)}`}
                  className={styles.accountRow}
                >
                  <div className={styles.accountLeft}>
                    <span className={styles.accountName}>{pos.accountName}</span>
                    <span className={`${styles.accountSub} tabular-nums`}>
                      {pos.brokerageName} · {formatQuantity(pos.quantity)} shares
                      {pos.costBasisReliable && pos.averageCost !== null
                        ? ` · Avg ${formatCurrency(pos.averageCost, pos.currency)}`
                        : ''}
                    </span>
                  </div>

                  <div className={styles.accountRight}>
                    <span className={`${styles.accountValue} tabular-nums`}>
                      {formatCurrency(pos.marketValueDisplay, displayCurrency)} {displayCurrency}
                    </span>
                    {pos.costBasisReliable && pos.unrealizedGainDisplay !== null && (
                      <span
                        className={`${styles.accountPnl} ${
                          isGain ? styles.gainGreen : styles.gainRed
                        } tabular-nums`}
                      >
                        {formatSignedCurrency(pos.unrealizedGainDisplay, displayCurrency)}
                        {pos.unrealizedGainPct !== null
                          ? ` (${formatPercent(pos.unrealizedGainPct, { signed: true, decimals: 2 })})`
                          : ''}
                      </span>
                    )}
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {/* Dividends & Trade History */}
      {detailTab === 'activity' && (
      <section className={styles.sectionCard} aria-label="Dividends and transaction history">
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Dividend &amp; Order History</h2>
          <div className={styles.segmentGroup} role="tablist" aria-label="Activity filter">
            <button
              type="button"
              role="tab"
              aria-selected={activityTab === 'dividends'}
              className={`${styles.segmentBtn} ${
                activityTab === 'dividends' ? styles.segmentBtnActive : ''
              }`}
              onClick={() => setActivityTab('dividends')}
            >
              Dividends ({symbolDividends.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activityTab === 'trades'}
              className={`${styles.segmentBtn} ${
                activityTab === 'trades' ? styles.segmentBtnActive : ''
              }`}
              onClick={() => setActivityTab('trades')}
            >
              Transactions ({symbolTrades.length})
            </button>
          </div>
        </div>

        {activityTab === 'dividends' ? (
          symbolDividends.length === 0 ? (
            <p className={styles.emptyActivity}>
              No dividend payouts synced for {displaySymbol} yet.
            </p>
          ) : (
            <div className={styles.txList}>
              {symbolDividends.map((tx) => (
                <div key={tx.id} className={styles.txRow}>
                  <div className={styles.txLeft}>
                    <span className={styles.txDate}>{formatShortDate(tx.transactionDate)}</span>
                    <span className={styles.txDesc}>
                      {tx.accountName}
                      {tx.brokerageName ? ` · ${tx.brokerageName}` : ''}
                    </span>
                  </div>
                  <span className={`${styles.txAmount} ${styles.gainGreen} tabular-nums`}>
                    +{formatCurrency(tx.amountDisplay, displayCurrency)}
                  </span>
                </div>
              ))}
            </div>
          )
        ) : symbolTrades.length === 0 ? (
          <p className={styles.emptyActivity}>
            No buy or sell transactions synced for {displaySymbol} yet.
          </p>
        ) : (
          <div className={styles.txList}>
            {symbolTrades.map((tx) => (
              <div key={tx.id} className={styles.txRow}>
                <div className={styles.txLeft}>
                  <div className={styles.txTypeRow}>
                    <Badge
                      tone={
                        String(tx.transactionType || '').toUpperCase().includes('BUY')
                          ? 'green'
                          : 'neutral'
                      }
                    >
                      {tx.transactionType}
                    </Badge>
                    <span className={styles.txDate}>{formatShortDate(tx.transactionDate)}</span>
                  </div>
                  <span className={`${styles.txDesc} tabular-nums`}>
                    {tx.accountName}
                    {Number(tx.quantity || 0) > 0
                      ? ` · ${formatQuantity(tx.quantity)} shares @ ${formatCurrency(
                          tx.price || 0,
                          tx.currency || nativeCurrency
                        )}`
                      : ''}
                  </span>
                </div>
                <span className={`${styles.txAmount} tabular-nums`}>
                  {formatCurrency(Math.abs(Number(tx.totalAmount || 0)), tx.currency || nativeCurrency)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
      )}
    </div>
  );
}
