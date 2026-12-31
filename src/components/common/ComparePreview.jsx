'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { ArrowRight, X } from 'lucide-react';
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
 * page (MAX reaches back to the day it starts).
 */
export function periodsFor(items) {
  const histories = items.map((item) => item.history).filter((h) => h.length >= 2);
  if (histories.length === 0) return [];
  const youngest = histories.reduce((a, b) => (String(a[0]?.date) > String(b[0]?.date) ? a : b));
  return getAvailableChartRanges(
    ANALYSE_RANGES.filter((r) => r.days !== 1),
    youngest,
    { hasIntraday: false },
  );
}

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

// Loaded once per visit: opening the summary again shows it at once.
const loaded = new Map();

function useInstruments(symbols, open) {
  const [, setVersion] = useState(0);
  const key = symbols.join(',');
  useEffect(() => {
    if (!open || !key) return undefined;
    let active = true;
    for (const symbol of key.split(',')) {
      if (loaded.has(symbol)) continue;
      loaded.set(symbol, null);
      fetch(`/api/instruments/${encodeURIComponent(symbol)}`)
        .then((res) => (res.ok ? res.json() : {}))
        .catch(() => ({}))
        .then((data) => {
          loaded.set(symbol, data || {});
          if (active) setVersion((v) => v + 1);
        });
    }
    return () => {
      active = false;
    };
  }, [key, open]);
  return symbols.map((symbol) => ({ symbol, data: loaded.get(symbol) }));
}

/**
 * The picked securities side by side, with their year on a chart, in a panel from the right
 * (from the bottom on a phone), and a way on to the full comparison on Plan → Securities.
 */
export function ComparePreview({ open, symbols, onClose }) {
  const entries = useInstruments(symbols, open);
  const items = entries.map(({ symbol, data }) => ({
    ...previewOf(symbol, data),
    loading: data === null || data === undefined,
  }));
  // In pick order, as the compare page colours them
  const colors = Object.fromEntries(items.map((item, i) => [item.symbol, SERIES_COLORS[i]]));
  const [period, setPeriod] = useState('1Y');
  const [mode, setMode] = useState('pct');
  const [phoneView, setPhoneView] = useState('chart');
  const [hover, setHover] = useState(null);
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
      best: bestOf(items, yearReturn),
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
      best: bestOf(items, biggestDrop),
      bestLabel: 'Smallest',
      render: (item) =>
        biggestDrop(item) !== null && formatPercent(biggestDrop(item), { decimals: 2 }),
    },
    {
      label: 'Yearly fee (MER)',
      best: bestOf(items, (item) => item.merPct, true),
      bestLabel: 'Lowest',
      render: (item) =>
        item.merPct !== null ? `${item.merPct.toFixed(2)}%` : item.assetType !== 'ETF' && 'No fee',
    },
    {
      label: 'Dividend yield',
      best: bestOf(items, (item) => item.dividendYieldPct),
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
          <h3 className={styles.title}>Compare</h3>
          <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className={styles.body}>
          {/* As on the compare page: each pick's figure, the chart, then the periods */}
          <section
            className={`${styles.chartCard} ${phoneView === 'details' ? styles.phoneDetails : ''}`}
            aria-label="Performance comparison"
          >
            <ul
              className={`${analyse.tiles} ${styles.tiles}`}
              // As on the compare page: three fit across a phone; four look better as two rows of two
              style={{ '--phone-columns': [2, 4].includes(items.length) ? 2 : 3 }}
              aria-label="Securities being compared"
            >
              {items.map((item) => {
                const line = series.get(item.symbol);
                const point = line?.points[hover ?? line.points.length - 1];
                return (
                  <li
                    key={item.symbol}
                    className={analyse.tile}
                    style={{ borderTopColor: colors[item.symbol] }}
                  >
                    <div className={analyse.tileTop}>
                      <InstrumentLogo
                        symbol={item.symbol}
                        assetType={item.assetType}
                        securityName={item.name}
                        size={24}
                      />
                      <span className={analyse.tileSymbol}>{item.displaySymbol}</span>
                    </div>
                    {point ? (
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
                  ? formatShortDate(comparison.dates[hover])
                  : comparison.commonStartDate && comparison.commonEndDate
                    ? `${formatShortDate(comparison.commonStartDate)} – ${formatShortDate(
                        comparison.commonEndDate,
                      )}`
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
                longPeriod={!['1M', '3M', '6M', '1Y'].includes(shown)}
                hover={hover}
                onHover={setHover}
                description={`${mode === 'growth' ? '$10k grown' : 'Return'} over ${words}, each pick from the same start`}
              />
            ) : (
              <p className={styles.chartNote}>
                {anyLoading ? 'Loading prices…' : 'No price history to chart for these right now.'}
              </p>
            )}
            {periods.length > 1 && (
              <div className={analyse.rangeRow} role="group" aria-label="Comparison timeframe">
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
          </section>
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
          <Link href={compareHref(symbols)} className={styles.details}>
            See full comparison
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </div>,
    document.body,
  );
}
