'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Layers, PieChart, Plus, Scale, Search, X } from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { EmptyState } from '@/components/common/EmptyState';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { SectorPieChart } from '@/components/charts/SectorPieChart';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { useCompactViewport } from '@/lib/hooks/useCompactViewport';
import {
  ANALYSE_RANGES,
  SERIES_COLORS,
  buildAlignedComparisonSeries,
  buildSectorComparison,
  computeHoldingsOverlap,
  getAvailableChartRanges,
} from '@/lib/market/analyseMetrics';
import { getCatalogSummaryList, getInstrumentCatalogProfile } from '@/lib/market/etfCatalog';
import { buildPortfolioSummary } from '@/lib/portfolio/calculator';
import {
  formatCurrency,
  formatPercent,
  formatQuantity,
  formatShortDate,
  formatSymbol,
} from '@/utils/format';
import styles from './StockAnalyseClient.module.css';

const QUICK_PRESETS = [
  { label: 'XEQT vs VOO', tickers: ['XEQT.TO', 'VOO'] },
  { label: 'VOO vs SCHD', tickers: ['VOO', 'SCHD'] },
  { label: 'VFV vs QQC', tickers: ['VFV.TO', 'QQC.TO'] },
  { label: 'NVDA vs AMD', tickers: ['NVDA', 'AMD'] },
  { label: 'BTC vs ETH', tickers: ['BTC', 'ETH'] },
];

const MAX_COMPARE = 5;

const SECTOR_SHORT_LABELS = {
  'Information Technology': 'Tech',
  Technology: 'Tech',
  'Consumer Discretionary': 'Cons. Disc.',
  'Consumer Cyclical': 'Cons. Disc.',
  'Consumer Staples': 'Staples',
  'Consumer Defensive': 'Staples',
  'Communication Services': 'Comm.',
  'Health Care': 'Health Care',
  Healthcare: 'Health Care',
  'Financial Services': 'Financials',
  Financials: 'Financials',
  'Basic Materials': 'Materials',
  Materials: 'Materials',
  Industrials: 'Industrials',
  Energy: 'Energy',
  'Real Estate': 'Real Estate',
  Utilities: 'Utilities',
};

function shortSectorLabel(name) {
  if (!name) return '';
  if (SECTOR_SHORT_LABELS[name]) return SECTOR_SHORT_LABELS[name];
  return name.length > 14 ? `${name.slice(0, 13)}…` : name;
}

function formatIntradayStamp(isoStr) {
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

export function StockAnalyseClient({
  holdings = [],
  accounts = [],
  fxRate = null,
  isSample = false,
}) {
  const { displayCurrency, setDisplayCurrency } = usePreferences();

  // Summarize user holdings aggregated by bare symbol
  const { defaultTickers, userHoldingOptions, positionByTicker } = useMemo(() => {
    const summary = buildPortfolioSummary({
      holdings,
      accounts,
      fxRate,
      displayCurrency,
    });

    const byBare = new Map();
    for (const h of summary.holdings) {
      const bare = formatSymbol(h.ticker);
      if (!bare || bare === '—' || bare === 'CASH') continue;
      const existing = byBare.get(bare) || {
        symbol: h.ticker,
        bare,
        name: h.securityName || bare,
        assetType: h.assetType || 'Equity',
        currency: h.currency || 'CAD',
        quantity: 0,
        marketValueDisplay: 0,
        currentPrice: h.currentPrice ?? null,
      };
      existing.quantity += Number(h.quantity || 0);
      existing.marketValueDisplay += Number(h.marketValueDisplay || 0);
      if (existing.currentPrice === null && h.currentPrice !== null) {
        existing.currentPrice = h.currentPrice;
      }
      byBare.set(bare, existing);
    }

    const sorted = Array.from(byBare.values()).sort(
      (a, b) => b.marketValueDisplay - a.marketValueDisplay
    );

    const defaults =
      sorted.length >= 2 ? [sorted[0].symbol, sorted[1].symbol] : ['XEQT.TO', 'VOO'];

    const posMap = new Map();
    for (const item of sorted) {
      posMap.set(item.symbol.toUpperCase(), item);
      posMap.set(item.bare, item);
    }

    return {
      defaultTickers: defaults,
      userHoldingOptions: sorted,
      positionByTicker: posMap,
    };
  }, [holdings, accounts, fxRate, displayCurrency]);

  const [selectedTickers, setSelectedTickers] = useState(defaultTickers);
  const [chartRange, setChartRange] = useState('1Y');
  const [chartMode, setChartMode] = useState('pct'); // 'pct' | 'growth'
  const [hoverIndex, setHoverIndex] = useState(null);
  const isCompact = useCompactViewport(640);
  const chartTouchRef = useRef({ x: 0, y: 0, scrubbing: false, lastTouchAt: 0 });
  const [hoveredSector, setHoveredSector] = useState(null);
  const [searchInput, setSearchInput] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [marketBySymbol, setMarketBySymbol] = useState({});
  const requestedRef = useRef(new Set());
  const isMountedRef = useRef(true);
  const pickerRef = useRef(null);

  const catalogList = useMemo(() => getCatalogSummaryList(), []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!dropdownOpen) return undefined;
    const handleMouseDown = (e) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target)) {
        setDropdownOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setDropdownOpen(false);
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [dropdownOpen]);

  // Fetch /api/instruments/[symbol] for every newly added ticker without cancelling in-flight requests
  useEffect(() => {
    for (const sym of selectedTickers) {
      const upper = String(sym || '').trim().toUpperCase();
      if (!upper || requestedRef.current.has(upper)) continue;
      requestedRef.current.add(upper);

      fetch(`/api/instruments/${encodeURIComponent(upper)}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((payload) => {
          if (!isMountedRef.current) return;
          setMarketBySymbol((prev) => ({
            ...prev,
            [upper]: { loading: false, data: payload },
          }));
        })
        .catch(() => {
          if (!isMountedRef.current) return;
          setMarketBySymbol((prev) => ({
            ...prev,
            [upper]: { loading: false, data: null },
          }));
        });
    }
  }, [selectedTickers]);

  const addTicker = (rawTicker) => {
    const cleaned = String(rawTicker || '').trim().toUpperCase();
    if (!cleaned) return;
    setSelectedTickers((prev) => {
      if (prev.length >= MAX_COMPARE) return prev;
      const bare = formatSymbol(cleaned);
      const alreadyExists = prev.some(
        (t) => t.toUpperCase() === cleaned || formatSymbol(t) === bare
      );
      if (alreadyExists) return prev;
      return [...prev, cleaned];
    });
    setSearchInput('');
    setDropdownOpen(false);
    setHoverIndex(null);
  };

  const removeTicker = (tickerToRemove) => {
    setSelectedTickers((prev) => prev.filter((t) => t !== tickerToRemove));
    setHoverIndex(null);
  };

  // Filtered dropdown options (User Holdings first, then Catalog)
  const { filteredUserOptions, filteredCatalogOptions } = useMemo(() => {
    const q = searchInput.trim().toUpperCase();
    const selectedBares = new Set(selectedTickers.map((t) => formatSymbol(t)));

    const userOpts = userHoldingOptions.filter((opt) => {
      if (selectedBares.has(opt.bare)) return false;
      if (!q) return true;
      return (
        opt.symbol.toUpperCase().includes(q) ||
        opt.bare.includes(q) ||
        opt.name.toUpperCase().includes(q)
      );
    });

    const userBares = new Set(userHoldingOptions.map((o) => o.bare));
    const catOpts = catalogList.filter((opt) => {
      const bare = formatSymbol(opt.symbol);
      if (selectedBares.has(bare) || userBares.has(bare)) return false;
      if (!q) return true;
      return (
        opt.symbol.toUpperCase().includes(q) ||
        bare.includes(q) ||
        opt.name.toUpperCase().includes(q)
      );
    });

    return {
      filteredUserOptions: userOpts.slice(0, 8),
      filteredCatalogOptions: catOpts.slice(0, 8),
    };
  }, [searchInput, selectedTickers, userHoldingOptions, catalogList]);

  // Merge catalog + live Yahoo + user position metadata for each selected ticker
  const resolvedInstruments = useMemo(() => {
    return selectedTickers.map((rawSym, index) => {
      const upper = rawSym.toUpperCase();
      const bare = formatSymbol(upper);
      const catalog = getInstrumentCatalogProfile(upper) || {};
      const entry = marketBySymbol[upper];
      const liveData = entry?.data || null;
      const liveQuote = liveData?.quote || null;
      const liveFund = liveData?.fundamentals || null;
      const userPos = positionByTicker.get(upper) || positionByTicker.get(bare) || null;
      const isLoading = !entry;

      const currency = (
        catalog.currency ||
        liveQuote?.currency ||
        liveFund?.currency ||
        userPos?.currency ||
        'USD'
      ).toUpperCase();

      const assetType =
        catalog.assetType ||
        userPos?.assetType ||
        (liveQuote?.instrumentType === 'ETF' ||
        (liveFund?.merPct !== null && liveFund?.merPct !== undefined)
          ? 'ETF'
          : 'Equity');

      const price =
        liveQuote?.price !== null && liveQuote?.price !== undefined
          ? liveQuote.price
          : (userPos?.currentPrice ?? null);

      const merPct =
        liveFund?.merPct !== null && liveFund?.merPct !== undefined
          ? liveFund.merPct
          : (catalog.merPct ?? null);

      const dividendYieldPct =
        liveFund?.dividendYieldPct !== null && liveFund?.dividendYieldPct !== undefined
          ? liveFund.dividendYieldPct
          : (catalog.dividendYieldPct ?? null);

      let topHoldings = catalog.topHoldings || null;
      if (Array.isArray(liveFund?.topHoldings) && liveFund.topHoldings.length > 0) {
        if (Array.isArray(catalog.underlyingEtfs) && catalog.underlyingEtfs.length > 0) {
          const etfBares = new Set(catalog.underlyingEtfs.map((e) => formatSymbol(e.symbol)));
          const matchesFundOfFunds =
            liveFund.topHoldings.length <= 6 &&
            liveFund.topHoldings.some((item) => etfBares.has(formatSymbol(item.symbol)));
          if (!matchesFundOfFunds) {
            topHoldings = liveFund.topHoldings;
          }
        } else {
          topHoldings = liveFund.topHoldings;
        }
      }

      const sectorAllocation =
        Array.isArray(liveFund?.sectorAllocation) && liveFund.sectorAllocation.length > 0
          ? liveFund.sectorAllocation
          : catalog.sectorAllocation || null;

      return {
        symbol: upper,
        displaySymbol: bare !== '—' ? bare : upper,
        color: SERIES_COLORS[index % SERIES_COLORS.length],
        isLoading,
        liveAvailable: Boolean(liveData?.liveAvailable),
        fundamentalsLive: Boolean(liveData?.fundamentalsLive),
        name: catalog.name || userPos?.name || liveFund?.name || liveQuote?.longName || bare,
        assetType,
        currency,
        price,
        previousClose: liveQuote?.previousClose ?? null,
        dayChangePct: liveQuote?.dayChangePct ?? null,
        fiftyTwoWeekLow: liveQuote?.fiftyTwoWeekLow ?? null,
        fiftyTwoWeekHigh: liveQuote?.fiftyTwoWeekHigh ?? null,
        merPct,
        dividendYieldPct,
        trailingPE: liveFund?.trailingPE ?? null,
        aumOrCap:
          assetType === 'ETF'
            ? liveFund?.aumLabel || catalog.aumLabel || null
            : liveFund?.marketCapLabel || liveFund?.aumLabel || catalog.maxSupply || null,
        category: liveFund?.category || liveFund?.sector || catalog.category || assetType,
        userPos,
        history: Array.isArray(liveData?.history) ? liveData.history : [],
        intradayHistory: Array.isArray(liveData?.intradayHistory) ? liveData.intradayHistory : [],
        topHoldings,
        sectorAllocation,
      };
    });
  }, [selectedTickers, marketBySymbol, positionByTicker]);

  // Aligned performance comparison series — use shortest common history so 10Y/MAX only show if all compared tickers have data
  const visibleAnalyseRanges = useMemo(() => {
    let commonHistory = null;
    for (const inst of resolvedInstruments) {
      if (Array.isArray(inst?.history) && inst.history.length >= 2) {
        if (!commonHistory || inst.history.length < commonHistory.length) {
          commonHistory = inst.history;
        }
      }
    }
    const hasIntraday = resolvedInstruments.some(
      (inst) => Array.isArray(inst?.intradayHistory) && inst.intradayHistory.length >= 2
    );
    return getAvailableChartRanges(ANALYSE_RANGES, commonHistory || [], {
      dateField: 'date',
      hasIntraday,
    });
  }, [resolvedInstruments]);

  const effectiveChartRange = visibleAnalyseRanges.some((r) => r.value === chartRange)
    ? chartRange
    : (visibleAnalyseRanges.find((r) => r.value === '1Y') ||
        visibleAnalyseRanges[visibleAnalyseRanges.length - 1])?.value || '1Y';

  const comparison = useMemo(
    () => buildAlignedComparisonSeries(resolvedInstruments, effectiveChartRange),
    [resolvedInstruments, effectiveChartRange]
  );

  const seriesBySymbol = useMemo(
    () => new Map(comparison.series.map((s) => [s.symbol, s])),
    [comparison.series]
  );

  // SVG chart geometry
  const chartGeometry = useMemo(() => {
    if (!comparison.series.length || comparison.dates.length < 2) return null;

    const width = isCompact ? 390 : 820;
    const height = isCompact ? 240 : 270;
    const padLeft = isCompact ? 48 : 58;
    const padRight = isCompact ? 12 : 18;
    const padTop = 18;
    const padBottom = 30;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const getVal = (pt) => (chartMode === 'growth' ? pt.growth10k : pt.pctReturn);

    let minY = Infinity;
    let maxY = -Infinity;
    for (const s of comparison.series) {
      for (const pt of s.points) {
        const v = getVal(pt);
        if (v < minY) minY = v;
        if (v > maxY) maxY = v;
      }
    }

    const baseline = chartMode === 'growth' ? 10000 : 0;
    minY = Math.min(minY, baseline);
    maxY = Math.max(maxY, baseline);
    const span = maxY - minY || 1;
    minY -= span * 0.08;
    maxY += span * 0.08;
    const totalSpan = maxY - minY;

    const toX = (idx) => padLeft + (idx / (comparison.dates.length - 1)) * plotW;
    const toY = (val) => padTop + plotH - ((val - minY) / totalSpan) * plotH;

    const gridTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const val = minY + t * totalSpan;
      return {
        val,
        y: toY(val),
        label:
          chartMode === 'growth'
            ? `$${Math.round(val).toLocaleString('en-CA')}`
            : `${val >= 0 ? '+' : ''}${val.toFixed(0)}%`,
      };
    });

    const baselineY = toY(baseline);

    const plottedSeries = comparison.series.map((s) => {
      const coords = s.points.map((pt, idx) => ({
        ...pt,
        x: toX(idx),
        y: toY(getVal(pt)),
      }));
      const pathD = coords
        .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(2)} ${c.y.toFixed(2)}`)
        .join(' ');
      return {
        ...s,
        coords,
        pathD,
      };
    });

    const tickCount = Math.min(5, comparison.dates.length);
    const xTicks = [];
    const seenTickIdx = new Set();
    for (let i = 0; i < tickCount; i += 1) {
      const idx =
        tickCount === 1
          ? 0
          : Math.round((i / (tickCount - 1)) * (comparison.dates.length - 1));
      if (seenTickIdx.has(idx)) continue;
      seenTickIdx.add(idx);
      xTicks.push({
        x: toX(idx),
        label: formatXAxisTick(
          comparison.dates[idx],
          chartRange,
          Boolean(comparison.isIntraday)
        ),
        anchor: i === 0 ? 'start' : i === tickCount - 1 ? 'end' : 'middle',
      });
    }

    return {
      width,
      height,
      padLeft,
      padRight,
      padTop,
      padBottom,
      plotW,
      baselineY,
      gridTicks,
      xTicks,
      plottedSeries,
    };
  }, [comparison, chartMode, chartRange, isCompact]);

  const activeHoverDate =
    hoverIndex !== null && comparison.dates[hoverIndex]
      ? comparison.dates[hoverIndex]
      : null;

  // Winners / Best-in-class badges for the metrics table
  const metricHighlights = useMemo(() => {
    let bestReturnSym = null;
    let bestReturnVal = -Infinity;
    let lowestDrawdownSym = null;
    let lowestDrawdownVal = -Infinity; // least negative
    let lowestMerSym = null;
    let lowestMerVal = Infinity;
    let highestYieldSym = null;
    let highestYieldVal = -Infinity;

    for (const inst of resolvedInstruments) {
      const s = seriesBySymbol.get(inst.symbol);
      if (s && s.returnPct > bestReturnVal) {
        bestReturnVal = s.returnPct;
        bestReturnSym = inst.symbol;
      }
      if (s && s.maxDrawdownPct > lowestDrawdownVal) {
        lowestDrawdownVal = s.maxDrawdownPct;
        lowestDrawdownSym = inst.symbol;
      }
      if (inst.assetType === 'ETF' && inst.merPct !== null && inst.merPct < lowestMerVal) {
        lowestMerVal = inst.merPct;
        lowestMerSym = inst.symbol;
      }
      if (inst.dividendYieldPct !== null && inst.dividendYieldPct > highestYieldVal && inst.dividendYieldPct > 0) {
        highestYieldVal = inst.dividendYieldPct;
        highestYieldSym = inst.symbol;
      }
    }

    return { bestReturnSym, lowestDrawdownSym, lowestMerSym, highestYieldSym };
  }, [resolvedInstruments, seriesBySymbol]);

  const { etfCount, overlaps } = useMemo(
    () => computeHoldingsOverlap(resolvedInstruments),
    [resolvedInstruments]
  );

  const overlapEtfs = useMemo(
    () => resolvedInstruments.filter((i) => i.topHoldings?.length > 0),
    [resolvedInstruments]
  );

  const overlapChartGeometry = useMemo(() => {
    if (overlaps.length === 0 || overlapEtfs.length < 2) return null;

    let maxRaw = 0;
    let sharedWeightPct = 0;
    for (const ov of overlaps) {
      const presentWeights = [];
      for (const etf of overlapEtfs) {
        const w = Number(ov.weightsByInstrument[etf.symbol] || 0);
        if (w > maxRaw) maxRaw = w;
        if (w > 0) presentWeights.push(w);
      }
      if (presentWeights.length >= 2) {
        sharedWeightPct += Math.min(...presentWeights);
      }
    }

    const maxWeight = Math.max(2, Math.ceil(maxRaw * 1.15));
    const width = 460;
    const padLeft = 56;
    const padRight = 48;
    const padTop = 10;
    const padBottom = 26;
    const plotW = width - padLeft - padRight;
    const barH = 9;
    const barGap = 3;
    const groupGap = 14;
    const groupH = overlapEtfs.length * barH + (overlapEtfs.length - 1) * barGap;
    const rowPitch = groupH + groupGap;
    const height = padTop + overlaps.length * rowPitch - groupGap + padBottom;

    const rows = overlaps.map((ov, rIdx) => {
      const yTop = padTop + rIdx * rowPitch;
      const bars = overlapEtfs.map((etf, eIdx) => {
        const w = Number(ov.weightsByInstrument[etf.symbol] || 0);
        return {
          symbol: etf.symbol,
          displaySymbol: etf.displaySymbol,
          color: etf.color,
          weight: w,
          barY: yTop + eIdx * (barH + barGap),
          barW: w > 0 ? Math.max(2, (w / maxWeight) * plotW) : 0,
        };
      });

      return {
        symbol: ov.symbol,
        yTop,
        labelY: yTop + groupH / 2 + 4,
        bars,
      };
    });

    const xTicks = [0, 0.5, 1].map((t) => ({
      x: padLeft + t * plotW,
      label: `${(t * maxWeight).toFixed(t === 0 ? 0 : 1)}%`,
      anchor: t === 0 ? 'start' : t === 1 ? 'end' : 'middle',
    }));

    return {
      width,
      height,
      padLeft,
      padTop,
      padBottom,
      barH,
      sharedWeightPct,
      rows,
      xTicks,
    };
  }, [overlaps, overlapEtfs]);

  const sectorRows = useMemo(
    () => buildSectorComparison(resolvedInstruments),
    [resolvedInstruments]
  );

  const sectorEtfs = useMemo(
    () => resolvedInstruments.filter((i) => i.sectorAllocation?.length > 0),
    [resolvedInstruments]
  );

  const sectorChartGeometry = useMemo(() => {
    if (sectorRows.length === 0 || sectorEtfs.length < 2) return null;

    let maxRaw = 0;
    let convergenceRaw = 0;
    let topSpread = null;

    for (const sec of sectorRows) {
      const weights = sectorEtfs.map((etf) => Number(sec.weightsByInstrument[etf.symbol] || 0));
      for (const w of weights) {
        if (w > maxRaw) maxRaw = w;
      }
      convergenceRaw += Math.min(...weights);
      const diff = Math.max(...weights) - Math.min(...weights);
      if (!topSpread || diff > topSpread.diff) {
        topSpread = { label: shortSectorLabel(sec.name), diff };
      }
    }

    const convergenceScorePct = Math.max(0, Math.min(100, convergenceRaw));
    const step = maxRaw <= 25 ? 5 : 10;
    const maxWeight = Math.max(20, Math.ceil(maxRaw / step) * step);

    const width = 480;
    const padLeft = 92;
    const padRight = 64;
    const padTop = 18;
    const padBottom = 28;
    const plotW = width - padLeft - padRight;
    const rowPitch = 34;
    const height = padTop + sectorRows.length * rowPitch + padBottom;

    const xTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
      x: padLeft + t * plotW,
      label: `${Math.round(t * maxWeight)}%`,
      anchor: t === 0 ? 'start' : t === 1 ? 'end' : 'middle',
    }));

    const rows = sectorRows.map((sec, rIdx) => {
      const cy = padTop + rIdx * rowPitch + rowPitch / 2;
      const points = sectorEtfs.map((etf) => {
        const w = Number(sec.weightsByInstrument[etf.symbol] || 0);
        return {
          symbol: etf.symbol,
          displaySymbol: etf.displaySymbol,
          color: etf.color,
          weight: w,
          x: padLeft + (w / maxWeight) * plotW,
        };
      });

      const weights = points.map((p) => p.weight);
      const minW = Math.min(...weights);
      const maxW = Math.max(...weights);
      const spread = maxW - minW;
      const minX = padLeft + (minW / maxWeight) * plotW;
      const maxX = padLeft + (maxW / maxWeight) * plotW;
      const status = spread <= 3 ? 'converged' : spread >= 8 ? 'diverged' : 'moderate';

      return {
        name: sec.name,
        label: shortSectorLabel(sec.name),
        cy,
        minX,
        maxX,
        minW,
        maxW,
        spread,
        status,
        points,
      };
    });

    return {
      width,
      height,
      padLeft,
      padRight,
      padTop,
      padBottom,
      plotW,
      rowPitch,
      maxWeight,
      convergenceScorePct,
      topSpread,
      xTicks,
      rows,
    };
  }, [sectorRows, sectorEtfs]);

  const anyLoading = resolvedInstruments.some((inst) => inst.isLoading);

  return (
    <div className={styles.page}>
      {/* Page Header */}
      <header className={styles.topHeader}>
        <div className={styles.titleBlock}>
          <div className={styles.titleRow}>
            <Scale size={22} className={styles.titleIcon} aria-hidden="true" />
            <h1 className={styles.pageTitle}>Stock &amp; ETF Analysis</h1>
            {isSample && <Badge tone="amber">Sample Preview</Badge>}
          </div>
          <p className={styles.pageSubtitle}>
            Compare 2 to 5 stocks or ETFs side-by-side on normalized returns, risk, fees, yield, and underlying overlap.
          </p>
        </div>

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
      </header>

      {/* Ticker Picker & Quick Presets */}
      <section className={styles.pickerCard} aria-label="Select securities to compare">
        <div className={styles.selectedRow}>
          <div className={styles.pillsList}>
            {resolvedInstruments.map((inst) => (
              <div
                key={inst.symbol}
                className={styles.tickerPill}
                style={{ borderColor: inst.color }}
              >
                <span
                  className={styles.colorDot}
                  style={{ backgroundColor: inst.color }}
                  aria-hidden="true"
                />
                <InstrumentLogo
                  symbol={inst.symbol}
                  assetType={inst.assetType}
                  securityName={inst.name}
                  size={22}
                />
                <span className={styles.pillSymbol}>{inst.displaySymbol}</span>
                <span className={styles.pillCcy}>{inst.currency}</span>
                <button
                  type="button"
                  className={styles.pillRemoveBtn}
                  onClick={() => removeTicker(inst.symbol)}
                  aria-label={`Remove ${inst.displaySymbol}`}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>

          <div className={styles.addControlWrap} ref={pickerRef}>
            <form
              className={styles.searchForm}
              onSubmit={(e) => {
                e.preventDefault();
                if (searchInput.trim()) {
                  addTicker(searchInput);
                }
              }}
            >
              <Search size={15} className={styles.searchIcon} aria-hidden="true" />
              <input
                type="text"
                className={styles.searchInput}
                placeholder={
                  selectedTickers.length >= MAX_COMPARE
                    ? 'Max 5 securities selected'
                    : 'Add ticker (e.g. SCHD, AAPL, VFV.TO)…'
                }
                aria-label="Add ticker to compare"
                value={searchInput}
                disabled={selectedTickers.length >= MAX_COMPARE}
                onFocus={() => setDropdownOpen(true)}
                onChange={(e) => {
                  setSearchInput(e.target.value);
                  setDropdownOpen(true);
                }}
              />
              <button
                type="submit"
                className={styles.addBtn}
                disabled={!searchInput.trim() || selectedTickers.length >= MAX_COMPARE}
              >
                <Plus size={14} aria-hidden="true" />
                <span>Add</span>
              </button>
            </form>

            {dropdownOpen &&
              selectedTickers.length < MAX_COMPARE &&
              (filteredUserOptions.length > 0 || filteredCatalogOptions.length > 0) && (
                <div className={styles.suggestionsMenu} role="listbox" aria-label="Ticker suggestions">
                  {filteredUserOptions.length > 0 && (
                    <div className={styles.suggestionGroup}>
                      <div className={styles.groupHeading}>Your Holdings</div>
                      {filteredUserOptions.map((opt) => (
                        <button
                          key={`u-${opt.symbol}`}
                          type="button"
                          role="option"
                          aria-selected={false}
                          className={styles.suggestionOption}
                          onClick={() => addTicker(opt.symbol)}
                        >
                          <div className={styles.suggestionLeft}>
                            <InstrumentLogo
                              symbol={opt.symbol}
                              assetType={opt.assetType}
                              securityName={opt.name}
                              size={24}
                            />
                            <span className={styles.suggestionSym}>{opt.bare}</span>
                            <span className={styles.suggestionName}>{opt.name}</span>
                          </div>
                          <span className={styles.suggestionMeta}>{opt.currency}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {filteredCatalogOptions.length > 0 && (
                    <div className={styles.suggestionGroup}>
                      <div className={styles.groupHeading}>Popular ETFs &amp; Stocks</div>
                      {filteredCatalogOptions.map((opt) => (
                        <button
                          key={`c-${opt.symbol}`}
                          type="button"
                          role="option"
                          aria-selected={false}
                          className={styles.suggestionOption}
                          onClick={() => addTicker(opt.symbol)}
                        >
                          <div className={styles.suggestionLeft}>
                            <InstrumentLogo
                              symbol={opt.symbol}
                              assetType={opt.assetType}
                              securityName={opt.name}
                              size={24}
                            />
                            <span className={styles.suggestionSym}>{formatSymbol(opt.symbol)}</span>
                            <span className={styles.suggestionName}>{opt.name}</span>
                          </div>
                          <span className={styles.suggestionMeta}>
                            {opt.assetType} · {opt.currency}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
          </div>
        </div>

        <div className={styles.presetsRow}>
          <span className={styles.presetsLabel}>Quick Compare:</span>
          {QUICK_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              className={styles.presetBtn}
              onClick={() => {
                setSelectedTickers(preset.tickers);
                setHoverIndex(null);
              }}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </section>

      {selectedTickers.length < 2 ? (
        <section className={styles.sectionCard}>
          <EmptyState
            title="Select at least 2 securities to compare"
            description="Add another stock or ETF above, or click a Quick Compare preset."
          />
        </section>
      ) : (
        <>
          {/* Section 1: Normalized Multi-Line Performance Chart */}
          <section className={styles.sectionCard} aria-label="Normalized performance comparison">
            <div className={styles.chartHeader}>
              <div>
                <h2 className={styles.sectionTitle}>Performance Comparison</h2>
                {comparison.commonStartDate && comparison.commonEndDate && (
                  <p className={styles.sectionSub}>
                    {comparison.isIntraday ? 'Intraday window:' : 'Common window:'}{' '}
                    {comparison.isIntraday
                      ? `${formatIntradayStamp(comparison.commonStartDate)} → ${formatIntradayStamp(
                          comparison.commonEndDate
                        )}`
                      : `${formatShortDate(comparison.commonStartDate)} → ${formatShortDate(
                          comparison.commonEndDate
                        )}`}
                  </p>
                )}
              </div>

              <div className={styles.chartControls}>
                <div className={styles.segmentGroup} role="group" aria-label="Comparison metric">
                  <button
                    type="button"
                    className={`${styles.segmentBtn} ${
                      chartMode === 'pct' ? styles.segmentBtnActive : ''
                    }`}
                    onClick={() => setChartMode('pct')}
                  >
                    % Return
                  </button>
                  <button
                    type="button"
                    className={`${styles.segmentBtn} ${
                      chartMode === 'growth' ? styles.segmentBtnActive : ''
                    }`}
                    onClick={() => setChartMode('growth')}
                  >
                    $10k Growth
                  </button>
                </div>

                <div className={styles.rangePills} role="group" aria-label="Comparison timeframe">
                  {visibleAnalyseRanges.map((r) => (
                    <button
                      key={r.value}
                      type="button"
                      className={`${styles.rangeBtn} ${
                        effectiveChartRange === r.value ? styles.rangeBtnActive : ''
                      }`}
                      onClick={() => {
                        setChartRange(r.value);
                        setHoverIndex(null);
                      }}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {chartGeometry ? (
              <>
                <div className={styles.hoverReadoutBar}>
                  <span className={styles.hoverDate}>
                    {activeHoverDate
                      ? comparison.isIntraday
                        ? formatIntradayStamp(activeHoverDate)
                        : formatShortDate(activeHoverDate)
                      : `Showing ${chartRange} normalized ${
                          chartMode === 'growth' ? '$10,000 growth' : '% return'
                        }`}
                  </span>
                  <div className={styles.hoverValues}>
                    {chartGeometry.plottedSeries.map((s) => {
                      const pt =
                        hoverIndex !== null && s.coords[hoverIndex]
                          ? s.coords[hoverIndex]
                          : s.coords[s.coords.length - 1];
                      return (
                        <span key={`hv-${s.symbol}`} className={`${styles.hoverChip} tabular-nums`}>
                          <span
                            className={styles.colorDot}
                            style={{ backgroundColor: s.color }}
                            aria-hidden="true"
                          />
                          <strong>{formatSymbol(s.symbol)}:</strong>{' '}
                          {chartMode === 'growth'
                            ? formatCurrency(pt.growth10k, 'CAD', { decimals: 0 })
                            : formatPercent(pt.pctReturn, { signed: true, decimals: 2 })}
                        </span>
                      );
                    })}
                  </div>
                </div>

                <div className={styles.chartWrap}>
                  <svg
                    viewBox={`0 0 ${chartGeometry.width} ${chartGeometry.height}`}
                    className={styles.chartSvg}
                    role="img"
                    aria-label="Multi-stock normalized comparison line chart"
                    onMouseLeave={() => setHoverIndex(null)}
                    onMouseMove={(e) => {
                      if (Date.now() - chartTouchRef.current.lastTouchAt < 600) return;
                      const rect = e.currentTarget.getBoundingClientRect();
                      if (rect.width <= 0) return;
                      const relX =
                        ((e.clientX - rect.left) / rect.width) * chartGeometry.width;
                      const ratio = Math.max(
                        0,
                        Math.min(1, (relX - chartGeometry.padLeft) / chartGeometry.plotW)
                      );
                      const idx = Math.round(ratio * (comparison.dates.length - 1));
                      setHoverIndex(idx);
                    }}
                    onTouchStart={(e) => {
                      const touch = e.touches?.[0];
                      if (!touch) return;
                      chartTouchRef.current = {
                        x: touch.clientX,
                        y: touch.clientY,
                        scrubbing: false,
                        lastTouchAt: Date.now(),
                      };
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
                      const relX =
                        ((touch.clientX - rect.left) / rect.width) * chartGeometry.width;
                      const ratio = Math.max(
                        0,
                        Math.min(1, (relX - chartGeometry.padLeft) / chartGeometry.plotW)
                      );
                      setHoverIndex(Math.round(ratio * (comparison.dates.length - 1)));
                    }}
                    onTouchEnd={() => {
                      chartTouchRef.current.scrubbing = false;
                      chartTouchRef.current.lastTouchAt = Date.now();
                      setHoverIndex(null);
                    }}
                    onTouchCancel={() => {
                      chartTouchRef.current.scrubbing = false;
                      chartTouchRef.current.lastTouchAt = Date.now();
                      setHoverIndex(null);
                    }}
                  >
                    {chartGeometry.gridTicks.map((tick, idx) => (
                      <g key={`grid-${idx}`}>
                        <line
                          x1={chartGeometry.padLeft}
                          y1={tick.y}
                          x2={chartGeometry.width - chartGeometry.padRight}
                          y2={tick.y}
                          stroke="rgba(255, 255, 255, 0.08)"
                          strokeWidth="1"
                        />
                        <text
                          x={chartGeometry.padLeft - 8}
                          y={tick.y + 4}
                          textAnchor="end"
                          fill="#8e8e93"
                          fontSize="11"
                          suppressHydrationWarning
                        >
                          {tick.label}
                        </text>
                      </g>
                    ))}

                    <line
                      x1={chartGeometry.padLeft}
                      y1={chartGeometry.baselineY}
                      x2={chartGeometry.width - chartGeometry.padRight}
                      y2={chartGeometry.baselineY}
                      stroke="rgba(255, 255, 255, 0.22)"
                      strokeDasharray="4 4"
                      strokeWidth="1"
                    />

                    {chartGeometry.plottedSeries.map((s) => (
                      <path
                        key={`line-${s.symbol}`}
                        d={s.pathD}
                        fill="none"
                        stroke={s.color}
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    ))}

                    {chartGeometry.xTicks.map((tick, idx) => (
                      <text
                        key={`xtick-${idx}`}
                        x={tick.x}
                        y={chartGeometry.height - 6}
                        textAnchor={tick.anchor}
                        fill="#8e8e93"
                        fontSize="11"
                        suppressHydrationWarning
                      >
                        {tick.label}
                      </text>
                    ))}

                    {hoverIndex !== null &&
                      chartGeometry.plottedSeries[0]?.coords[hoverIndex] && (
                        <>
                          <line
                            x1={chartGeometry.plottedSeries[0].coords[hoverIndex].x}
                            y1={chartGeometry.padTop}
                            x2={chartGeometry.plottedSeries[0].coords[hoverIndex].x}
                            y2={chartGeometry.height - chartGeometry.padBottom}
                            stroke="rgba(255, 255, 255, 0.28)"
                            strokeDasharray="3 3"
                          />
                          {chartGeometry.plottedSeries.map((s) => {
                            const pt = s.coords[hoverIndex];
                            if (!pt) return null;
                            return (
                              <circle
                                key={`dot-${s.symbol}`}
                                cx={pt.x}
                                cy={pt.y}
                                r="5"
                                fill={s.color}
                                stroke="#0a0a0a"
                                strokeWidth="2"
                              />
                            );
                          })}
                        </>
                      )}
                  </svg>
                </div>

                {/* Legend Summary Cards */}
                <div className={styles.legendGrid}>
                  {comparison.series.map((s) => {
                    const inst = resolvedInstruments.find((i) => i.symbol === s.symbol);
                    return (
                      <div key={`leg-${s.symbol}`} className={styles.legendCard}>
                        <div className={styles.legendTop}>
                          <span
                            className={styles.colorDot}
                            style={{ backgroundColor: s.color }}
                            aria-hidden="true"
                          />
                          <span className={styles.legendSymbol}>{inst?.displaySymbol || s.symbol}</span>
                        </div>
                        <span
                          className={`${styles.legendValue} ${
                            s.returnPct >= 0 ? styles.gainGreen : styles.gainRed
                          } tabular-nums`}
                        >
                          {formatPercent(s.returnPct, { signed: true, decimals: 2 })}
                        </span>
                        <span className={`${styles.legendMeta} tabular-nums`}>
                          $10k → {formatCurrency(s.endValue10k, 'CAD', { decimals: 0 })}
                          {s.cagrPct !== null
                            ? ` · ${formatPercent(s.cagrPct, { signed: true, decimals: 1 })}/yr`
                            : ''}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className={styles.chartFallback}>
                {anyLoading
                  ? 'Loading historical price comparison…'
                  : 'Historical price series unavailable for 2+ selected securities right now — showing fundamental comparison below.'}
              </div>
            )}
          </section>

          {/* Section 2: Side-by-Side Metrics Comparison Table */}
          <section className={styles.sectionCard} aria-label="Side-by-side metrics comparison">
            <div className={styles.sectionHeader}>
              <h2 className={styles.sectionTitle}>Side-by-Side Fundamentals &amp; Risk</h2>
            </div>

            <div className={styles.tableScroll}>
              <table className={styles.compareTable}>
                <thead>
                  <tr>
                    <th className={styles.metricCol}>Metric</th>
                    {resolvedInstruments.map((inst) => (
                      <th key={`th-${inst.symbol}`} className={styles.tickerCol}>
                        <Link
                          href={`/positions/${encodeURIComponent(inst.symbol)}`}
                          className={styles.thLink}
                        >
                          <InstrumentLogo
                            symbol={inst.symbol}
                            assetType={inst.assetType}
                            securityName={inst.name}
                            size={30}
                          />
                          <div className={styles.thMeta}>
                            <div className={styles.thSymbolRow}>
                              <span
                                className={styles.colorDot}
                                style={{ backgroundColor: inst.color }}
                                aria-hidden="true"
                              />
                              <span>{inst.displaySymbol}</span>
                              <Badge tone="neutral">{inst.currency}</Badge>
                            </div>
                            <span className={styles.thSource}>
                              {inst.fundamentalsLive
                                ? 'Live Yahoo'
                                : inst.liveAvailable
                                  ? 'Live Quote'
                                  : 'Reference'}
                            </span>
                          </div>
                        </Link>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className={styles.metricLabelCell}>Current Price</td>
                    {resolvedInstruments.map((inst) => (
                      <td key={`px-${inst.symbol}`} className="tabular-nums">
                        <div className={styles.cellMain}>
                          {inst.price !== null
                            ? `${formatCurrency(inst.price, inst.currency)} ${inst.currency}`
                            : '—'}
                        </div>
                        {inst.dayChangePct !== null && (
                          <div
                            className={`${styles.cellSub} ${
                              inst.dayChangePct >= 0 ? styles.gainGreen : styles.gainRed
                            }`}
                          >
                            {formatPercent(inst.dayChangePct, { signed: true, decimals: 2 })} today
                          </div>
                        )}
                      </td>
                    ))}
                  </tr>

                  <tr>
                    <td className={styles.metricLabelCell}>Period Return ({chartRange})</td>
                    {resolvedInstruments.map((inst) => {
                      const s = seriesBySymbol.get(inst.symbol);
                      const isBest = metricHighlights.bestReturnSym === inst.symbol;
                      return (
                        <td key={`ret-${inst.symbol}`} className="tabular-nums">
                          {s ? (
                            <div className={styles.cellStackRow}>
                              <span
                                className={`${styles.cellMain} ${
                                  s.returnPct >= 0 ? styles.gainGreen : styles.gainRed
                                }`}
                              >
                                {formatPercent(s.returnPct, { signed: true, decimals: 2 })}
                              </span>
                              {isBest && <Badge tone="green">Best</Badge>}
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                      );
                    })}
                  </tr>

                  <tr>
                    <td className={styles.metricLabelCell}>Annualized Return (CAGR)</td>
                    {resolvedInstruments.map((inst) => {
                      const s = seriesBySymbol.get(inst.symbol);
                      return (
                        <td key={`cagr-${inst.symbol}`} className="tabular-nums">
                          {s && s.cagrPct !== null ? (
                            <span className={s.cagrPct >= 0 ? styles.gainGreen : styles.gainRed}>
                              {formatPercent(s.cagrPct, { signed: true, decimals: 2 })}/yr
                            </span>
                          ) : (
                            <span className={styles.mutedText}>Select 6M+</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>

                  <tr>
                    <td className={styles.metricLabelCell}>Max Drawdown</td>
                    {resolvedInstruments.map((inst) => {
                      const s = seriesBySymbol.get(inst.symbol);
                      const isLowestRisk = metricHighlights.lowestDrawdownSym === inst.symbol;
                      return (
                        <td key={`dd-${inst.symbol}`} className="tabular-nums">
                          {s ? (
                            <div className={styles.cellStackRow}>
                              <span className={styles.gainRed}>
                                {formatPercent(s.maxDrawdownPct, { decimals: 2 })}
                              </span>
                              {isLowestRisk && <Badge tone="blue">Lowest Risk</Badge>}
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                      );
                    })}
                  </tr>

                  <tr>
                    <td className={styles.metricLabelCell}>Annualized Volatility</td>
                    {resolvedInstruments.map((inst) => {
                      const s = seriesBySymbol.get(inst.symbol);
                      return (
                        <td key={`vol-${inst.symbol}`} className="tabular-nums">
                          {s && s.volatilityPct !== null ? `${s.volatilityPct.toFixed(1)}%` : '—'}
                        </td>
                      );
                    })}
                  </tr>

                  <tr>
                    <td className={styles.metricLabelCell}>Expense Ratio (MER)</td>
                    {resolvedInstruments.map((inst) => {
                      const isLowestFee = metricHighlights.lowestMerSym === inst.symbol;
                      return (
                        <td key={`mer-${inst.symbol}`} className="tabular-nums">
                          <div className={styles.cellStackRow}>
                            <span>
                              {inst.merPct !== null && inst.merPct !== undefined
                                ? `${inst.merPct.toFixed(2)}%`
                                : inst.assetType === 'ETF'
                                  ? '—'
                                  : '0.00%'}
                            </span>
                            {isLowestFee && <Badge tone="green">Lowest Fee</Badge>}
                          </div>
                        </td>
                      );
                    })}
                  </tr>

                  <tr>
                    <td className={styles.metricLabelCell}>Dividend Yield</td>
                    {resolvedInstruments.map((inst) => {
                      const isHighestYield = metricHighlights.highestYieldSym === inst.symbol;
                      return (
                        <td key={`yld-${inst.symbol}`} className="tabular-nums">
                          <div className={styles.cellStackRow}>
                            <span>
                              {inst.dividendYieldPct !== null && inst.dividendYieldPct !== undefined
                                ? `${inst.dividendYieldPct.toFixed(2)}%`
                                : '—'}
                            </span>
                            {isHighestYield && <Badge tone="green">Highest Yield</Badge>}
                          </div>
                        </td>
                      );
                    })}
                  </tr>

                  <tr>
                    <td className={styles.metricLabelCell}>P/E Ratio</td>
                    {resolvedInstruments.map((inst) => (
                      <td key={`pe-${inst.symbol}`} className="tabular-nums">
                        {inst.trailingPE !== null && inst.trailingPE !== undefined
                          ? inst.trailingPE.toFixed(2)
                          : '—'}
                      </td>
                    ))}
                  </tr>

                  <tr>
                    <td className={styles.metricLabelCell}>Fund Size (AUM) / Cap</td>
                    {resolvedInstruments.map((inst) => (
                      <td key={`aum-${inst.symbol}`}>{inst.aumOrCap || '—'}</td>
                    ))}
                  </tr>

                  <tr>
                    <td className={styles.metricLabelCell}>52-Week Range</td>
                    {resolvedInstruments.map((inst) => (
                      <td key={`52w-${inst.symbol}`} className="tabular-nums">
                        {inst.fiftyTwoWeekLow !== null && inst.fiftyTwoWeekHigh !== null
                          ? `${formatCurrency(inst.fiftyTwoWeekLow, inst.currency)} – ${formatCurrency(
                              inst.fiftyTwoWeekHigh,
                              inst.currency
                            )}`
                          : '—'}
                      </td>
                    ))}
                  </tr>

                  <tr>
                    <td className={styles.metricLabelCell}>Category / Sector</td>
                    {resolvedInstruments.map((inst) => (
                      <td key={`cat-${inst.symbol}`} className={styles.catCell}>
                        {inst.category || '—'}
                      </td>
                    ))}
                  </tr>

                  <tr>
                    <td className={styles.metricLabelCell}>Your Position</td>
                    {resolvedInstruments.map((inst) => (
                      <td key={`pos-${inst.symbol}`} className="tabular-nums">
                        {inst.userPos ? (
                          <div>
                            <div className={styles.cellMain}>
                              {formatCurrency(inst.userPos.marketValueDisplay, displayCurrency)}{' '}
                              {displayCurrency}
                            </div>
                            <div className={styles.cellSub}>
                              {formatQuantity(inst.userPos.quantity)} shares
                            </div>
                          </div>
                        ) : (
                          <span className={styles.mutedText}>Not held</span>
                        )}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* Section 3: Underlying Holdings Overlap */}
          {etfCount >= 2 && (
            <section className={styles.sectionCard} aria-label="Underlying holdings overlap">
              <div className={styles.sectionHeader}>
                <div className={styles.sectionTitleGroup}>
                  <Layers size={18} className={styles.titleIcon} aria-hidden="true" />
                  <h2 className={styles.sectionTitle}>
                    Underlying Holdings Overlap ({overlaps.length})
                  </h2>
                </div>
                <span className={styles.sectionSub}>
                  Shared stocks across selected ETFs
                </span>
              </div>

              {overlaps.length === 0 ? (
                <p className={styles.emptyNote}>
                  No overlap in tracked top holdings — strong underlying diversification across your selection.
                </p>
              ) : (
                <div className={styles.overlapGrid}>
                  <div className={styles.tableScroll}>
                    <table className={styles.overlapTable}>
                      <thead>
                        <tr>
                          <th>Underlying Stock</th>
                          {overlapEtfs.map((inst) => (
                            <th key={`oh-${inst.symbol}`} className={styles.numCol}>
                              {inst.displaySymbol}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {overlaps.map((ov) => (
                          <tr key={`ov-${ov.symbol}`}>
                            <td>
                              <Link
                                href={`/positions/${encodeURIComponent(ov.rawSymbol || ov.symbol)}`}
                                className={styles.overlapLink}
                              >
                                <InstrumentLogo
                                  symbol={ov.rawSymbol || ov.symbol}
                                  assetType="Equity"
                                  securityName={ov.name}
                                  size={28}
                                />
                                <div>
                                  <div className={styles.overlapSym}>{ov.symbol}</div>
                                  <div className={styles.overlapName}>{ov.name}</div>
                                </div>
                              </Link>
                            </td>
                            {overlapEtfs.map((inst) => {
                              const w = ov.weightsByInstrument[inst.symbol];
                              return (
                                <td key={`ow-${ov.symbol}-${inst.symbol}`} className={`${styles.numCol} tabular-nums`}>
                                  {w !== undefined ? `${w.toFixed(2)}%` : '—'}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {overlapChartGeometry && (
                    <div className={styles.overlapChartPanel}>
                      <div className={styles.overlapChartHeader}>
                        <div>
                          <div className={styles.overlapChartTitle}>Weight Comparison</div>
                          <div className={styles.overlapChartSub}>
                            Min shared weight: {overlapChartGeometry.sharedWeightPct.toFixed(1)}%
                          </div>
                        </div>
                        <div className={styles.overlapLegend}>
                          {overlapEtfs.map((inst) => (
                            <span key={`ol-${inst.symbol}`} className={styles.overlapLegendItem}>
                              <span
                                className={styles.colorDot}
                                style={{ backgroundColor: inst.color }}
                                aria-hidden="true"
                              />
                              <span>{inst.displaySymbol}</span>
                            </span>
                          ))}
                        </div>
                      </div>

                      <svg
                        viewBox={`0 0 ${overlapChartGeometry.width} ${overlapChartGeometry.height}`}
                        className={styles.overlapSvg}
                        role="img"
                        aria-label="Underlying holdings overlap bar chart"
                      >
                        {overlapChartGeometry.xTicks.map((tick, tIdx) => (
                          <g key={`ox-${tIdx}`}>
                            <line
                              x1={tick.x}
                              y1={overlapChartGeometry.padTop}
                              x2={tick.x}
                              y2={overlapChartGeometry.height - overlapChartGeometry.padBottom}
                              stroke="rgba(255, 255, 255, 0.08)"
                              strokeWidth="1"
                            />
                            <text
                              x={tick.x}
                              y={overlapChartGeometry.height - 6}
                              textAnchor={tick.anchor}
                              fill="#8e8e93"
                              fontSize="10"
                              suppressHydrationWarning
                            >
                              {tick.label}
                            </text>
                          </g>
                        ))}

                        {overlapChartGeometry.rows.map((row) => (
                          <g key={`or-${row.symbol}`}>
                            <text
                              x={overlapChartGeometry.padLeft - 8}
                              y={row.labelY}
                              textAnchor="end"
                              fill="var(--text-primary)"
                              fontSize="11"
                              fontWeight="700"
                              suppressHydrationWarning
                            >
                              {row.symbol}
                            </text>
                            {row.bars.map((bar) => (
                              <g key={`ob-${row.symbol}-${bar.symbol}`}>
                                <rect
                                  x={overlapChartGeometry.padLeft}
                                  y={bar.barY}
                                  width={bar.barW}
                                  height={overlapChartGeometry.barH}
                                  rx="4"
                                  fill={bar.color}
                                />
                                <text
                                  x={overlapChartGeometry.padLeft + bar.barW + 6}
                                  y={bar.barY + overlapChartGeometry.barH - 1}
                                  fill="#a1a1aa"
                                  fontSize="10"
                                  suppressHydrationWarning
                                >
                                  {bar.weight > 0 ? `${bar.weight.toFixed(1)}%` : '0%'}
                                </text>
                              </g>
                            ))}
                          </g>
                        ))}
                      </svg>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Section 4: Side-by-Side Sector Comparison */}
          {sectorRows.length > 0 && sectorEtfs.length >= 2 && (
            <section className={styles.sectionCard} aria-label="Side-by-side sector comparison">
              <div className={styles.sectionHeader}>
                <div className={styles.sectionTitleGroup}>
                  <PieChart size={18} className={styles.titleIcon} aria-hidden="true" />
                  <h2 className={styles.sectionTitle}>Sector Exposure Comparison</h2>
                </div>
                <span className={styles.sectionSub}>
                  Portfolio sector tilt across selected securities
                </span>
              </div>

              <div className={styles.overlapGrid}>
                <div className={styles.sectorList}>
                  {sectorRows.map((sec) => (
                    <div key={sec.name} className={styles.sectorRow}>
                      <div className={styles.sectorName}>{sec.name}</div>
                      <div className={styles.sectorBars}>
                        {sectorEtfs.map((inst) => {
                          const w = sec.weightsByInstrument[inst.symbol] || 0;
                          return (
                            <div key={`sb-${sec.name}-${inst.symbol}`} className={styles.sectorBarLine}>
                              <span className={styles.sectorTag}>{inst.displaySymbol}</span>
                              <div className={styles.sectorTrack}>
                                <div
                                  className={styles.sectorFill}
                                  style={{
                                    width: `${Math.min(100, w)}%`,
                                    backgroundColor: inst.color,
                                  }}
                                />
                              </div>
                              <span className={`${styles.sectorVal} tabular-nums`}>
                                {w > 0 ? `${w.toFixed(1)}%` : '0.0%'}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>

                {sectorChartGeometry && (() => {
                  const activeSectorRow = hoveredSector
                    ? sectorChartGeometry.rows.find((r) => r.name === hoveredSector) || null
                    : null;

                  return (
                    <div className={styles.overlapChartPanel}>
                      <div className={styles.overlapChartHeader}>
                        <div>
                          <div className={styles.overlapChartTitle}>Sector Convergence</div>
                          <div className={styles.overlapChartSub}>
                            Aligned: {sectorChartGeometry.convergenceScorePct.toFixed(0)}%
                            {sectorChartGeometry.topSpread
                              ? ` · Widest gap: ${sectorChartGeometry.topSpread.label} (Δ ${sectorChartGeometry.topSpread.diff.toFixed(1)}%)`
                              : ''}
                          </div>
                        </div>
                        <div className={styles.overlapLegend}>
                          {sectorEtfs.map((inst) => (
                            <span key={`sl-${inst.symbol}`} className={styles.overlapLegendItem}>
                              <span
                                className={styles.colorDot}
                                style={{ backgroundColor: inst.color }}
                                aria-hidden="true"
                              />
                              <span>{inst.displaySymbol}</span>
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className={styles.convergenceReadout}>
                        {activeSectorRow ? (
                          <>
                            <span className={styles.convergenceReadoutTitle}>
                              {activeSectorRow.name} ·{' '}
                              {activeSectorRow.status === 'converged'
                                ? 'Converged'
                                : activeSectorRow.status === 'diverged'
                                  ? 'Diverged'
                                  : 'Moderate'}
                            </span>
                            <div className={styles.convergenceReadoutItems}>
                              {activeSectorRow.points.map((pt) => (
                                <span
                                  key={`cr-${activeSectorRow.name}-${pt.symbol}`}
                                  className={`${styles.convergenceReadoutChip} tabular-nums`}
                                >
                                  <span
                                    className={styles.colorDot}
                                    style={{ backgroundColor: pt.color }}
                                    aria-hidden="true"
                                  />
                                  <span>
                                    {pt.displaySymbol}: {pt.weight.toFixed(1)}%
                                  </span>
                                </span>
                              ))}
                            </div>
                          </>
                        ) : (
                          <span>
                            Closer dots = converged · Wider bar = diverged (hover a row for exact weights)
                          </span>
                        )}
                      </div>

                      <svg
                        viewBox={`0 0 ${sectorChartGeometry.width} ${sectorChartGeometry.height}`}
                        className={styles.overlapSvg}
                        role="img"
                        aria-label="Sector exposure comparison chart"
                        onMouseLeave={() => setHoveredSector(null)}
                      >
                        {sectorChartGeometry.xTicks.map((tick, tIdx) => (
                          <g key={`scx-${tIdx}`}>
                            <line
                              x1={tick.x}
                              y1={sectorChartGeometry.padTop}
                              x2={tick.x}
                              y2={sectorChartGeometry.height - sectorChartGeometry.padBottom}
                              stroke="rgba(255, 255, 255, 0.08)"
                              strokeWidth="1"
                            />
                            <text
                              x={tick.x}
                              y={sectorChartGeometry.height - 6}
                              textAnchor={tick.anchor}
                              fill="#8e8e93"
                              fontSize="10"
                              suppressHydrationWarning
                            >
                              {tick.label}
                            </text>
                          </g>
                        ))}

                        {sectorChartGeometry.rows.map((row) => {
                          const isHovered = hoveredSector === row.name;
                          const bridgeStroke =
                            row.status === 'converged'
                              ? 'rgba(76, 217, 100, 0.55)'
                              : row.status === 'diverged'
                                ? 'rgba(245, 158, 11, 0.65)'
                                : 'rgba(148, 163, 184, 0.5)';
                          const gapFill =
                            row.status === 'converged'
                              ? '#4cd964'
                              : row.status === 'diverged'
                                ? '#f59e0b'
                                : '#a1a1aa';

                          return (
                            <g key={`scr-${row.name}`}>
                              <rect
                                x={0}
                                y={row.cy - sectorChartGeometry.rowPitch / 2}
                                width={sectorChartGeometry.width}
                                height={sectorChartGeometry.rowPitch}
                                rx="6"
                                fill={isHovered ? 'rgba(255, 255, 255, 0.04)' : 'transparent'}
                                className={styles.convergenceRowHit}
                                onMouseEnter={() => setHoveredSector(row.name)}
                              />

                              <line
                                x1={sectorChartGeometry.padLeft}
                                y1={row.cy}
                                x2={sectorChartGeometry.padLeft + sectorChartGeometry.plotW}
                                y2={row.cy}
                                stroke="rgba(255, 255, 255, 0.08)"
                                strokeWidth="1"
                              />

                              <line
                                x1={row.minX}
                                y1={row.cy}
                                x2={Math.max(row.minX, row.maxX)}
                                y2={row.cy}
                                stroke={bridgeStroke}
                                strokeWidth="5"
                                strokeLinecap="round"
                              />

                              {row.points.map((pt) => (
                                <circle
                                  key={`scp-${row.name}-${pt.symbol}`}
                                  cx={pt.x}
                                  cy={row.cy}
                                  r={isHovered ? '6.5' : '5.5'}
                                  fill={pt.color}
                                  stroke="#0a0a0a"
                                  strokeWidth="1.5"
                                />
                              ))}

                              <text
                                x={sectorChartGeometry.padLeft - 10}
                                y={row.cy + 4}
                                textAnchor="end"
                                fill="var(--text-primary)"
                                fontSize="11"
                                fontWeight={isHovered ? '700' : '600'}
                                suppressHydrationWarning
                              >
                                {row.label}
                              </text>

                              <text
                                x={sectorChartGeometry.width - 6}
                                y={row.cy + 4}
                                textAnchor="end"
                                fill={gapFill}
                                fontSize="10.5"
                                fontWeight="700"
                                suppressHydrationWarning
                              >
                                Δ {row.spread.toFixed(1)}%
                              </text>
                            </g>
                          );
                        })}
                      </svg>
                    </div>
                  );
                })()}
              </div>

              <div className={styles.sectorPiesSection}>
                <div className={styles.sectorPiesHeader}>
                  <span className={styles.sectorPiesTitle}>Sector Breakdown by Security</span>
                </div>
                <div className={styles.sectorPiesGrid}>
                  {sectorEtfs.map((inst) => (
                    <div key={`spie-${inst.symbol}`} className={styles.sectorPieCard}>
                      <div className={styles.sectorPieCardHeader}>
                        <span
                          className={styles.colorDot}
                          style={{ backgroundColor: inst.color }}
                          aria-hidden="true"
                        />
                        <InstrumentLogo
                          symbol={inst.symbol}
                          assetType={inst.assetType}
                          securityName={inst.name}
                          size={20}
                        />
                        <span className={styles.sectorPieSym}>{inst.displaySymbol}</span>
                      </div>
                      <SectorPieChart
                        sectors={inst.sectorAllocation}
                        compact
                        ariaLabel={`Sector breakdown pie chart for ${inst.displaySymbol}`}
                      />
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
