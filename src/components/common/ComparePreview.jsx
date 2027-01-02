'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePageScrollLock } from '@/lib/hooks/usePageScrollLock';
import Link from 'next/link';
import { ArrowRight, ChevronLeft, Eye, EyeOff, X } from 'lucide-react';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { Skeleton } from '@/components/common/Skeleton';
import { CompareChart } from '@/components/common/CompareChart';
import {
  ANALYSE_RANGES,
  buildAlignedComparisonSeries,
  getAvailableChartRanges,
  SERIES_COLORS,
} from '@/lib/market/analyseMetrics';
import { compareHref } from '@/lib/market/compareLink';
import { getInstrumentCatalogProfile } from '@/lib/market/etfCatalog';
import { formatCurrency, formatPercent, formatShortDate, formatSymbol } from '@/utils/format';
import analyse from '@/components/analyse/StockAnalyseClient.module.css';
import styles from './ComparePreview.module.css';

const PERIOD_WORDS = {
  '1D': 'the latest day',
  '1M': '1 month',
  '3M': '3 months',
  '6M': '6 months',
  '1Y': '1 year',
  '5Y': '5 years',
  '10Y': '10 years',
  MAX: 'all the years shared',
};

/**
 * The periods every pick has prices for: the youngest one's history decides, as on the compare
 * page (MAX reaches back to the day it starts). 1D, as there, uses the day's prices when any pick
 * has them.
 */
export function periodsFor(items) {
  const hasIntraday = items.some((item) => (item.intradayHistory?.length ?? 0) >= 2);
  const histories = items.map((item) => item.history).filter((h) => h.length >= 2);
  if (histories.length === 0) return getAvailableChartRanges(ANALYSE_RANGES, [], { hasIntraday });
  const youngest = histories.reduce((a, b) => (String(a[0]?.date) > String(b[0]?.date) ? a : b));
  return getAvailableChartRanges(ANALYSE_RANGES, youngest, { hasIntraday });
}

// A moment within the day, as on the compare page: "Dec 31, 10:30 a.m."
const STAMP = new Intl.DateTimeFormat('en-CA', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
const stampOf = (value, intraday) => {
  if (!intraday) return formatShortDate(value);
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? String(value) : STAMP.format(at);
};
const TIME_ONLY = new Intl.DateTimeFormat('en-CA', { hour: 'numeric', minute: '2-digit' });
// From and to: within one day, the day is said once ("Dec 31, 9:30 a.m. – 3:55 p.m.")
const spanOf = (from, to, intraday) => {
  const end = new Date(to);
  const sameDay = intraday && new Date(from).toDateString() === end.toDateString();
  return `${stampOf(from, intraday)} – ${sameDay ? TIME_ONLY.format(end) : stampOf(to, intraday)}`;
};

const known = (value) => value !== null && value !== undefined && Number.isFinite(Number(value));

/** One security as the summary shows it, from the same data the compare page loads. */
export function previewOf(symbol, data) {
  const catalog = getInstrumentCatalogProfile(symbol) || {};
  const quote = data?.quote || {};
  const fund = data?.fundamentals || {};
  const assetType =
    catalog.assetType || (quote.instrumentType === 'ETF' || known(fund.merPct) ? 'ETF' : 'Stock');
  return {
    symbol,
    displaySymbol: formatSymbol(symbol),
    name: catalog.name || fund.name || quote.longName || '',
    assetType,
    currency: (catalog.currency || quote.currency || fund.currency || 'USD').toUpperCase(),
    price: known(quote.price) ? Number(quote.price) : null,
    dayChangePct: known(quote.dayChangePct) ? Number(quote.dayChangePct) : null,
    // 1D is measured from here, as on the compare page
    previousClose: known(quote.previousClose) ? Number(quote.previousClose) : null,
    merPct: known(fund.merPct)
      ? Number(fund.merPct)
      : known(catalog.merPct)
        ? catalog.merPct
        : null,
    dividendYieldPct: known(fund.dividendYieldPct)
      ? Number(fund.dividendYieldPct)
      : known(catalog.dividendYieldPct)
        ? catalog.dividendYieldPct
        : null,
    category: fund.category || fund.sector || catalog.category || assetType,
    history: Array.isArray(data?.history) ? data.history : [],
    intradayHistory: Array.isArray(data?.intradayHistory) ? data.intradayHistory : [],
  };
}

/**
 * The symbol with the highest (or, with `low`, the lowest) value, when two or more have one and
 * no other shares it as shown (two decimals): a tie is no one's best.
 */
export function bestOf(items, valueOf, low = false) {
  const scored = items
    .filter((item) => known(valueOf(item)))
    .map((item) => ({ symbol: item.symbol, value: Math.round(Number(valueOf(item)) * 100) }));
  if (scored.length < 2) return null;
  const top = low
    ? Math.min(...scored.map((s) => s.value))
    : Math.max(...scored.map((s) => s.value));
  const leaders = scored.filter((s) => s.value === top);
  return leaders.length === 1 ? leaders[0].symbol : null;
}

// Loaded once per visit: opening the summary again shows it at once. Every open summary hears
// when one arrives, whichever one asked for it, so none waits on a load another started.
const loaded = new Map();
const failed = new Set();
const listeners = new Set();

/**
 * Starts loading these securities, if not loaded or loading already: called as soon as one is
 * picked, so most are in by the time Compare is pressed. A failed load is tried again next time.
 */
export function preloadInstruments(symbols) {
  for (const symbol of symbols) {
    if (loaded.has(symbol) && !failed.has(symbol)) continue;
    failed.delete(symbol);
    loaded.set(symbol, null);
    fetch(`/api/instruments/${encodeURIComponent(symbol)}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .catch(() => {
        failed.add(symbol);
        return {};
      })
      .then((data) => {
        loaded.set(symbol, data || {});
        listeners.forEach((heard) => heard());
      });
  }
}

function useInstruments(symbols, open) {
  const [, setVersion] = useState(0);
  const key = symbols.join(',');
  useEffect(() => {
    const heard = () => setVersion((v) => v + 1);
    listeners.add(heard);
    return () => listeners.delete(heard);
  }, []);
  useEffect(() => {
    if (open && key) preloadInstruments(key.split(','));
  }, [key, open]);
  return symbols.map((symbol) => ({ symbol, data: loaded.get(symbol) }));
}

// The chart's share of the width, side by side: dragged between these, kept for the next time
const SPLIT = { initial: 52, min: 38, max: 70, step: 2, key: 'compare-preview-split' };
const clampSplit = (value) => Math.min(SPLIT.max, Math.max(SPLIT.min, Math.round(value)));

/**
 * The handle between the chart and the details: drag it, or use the arrow keys, and one grows as
 * the other shrinks. A double click puts it back. Side by side only (hidden on a phone).
 */
function useSplit() {
  const bodyRef = useRef(null);
  // The panel opens only in the browser (after picking), so the kept width is there to read
  const [split, setSplit] = useState(() => {
    if (typeof window === 'undefined') return SPLIT.initial;
    const saved = Number(window.localStorage?.getItem(SPLIT.key));
    return saved ? clampSplit(saved) : SPLIT.initial;
  });
  const [dragging, setDragging] = useState(false);
  // Read by the moves: set on the press itself, before the page draws again
  const draggingRef = useRef(false);
  const keep = (value) => {
    const next = clampSplit(value);
    setSplit(next);
    try {
      window.localStorage?.setItem(SPLIT.key, String(next));
    } catch {
      // Private browsing: it is kept for this visit only
    }
  };
  const fromPointer = (event) => {
    const body = bodyRef.current;
    if (!body) return split;
    const rect = body.getBoundingClientRect();
    const style = window.getComputedStyle(body);
    const left = rect.left + parseFloat(style.paddingLeft || 0);
    const width =
      rect.width - parseFloat(style.paddingLeft || 0) - parseFloat(style.paddingRight || 0);
    return width > 0 ? ((event.clientX - left) / width) * 100 : split;
  };
  const handleProps = {
    role: 'separator',
    tabIndex: 0,
    'aria-orientation': 'vertical',
    'aria-label': 'Resize the chart and the details',
    'aria-valuemin': SPLIT.min,
    'aria-valuemax': SPLIT.max,
    'aria-valuenow': split,
    title: 'Drag to resize; double-click to reset',
    onPointerDown: (event) => {
      event.preventDefault();
      try {
        // Keeps the drag going when the pointer runs past the handle
        event.currentTarget.setPointerCapture?.(event.pointerId);
      } catch {
        // No pointer to capture (a pen lifted already): the drag still follows the moves
      }
      draggingRef.current = true;
      setDragging(true);
    },
    onPointerMove: (event) => {
      if (draggingRef.current) setSplit(clampSplit(fromPointer(event)));
    },
    onPointerUp: (event) => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      setDragging(false);
      keep(fromPointer(event));
    },
    onPointerCancel: () => {
      draggingRef.current = false;
      setDragging(false);
    },
    onDoubleClick: () => keep(SPLIT.initial),
    onKeyDown: (event) => {
      const moves = {
        ArrowLeft: split - SPLIT.step,
        ArrowRight: split + SPLIT.step,
        Home: SPLIT.min,
        End: SPLIT.max,
      };
      if (!(event.key in moves)) return;
      event.preventDefault();
      keep(moves[event.key]);
    },
  };
  return { bodyRef, split, dragging, handleProps };
}

/**
 * The picked securities side by side, with their year on a chart, in a panel from the right
 * (from the bottom on a phone), and a way on to the full comparison on Plan → Securities.
 * `onRemove(symbol)`, when given, puts a ✕ on each figure that takes it out of the picks.
 * `onBack`, when given, puts a Back button before the title (to the window it was opened from);
 * ✕ then closes both.
 */
export function ComparePreview({ open, symbols, onClose, initialPeriod = '1Y', onRemove = null, onBack = null }) {
  const entries = useInstruments(symbols, open);
  // The page under it stays still; only the panel scrolls
  usePageScrollLock(open);
  const allItems = entries.map(({ symbol, data }) => ({
    ...previewOf(symbol, data),
    loading: data === null || data === undefined,
  }));
  // In pick order, as the compare page colours them; a hidden one keeps its colour
  const colors = Object.fromEntries(allItems.map((item, i) => [item.symbol, SERIES_COLORS[i]]));
  // Tapping a figure hides it from the chart and the details, and shows it again; two stay
  const [hiddenList, setHiddenList] = useState([]);
  const hidden = new Set(hiddenList.filter((symbol) => symbols.includes(symbol)));
  const items = allItems.filter((item) => !hidden.has(item.symbol));
  const canHide = items.length > 2;
  const toggleShown = (symbol) => {
    if (hidden.has(symbol)) setHiddenList((list) => list.filter((s) => s !== symbol));
    else if (canHide) setHiddenList((list) => [...list, symbol]);
    setHover(null);
  };
  // A year unless the list says otherwise (today's, from the Dashboard)
  const [period, setPeriod] = useState(initialPeriod);
  const [mode, setMode] = useState('pct');
  const [phoneView, setPhoneView] = useState('chart');
  const [hover, setHover] = useState(null);
  const { bodyRef, split, dragging, handleProps } = useSplit();
  const periods = periodsFor(items);
  // The year if they all have one, else the longest they share
  const shown = periods.some((r) => r.value === period)
    ? period
    : periods.filter((r) => r.days).at(-1)?.value || '1Y';
  const words = PERIOD_WORDS[shown] || shown;
  const comparison = buildAlignedComparisonSeries(items, shown);
  const series = new Map(comparison.series.map((s) => [s.symbol, s]));
  const anyLoading = items.some((item) => item.loading);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const yearReturn = (item) => series.get(item.symbol)?.returnPct ?? null;
  const biggestDrop = (item) => series.get(item.symbol)?.maxDrawdownPct ?? null;
  const rows = [
    {
      label: 'Price',
      render: (item) =>
        item.price !== null && (
          <>
            {formatCurrency(item.price, item.currency)}{' '}
            <small className={styles.muted}>{item.currency}</small>
            {item.dayChangePct !== null && (
              <span className={`${styles.sub} ${item.dayChangePct < 0 ? styles.down : styles.up}`}>
                {formatPercent(item.dayChangePct, { signed: true, decimals: 2 })} today
              </span>
            )}
          </>
        ),
    },
    {
      label: `Return (${shown})`,
      best: anyLoading ? null : bestOf(items, yearReturn),
      bestLabel: 'Best',
      render: (item) =>
        yearReturn(item) !== null && (
          <span className={yearReturn(item) < 0 ? styles.down : styles.up}>
            {formatPercent(yearReturn(item), { signed: true, decimals: 2 })}
          </span>
        ),
    },
    {
      label: `Biggest drop (${shown})`,
      // The drop is negative: the smallest is the highest number.
      best: anyLoading ? null : bestOf(items, biggestDrop),
      bestLabel: 'Smallest',
      render: (item) =>
        biggestDrop(item) !== null && formatPercent(biggestDrop(item), { decimals: 2 }),
    },
    {
      label: 'Yearly fee (MER)',
      best: anyLoading ? null : bestOf(items, (item) => item.merPct, true),
      bestLabel: 'Lowest',
      render: (item) =>
        item.merPct !== null ? `${item.merPct.toFixed(2)}%` : item.assetType !== 'ETF' && 'No fee',
    },
    {
      label: 'Dividend yield',
      best: anyLoading ? null : bestOf(items, (item) => item.dividendYieldPct),
      bestLabel: 'Highest',
      render: (item) => item.dividendYieldPct !== null && `${item.dividendYieldPct.toFixed(2)}%`,
    },
    { label: 'Category', render: (item) => item.category },
  ];

  return createPortal(
    <div
      className={styles.backdrop}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={styles.sheet} role="dialog" aria-modal="true" aria-label="Compare">
        <div className={styles.header}>
          {onBack && (
            <button type="button" className={styles.close} onClick={onBack} aria-label="Back" title="Back">
              <ChevronLeft size={16} />
            </button>
          )}
          <h3 className={styles.title}>Compare</h3>
          {/* In the bar at the top, always in sight: it sets the figures, the chart and the details */}
          {periods.length > 1 && (
            <div
              className={`${analyse.rangeRow} ${styles.periodRow}`}
              role="group"
              aria-label="Comparison timeframe"
            >
              {periods.map((range) => (
                <button
                  key={range.value}
                  type="button"
                  aria-pressed={shown === range.value}
                  className={`${analyse.rangeBtn} ${shown === range.value ? analyse.rangeBtnActive : ''}`}
                  onClick={() => {
                    setPeriod(range.value);
                    setHover(null);
                  }}
                >
                  {range.label}
                </button>
              ))}
            </div>
          )}
          <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div
          ref={bodyRef}
          className={`${styles.body} ${dragging ? styles.bodyDragging : ''}`}
          style={{ '--split': `${split}%` }}
        >
          {/* As on the compare page: each pick's figure, the chart, then the periods */}
          <section
            className={`${styles.chartCard} ${phoneView === 'details' ? styles.phoneDetails : ''}`}
            aria-label="Performance comparison"
          >
            <ul
              className={`${analyse.tiles} ${styles.tiles}`}
              // As on the compare page: three fit across a phone; four look better as two rows of two
              style={{ '--phone-columns': [2, 4].includes(allItems.length) ? 2 : 3 }}
              aria-label="Securities being compared"
            >
              {allItems.map((item) => {
                const off = hidden.has(item.symbol);
                const line = off ? null : series.get(item.symbol);
                const point = line?.points[hover ?? line.points.length - 1];
                const locked = !off && !canHide;
                // Only with three or more picked: two are always both compared
                const toggles = allItems.length > 2;
                return (
                  <li
                    key={item.symbol}
                    className={`${analyse.tile} ${toggles ? styles.toggleTile : ''} ${off ? styles.tileOff : ''}`}
                    style={{ borderTopColor: colors[item.symbol] }}
                    {...(toggles && {
                      role: 'checkbox',
                      'aria-checked': !off,
                      'aria-disabled': locked || undefined,
                      'aria-label': `${item.displaySymbol}: ${off ? 'hidden' : 'shown'}`,
                      title: off
                        ? 'Show it again'
                        : locked
                          ? 'Two at least stay in the comparison'
                          : 'Hide it',
                      tabIndex: 0,
                      onClick: () => toggleShown(item.symbol),
                      onKeyDown: (event) => {
                        if (event.key !== ' ' && event.key !== 'Enter') return;
                        event.preventDefault();
                        toggleShown(item.symbol);
                      },
                    })}
                  >
                    <div className={analyse.tileTop}>
                      <InstrumentLogo
                        symbol={item.symbol}
                        assetType={item.assetType}
                        securityName={item.name}
                        size={24}
                      />
                      <span className={analyse.tileSymbol}>{item.displaySymbol}</span>
                      {toggles && !locked && (
                        <span className={styles.tileEye} aria-hidden="true">
                          {off ? <EyeOff size={14} /> : <Eye size={14} />}
                        </span>
                      )}
                      {/* Out of the picks altogether (the eye only hides it from the chart) */}
                      {onRemove && (
                        <button
                          type="button"
                          className={styles.tileRemove}
                          aria-label={`Remove ${item.displaySymbol} from compare`}
                          title="Remove from compare"
                          onClick={(event) => {
                            event.stopPropagation();
                            onRemove(item.symbol);
                          }}
                          onKeyDown={(event) => event.stopPropagation()}
                        >
                          <X size={14} />
                        </button>
                      )}
                    </div>
                    {off ? (
                      <span className={analyse.tileMeta}>Tap to show</span>
                    ) : point ? (
                      <>
                        <span
                          className={`${analyse.tileValue} ${
                            point.pctReturn >= 0 ? analyse.gainGreen : analyse.gainRed
                          } tabular-nums`}
                        >
                          {mode === 'growth'
                            ? formatCurrency(point.growth10k, item.currency, { decimals: 0 })
                            : formatPercent(point.pctReturn, { signed: true, decimals: 2 })}
                        </span>
                        <span className={`${analyse.tileMeta} tabular-nums`}>
                          {mode === 'growth'
                            ? formatPercent(point.pctReturn, { signed: true, decimals: 2 })
                            : `$10k → ${formatCurrency(point.growth10k, item.currency, {
                                decimals: 0,
                              })}`}
                        </span>
                      </>
                    ) : (
                      <span className={analyse.tileMeta}>
                        {item.loading ? 'Loading…' : 'No price history'}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
            {/* Phones show the chart or the details, one at a time, under the figures */}
            <div
              className={`${analyse.segmentGroup} ${styles.phoneSwitch}`}
              role="group"
              aria-label="Show"
            >
              {[
                ['chart', 'Chart'],
                ['details', 'Details'],
              ].map(([view, label]) => (
                <button
                  key={view}
                  type="button"
                  aria-pressed={phoneView === view}
                  className={`${analyse.segmentBtn} ${phoneView === view ? analyse.segmentBtnActive : ''}`}
                  onClick={() => setPhoneView(view)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className={analyse.chartHeader}>
              <p className={analyse.note}>
                {hover !== null && comparison.dates[hover]
                  ? stampOf(comparison.dates[hover], comparison.isIntraday)
                  : comparison.commonStartDate && comparison.commonEndDate
                    ? spanOf(
                        comparison.commonStartDate,
                        comparison.commonEndDate,
                        comparison.isIntraday,
                      )
                    : ''}
              </p>
              <div className={analyse.segmentGroup} role="group" aria-label="Comparison metric">
                {[
                  ['pct', '% Return'],
                  ['growth', '$10k Growth'],
                ].map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={mode === value}
                    className={`${analyse.segmentBtn} ${mode === value ? analyse.segmentBtnActive : ''}`}
                    onClick={() => setMode(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {comparison.series.length > 0 ? (
              <CompareChart
                comparison={comparison}
                colors={colors}
                mode={mode}
                longPeriod={!['1D', '1M', '3M', '6M', '1Y'].includes(shown)}
                intraday={Boolean(comparison.isIntraday)}
                hover={hover}
                onHover={setHover}
                description={`${mode === 'growth' ? '$10k grown' : 'Return'} over ${words}, each pick from the same start`}
              />
            ) : (
              <p className={styles.chartNote}>
                {anyLoading ? 'Loading prices…' : 'No price history to chart for these right now.'}
              </p>
            )}
          </section>
          <div className={styles.splitHandle} {...handleProps} />
          <section
            className={`${styles.detailsCard} ${phoneView === 'chart' ? styles.phoneHide : ''}`}
            aria-label="Details"
          >
            <h4 className={styles.chartTitle}>Details</h4>
            <div className={styles.tableScroll}>
              <table className={styles.table} style={{ '--cols': items.length }}>
                <thead>
                  <tr>
                    <th scope="col">
                      <span className="sr-only">Measure</span>
                    </th>
                    {items.map((item) => (
                      <th key={item.symbol} scope="col">
                        <span className={styles.who}>
                          <span
                            className={styles.dot}
                            style={{ background: colors[item.symbol] }}
                          />
                          <InstrumentLogo
                            symbol={item.symbol}
                            assetType={item.assetType}
                            securityName={item.name}
                            size={28}
                          />
                          <span className={styles.symbol}>{item.displaySymbol}</span>
                        </span>
                        {item.name && <span className={styles.name}>{item.name}</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.label}>
                      <th scope="row">{row.label}</th>
                      {items.map((item) => (
                        <td key={item.symbol} className="tabular-nums">
                          {item.loading ? (
                            <Skeleton width="64px" />
                          ) : (
                            row.render(item) || <span className={styles.muted}>—</span>
                          )}
                          {row.best === item.symbol && (
                            <span className={styles.bestTag}>{row.bestLabel}</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
        <div className={styles.footer}>
          <Link
            href={compareHref(symbols, [...hidden], { period: shown, mode })}
            className={styles.details}
          >
            See full comparison
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </div>,
    document.body,
  );
}
