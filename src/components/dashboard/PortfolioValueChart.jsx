'use client';

import { statementGrowthOf } from '@/lib/portfolio/planAccounts';
import { Fragment, useEffect, useId, useMemo, useState } from 'react';
import { Card } from '@/components/common/Card';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { getAvailableChartRanges } from '@/lib/market/analyseMetrics';
import { useCompactViewport } from '@/lib/hooks/useCompactViewport';
import {
  createFlowBetween,
  dayOf,
  handAddedBrokerages,
  pointsWithin,
  recordedPoints,
} from '@/lib/portfolio/valuePoints';
import { formatCurrency, formatPercent, formatShortDate, formatSignedCurrency, HIDDEN_AMOUNT } from '@/utils/format';
import { PeriodMovesModal, useHistories } from './PeriodMovesModal';
import { periodMoves, symbolsToLoad } from '@/lib/portfolio/periodMoves';
import { SESSION_CLOSE, SESSION_OPEN, intradayValuePoints, isSessionOver, timeLabel } from '@/lib/portfolio/intradayValue';
import styles from './PortfolioValueChart.module.css';

const DAY_MS = 24 * 60 * 60 * 1000;
// The window that splits "Market and dividends" by holding is titled by the period.
const RANGE_LABELS = {
  '1D': 'today',
  '1W': 'last week',
  '1M': 'last month',
  '3M': 'last 3 months',
  '6M': 'last 6 months',
  '1Y': 'last year',
  '5Y': 'last 5 years',
  '10Y': 'last 10 years',
  ALL: 'all time',
};
const RANGES = [
  // The last market day, 9:30 AM to 4 PM Toronto time, from 5-minute prices
  { value: '1D', days: 1 },
  { value: '1W', days: 7 },
  { value: '1M', days: 30 },
  { value: '3M', days: 90 },
  { value: '6M', days: 180 },
  { value: '1Y', days: 365 },
  { value: '5Y', days: 1825 },
  { value: '10Y', days: 3650 },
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
  // Live prices (symbol → quote), for a last 1D point at the time now; null without live prices
  liveQuotes = null,
  // The period shown first, when there is enough history for it.
  defaultRange = null,
  // Which figures show under the change, and in what order: net deposits, market and dividends,
  // gain after deposits
  figures = ['deposits', 'market', 'gain'],
}) {
  const { hideBalances } = usePreferences();
  const gradientId = useId();
  const [range, setRange] = useState(defaultRange);
  // On a phone the range buttons sit under the chart, closer to the thumb
  const phone = useCompactViewport(640);
  const [benchmark, setBenchmark] = useState('NONE');
  const [histories, setHistories] = useState({});
  const [hoverIndex, setHoverIndex] = useState(null);
  const [movesOpen, setMovesOpen] = useState(false);
  // Deposits marked here as moves between the user's own accounts (or unmarked), before the page reloads
  const [transferMarks, setTransferMarks] = useState({});
  const [markError, setMarkError] = useState('');
  const shownTransactions = useMemo(
    () =>
      Object.keys(transferMarks).length === 0
        ? transactions
        : transactions.map((tx) => (tx.id in transferMarks ? { ...tx, isTransferExcluded: transferMarks[tx.id] } : tx)),
    [transactions, transferMarks]
  );
  const markTransfer = async (tx, excluded) => {
    setMarkError('');
    setTransferMarks((prev) => ({ ...prev, [tx.id]: excluded }));
    if (isSample) return;
    try {
      const res = await fetch('/api/transactions/transfer', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transactionId: tx.id, isTransferExcluded: excluded }),
      });
      if (!res.ok) throw new Error();
    } catch {
      setTransferMarks((prev) => {
        const next = { ...prev };
        delete next[tx.id];
        return next;
      });
      setMarkError('Could not save. Try again.');
    }
  };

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

  // Market and dividends: what the holdings gained or lost from their prices, plus dividends,
  // so deposits, withdrawals and moves between accounts don't move it
  const usesHoldings = holdings.length > 0 && !isSample;
  const holdingSymbols = useMemo(
    () => (usesHoldings ? symbolsToLoad(holdings).map((item) => item.symbol) : []),
    [usesHoldings, holdings]
  );
  const { histories: priceHistories, intraday: priceIntraday, ready: pricesReady } = useHistories(holdingSymbols);
  const usdToCad = fxRate?.rate || null;
  const intradayData = useMemo(
    () =>
      usesHoldings && pricesReady
        ? intradayValuePoints({
            holdings,
            intraday: priceIntraday,
            currency,
            usdToCad,
            liveQuotes,
            now: liveQuotes ? new Date() : null,
          })
        : null,
    [usesHoldings, pricesReady, holdings, priceIntraday, currency, usdToCad, liveQuotes]
  );

  const recorded = useMemo(() => recordedPoints(snapshots, currency), [snapshots, currency]);
  const dailyRanges = getAvailableChartRanges(
    RANGES.filter((r) => r.value !== '1D'),
    recorded,
    { hasIntraday: false }
  );
  const ranges = intradayData ? [RANGES[0], ...dailyRanges] : dailyRanges;
  const activeRange = ranges.find((r) => r.value === range) || ranges[ranges.length - 1];
  const is1D = activeRange?.value === '1D';
  const points = is1D
    ? intradayData.points.map((p) => ({
        time: p.minutes * 60 * 1000,
        value: p.value,
        date: intradayData.day,
        label: p.live ? `${timeLabel(p.minutes)}, now` : timeLabel(p.minutes),
      }))
    : pointsWithin(recorded, activeRange?.days);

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
  if (is1D) {
    // A finished day ends at its last price (1 PM on an early close); one under way, at 4 PM
    const endsAt = isSessionOver(intradayData.day)
      ? intradayData.points[intradayData.points.length - 1].minutes
      : SESSION_CLOSE;
    subtitle = `${formatShortDate(intradayData.day)}, ${timeLabel(SESSION_OPEN)} to ${timeLabel(endsAt)} Toronto time, from live prices`;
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
  const lastPoint = points[points.length - 1];
  // 1D during the market day spans to 4 PM, so the line fills in as the day goes; a finished day
  // (an early close included) spans what was traded
  const dayInProgress = is1D && !isSessionOver(intradayData.day);
  const span = dayInProgress ? (SESSION_CLOSE - SESSION_OPEN) * 60 * 1000 : lastPoint.time - first.time;
  const flowBetween = createFlowBetween({
    points,
    transactions: shownTransactions,
    currency,
    usdToCadRate: fxRate?.rate || null,
    // A group plan added by hand: its value is money put in, not a gain
    handAdded: handAddedBrokerages(holdings),
    handAddedGrowth: statementGrowthOf(holdings),
  });

  // ALL from the first brokerage record: that day's value is the first deposit (nothing was there
  // before), so it starts from $0 and the first deposit counts in net deposits
  const fromFirstDeposit =
    !is1D &&
    activeRange?.days == null &&
    first === recorded[0] &&
    first.isRebuilt &&
    Number.isFinite(first.netDeposits) &&
    first.netDeposits > 0;
  const change = lastPoint.value - (fromFirstDeposit ? 0 : first.value);
  // In a day, only the prices move the value: no deposits to take out
  const laterDeposits = !is1D && transactions.length > 0 ? flowBetween(first, lastPoint) : null;
  const deposits =
    laterDeposits === null ? null : laterDeposits + (fromFirstDeposit ? first.netDeposits : 0);
  const flowGain = deposits === null ? null : change - deposits;
  const moves =
    usesHoldings && pricesReady && !is1D
      ? periodMoves({
          holdings,
          transactions: shownTransactions,
          histories: priceHistories,
          start: first.date,
          end: lastPoint.date,
          currency,
          usdToCad: fxRate?.rate || null,
        })
      : null;
  const holdingsGain =
    moves && (moves.rows.length > 0 || moves.dividends > 0)
      ? moves.rows.reduce((sum, row) => sum + row.gain, 0) + moves.dividends
      : null;
  // Prices still loading: shown as such. No prices at all: the change less deposits
  const pricesLoading = usesHoldings && !pricesReady;
  const marketGain = is1D ? change : holdingsGain ?? (pricesLoading ? null : flowGain);
  const shownMoves = is1D ? intradayData.moves : moves;
  // As a percentage of the money invested: the starting value, and each deposit for the share of
  // the period it was in (a deposit near the end hardly counts). 1D: of yesterday's closing value.
  let invested = first.value;
  if (!is1D && deposits !== null) {
    for (let i = 1; i < points.length; i += 1) {
      const flow = flowBetween(points[i - 1], points[i]);
      if (flow === null) continue;
      invested += flow * ((lastPoint.time - points[i].time) / (lastPoint.time - first.time || 1));
    }
  }
  const pctOf = (value) =>
    value === null || !(invested > 0) || hideBalances ? '' : ` (${formatPercent((value / invested) * 100, { signed: true })})`;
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

  // The figures under the change, in the order chosen in Customize dashboard
  const figureTiles = {
    deposits: deposits !== null && (
          <div>
            <dt>Net deposits</dt>
            <dd>{signed(deposits)}</dd>
          </div>
        ),
    market: !is1D && (pricesLoading || marketGain !== null) && (
          <div>
            <dt title="What your holdings gained or lost from their prices, plus dividends. Deposits, withdrawals and moves between accounts don't count.">
              Market and dividends
            </dt>
            <dd className={marketGain === null ? undefined : toneOf(marketGain)}>
              {marketGain === null ? (
                <span className={styles.loadingValue} aria-label="Looking up prices">
                  …
                </span>
              ) : holdings.length > 0 && !isSample && !hideBalances ? (
                <button
                  type="button"
                  className={styles.movesBtn}
                  aria-label={`${signed(marketGain)}${pctOf(marketGain)}, see what moved it`}
                  title="See what moved it"
                  onClick={() => setMovesOpen(true)}
                >
                  {signed(marketGain)}
                  <span className={styles.pct}>{pctOf(marketGain)}</span>
                </button>
              ) : (
                <>
                  {signed(marketGain)}
                  <span className={styles.pct}>{pctOf(marketGain)}</span>
                </>
              )}
            </dd>
          </div>
        ),
    gain: !is1D && flowGain !== null && (!figures.includes('market') || holdingsGain !== null) && (
          <div>
            <dt title="The change in value less net deposits: everything the money earned, holdings sold and fees included.">
              Gain after deposits
            </dt>
            <dd className={toneOf(flowGain)}>
              {signed(flowGain)}
              <span className={styles.pct}>{pctOf(flowGain)}</span>
            </dd>
          </div>
        ),
  };

  return (
    <Card title="Portfolio value" subtitle={subtitle} actions={(!phone && controls) || undefined}>
      <dl className={`${styles.stats} tabular-nums`}>
        <div>
          <dt>
            {is1D
              ? "Change since yesterday's close"
              : fromFirstDeposit
                ? `Change since your first deposit (${formatShortDate(first.date)})`
                : `Change since ${formatShortDate(first.date)}`}
          </dt>
          <dd className={`${styles.total} ${is1D ? toneOf(change) : ''}`}>
            {is1D && !hideBalances ? (
              <button
                type="button"
                className={styles.movesBtn}
                aria-label={`${signed(change)}${pctOf(change)}, see what moved it`}
                title="See what moved it"
                onClick={() => setMovesOpen(true)}
              >
                {signed(change)}
                <span className={styles.pct}>{pctOf(change)}</span>
              </button>
            ) : (
              signed(change)
            )}
          </dd>
        </div>
        {figures.map((key) => (
          <Fragment key={key}>{figureTiles[key]}</Fragment>
        ))}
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
          aria-label={
            is1D
              ? `Portfolio value on ${formatShortDate(first.date)}, ${first.label} to ${lastPoint.label}`
              : `Portfolio value from ${formatShortDate(first.date)} to ${formatShortDate(lastPoint.date)}`
          }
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
            <span>{active.label || formatShortDate(active.date)}</span>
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
        <span>{is1D ? timeLabel(SESSION_OPEN) : formatShortDate(first.date)}</span>
        <span>
          {dayInProgress ? timeLabel(SESSION_CLOSE) : is1D ? lastPoint.label : formatShortDate(lastPoint.date)}
        </span>
      </div>
      {phone && controls && <div className={styles.controlsBelow}>{controls}</div>}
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
          end={lastPoint.date}
          rangeLabel={is1D && !dayInProgress ? 'last market day' : RANGE_LABELS[activeRange?.value] || 'this period'}
          marketGain={marketGain}
          holdings={holdings}
          transactions={shownTransactions}
          moves={shownMoves}
          onMarkTransfer={markTransfer}
          markError={markError}
          currency={currency}
          usdToCad={fxRate?.rate || null}
          onClose={() => setMovesOpen(false)}
        />
      )}
    </Card>
  );
}
