'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import { Card } from '@/components/common/Card';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { getAvailableChartRanges } from '@/lib/market/analyseMetrics';
import { createFlowBetween, dayOf, pointsWithin, recordedPoints } from '@/lib/portfolio/valuePoints';
import { formatCurrency, formatShortDate, formatSignedCurrency, HIDDEN_AMOUNT } from '@/utils/format';
import { PeriodMovesModal } from './PeriodMovesModal';
import styles from './PortfolioValueChart.module.css';

const DAY_MS = 24 * 60 * 60 * 1000;
// The window that splits "Market and dividends" by holding is titled by the period.
const RANGE_LABELS = {
  '1W': 'last week',
  '1M': 'last month',
  '3M': 'last 3 months',
  '6M': 'last 6 months',
  '1Y': 'last year',
  ALL: 'all time',
};
const RANGES = [
  { value: '1W', days: 7 },
  { value: '1M', days: 30 },
  { value: '3M', days: 90 },
  { value: '6M', days: 180 },
  { value: '1Y', days: 365 },
  { value: 'ALL', days: null },
];
// Comparing against an index over a few days says nothing useful.
const MIN_BENCHMARK_DAYS = 90;
const BENCHMARKS = [
  { value: 'NONE', label: 'No benchmark' },
  { value: 'VOO', label: 'VOO (S&P 500)' },
  { value: 'XEQT.TO', label: 'XEQT.TO' },
  { value: 'QQQM', label: 'QQQM (Nasdaq)' },
];

/** The same starting amount and deposits, put into the benchmark instead. */
function benchmarkValues(points, history, flowBetween) {
  const closeOn = (date) => {
    let close = null;
    for (const h of history) {
      if (dayOf(h.date) > date) break;
      close = Number(h.close);
    }
    return close > 0 ? close : null;
  };
  const startClose = closeOn(points[0].date);
  if (!startClose) return null;
  let units = points[0].value / startClose;
  const values = [points[0].value];
  for (let i = 1; i < points.length; i += 1) {
    const close = closeOn(points[i].date);
    const flow = flowBetween(points[i - 1], points[i]);
    if (!close || flow === null) return null;
    units += flow / close;
    values.push(units * close);
  }
  return values;
}

export function PortfolioValueChart({
  snapshots = [],
  transactions = [],
  // Today's holdings, to split "Market and dividends" by holding.
  holdings = [],
  fxRate = null,
  currency = 'CAD',
  isSample = false,
  // The period shown first, when there is enough history for it.
  defaultRange = null,
}) {
  const { hideBalances } = usePreferences();
  const gradientId = useId();
  const [range, setRange] = useState(defaultRange);
  const [benchmark, setBenchmark] = useState('NONE');
  const [histories, setHistories] = useState({});
  const [hoverIndex, setHoverIndex] = useState(null);
  const [movesOpen, setMovesOpen] = useState(false);

  useEffect(() => {
    if (benchmark === 'NONE' || histories[benchmark]) return undefined;
    let active = true;
    const save = (history) => {
      if (active) setHistories((prev) => ({ ...prev, [benchmark]: history }));
    };
    fetch(`/api/instruments/${encodeURIComponent(benchmark)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => save(Array.isArray(data?.history) ? data.history : []))
      .catch(() => save([]));
    return () => {
      active = false;
    };
  }, [benchmark, histories]);

  const recorded = useMemo(() => recordedPoints(snapshots, currency), [snapshots, currency]);
  const ranges = getAvailableChartRanges(RANGES, recorded, { hasIntraday: false });
  const activeRange = ranges.find((r) => r.value === range) || ranges[ranges.length - 1];
  const last = recorded[recorded.length - 1];
  const points = pointsWithin(recorded, activeRange?.days);

  const recordedSince = recorded.length > 0 ? formatShortDate(recorded[0].date) : null;
  const firstRecorded = recorded.find((p) => !p.isEstimate);
  let subtitle;
  if (recorded[0]?.isRebuilt) {
    subtitle = `Since ${recordedSince}, from your brokerage records`;
  } else if (recorded[0]?.isEstimate) {
    subtitle = firstRecorded
      ? `SnapTrade estimates until ${formatShortDate(firstRecorded.date)}, recorded daily since`
      : 'SnapTrade estimates';
  } else if (recordedSince) {
    subtitle = `${isSample ? 'Sample values' : 'Recorded'} since ${recordedSince}`;
  }

  if (points.length < 2) {
    return (
      <Card title="Portfolio value" subtitle={subtitle}>
        <p className={styles.empty}>
          The chart appears once your portfolio value has been recorded on two days.
        </p>
      </Card>
    );
  }

  const first = points[0];
  const span = last.time - first.time;
  const flowBetween = createFlowBetween({
    points,
    transactions,
    currency,
    usdToCadRate: fxRate?.rate || null,
  });

  const change = last.value - first.value;
  const deposits = transactions.length > 0 ? flowBetween(first, last) : null;
  const marketGain = deposits === null ? null : change - deposits;
  const signed = (value) => (hideBalances ? HIDDEN_AMOUNT : formatSignedCurrency(value, currency));
  const toneOf = (value) => (value >= 0 ? styles.positive : styles.negative);

  const canCompare = span >= MIN_BENCHMARK_DAYS * DAY_MS;
  const history = canCompare && benchmark !== 'NONE' ? histories[benchmark] : null;
  const compared = history?.length > 0 ? benchmarkValues(points, history, flowBetween) : null;

  const all = compared ? [...points.map((p) => p.value), ...compared] : points.map((p) => p.value);
  const min = Math.min(...all);
  const max = Math.max(...all);
  const spread = max - min || max * 0.1;
  const xOf = (p) => ((p.time - first.time) / span) * 100;
  const yOf = (value) => 92 - ((value - min) / spread) * 84;
  const pathOf = (values) =>
    values
      .map((v, i) => `${i === 0 ? 'M' : 'L'}${xOf(points[i]).toFixed(2)},${yOf(v).toFixed(2)}`)
      .join(' ');
  const line = pathOf(points.map((p) => p.value));

  const activeIndex = Math.min(hoverIndex ?? points.length - 1, points.length - 1);
  const active = points[activeIndex];
  const pickNearest = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0) return;
    const x = ((event.clientX - rect.left) / rect.width) * 100;
    let nearest = 0;
    points.forEach((p, i) => {
      if (Math.abs(xOf(p) - x) < Math.abs(xOf(points[nearest]) - x)) nearest = i;
    });
    setHoverIndex(nearest);
  };

  const controls = (ranges.length > 1 || canCompare) && (
    <div className={styles.controls}>
      {canCompare && (
        <FilterPillDropdown
          prefix="vs:"
          ariaLabel="Compare with benchmark"
          value={benchmark}
          isActive={benchmark !== 'NONE'}
          options={BENCHMARKS}
          onChange={setBenchmark}
        />
      )}
      {ranges.length > 1 && (
        <div className={styles.ranges} role="group" aria-label="Chart range">
          {ranges.map((r) => (
            <button
              key={r.value}
              type="button"
              className={r.value === activeRange.value ? styles.rangeActive : ''}
              aria-pressed={r.value === activeRange.value}
              onClick={() => {
                setRange(r.value);
                setHoverIndex(null);
              }}
            >
              {r.value}
            </button>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <Card title="Portfolio value" subtitle={subtitle} actions={controls || undefined}>
      <dl className={`${styles.stats} tabular-nums`}>
        <div>
          <dt>Change since {formatShortDate(first.date)}</dt>
          <dd className={styles.total}>{signed(change)}</dd>
        </div>
        {deposits !== null && (
          <>
            <div>
              <dt>Net deposits</dt>
              <dd>{signed(deposits)}</dd>
            </div>
            <div>
              <dt>Market and dividends</dt>
              <dd className={toneOf(marketGain)}>
                {holdings.length > 0 && !isSample && !hideBalances ? (
                  <button
                    type="button"
                    className={styles.movesBtn}
                    aria-label={`${signed(marketGain)}, see what moved it`}
                    title="See what moved it"
                    onClick={() => setMovesOpen(true)}
                  >
                    {signed(marketGain)}
                  </button>
                ) : (
                  signed(marketGain)
                )}
              </dd>
            </div>
          </>
        )}
      </dl>

      <div
        className={`${styles.chart} ${marketGain < 0 ? styles.chartLoss : ''}`}
        onPointerMove={pickNearest}
        onPointerDown={pickNearest}
        onPointerLeave={() => setHoverIndex(null)}
        onPointerCancel={() => setHoverIndex(null)}
      >
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          role="img"
          aria-label={`Portfolio value from ${formatShortDate(first.date)} to ${formatShortDate(last.date)}`}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--chart-fill-start)" />
              <stop offset="100%" stopColor="var(--chart-fill-end)" />
            </linearGradient>
          </defs>
          <path d={`${line} L100,100 L0,100 Z`} fill={`url(#${gradientId})`} />
          {compared && <path d={pathOf(compared)} className={styles.benchmarkLine} />}
          <path d={line} className={styles.line} />
        </svg>
        <span
          className={styles.marker}
          style={{ left: `${xOf(active)}%`, top: `${yOf(active.value)}%` }}
          aria-hidden="true"
        />
        {hoverIndex !== null && (
          <div
            className={`${styles.tooltip} ${xOf(active) > 50 ? styles.tooltipLeft : ''} tabular-nums`}
          >
            <span>{formatShortDate(active.date)}</span>
            <strong>{hideBalances ? HIDDEN_AMOUNT : formatCurrency(active.value, currency)}</strong>
            {compared && (
              <span>
                In {benchmark}:{' '}
                {hideBalances ? HIDDEN_AMOUNT : formatCurrency(compared[activeIndex], currency)}
              </span>
            )}
          </div>
        )}
      </div>
      <div className={styles.axis}>
        <span>{formatShortDate(first.date)}</span>
        <span>{formatShortDate(last.date)}</span>
      </div>
      {compared && (
        <p className={styles.note}>
          Dashed line: the same starting value and deposits invested in {benchmark}.
        </p>
      )}
      {history?.length === 0 && (
        <p className={styles.note}>No price history available for {benchmark}.</p>
      )}
      {movesOpen && (
        <PeriodMovesModal
          start={first.date}
          end={last.date}
          rangeLabel={RANGE_LABELS[activeRange?.value] || 'this period'}
          marketGain={marketGain}
          holdings={holdings}
          transactions={transactions}
          currency={currency}
          usdToCad={fxRate?.rate || null}
          onClose={() => setMovesOpen(false)}
        />
      )}
    </Card>
  );
}
