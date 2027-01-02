'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Eye, EyeOff, Maximize2, Minimize2, Plus, Search, X } from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { PillSwitch } from '@/components/common/PillSwitch';
import { PortfolioMixCompare } from '@/components/analyse/PortfolioMixCompare';
import { CurrencySwitch } from '@/components/common/CurrencySwitch';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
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
import { useMarketRefresh } from '@/lib/hooks/useMarketRefresh';
import { useSymbolSearch } from '@/lib/market/useSymbolSearch';
import { MAX_COMPARE } from '@/lib/market/compareLink';
import { marketDayName, marketDayOf } from '@/lib/portfolio/dayChange';
import { buildPortfolioSummary } from '@/lib/portfolio/calculator';
import {
  formatCurrency,
  formatPercent,
  formatQuantity,
  formatShortDate,
  formatSymbol,
  HIDDEN_AMOUNT,
  inView,
  sizeLabelInView,
} from '@/utils/format';
import { depositsByMonth, mixAccountOf } from '@/lib/market/portfolioMix';
import {
  computeNetExternalFlows,
  fillTransferAmounts,
} from '@/lib/portfolio/calculator';
import { getAccountCategory, getInvestedAccountIds } from '@/lib/portfolio/accountLabel';
import { netDepositsByMonth } from '@/lib/portfolio/valuePoints';
import { SectorStocks } from './SectorStocks';
import { CommonStocks } from './CommonStocks';
import styles from './StockAnalyseClient.module.css';

/** Each security keeps its colour while others are added or removed. */
function toPicks(tickers) {
  return tickers.map((ticker, slot) => ({ ticker, slot }));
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

/** One bar per security, so the same stock or sector can be compared at a glance. */
function WeightBars({ instruments, weights, scale }) {
  return (
    <div className={styles.bars}>
      {instruments.map((inst) => {
        const weight = Number(weights[inst.symbol] || 0);
        return (
          <div key={inst.symbol} className={styles.barLine}>
            <span className={styles.barTag}>{inst.displaySymbol}</span>
            <span className={styles.barTrack}>
              <span
                className={styles.barFill}
                style={{ width: `${(weight / scale) * 100}%`, backgroundColor: inst.color }}
              />
            </span>
            <span className={`${styles.barValue} tabular-nums`}>{weight.toFixed(1)}%</span>
          </div>
        );
      })}
    </div>
  );
}

export function StockAnalyseClient({
  holdings = [],
  accounts = [],
  fxRate = null,
  isSample = false,
  // On the Plan page: its title, its tabs, and which of the two views its tab shows
  title = 'Analyse',
  tabs = null,
  // The same tabs bar with something put in its middle: on a laptop the search goes there
  tabsWith = null,
  view: viewShown,
  plan = null,
  savedMixes = [],
  onSavedMix = null,
  onUseInPlan = null,
  // Picked on another page (a compare link): shown in place of the two largest holdings
  startTickers = [],
  // Of those, the ones hidden where they were picked: shown faded, out of the chart and table
  startHidden = [],
  // And the period and view (% return or $10k growth) the summary was on
  startPeriod = null,
  startMode = 'pct',
  transactions = [],
  snapshots = [],
}) {
  const { displayCurrency, setDisplayCurrency, hideBalances } = usePreferences();

  // Summarize user holdings aggregated by bare symbol
  const { defaultTickers, userHoldingOptions, positionByTicker } = useMemo(() => {
    const summary = buildPortfolioSummary({
      holdings,
      accounts,
      fxRate,
      displayCurrency,
    });

    // Each account's type, so a holding's value can be counted by the kind of account it is in
    const typeOfAccount = new Map(accounts.map((a) => [a.id, mixAccountOf(a.accountType)]));
    // The values are in the currency shown; the comparison is in CAD
    const toCad = displayCurrency === 'USD' ? Number(fxRate?.rate) || 1 : 1;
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
        // The market value in each kind of account (TFSA, RRSP, FHSA, RESP, TAXABLE), shown and in CAD
        byAccount: {},
        byAccountCad: {},
        currentPrice: h.currentPrice ?? null,
      };
      existing.quantity += Number(h.quantity || 0);
      existing.marketValueDisplay += Number(h.marketValueDisplay || 0);
      const kind = typeOfAccount.get(h.accountId) || 'TAXABLE';
      existing.byAccount[kind] = (existing.byAccount[kind] || 0) + Number(h.marketValueDisplay || 0);
      existing.byAccountCad[kind] =
        (existing.byAccountCad[kind] || 0) + Number(h.marketValueDisplay || 0) * toCad;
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

  // Real money in and out each month, in CAD, for the past of Compare mixes. All accounts
  // together: the net deposits of the dashboard's Portfolio value chart, so the figures agree.
  // One kind of account: its own deposits, a move between one's own accounts given both its
  // sides; money in a cash account is not invested
  const mixDeposits = useMemo(() => {
    if (!transactions.length) return null;
    const rate = Number(fxRate?.rate) || null;
    const investedIds = getInvestedAccountIds(holdings);
    const cashIds = new Set(
      accounts.filter((a) => getAccountCategory(a, investedIds) === 'Cash').map((a) => a.id),
    );
    const invested = transactions.filter((tx) => !cashIds.has(tx.accountId));
    const flowOf = (tx) => {
      const { netFlows, flowCount, fxMissing } = computeNetExternalFlows([tx], 'CAD', rate);
      return flowCount && !fxMissing ? netFlows : null;
    };
    const byKind = depositsByMonth(fillTransferAmounts(invested), accounts, flowOf);
    const together = netDepositsByMonth({ snapshots, transactions, usdToCadRate: rate });
    return { ...byKind, ALL: together };
  }, [transactions, snapshots, accounts, holdings, fxRate]);

  const [picks, setPicks] = useState(() =>
    toPicks(startTickers.length > 0 ? startTickers : defaultTickers)
  );
  const selectedTickers = useMemo(() => picks.map((pick) => pick.ticker), [picks]);
  const [viewPicked, setView] = useState('securities'); // 'securities' | 'mixes'
  const view = viewShown || viewPicked;
  const [sectorView, setSectorView] = useState('compare'); // 'compare' | 'rings' | 'common'
  // The sector opened to show its stocks, fund by fund
  const [openSector, setOpenSector] = useState(null);
  const [chartRange, setChartRange] = useState(startPeriod || '1Y');
  const [chartMode, setChartMode] = useState(startMode === 'growth' ? 'growth' : 'pct'); // 'pct' | 'growth'
  // Full width: the chart takes the whole row and the table moves under it
  const [chartFull, setChartFull] = useState(false);
  // Phones: the chart or the side-by-side table, one at a time
  const [phoneView, setPhoneView] = useState('chart');
  const [hoverIndex, setHoverIndex] = useState(null);
  const isCompact = useCompactViewport(640);
  const isMedium = useCompactViewport(1000);
  // Past this the chart and the side-by-side table share the row (see .chartAndTable)
  const isSingleColumn = useCompactViewport(1100);
  const chartTouchRef = useRef({ x: 0, y: 0, scrubbing: false, lastTouchAt: 0 });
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
  const marketRefresh = useMarketRefresh();
  useEffect(() => {
    requestedRef.current.clear();
  }, [marketRefresh]);
  useEffect(() => {
    for (const sym of selectedTickers) {
      const upper = String(sym || '').trim().toUpperCase();
      if (!upper || requestedRef.current.has(upper)) continue;
      requestedRef.current.add(upper);

      fetch(`/api/instruments/${encodeURIComponent(upper)}`)
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null)
        .then((payload) => {
          if (!isMountedRef.current) return;
          // A failed refresh keeps the prices already shown.
          setMarketBySymbol((prev) =>
            !payload && prev[upper]
              ? prev
              : { ...prev, [upper]: { loading: false, data: payload } }
          );
        });
    }
  }, [selectedTickers, marketRefresh]);

  const addTicker = (rawTicker) => {
    const cleaned = String(rawTicker || '').trim().toUpperCase();
    if (!cleaned) return;
    setPicks((prev) => {
      if (prev.length >= MAX_COMPARE) return prev;
      const bare = formatSymbol(cleaned);
      const alreadyExists = prev.some(
        ({ ticker }) => ticker.toUpperCase() === cleaned || formatSymbol(ticker) === bare
      );
      if (alreadyExists) return prev;
      const used = new Set(prev.map((pick) => pick.slot));
      const slot = SERIES_COLORS.findIndex((_, index) => !used.has(index));
      return [...prev, { ticker: cleaned, slot }];
    });
    setSearchInput('');
    setDropdownOpen(false);
    setHoverIndex(null);
  };

  const removeTicker = (tickerToRemove) => {
    setPicks((prev) => prev.filter(({ ticker }) => ticker.toUpperCase() !== tickerToRemove));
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

  // The app's stock and fund search (the same as the search at the top), for everything else
  const symbolSearch = useSymbolSearch(searchInput, dropdownOpen && selectedTickers.length < MAX_COMPARE);
  const onlineOptions = useMemo(() => {
    if (!symbolSearch.results) return [];
    const listed = new Set([
      ...selectedTickers.map((t) => formatSymbol(t)),
      ...userHoldingOptions.map((o) => o.bare),
      ...filteredCatalogOptions.map((o) => formatSymbol(o.symbol)),
    ]);
    return symbolSearch.results.filter((r) => !listed.has(formatSymbol(r.symbol)));
  }, [symbolSearch.results, selectedTickers, userHoldingOptions, filteredCatalogOptions]);
  const nothingFound =
    symbolSearch.searched &&
    Array.isArray(symbolSearch.results) &&
    filteredUserOptions.length === 0 &&
    filteredCatalogOptions.length === 0 &&
    onlineOptions.length === 0;

  // Merge catalog + live Yahoo + user position metadata for each selected ticker
  const allInstruments = useMemo(() => {
    return picks.map(({ ticker: rawSym, slot }) => {
      const upper = rawSym.toUpperCase();
      const bare = formatSymbol(upper);
      const entry = marketBySymbol[upper];
      const liveData = entry?.data || null;
      const liveQuote = liveData?.quote || null;
      const liveFund = liveData?.fundamentals || null;
      // The fund details table's values (read from the fund company) over the catalog's identity;
      // a value the fund company's reader gave is used before Yahoo's, as on the fund page
      const details = liveData?.fundDetails || null;
      const catalog = { ...(getInstrumentCatalogProfile(upper) || {}), ...(details?.data || {}) };
      const readKeys = details && details.status !== 'no_reader' ? details.data?.autoFields || [] : [];
      const fromReader = (key) =>
        readKeys.includes(key) &&
        catalog[key] !== null &&
        catalog[key] !== undefined &&
        !(Array.isArray(catalog[key]) && catalog[key].length === 0);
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

      const merPct = fromReader('merPct')
        ? catalog.merPct
        : liveFund?.merPct !== null && liveFund?.merPct !== undefined
          ? liveFund.merPct
          : (catalog.merPct ?? null);

      const dividendYieldPct = fromReader('dividendYieldPct')
        ? catalog.dividendYieldPct
        : liveFund?.dividendYieldPct !== null && liveFund?.dividendYieldPct !== undefined
          ? liveFund.dividendYieldPct
          : (catalog.dividendYieldPct ?? null);

      let topHoldings = catalog.topHoldings || null;
      if (fromReader('topHoldings')) {
        // The fund company's own list stands
      } else if (Array.isArray(liveFund?.topHoldings) && liveFund.topHoldings.length > 0) {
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

      const sectorAllocation = fromReader('sectorAllocation')
        ? catalog.sectorAllocation
        : Array.isArray(liveFund?.sectorAllocation) && liveFund.sectorAllocation.length > 0
          ? liveFund.sectorAllocation
          : catalog.sectorAllocation || null;

      return {
        symbol: upper,
        displaySymbol: bare !== '—' ? bare : upper,
        color: SERIES_COLORS[slot],
        isLoading,
        liveAvailable: Boolean(liveData?.liveAvailable),
        fundamentalsLive: Boolean(liveData?.fundamentalsLive),
        name: catalog.name || userPos?.name || liveFund?.name || liveQuote?.longName || bare,
        assetType,
        currency,
        price,
        previousClose: liveQuote?.previousClose ?? null,
        dayChangePct: liveQuote?.dayChangePct ?? null,
        marketDay: liveQuote?.marketTime ? marketDayOf(liveQuote.marketTime) : null,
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
  }, [picks, marketBySymbol, positionByTicker]);
  // Tapping a figure hides it from the chart and the tables, and shows it again; two stay. A
  // hidden one keeps its colour and its place.
  const [hiddenTickers, setHiddenTickers] = useState(() => {
    const picked = startTickers.map((t) => t.toUpperCase());
    const off = startHidden.map((t) => t.toUpperCase()).filter((t) => picked.includes(t));
    return picked.length - off.length >= 2 ? off : [];
  });
  const resolvedInstruments = useMemo(
    () => allInstruments.filter((inst) => !hiddenTickers.includes(inst.symbol)),
    [allInstruments, hiddenTickers]
  );
  const canHide = resolvedInstruments.length > 2;
  const toggleShown = (symbol) => {
    if (hiddenTickers.includes(symbol)) setHiddenTickers((list) => list.filter((s) => s !== symbol));
    else if (canHide) setHiddenTickers((list) => [...list, symbol]);
    setHoverIndex(null);
  };

  // Aligned performance comparison series — use shortest common history so 10Y/MAX only show if all compared tickers have data
  // The ranges every compared ticker has prices for, from the one whose history starts last. A
  // longer one that only some have stays on the row, turned off, saying which ticker is too young.
  const { visibleAnalyseRanges, shortRanges, youngest } = useMemo(() => {
    let commonHistory = null;
    let youngestInst = null;
    for (const inst of resolvedInstruments) {
      if (Array.isArray(inst?.history) && inst.history.length >= 2) {
        if (!commonHistory || inst.history[0].date > commonHistory[0].date) {
          commonHistory = inst.history;
          youngestInst = inst;
        }
      }
    }
    const hasIntraday = resolvedInstruments.some(
      (inst) => Array.isArray(inst?.intradayHistory) && inst.intradayHistory.length >= 2
    );
    const visible = getAvailableChartRanges(ANALYSE_RANGES, commonHistory || [], {
      dateField: 'date',
      hasIntraday,
    });
    const longest = Math.max(0, ...visible.map((r) => r.days || 0));
    const short =
      resolvedInstruments.length > 1 && commonHistory
        ? ANALYSE_RANGES.filter(
            (r) =>
              r.days > longest &&
              !visible.some((v) => v.value === r.value) &&
              resolvedInstruments.some(
                (inst) =>
                  Array.isArray(inst?.history) &&
                  inst.history.length >= 2 &&
                  getAvailableChartRanges([r], inst.history, { hasIntraday: false }).length > 0
              )
          )
        : [];
    return {
      visibleAnalyseRanges: visible,
      shortRanges: short,
      youngest: youngestInst
        ? { symbol: youngestInst.displaySymbol, since: commonHistory[0].date }
        : null,
    };
  }, [resolvedInstruments]);
  const youngestSince = youngest
    ? new Intl.DateTimeFormat('en-CA', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
        new Date(`${youngest.since}T00:00:00Z`)
      )
    : '';
  const shortRangeNote =
    shortRanges.length && youngest
      ? `${shortRanges.map((r) => r.label).join(' and ')} need${shortRanges.length > 1 ? '' : 's'} prices for every ticker compared: ${youngest.symbol} has them only since ${youngestSince}.`
      : '';
  // MAX goes back as far as all of them have prices: the date the youngest one starts.
  const rangeButtons = [
    ...visibleAnalyseRanges.filter((r) => r.days != null),
    ...shortRanges,
    ...visibleAnalyseRanges.filter((r) => r.days == null),
  ];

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

    const width = isCompact ? 390 : isMedium ? 820 : isSingleColumn || chartFull ? 1280 : 640;
    const height = isCompact ? 240 : isMedium ? 270 : chartFull ? 420 : isSingleColumn ? 340 : 400;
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
          effectiveChartRange,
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
  }, [comparison, chartMode, effectiveChartRange, isCompact, isMedium, isSingleColumn, chartFull]);

  const activeHoverDate =
    hoverIndex !== null && comparison.dates[hoverIndex]
      ? comparison.dates[hoverIndex]
      : null;

  // Which security wins each row, only when there is something to compare it with
  const best = useMemo(() => {
    const winner = (valueOf, direction = 1) => {
      const values = resolvedInstruments
        .map((inst) => ({ symbol: inst.symbol, value: valueOf(inst) }))
        .filter(({ value }) => value !== null && value !== undefined && Number.isFinite(value));
      if (values.length < 2) return null;
      values.sort((a, b) => direction * (b.value - a.value));
      return values[0].value === values[1].value ? null : values[0].symbol;
    };
    return {
      period: winner((inst) => seriesBySymbol.get(inst.symbol)?.returnPct),
      drop: winner((inst) => seriesBySymbol.get(inst.symbol)?.maxDrawdownPct),
      fee: winner((inst) => (inst.assetType === 'ETF' ? inst.merPct : null), -1),
      dividend: winner((inst) => inst.dividendYieldPct || null),
    };
  }, [resolvedInstruments, seriesBySymbol]);

  const { etfCount, overlaps } = useMemo(
    () => computeHoldingsOverlap(resolvedInstruments),
    [resolvedInstruments]
  );

  const overlapEtfs = useMemo(
    () => resolvedInstruments.filter((i) => i.topHoldings?.length > 0),
    [resolvedInstruments]
  );

  const overlapScale = Math.max(
    1,
    ...overlaps.flatMap((ov) =>
      overlapEtfs.map((etf) => Number(ov.weightsByInstrument[etf.symbol] || 0))
    )
  );
  // With more than two funds a stock can be in only some of them, so one shared figure would mislead.
  const sharedWeightPct =
    overlapEtfs.length === 2
      ? overlaps.reduce(
          (sum, ov) =>
            sum +
            Math.min(...overlapEtfs.map((etf) => Number(ov.weightsByInstrument[etf.symbol] || 0))),
          0
        )
      : null;

  const sectorRows = useMemo(
    () => buildSectorComparison(resolvedInstruments),
    [resolvedInstruments]
  );

  const sectorEtfs = useMemo(
    () => resolvedInstruments.filter((i) => i.sectorAllocation?.length > 0),
    [resolvedInstruments]
  );

  const sectorScale = Math.max(
    1,
    ...sectorRows.flatMap((sec) =>
      sectorEtfs.map((etf) => Number(sec.weightsByInstrument[etf.symbol] || 0))
    )
  );
  const widestSector = sectorRows.reduce((widest, sec) => {
    if (/^other/i.test(sec.name)) return widest;
    const weights = sectorEtfs.map((etf) => Number(sec.weightsByInstrument[etf.symbol] || 0));
    const gap = Math.max(...weights) - Math.min(...weights);
    return gap > (widest?.gap || 0) ? { name: sec.name, gap } : widest;
  }, null);

  const anyLoading = resolvedInstruments.some((inst) => inst.isLoading);
  const currencies = new Set(resolvedInstruments.map((inst) => inst.currency));
  const formatStamp = comparison.isIntraday ? formatIntradayStamp : formatShortDate;
  const gainClass = (value) => (value >= 0 ? styles.gainGreen : styles.gainRed);
  const seriesOf = (inst) => seriesBySymbol.get(inst.symbol);

  const metricRows = [
    {
      label: 'Price',
      render: (inst) =>
        inst.price !== null && (
          <>
            {formatCurrency(inst.price, inst.currency)}
            {inst.dayChangePct !== null && (
              <span className={`${styles.cellSub} ${gainClass(inst.dayChangePct)}`}>
                {formatPercent(inst.dayChangePct, { signed: true, decimals: 2 })}{' '}
                {marketDayName(inst.marketDay).replace('Today', 'today')}
              </span>
            )}
          </>
        ),
    },
    {
      label: `Return (${effectiveChartRange})`,
      best: best.period,
      bestLabel: 'Best',
      render: (inst) =>
        seriesOf(inst) && (
          <span className={gainClass(seriesOf(inst).returnPct)}>
            {formatPercent(seriesOf(inst).returnPct, { signed: true, decimals: 2 })}
          </span>
        ),
    },
    {
      label: 'Return / yr',
      hidden: !comparison.series.some((s) => s.cagrPct !== null),
      render: (inst) =>
        seriesOf(inst) &&
        seriesOf(inst).cagrPct !== null && (
          <span className={gainClass(seriesOf(inst).cagrPct)}>
            {formatPercent(seriesOf(inst).cagrPct, { signed: true, decimals: 2 })}
          </span>
        ),
    },
    {
      label: 'Biggest drop',
      best: best.drop,
      bestLabel: 'Smallest',
      render: (inst) =>
        seriesOf(inst) && formatPercent(seriesOf(inst).maxDrawdownPct, { decimals: 2 }),
    },
    {
      label: 'Volatility / yr',
      hidden: !comparison.series.some((s) => s.volatilityPct !== null),
      render: (inst) =>
        seriesOf(inst) &&
        seriesOf(inst).volatilityPct !== null &&
        `${seriesOf(inst).volatilityPct.toFixed(1)}%`,
    },
    {
      label: 'Fee (MER)',
      best: best.fee,
      bestLabel: 'Lowest',
      render: (inst) =>
        inst.merPct !== null
          ? `${inst.merPct.toFixed(2)}%`
          : inst.assetType !== 'ETF' && 'No fee',
    },
    {
      label: 'Dividend yield',
      best: best.dividend,
      bestLabel: 'Highest',
      render: (inst) => inst.dividendYieldPct !== null && `${inst.dividendYieldPct.toFixed(2)}%`,
    },
    {
      label: 'P/E ratio',
      render: (inst) => inst.trailingPE !== null && inst.trailingPE.toFixed(2),
    },
    {
      label: 'Size',
      render: (inst) => sizeLabelInView(inst.aumOrCap, displayCurrency, fxRate?.rate),
    },
    {
      label: '52-wk range',
      render: (inst) =>
        inst.fiftyTwoWeekLow !== null &&
        inst.fiftyTwoWeekHigh !== null &&
        (() => {
          // In its own currency; with the page in USD, a CAD one in US dollars
          const low = inView(inst.fiftyTwoWeekLow, inst.currency, displayCurrency, fxRate?.rate);
          const high = inView(inst.fiftyTwoWeekHigh, inst.currency, displayCurrency, fxRate?.rate);
          return `${formatCurrency(low.amount, low.currency)} – ${formatCurrency(high.amount, high.currency)}`;
        })(),
    },
    { label: 'Category', render: (inst) => inst.category },
    {
      label: 'Your position',
      render: (inst) =>
        inst.userPos ? (
          <>
            {hideBalances
              ? HIDDEN_AMOUNT
              : `${formatCurrency(inst.userPos.marketValueDisplay, displayCurrency)} ${displayCurrency}`}
            {!hideBalances && (
              <span className={styles.cellSub}>{formatQuantity(inst.userPos.quantity)} shares</span>
            )}
          </>
        ) : (
          <span className={styles.muted}>Not held</span>
        ),
    },
  ].filter((row) => !row.hidden);

  // On the Plan page on a laptop the search sits in the tabs bar with CAD / USD, in sight however
  // far you scroll; on a tablet or phone it stays over the figures, so that bar stays slim
  const searchInBar = Boolean(tabsWith) && !isMedium && view === 'securities';
  // With two or more picks their figures go first in that bar, so they stay in sight too
  const tilesInBar = searchInBar && selectedTickers.length >= 2;

  // Choosing what to compare: the search
  const pickerSection = (
      <section className={styles.picker} aria-label="Select securities to compare">
        <div className={styles.addControlWrap} ref={pickerRef}>
          <form
            className={styles.searchForm}
            onSubmit={(e) => {
              e.preventDefault();
              if (!searchInput.trim()) return;
              // The first suggestion, as the search found it; what was typed only while the
              // search has not answered, or could not be reached
              const first = filteredUserOptions[0] || filteredCatalogOptions[0] || onlineOptions[0];
              if (first) addTicker(first.symbol);
              else if (!nothingFound) addTicker(searchInput);
            }}
          >
            <Search size={15} className={styles.searchIcon} aria-hidden="true" />
            <input
              type="text"
              className={styles.searchInput}
              placeholder={
                selectedTickers.length >= MAX_COMPARE
                  ? '5 is the most you can compare'
                  : searchInBar
                    ? 'Add a symbol'
                    : 'Add a symbol, e.g. SCHD'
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
            (filteredUserOptions.length > 0 ||
              filteredCatalogOptions.length > 0 ||
              onlineOptions.length > 0 ||
              (symbolSearch.typed !== '' && (symbolSearch.searching || nothingFound))) && (
              <div className={styles.suggestionsMenu} role="listbox" aria-label="Ticker suggestions">
                {filteredUserOptions.length > 0 && (
                  <div className={styles.suggestionGroup}>
                    <div className={styles.groupHeading}>Your positions</div>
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
                    <div className={styles.groupHeading}>Popular</div>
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

                {onlineOptions.length > 0 && (
                  <div className={styles.suggestionGroup}>
                    <div className={styles.groupHeading}>Stocks and funds</div>
                    {onlineOptions.map((opt) => (
                      <button
                        key={`s-${opt.symbol}`}
                        type="button"
                        role="option"
                        aria-selected={false}
                        className={styles.suggestionOption}
                        onClick={() => addTicker(opt.symbol)}
                      >
                        <div className={styles.suggestionLeft}>
                          <InstrumentLogo symbol={opt.symbol} securityName={opt.name} size={24} />
                          <span className={styles.suggestionSym}>{formatSymbol(opt.symbol)}</span>
                          <span className={styles.suggestionName}>{opt.name}</span>
                        </div>
                        <span className={styles.suggestionMeta}>
                          {[opt.type, opt.exchange].filter(Boolean).join(' · ')}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {symbolSearch.searching && onlineOptions.length === 0 && (
                  <div className={styles.suggestionGroup}>
                    <div className={styles.groupHeading}>Searching stocks and funds…</div>
                  </div>
                )}

                {nothingFound && (
                  <div className={styles.suggestionGroup}>
                    <div className={styles.groupHeading}>
                      No stock or fund found for “{symbolSearch.typed}”. Check the spelling, or try the
                      company name.
                    </div>
                  </div>
                )}
              </div>
            )}
        </div>
      </section>
  );

  // Each security's figure, at the pointer or for the whole period
  const tilesList = allInstruments.length > 0 && (
        <ul
          className={styles.tiles}
          // Three fit across a phone; four look better as two rows of two
          style={{ '--phone-columns': [2, 4].includes(allInstruments.length) ? 2 : 3 }}
          aria-label="Securities being compared"
        >
          {allInstruments.map((inst) => {
            const off = hiddenTickers.includes(inst.symbol);
            const series = off ? null : seriesOf(inst);
            const point = series?.points[hoverIndex ?? series.points.length - 1];
            // Only with three or more picked: two are always both compared
            const toggles = allInstruments.length > 2;
            const locked = !off && !canHide;
            return (
              <li
                key={inst.symbol}
                className={`${styles.tile} ${toggles ? styles.toggleTile : ''} ${off ? styles.tileOff : ''}`}
                style={{ borderTopColor: inst.color }}
                {...(toggles && {
                  role: 'checkbox',
                  'aria-checked': !off,
                  'aria-disabled': locked || undefined,
                  'aria-label': `${inst.displaySymbol}: ${off ? 'hidden' : 'shown'}`,
                  title: off ? 'Show it again' : locked ? 'Two at least stay in the comparison' : 'Hide it',
                  tabIndex: 0,
                  onClick: () => toggleShown(inst.symbol),
                  onKeyDown: (event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key !== ' ' && event.key !== 'Enter') return;
                    event.preventDefault();
                    toggleShown(inst.symbol);
                  },
                })}
              >
                <div className={styles.tileTop}>
                  <InstrumentLogo
                    symbol={inst.symbol}
                    assetType={inst.assetType}
                    securityName={inst.name}
                    size={24}
                  />
                  <span className={styles.tileSymbol}>{inst.displaySymbol}</span>
                  {toggles && !locked && (
                    <span className={styles.tileEye} aria-hidden="true">
                      {off ? <EyeOff size={14} /> : <Eye size={14} />}
                    </span>
                  )}
                  <button
                    type="button"
                    className={styles.removeBtn}
                    onClick={(event) => {
                      // Removes it from the comparison; the tile's own click only hides it
                      event.stopPropagation();
                      setHiddenTickers((list) => list.filter((s) => s !== inst.symbol));
                      removeTicker(inst.symbol);
                    }}
                    aria-label={`Remove ${inst.displaySymbol}`}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
                {off ? (
                  <span className={styles.tileMeta}>Tap to show</span>
                ) : point ? (
                  <>
                    <span
                      className={`${styles.tileValue} ${gainClass(point.pctReturn)} tabular-nums`}
                    >
                      {chartMode === 'growth'
                        ? formatCurrency(point.growth10k, inst.currency, { decimals: 0 })
                        : formatPercent(point.pctReturn, { signed: true, decimals: 2 })}
                    </span>
                    <span className={`${styles.tileMeta} tabular-nums`}>
                      {chartMode === 'growth'
                        ? formatPercent(point.pctReturn, { signed: true, decimals: 2 })
                        : `$10k → ${formatCurrency(point.growth10k, inst.currency, { decimals: 0 })}`}
                    </span>
                  </>
                ) : (
                  <span className={styles.tileMeta}>
                    {inst.isLoading ? 'Loading…' : 'No price history'}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
  );

  return (
    <div className={styles.page}>
      {/* On the Plan page its tabs bar takes the title's place, with CAD / USD in it */}
      {!tabs && (
        <PageHeader title={title} isSample={isSample}>
          <CurrencySwitch value={displayCurrency} onChange={setDisplayCurrency} />
        </PageHeader>
      )}

      {searchInBar
        ? tabsWith({ lead: tilesInBar ? tilesList : null, middle: pickerSection })
        : tabs}
      {!viewShown && (
        <PillSwitch
          label="What to compare"
          value={view}
          options={[
            ['securities', 'Securities'],
            ['mixes', 'Portfolio mixes'],
          ]}
          onChange={setView}
          className={styles.viewSwitch}
        />
      )}

      {view === 'mixes' ? (
        <PortfolioMixCompare
          holdingOptions={userHoldingOptions}
          catalog={catalogList}
          plan={plan}
          savedMixes={savedMixes}
          onSavedMix={onSavedMix}
          onUseInPlan={onUseInPlan}
          deposits={mixDeposits}
          usdToCad={Number(fxRate?.rate) || 1}
        />
      ) : (
      <>
      {/* With two or more, the search and the figures sit over the chart (see .chartColumn) */}
      {selectedTickers.length < 2 && !searchInBar && pickerSection}
      {selectedTickers.length < 2 && tilesList}

      {selectedTickers.length < 2 ? (
        <EmptyState
          title="Select at least 2 securities to compare"
          description="Search for another stock or ETF above."
        />
      ) : (
        <>
          <div className={`${styles.chartAndTable} ${chartFull ? styles.chartWide : ''}`}>
          <div className={styles.chartColumn}>
          {!searchInBar && pickerSection}
          {!tilesInBar && tilesList}
          {/* Phones show the chart or the details, one at a time, under the figures */}
          <div className={`${styles.segmentGroup} ${styles.phoneSwitch}`} role="group" aria-label="Show">
            {[
              ['chart', 'Chart'],
              ['details', 'Details'],
            ].map(([view, label]) => (
              <button
                key={view}
                type="button"
                aria-pressed={phoneView === view}
                className={`${styles.segmentBtn} ${phoneView === view ? styles.segmentBtnActive : ''}`}
                onClick={() => setPhoneView(view)}
              >
                {label}
              </button>
            ))}
          </div>
          <section
            aria-label="Performance comparison"
            className={phoneView === 'chart' ? undefined : styles.phoneHide}
          >
            {/* One row over the chart: the periods, then % Return / $10k growth and full width */}
            <div className={styles.chartHeader}>
            <div className={styles.rangeRow} role="group" aria-label="Comparison timeframe">
              {rangeButtons.map((range) => (
                <button
                  key={range.value}
                  type="button"
                  disabled={shortRanges.includes(range)}
                  title={shortRanges.includes(range) ? shortRangeNote : undefined}
                  aria-pressed={effectiveChartRange === range.value}
                  className={`${styles.rangeBtn} ${
                    effectiveChartRange === range.value ? styles.rangeBtnActive : ''
                  }`}
                  onClick={() => {
                    setChartRange(range.value);
                    setHoverIndex(null);
                  }}
                >
                  {range.label}
                </button>
              ))}
            </div>
              <div className={styles.chartTools}>
              <div className={styles.segmentGroup} role="group" aria-label="Comparison metric">
                {[
                  ['pct', '% Return'],
                  ['growth', '$10k Growth'],
                ].map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={chartMode === mode}
                    className={`${styles.segmentBtn} ${
                      chartMode === mode ? styles.segmentBtnActive : ''
                    }`}
                    onClick={() => setChartMode(mode)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={styles.fullBtn}
                onClick={() => setChartFull((full) => !full)}
                aria-pressed={chartFull}
                aria-label={chartFull ? 'Chart beside the table' : 'Chart full width'}
                title={chartFull ? 'Chart beside the table' : 'Chart full width'}
              >
                {chartFull ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
              </button>
              </div>
            </div>
            {/* The dates shown, or the one under the pointer; a period too short for every pick
                says why in its greyed button's tooltip */}
              <p className={`${styles.note} ${styles.dateNote}`}>
                {chartGeometry && activeHoverDate
                  ? formatStamp(activeHoverDate)
                  : comparison.commonStartDate && comparison.commonEndDate
                    ? `${formatStamp(comparison.commonStartDate)} – ${formatStamp(
                        comparison.commonEndDate
                      )}`
                    : ''}
              </p>

            {chartGeometry ? (
            <svg
              viewBox={`0 0 ${chartGeometry.width} ${chartGeometry.height}`}
              className={styles.chartSvg}
              role="img"
              aria-label="Price comparison chart"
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
                    stroke="var(--chart-grid)"
                    strokeWidth="1"
                  />
                  <text
                    x={chartGeometry.padLeft - 8}
                    y={tick.y + 4}
                    textAnchor="end"
                    fill="var(--text-muted)"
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
                stroke="var(--border-strong)"
                strokeDasharray="4 4"
                strokeWidth="1"
              />

              {chartGeometry.plottedSeries.map((s) => (
                <path
                  key={`line-${s.symbol}`}
                  d={s.pathD}
                  fill="none"
                  stroke={s.color}
                  strokeWidth="2"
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
                  fill="var(--text-muted)"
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
                      stroke="var(--border-strong)"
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
                          stroke="var(--bg-canvas)"
                          strokeWidth="2"
                        />
                      );
                    })}
                  </>
                )}
            </svg>
            ) : (
              <div className={styles.chartNotice}>
                {anyLoading
                  ? 'Loading prices…'
                  : 'No shared price history for these right now. The comparison below still works.'}
              </div>
            )}

            {currencies.size > 1 && (
              <p className={`${styles.note} ${styles.currencyNote}`}>
                Each return is in the security’s own currency, so exchange rate changes are not
                included.
              </p>
            )}
          </section>
          </div>

          <section
            className={`${styles.listSection} ${phoneView === 'details' ? '' : styles.phoneHide}`}
            aria-labelledby="analyse-compare"
          >
            <h2 id="analyse-compare" className={`${styles.sectionTitle} ${styles.tableTitle}`}>
              Side by side
            </h2>
            <div className={styles.tableScroll}>
              <table
                className={styles.compareTable}
                style={{ '--columns': resolvedInstruments.length }}
              >
                <thead>
                  <tr>
                    <th scope="col" className={styles.cornerCell}>
                      <span className="sr-only">Figure</span>
                    </th>
                    {resolvedInstruments.map((inst) => (
                      <th key={inst.symbol} scope="col">
                        <Link
                          href={`/positions/${encodeURIComponent(inst.symbol)}`}
                          className={styles.columnLink}
                        >
                          <span
                            className={styles.lineKey}
                            style={{ backgroundColor: inst.color }}
                            aria-hidden="true"
                          />
                          {inst.displaySymbol}
                          <span className={styles.columnCurrency}>
                            {inView(1, inst.currency, displayCurrency, fxRate?.rate).currency}
                          </span>
                        </Link>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {metricRows.map((row) => (
                    <tr key={row.label}>
                      <th scope="row">{row.label}</th>
                      {resolvedInstruments.map((inst) => (
                        <td key={inst.symbol} className="tabular-nums">
                          {/* The value, and its tag beside it when there is room */}
                          <span className={styles.valueLine}>
                            {row.render(inst) || <span className={styles.muted}>–</span>}
                            {/* "Best" for short; which way is best (Lowest, Smallest…) on hover */}
                            {row.best === inst.symbol && (
                              <span className={styles.bestTag} title={row.bestLabel}>
                                Best
                              </span>
                            )}
                          </span>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {resolvedInstruments.some((inst) => !inst.isLoading && !inst.fundamentalsLive) && (
              <p className={styles.note}>
                Some figures are approximate saved values, not live data.
              </p>
            )}
          </section>
          </div>

          {etfCount >= 2 && (
            <section className={styles.listSection} aria-labelledby="analyse-overlap">
              <div>
                <h2 id="analyse-overlap" className={styles.sectionTitle}>
                  Stocks they share ({overlaps.length})
                </h2>
                <p className={styles.note}>
                  {overlaps.length === 0
                    ? 'None of their top holdings are the same.'
                    : sharedWeightPct !== null
                      ? `About ${sharedWeightPct.toFixed(0)}% of both funds is the same, counting top holdings only.`
                      : 'Counting each fund’s top holdings only.'}
                </p>
              </div>

              {overlaps.length > 0 && (
                <ul className={styles.list}>
                  {overlaps.map((ov) => (
                    <li key={ov.symbol} className={styles.barRow}>
                      <Link
                        href={`/positions/${encodeURIComponent(ov.rawSymbol || ov.symbol)}`}
                        className={styles.stockLink}
                      >
                        <InstrumentLogo
                          symbol={ov.rawSymbol || ov.symbol}
                          assetType="Equity"
                          securityName={ov.name}
                          size={34}
                        />
                        <span className={styles.stockMeta}>
                          <span className={styles.rowTitle}>{ov.symbol}</span>
                          <span className={styles.rowSub}>{ov.name}</span>
                        </span>
                      </Link>
                      <WeightBars
                        instruments={overlapEtfs}
                        weights={ov.weightsByInstrument}
                        scale={overlapScale}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {sectorRows.length > 0 && sectorEtfs.length >= 2 && (
            <section className={styles.listSection} aria-labelledby="analyse-sectors">
              <div className={styles.sectionHeader}>
                <div>
                  <h2 id="analyse-sectors" className={styles.sectionTitle}>
                    Sectors
                  </h2>
                  {widestSector && (
                    <p className={styles.note}>
                      Biggest difference: {widestSector.name}, {widestSector.gap.toFixed(1)} points
                    </p>
                  )}
                </div>
                <div className={styles.segmentGroup} role="group" aria-label="Sector view">
                  {[
                    ['compare', 'Compare'],
                    ['rings', 'Each one'],
                    ['common', 'Common stocks'],
                  ].map(([view, label]) => (
                    <button
                      key={view}
                      type="button"
                      aria-pressed={sectorView === view}
                      className={`${styles.segmentBtn} ${
                        sectorView === view ? styles.segmentBtnActive : ''
                      }`}
                      onClick={() => setSectorView(view)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {sectorView === 'compare' ? (
                <ul className={styles.list}>
                  {sectorRows.map((sec) => (
                    <li key={sec.name} className={styles.barRow}>
                      <button
                        type="button"
                        className={styles.sectorToggle}
                        aria-expanded={openSector === sec.name}
                        onClick={() => setOpenSector((open) => (open === sec.name ? null : sec.name))}
                      >
                        <span className={styles.rowTitle}>{sec.name}</span>
                        <span className={styles.sectorHint}>
                          {openSector === sec.name ? 'Hide stocks' : 'See its stocks'}
                        </span>
                      </button>
                      <WeightBars
                        instruments={sectorEtfs}
                        weights={sec.weightsByInstrument}
                        scale={sectorScale}
                      />
                      {openSector === sec.name && (
                        <div className={styles.sectorStocks}>
                          <SectorStocks sector={sec.name} instruments={sectorEtfs} />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              ) : sectorView === 'common' ? (
                <CommonStocks instruments={sectorEtfs} />
              ) : (
                <div className={styles.rings}>
                  {sectorEtfs.map((inst) => (
                    <Card key={inst.symbol} title={inst.displaySymbol}>
                      <SectorPieChart
                        sectors={inst.sectorAllocation}
                        compact
                        ariaLabel={`Sector breakdown pie chart for ${inst.displaySymbol}`}
                      />
                    </Card>
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      )}
      </>
      )}
    </div>
  );
}
