'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Plus, SlidersHorizontal, X } from 'lucide-react';
import { PlanSheet } from '@/components/calculator/PlanSheet';
import { getInstrumentCatalogProfile } from '@/lib/market/etfCatalog';
import { SERIES_COLORS } from '@/lib/market/analyseMetrics';
import {
  commonMonths,
  growth,
  MAX_MIX_ROWS,
  MAX_MIXES,
  MIX_ACCOUNTS,
  MIX_RUNS,
  mixMonthlyReturns,
  mixStats,
  dividendsByYear,
  mixWeights,
  monthlyReturns,
  pastDividends,
  previousMonth,
  simulateMixes,
  trailingYield,
  weighted,
  withholdingFor,
} from '@/lib/market/portfolioMix';
import { PillSwitch } from '@/components/common/PillSwitch';
import { formatCurrency, formatEstimate } from '@/utils/format';
import styles from './PortfolioMixCompare.module.css';

const MIX_NAMES = ['Mix A', 'Mix B', 'Mix C'];
const YEAR_CHOICES = [1, 3, 5, 10, 15, 20, 30];
const DEFAULT_MIXES = [
  [
    { symbol: 'VFV', weight: '50' },
    { symbol: 'XEQT', weight: '30' },
    { symbol: 'AAPL', weight: '20' },
  ],
  [
    { symbol: 'VFV', weight: '80' },
    { symbol: 'QQQM', weight: '20' },
  ],
];
// Fewer months than this give a range that leans on a few years of one market
const FEW_MONTHS = 60;
const PAD = { top: 12, right: 12, bottom: 28, left: 64 };

/** The symbol the prices are asked for: the catalog's (VFV is VFV.TO), else as typed. */
const lookupSymbol = (typed) => {
  const upper = String(typed || '')
    .trim()
    .toUpperCase();
  if (!upper) return '';
  return getInstrumentCatalogProfile(upper)?.symbol || upper;
};
const pct = (v, decimals = 1, signed = false) =>
  v === null || v === undefined || !Number.isFinite(v)
    ? '—'
    : `${signed && v > 0 ? '+' : ''}${(v * 100).toFixed(decimals)}%`;
const money = (v) => formatCurrency(v, 'CAD', { decimals: 0 });
// Rounded to read at a glance in the result cards: $53.5K, $1.1M
const short = (v) => formatEstimate(v, 'CAD');
const monthLabel = (month) =>
  new Intl.DateTimeFormat('en-CA', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T00:00:00Z`));
const span = (months) => {
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y ? `${y} year${y > 1 ? 's' : ''}` : '', m ? `${m} month${m > 1 ? 's' : ''}` : '']
    .filter(Boolean)
    .join(' ');
};

/**
 * Round gridlines from the one at or below `min` to the one at or above `max`, so every value
 * falls between the first and the last.
 */
export function niceTicks(min, max, count = 4) {
  const range = max - min || Math.abs(max) || 1;
  const raw = range / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) || 10 * power;
  const first = Math.floor(min / step + 1e-9) * step;
  const last = Math.ceil(max / step - 1e-9) * step;
  const ticks = [];
  for (let v = first; v <= last + step * 1e-6; v += step) ticks.push(Math.round(v / step) * step);
  return ticks;
}

// The mixes and amounts last entered, kept in this browser
export const MIX_STORAGE_KEY = 'uw_analyse_mixes_v1';
const text = (v, max = 16) => String(v ?? '').slice(0, max);

/** The saved mixes, checked field by field; null when there are none or they don't read. */
export function readSavedMixes() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = JSON.parse(window.localStorage.getItem(MIX_STORAGE_KEY) || 'null');
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.mixes)) return null;
    const mixes = raw.mixes
      .slice(0, MAX_MIXES)
      .filter((rows) => Array.isArray(rows) && rows.length > 0)
      .map((rows) =>
        rows
          .slice(0, MAX_MIX_ROWS)
          .map((r) => ({ symbol: text(r?.symbol).toUpperCase(), weight: text(r?.weight, 8) })),
      );
    if (mixes.length < 2) return null;
    return {
      mixes,
      years: YEAR_CHOICES.includes(raw.years) ? raw.years : 10,
      start: text(raw.start),
      monthly: text(raw.monthly),
      account: MIX_ACCOUNTS.some((a) => a.value === raw.account) ? raw.account : 'TFSA',
    };
  } catch {
    return null;
  }
}

/** An amount typed in, shown with thousands separators. */
const withCommas = (typed) => {
  const [whole, cents] = String(typed || '').split('.');
  const shown = whole ? Number(whole).toLocaleString('en-CA') : '';
  return cents === undefined ? shown : `${shown || '0'}.${cents.slice(0, 2)}`;
};
const amountTyped = (text) => text.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1');

/** A mix in one line: 50% VFV · 30% XEQT · 20% AAPL */
const mixLine = (rows) =>
  rows
    .filter((r) => String(r.symbol || '').trim() && Number(r.weight) > 0)
    .map((r) => `${+Number(r.weight).toFixed(2)}% ${r.symbol.trim().toUpperCase()}`)
    .join(' · ');

/** A mix's rows as one string: the same securities and weights give the same key. */
const mixKey = (rows) =>
  rows
    .map((r) => `${lookupSymbol(r.symbol)}:${Number(r.weight) || 0}`)
    .filter((key) => !key.startsWith(':'))
    .sort()
    .join(',');

/** Whole percents that add up to 100, from the holdings' market values (largest remainder). */
export function weightsFromHoldings(options = []) {
  const top = options.filter((o) => o.marketValueDisplay > 0).slice(0, MAX_MIX_ROWS);
  const total = top.reduce((sum, o) => sum + o.marketValueDisplay, 0);
  if (!total) return [];
  const raw = top.map((o) => (o.marketValueDisplay / total) * 100);
  const floors = raw.map(Math.floor);
  let left = 100 - floors.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => [v - floors[i], i]).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (left <= 0) break;
    floors[i] += 1;
    left -= 1;
  }
  return top
    .map((o, i) => ({ symbol: o.bare || o.symbol, weight: String(floors[i]) }))
    .filter((r) => Number(r.weight) > 0);
}

function PastChart({ months, lines }) {
  const [hover, setHover] = useState(null);
  // Drawn at its real width, so the axis text stays readable on a phone
  const wrapRef = useRef(null);
  const [W, setWidth] = useState(720);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(300, Math.round(entry.contentRect.width))),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const H = W < 500 ? 220 : 260;
  const all = lines.flatMap((l) => l.values);
  const min = Math.min(...all);
  const max = Math.max(...all);
  const ticks = niceTicks(Math.max(0, min), max);
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const n = months.length;
  const x = (i) => PAD.left + (n > 1 ? (i / (n - 1)) * plotW : 0);
  const y = (v) => PAD.top + plotH - ((v - lo) / (hi - lo || 1)) * plotH;
  const yearTicks = [];
  const every = Math.max(1, Math.ceil(n / 12 / Math.max(2, Math.floor(plotW / 56))));
  months.forEach((m, i) => {
    if (m.endsWith('-01') && Number(m.slice(0, 4)) % every === 0)
      yearTicks.push({ i, label: m.slice(0, 4) });
  });
  const shown = hover ?? n - 1;
  return (
    <div ref={wrapRef}>
      <ul className={styles.legend} aria-label="Value on the date shown">
        <li className={styles.legendDate}>{monthLabel(months[shown])}</li>
        {lines.map((l) => (
          <li key={l.name}>
            <span className={styles.swatch} style={{ background: l.color }} aria-hidden="true" />
            {l.name} <strong className="tabular-nums">{money(l.values[shown])}</strong>
          </li>
        ))}
      </ul>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={styles.chartSvg}
        role="img"
        aria-label="What each mix would have grown to"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width <= 0) return;
          const relX = ((e.clientX - rect.left) / rect.width) * W;
          const ratio = Math.max(0, Math.min(1, (relX - PAD.left) / plotW));
          setHover(Math.round(ratio * (n - 1)));
        }}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(t)}
              y2={y(t)}
              stroke="var(--border-subtle)"
              strokeDasharray="4 4"
              strokeWidth="1"
            />
            <text
              x={PAD.left - 8}
              y={y(t) + 4}
              textAnchor="end"
              fill="var(--text-muted)"
              fontSize="11"
            >
              {formatCurrency(t, 'CAD', { compact: true, decimals: 0 })}
            </text>
          </g>
        ))}
        {yearTicks.map((t) => (
          <text
            key={t.i}
            x={x(t.i)}
            y={H - 8}
            textAnchor="middle"
            fill="var(--text-muted)"
            fontSize="11"
          >
            {t.label}
          </text>
        ))}
        {lines.map((l) => (
          <path
            key={l.name}
            d={l.values
              .map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`)
              .join('')}
            fill="none"
            stroke={l.color}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
        {hover !== null && (
          <>
            <line
              x1={x(hover)}
              x2={x(hover)}
              y1={PAD.top}
              y2={H - PAD.bottom}
              stroke="var(--border-strong)"
              strokeDasharray="3 3"
            />
            {lines.map((l) => (
              <circle
                key={l.name}
                cx={x(hover)}
                cy={y(l.values[hover])}
                r="5"
                fill={l.color}
                stroke="var(--bg-canvas)"
                strokeWidth="2"
              />
            ))}
          </>
        )}
      </svg>
    </div>
  );
}

function OutcomeRanges({ outcome, names, colors }) {
  const lo = Math.min(outcome.deposited, ...outcome.mixes.map((m) => m.low));
  const hi = Math.max(...outcome.mixes.map((m) => m.high));
  const at = (v) => `${(((v - lo) / (hi - lo || 1)) * 100).toFixed(2)}%`;
  return (
    <div
      className={styles.ranges}
      role="img"
      aria-label={`Range of amounts after ${outcome.years} years`}
    >
      {outcome.mixes.map((m, k) => (
        <div key={names[k]} className={styles.rangeRow}>
          <span className={styles.rangeName}>
            <span className={styles.swatch} style={{ background: colors[k] }} aria-hidden="true" />
            {names[k]}
          </span>
          <div
            className={styles.rangeTrack}
            title={`Bad case ${money(m.low)}, typical ${money(m.typical)}, good case ${money(m.high)}`}
          >
            <span
              className={styles.deposited}
              style={{ left: at(outcome.deposited) }}
              aria-hidden="true"
            />
            <span
              className={styles.rangeBar}
              style={{
                left: at(m.low),
                width: `calc(${at(m.high)} - ${at(m.low)})`,
                background: colors[k],
              }}
            />
            <span
              className={styles.rangeDot}
              style={{ left: at(m.typical), borderColor: colors[k] }}
            />
          </div>
          <dl className={`${styles.rangeValues} tabular-nums`}>
            <div>
              <dt>Bad case</dt>
              <dd>{money(m.low)}</dd>
            </div>
            <div>
              <dt>Typical</dt>
              <dd>
                <strong>{money(m.typical)}</strong>
              </dd>
            </div>
            <div>
              <dt>Good case</dt>
              <dd>{money(m.high)}</dd>
            </div>
          </dl>
        </div>
      ))}
      <p className={styles.note}>
        What the money could grow to. Bad case: only 1 in 10 replays ended lower. Typical: half
        ended higher and half lower (the dot). Good case: only 1 in 10 ended higher. The bar runs
        from the bad case to the good case; the grey line is the {money(outcome.deposited)} put in.
      </p>
    </div>
  );
}

/** The years shown in the year-by-year dividends: each of the first 5, then every 5th, and the last. */
export const shownYears = (years) =>
  Array.from({ length: years }, (_, i) => i + 1).filter(
    (y) => y <= 5 || y % 5 === 0 || y === years,
  );

/** The dividends a year the start amount pays at today's yield. */
const nowDividends = (r, k) => r.startAmount * r.yields[k].value;
/** The dividends in the last year ahead, as the year-by-year table has them. */
const futureDividends = (r, k) =>
  r.dividendYears[k].years[r.dividendYears[k].years.length - 1].paid;
const withUnknown = (text, { missing }) => `${text}${missing > 0 ? ' (part unknown)' : ''}`;
/** The side-by-side table, in groups: [label, cell(result, k), indented] */
const TABLE_GROUPS = (years) => [
  {
    title: 'Returns',
    rows: [
      ['Yearly return, past', (r, k) => pct(r.stats[k].annualReturn, 1, true)],
      ['from the price', (r, k) => pct(r.stats[k].priceAnnualReturn, 1, true), true],
      ['from dividends', (r, k) => pct(r.stats[k].dividendAnnualReturn, 1, true), true],
      ['Expense ratio', (r, k) => withUnknown(pct(r.mers[k].value, 3), r.mers[k])],
    ],
  },
  {
    title: 'Dividends',
    rows: [
      [
        'Yield now, after tax withheld',
        (r, k) => withUnknown(pct(r.yields[k].value, 2), r.yields[k]),
      ],
      [
        'A year now, on the start amount',
        (r, k) => withUnknown(money(nowDividends(r, k)), r.yields[k]),
      ],
      ['Past run: earned in its last 12 months', (r, k) => money(r.dividends[k].lastYear)],
      ['a month', (r, k) => money(r.dividends[k].lastYear / 12), true],
      ['Past run: earned in all', (r, k) => money(r.dividends[k].total)],
      [
        `In year ${years}, typical`,
        (r, k) => withUnknown(money(futureDividends(r, k)), r.yields[k]),
      ],
      ['a month', (r, k) => money(futureDividends(r, k) / 12), true],
    ],
  },
  {
    title: 'Risk',
    rows: [
      ['Ups and downs (yearly volatility)', (r, k) => pct(r.stats[k].volatility, 1)],
      ['Deepest fall', (r, k) => pct(r.stats[k].maxDrawdown, 1)],
      ['Worst 12 months', (r, k) => pct(r.stats[k].worstYear, 1, true)],
      ['Best 12 months', (r, k) => pct(r.stats[k].bestYear, 1, true)],
    ],
  },
  {
    title: `In ${years} years`,
    rows: [
      ['Bad case', (r, k) => money(r.outcome.mixes[k].low)],
      ['Typical', (r, k) => money(r.outcome.mixes[k].typical)],
      ['Good case', (r, k) => money(r.outcome.mixes[k].high)],
      [
        'Chance of ending below what was put in',
        (r, k) => pct(r.outcome.mixes[k].belowDeposits, 0),
      ],
      ['Ended highest', (r, k) => pct(r.outcome.mixes[k].endedHighest, 0)],
    ],
  },
];

export function PortfolioMixCompare({ holdingOptions = [], catalog = [] }) {
  // What was last entered on this device, else your example to start from
  const [saved] = useState(readSavedMixes);
  const [mixes, setMixes] = useState(saved?.mixes || DEFAULT_MIXES);
  const [years, setYears] = useState(saved?.years || 10);
  const [start, setStart] = useState(saved?.start ?? '10000');
  const [monthly, setMonthly] = useState(saved?.monthly ?? '0');
  const [account, setAccount] = useState(saved?.account || 'TFSA');
  useEffect(() => {
    try {
      window.localStorage.setItem(
        MIX_STORAGE_KEY,
        JSON.stringify({ mixes, years, start, monthly, account }),
      );
    } catch {
      // Private browsing or a full store: the mixes just aren't remembered
    }
  }, [mixes, years, start, monthly, account]);
  const [editOpen, setEditOpen] = useState(false);
  const closeEdit = useCallback(() => setEditOpen(false), []);
  const [market, setMarket] = useState({});
  const [usdCad, setUsdCad] = useState(null);
  const requested = useRef(new Set());

  // The symbols, once typing has stopped for a moment
  const typedSymbols = useMemo(
    () =>
      [...new Set(mixes.flatMap((rows) => rows.map((r) => lookupSymbol(r.symbol)).filter(Boolean)))]
        .sort()
        .join(','),
    [mixes],
  );
  const [symbolsKey, setSymbolsKey] = useState(typedSymbols);
  useEffect(() => {
    const timer = setTimeout(() => setSymbolsKey(typedSymbols), 600);
    return () => clearTimeout(timer);
  }, [typedSymbols]);

  useEffect(() => {
    for (const symbol of symbolsKey.split(',').filter(Boolean)) {
      if (requested.current.has(symbol)) continue;
      requested.current.add(symbol);
      fetch(`/api/instruments/${encodeURIComponent(symbol)}`)
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null)
        .then((data) =>
          setMarket((prev) => ({
            ...prev,
            [symbol]: data || { failed: true },
          })),
        );
    }
  }, [symbolsKey]);

  const currencyOf = useCallback(
    (symbol) =>
      String(
        market[symbol]?.quote?.currency || getInstrumentCatalogProfile(symbol)?.currency || 'CAD',
      ).toUpperCase(),
    [market],
  );
  const needsUsd = symbolsKey
    .split(',')
    .filter(Boolean)
    .some((s) => market[s] && currencyOf(s) === 'USD');
  useEffect(() => {
    if (!needsUsd || usdCad) return;
    let live = true;
    fetch('/api/fx/usdcad?months=1')
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null)
      .then((json) => {
        if (live)
          setUsdCad(json?.rates && Object.keys(json.rates).length ? json.rates : { failed: true });
      });
    return () => {
      live = false;
    };
  }, [needsUsd, usdCad]);

  const parsed = useMemo(
    () =>
      mixes.map((rows) =>
        mixWeights(
          rows.map((r) => ({
            symbol: lookupSymbol(r.symbol),
            weight: r.weight,
          })),
        ),
      ),
    [mixes],
  );

  const result = useMemo(() => {
    const symbols = [...new Set(parsed.flatMap((p) => p.weights.map((w) => w.symbol)))];
    if (parsed.some((p) => Math.abs(p.total - 100) > 0.001)) return { state: 'weights' };
    if (new Set(parsed.flatMap((p) => p.weights.map((w) => w.symbol))).size === 0)
      return { state: 'weights' };
    const pending = symbols.filter((s) => !market[s]);
    if (pending.length) return { state: 'loading' };
    const missing = symbols.filter((s) => market[s].failed || !(market[s].history?.length >= 2));
    if (missing.length) return { state: 'missing', missing };
    const other = symbols.filter((s) => !['CAD', 'USD'].includes(currencyOf(s)));
    if (other.length) return { state: 'currency', other };
    if (symbols.some((s) => currencyOf(s) === 'USD')) {
      if (!usdCad) return { state: 'loading' };
      if (usdCad.failed) return { state: 'fx' };
    }
    const returnsBySymbol = {};
    for (const s of symbols) {
      returnsBySymbol[s] = monthlyReturns({
        history: market[s].history,
        dividends: market[s].dividends || [],
        currency: currencyOf(s),
        withholding: withholdingFor(s, currencyOf(s), account),
        usdCad: usdCad && !usdCad.failed ? usdCad : {},
      });
    }
    const months = commonMonths(returnsBySymbol, symbols);
    if (months.length < 12) return { state: 'short', months };
    const series = parsed.map((p) => mixMonthlyReturns(p.weights, returnsBySymbol, months));
    const startAmount = Math.max(0, Number(start) || 0);
    const monthlyAmount = Math.max(0, Number(monthly) || 0);
    const yieldOf = (s) => {
      const data = market[s];
      const asOf = data.history[data.history.length - 1]?.date;
      const y = trailingYield({
        dividends: data.dividends || [],
        price: data.quote?.price || data.history[data.history.length - 1]?.close,
        withholding: withholdingFor(s, currencyOf(s), account),
        asOf,
      });
      if (y !== null) return y;
      const listed = data.fundamentals?.dividendYieldPct;
      return listed === null || listed === undefined ? null : listed / 100;
    };
    const merOf = (s) => {
      const mer = market[s].fundamentals?.merPct ?? getInstrumentCatalogProfile(s)?.merPct;
      if (mer !== null && mer !== undefined) return mer / 100;
      // A single stock has no expense ratio
      const type = market[s].quote?.instrumentType || getInstrumentCatalogProfile(s)?.assetType;
      return /EQUITY|STOCK/i.test(String(type || '')) ? 0 : null;
    };
    const outcome = simulateMixes(
      series.map((s) => s.map((r) => r.total)),
      { years, start: startAmount, monthly: monthlyAmount, runs: MIX_RUNS },
    );
    const yields = parsed.map((p) => weighted(p.weights, yieldOf));
    return {
      state: 'ready',
      startAmount,
      months,
      stats: series.map((s) => mixStats(s)),
      past: series.map((s) =>
        growth(
          s.map((r) => r.total),
          { start: startAmount, monthly: monthlyAmount },
        ),
      ),
      outcome,
      yields,
      dividendYears: outcome.mixes.map((m, k) =>
        dividendsByYear(m.byYear, { start: startAmount, yieldRate: yields[k].value }),
      ),
      dividends: series.map((s) =>
        pastDividends(s, { start: startAmount, monthly: monthlyAmount }),
      ),
      mers: parsed.map((p) => weighted(p.weights, merOf)),
      withheld: symbols.filter((s) => withholdingFor(s, currencyOf(s), account) > 0),
    };
  }, [parsed, market, currencyOf, usdCad, account, years, start, monthly]);

  const setRow = (k, i, patch) =>
    setMixes((prev) =>
      prev.map((rows, mk) =>
        mk !== k ? rows : rows.map((r, ri) => (ri === i ? { ...r, ...patch } : r)),
      ),
    );
  const names = mixes.map((_, k) => MIX_NAMES[k]);
  const colors = mixes.map((_, k) => SERIES_COLORS[k]);
  const ready = result.state === 'ready';
  const best = ready
    ? result.outcome.mixes.reduce(
        (b, m, k, all) => (m.endedHighest > all[b].endedHighest ? k : b),
        0,
      )
    : 0;
  // The portfolio as a mix; once a mix matches it, the button says so instead
  const portfolioRows = useMemo(() => weightsFromHoldings(holdingOptions), [holdingOptions]);
  const portfolioKey = mixKey(portfolioRows);
  const isPortfolioMix = (rows) => portfolioRows.length > 0 && mixKey(rows) === portfolioKey;
  const suggestions = useMemo(
    () => [
      ...new Set([
        ...holdingOptions.map((o) => o.bare || o.symbol),
        ...catalog.map((c) => c.symbol.replace(/\.TO$/, '')),
      ]),
    ],
    [holdingOptions, catalog],
  );

  const totalText = (total) => {
    if (Math.abs(total - 100) <= 0.001) return 'Total 100%';
    const off = +Math.abs(100 - total).toFixed(2);
    return `Total ${+total.toFixed(2)}%: ${total < 100 ? `add ${off}%` : `${off}% over`}`;
  };

  return (
    <section className={styles.wrap} aria-labelledby="mix-title">
      <header className={styles.intro}>
        <h2 id="mix-title" className={styles.title}>
          Compare portfolio mixes
        </h2>
        <p className={styles.lede}>
          See how different mixes did in the past and the range they could end up in, in Canadian
          dollars with dividends reinvested.
        </p>
      </header>

      <button type="button" className={styles.summary} onClick={() => setEditOpen(true)}>
        <span className={styles.summaryMixes}>
          {mixes.map((rows, k) => (
            <span key={names[k]} className={styles.summaryMix} style={{ '--mix-color': colors[k] }}>
              <span className={styles.summaryName}>
                <span className={styles.swatch} aria-hidden="true" />
                {names[k]}
              </span>
              <span className={styles.summaryRows}>
                {mixLine(rows) || 'Nothing in it yet'}
                {Math.abs(parsed[k].total - 100) > 0.001 && (
                  <span className={styles.summaryOff}>
                    {' '}
                    · adds up to {+parsed[k].total.toFixed(2)}%
                  </span>
                )}
              </span>
            </span>
          ))}
          <span className={styles.summarySettings}>
            {[
              `${money(Number(start) || 0)} to start`,
              `${money(Number(monthly) || 0)} a month`,
              `${years} ${years === 1 ? 'year' : 'years'}`,
              MIX_ACCOUNTS.find((a) => a.value === account)?.label,
            ].join(' · ')}
          </span>
        </span>
        <span className={styles.summaryEdit}>
          <SlidersHorizontal size={14} aria-hidden="true" />
          Edit mixes
        </span>
      </button>

      {result.state === 'weights' && (
        <p className={styles.notice}>Each mix&rsquo;s weights need to add up to 100%.</p>
      )}
      {result.state === 'loading' && <p className={styles.notice}>Loading prices and dividends…</p>}
      {result.state === 'missing' && (
        <p className={styles.notice} role="alert">
          No prices found for {result.missing.map((s) => s.replace(/\.TO$/, '')).join(', ')}. Check
          the ticker{result.missing.length > 1 ? 's' : ''}: a Canadian one can be typed with .TO.
        </p>
      )}
      {result.state === 'currency' && (
        <p className={styles.notice} role="alert">
          {result.other.join(', ')} {result.other.length > 1 ? 'are' : 'is'} priced in another
          currency than CAD or USD, which this comparison can&rsquo;t convert yet.
        </p>
      )}
      {result.state === 'fx' && (
        <p className={styles.notice} role="alert">
          The Bank of Canada&rsquo;s USD/CAD rates couldn&rsquo;t be loaded, so the US-dollar
          securities can&rsquo;t be compared right now. Try again in a moment.
        </p>
      )}
      {result.state === 'short' && (
        <p className={styles.notice} role="alert">
          These securities have less than a year of prices in common, too little to compare.
        </p>
      )}

      {ready && (
        <>
          <div className={styles.results}>
            <p className={styles.verdict}>
              Over {years} year{years > 1 ? 's' : ''}, <strong>{names[best]}</strong> ended highest
              in <strong>{pct(result.outcome.mixes[best].endedHighest, 0)}</strong> of{' '}
              {MIX_RUNS.toLocaleString('en-CA')} replays of the past months
              {mixes.length === 2
                ? `; ${names[1 - best]} in ${pct(result.outcome.mixes[1 - best].endedHighest, 0)}.`
                : '.'}
            </p>
            <div className={styles.tiles}>
              {result.outcome.mixes.map((m, k) => (
                <article
                  key={names[k]}
                  className={`${styles.tile} ${k === best ? styles.tileBest : ''}`}
                  style={{ '--mix-color': colors[k] }}
                  aria-label={names[k]}
                >
                  <div className={styles.tileHead}>
                    <span className={styles.mixName}>
                      <span className={styles.swatch} aria-hidden="true" />
                      {names[k]}
                    </span>
                    {k === best && <span className={styles.badge}>Most often ahead</span>}
                  </div>
                  <p className={styles.tileLabel}>Typical in {years} years</p>
                  <p className={`${styles.tileValue} tabular-nums`} title={money(m.typical)}>
                    {short(m.typical)}
                  </p>
                  <p
                    className={`${styles.tileRange} tabular-nums`}
                    title={`${money(m.low)} to ${money(m.high)}`}
                  >
                    {short(m.low)} to {short(m.high)}
                  </p>
                  <dl className={styles.tileFacts}>
                    <div>
                      <dt>Ended highest</dt>
                      <dd>{pct(m.endedHighest, 0)}</dd>
                    </div>
                    <div>
                      <dt>Yearly return, past</dt>
                      <dd>{pct(result.stats[k].annualReturn, 1, true)}</dd>
                    </div>
                    <div>
                      <dt>Dividends now on {money(result.startAmount)}</dt>
                      <dd title={`${money(nowDividends(result, k))} a year at today's yield`}>
                        {short(nowDividends(result, k) / 12)}/mo · {short(nowDividends(result, k))}
                        /yr
                      </dd>
                    </div>
                    <div>
                      <dt>Dividends in year {years}</dt>
                      <dd title={`${money(futureDividends(result, k))} a year`}>
                        {short(futureDividends(result, k) / 12)}/mo ·{' '}
                        {short(futureDividends(result, k))}/yr
                      </dd>
                    </div>
                  </dl>
                </article>
              ))}
            </div>
            <p className={styles.note}>
              Based on {monthLabel(result.months[0])} to{' '}
              {monthLabel(result.months[result.months.length - 1])} ({span(result.months.length)}),
              the months every security has prices for. This is what the past would do again in
              another order, not a forecast.
              {result.months.length < FEW_MONTHS &&
                ' That is less than 5 years, mostly one kind of market, so the range is less reliable.'}
            </p>
          </div>

          <div className={styles.panel}>
            <h3 className={styles.subTitle}>The range after {years} years</h3>
            <OutcomeRanges outcome={result.outcome} names={names} colors={colors} />
          </div>

          <div className={styles.panel}>
            <h3 className={styles.subTitle}>Dividends year by year</h3>
            <div className={styles.tableScroll}>
              <table className={styles.table}>
                <caption className={styles.srOnly}>
                  The dividends each mix would pay in each year ahead, typical
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Year</th>
                    {names.map((name, k) => (
                      <th key={name} scope="col" style={{ '--mix-color': colors[k] }}>
                        <span className={styles.swatch} aria-hidden="true" />
                        {name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shownYears(years).map((y) => (
                    <tr key={y}>
                      <th scope="row">Year {y}</th>
                      {names.map((name, k) => {
                        const paid = result.dividendYears[k].years[y - 1].paid;
                        return (
                          <td key={name} className="tabular-nums">
                            {money(paid)} a year
                            <span className={styles.perMonth}> · {money(paid / 12)} a month</span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  <tr className={styles.totalRow}>
                    <th scope="row">Total over {years} years</th>
                    {names.map((name, k) => (
                      <td key={name} className="tabular-nums">
                        {money(result.dividendYears[k].total)}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
            <p className={styles.note}>
              The typical amount each year at today&rsquo;s yield, after any tax withheld. The
              amount grows with the market and your deposits, so the dividends do too; the yield
              itself can change.
            </p>
          </div>

          <div className={styles.panel}>
            <h3 className={styles.subTitle}>
              What {money(Number(start) || 0)}
              {Number(monthly) > 0 ? ` and ${money(Number(monthly))} a month` : ''} would have done
            </h3>
            <PastChart
              months={[previousMonth(result.months[0]), ...result.months]}
              lines={result.past.map((values, k) => ({
                name: names[k],
                color: colors[k],
                values,
              }))}
            />
          </div>

          <div className={styles.panel}>
            <h3 className={styles.subTitle}>Side by side</h3>
            <div className={styles.tableScroll}>
              <table className={styles.table}>
                <caption className={styles.srOnly}>The mixes side by side</caption>
                <thead>
                  <tr>
                    <th scope="col" />
                    {names.map((name, k) => (
                      <th key={name} scope="col" style={{ '--mix-color': colors[k] }}>
                        <span className={styles.swatch} aria-hidden="true" />
                        {name}
                      </th>
                    ))}
                  </tr>
                </thead>
                {TABLE_GROUPS(years).map(({ title, rows }) => (
                  <tbody key={title}>
                    <tr className={styles.groupRow}>
                      <th scope="rowgroup" colSpan={names.length + 1}>
                        {title}
                      </th>
                    </tr>
                    {rows.map(([label, cell, indent], i) => (
                      // Labels repeat across rows ('a month'), so the place in the group is the key
                      <tr key={`${title}-${i}`}>
                        <th scope="row" className={indent ? styles.indent : undefined}>
                          {label}
                        </th>
                        {names.map((name, k) => (
                          <td key={name} className="tabular-nums">
                            {cell(result, k)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                ))}
              </table>
            </div>
          </div>

          <ul className={styles.footnotes}>
            <li>
              ETF prices already have the expense ratio taken out, so it is shown but not subtracted
              again. Each mix is put back to its weights every month.
            </li>
            <li>
              {result.withheld.length
                ? `In a ${MIX_ACCOUNTS.find((a) => a.value === account).label}, the 15% US tax withheld on the dividends of ${result.withheld.join(', ')} is lost, so it is taken off.`
                : account === 'RRSP'
                  ? 'In an RRSP or RRIF, US dividends have no US tax withheld.'
                  : account === 'TAXABLE'
                    ? 'In a non-registered account, the US tax withheld comes back as a foreign tax credit, so it isn’t taken off. Canadian income tax on the dividends and gains isn’t counted.'
                    : 'None of these is listed in the US, so no US tax is withheld on its dividends in this account.'}{' '}
              A Canadian-listed fund of US stocks has that tax withheld inside the fund, already in
              its prices.
            </li>
            <li>
              Dividends now are what the start amount pays at today&rsquo;s yield, and dividends in{' '}
              {years} years what the typical amount would pay at it, after any tax withheld; a yield
              can change. The past run is the start amount and the monthly deposits invested from
              the first of the past months shown, with the dividends reinvested.
            </li>
            <li>
              US-dollar prices are turned into Canadian dollars at the Bank of Canada&rsquo;s
              month-end rate.
            </li>
          </ul>
        </>
      )}
      <PlanSheet
        open={editOpen}
        onClose={closeEdit}
        title="Your mixes"
        closeLabel="Close mixes"
        wide
        live={
          ready ? (
            <p className={styles.sheetLive}>
              <strong>{names[best]}</strong> ended highest in{' '}
              {pct(result.outcome.mixes[best].endedHighest, 0)} of replays · typical{' '}
              {money(result.outcome.mixes[best].typical)} in {years} years
            </p>
          ) : (
            <p className={styles.sheetLive}>
              {result.state === 'loading'
                ? 'Loading prices and dividends…'
                : result.state === 'weights'
                  ? 'Each mix’s weights need to add up to 100%.'
                  : 'Check the mixes below.'}
            </p>
          )
        }
        footer={
          <button type="button" className={styles.done} onClick={closeEdit}>
            Show the comparison
          </button>
        }
      >
        <div className={styles.sheetBody}>
          <div className={styles.controls}>
            <div className={styles.field}>
              <label htmlFor="mix-start" className={styles.fieldLabel}>
                Start with
              </label>
              <span className={styles.money}>
                <span aria-hidden="true">$</span>
                <input
                  id="mix-start"
                  inputMode="decimal"
                  value={withCommas(start)}
                  onChange={(e) => setStart(amountTyped(e.target.value))}
                />
              </span>
            </div>
            <div className={styles.field}>
              <label htmlFor="mix-monthly" className={styles.fieldLabel}>
                Add each month
              </label>
              <span className={styles.money}>
                <span aria-hidden="true">$</span>
                <input
                  id="mix-monthly"
                  inputMode="decimal"
                  value={withCommas(monthly)}
                  onChange={(e) => setMonthly(amountTyped(e.target.value))}
                />
              </span>
            </div>
            <div className={styles.field}>
              <span className={styles.fieldLabel} aria-hidden="true">
                Years ahead
              </span>
              <PillSwitch
                label="Years ahead"
                value={years}
                options={YEAR_CHOICES.map((y) => [y, String(y)])}
                onChange={setYears}
                className={styles.pills}
              />
            </div>
            <div className={styles.field}>
              <span className={styles.fieldLabel} aria-hidden="true">
                Account
              </span>
              <PillSwitch
                label="Account"
                value={account}
                options={MIX_ACCOUNTS.map((a) => [a.value, a.label])}
                onChange={setAccount}
                className={styles.pills}
              />
            </div>
          </div>

          <datalist id="mix-symbols">
            {suggestions.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>

          <div className={styles.mixes}>
            {mixes.map((rows, k) => {
              const total = parsed[k].total;
              const off = Math.abs(total - 100) > 0.001;
              return (
                <fieldset
                  key={names[k]}
                  className={styles.mix}
                  style={{ '--mix-color': colors[k] }}
                  aria-labelledby={`mix-name-${k}`}
                >
                  <div className={styles.mixHead}>
                    <span id={`mix-name-${k}`} className={styles.mixName}>
                      <span className={styles.swatch} aria-hidden="true" />
                      {names[k]}
                    </span>
                    <span className={off ? styles.totalOff : styles.total} aria-live="polite">
                      {totalText(total)}
                    </span>
                  </div>
                  <div className={styles.totalBar} aria-hidden="true">
                    <span
                      className={off ? styles.totalFillOff : styles.totalFill}
                      style={{ width: `${Math.min(100, total)}%` }}
                    />
                  </div>
                  <div className={styles.rows}>
                    {rows.map((row, i) => (
                      <div key={i} className={styles.row}>
                        <input
                          className={styles.symbol}
                          list="mix-symbols"
                          value={row.symbol}
                          placeholder="Ticker"
                          aria-label={`${names[k]} ticker ${i + 1}`}
                          autoCapitalize="characters"
                          spellCheck={false}
                          onChange={(e) => setRow(k, i, { symbol: e.target.value.toUpperCase() })}
                        />
                        <span className={styles.weightWrap}>
                          <input
                            className={styles.weight}
                            inputMode="decimal"
                            value={row.weight}
                            placeholder="0"
                            aria-label={`${names[k]} weight ${i + 1} in percent`}
                            onChange={(e) => setRow(k, i, { weight: amountTyped(e.target.value) })}
                          />
                          <span aria-hidden="true">%</span>
                        </span>
                        <button
                          type="button"
                          className={styles.iconBtn}
                          aria-label={`Remove ${row.symbol || 'row'} from ${names[k]}`}
                          disabled={rows.length <= 1}
                          onClick={() =>
                            setMixes((prev) =>
                              prev.map((r, mk) => (mk !== k ? r : r.filter((_, ri) => ri !== i))),
                            )
                          }
                        >
                          <X size={15} aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className={styles.mixFoot}>
                    <button
                      type="button"
                      className={styles.linkBtn}
                      disabled={rows.length >= MAX_MIX_ROWS}
                      onClick={() =>
                        setMixes((prev) =>
                          prev.map((r, mk) => (mk !== k ? r : [...r, { symbol: '', weight: '' }])),
                        )
                      }
                    >
                      <Plus size={14} aria-hidden="true" /> Add a security
                    </button>
                    {holdingOptions.length > 0 && (
                      <button
                        type="button"
                        className={`${styles.linkBtn} ${isPortfolioMix(rows) ? styles.linkBtnDone : ''}`}
                        disabled={isPortfolioMix(rows)}
                        onClick={() =>
                          setMixes((prev) => prev.map((r, mk) => (mk !== k ? r : portfolioRows)))
                        }
                      >
                        {isPortfolioMix(rows) ? (
                          <>
                            <Check size={14} aria-hidden="true" /> Your portfolio
                          </>
                        ) : (
                          'Use my portfolio'
                        )}
                      </button>
                    )}
                    {mixes.length > 2 && (
                      <button
                        type="button"
                        className={styles.removeMix}
                        aria-label={`Remove ${names[k]}`}
                        onClick={() => setMixes((prev) => prev.filter((_, mk) => mk !== k))}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </fieldset>
              );
            })}
            {mixes.length < MAX_MIXES && (
              <button
                type="button"
                className={styles.addMix}
                onClick={() => setMixes((prev) => [...prev, [{ symbol: '', weight: '100' }]])}
              >
                <Plus size={18} aria-hidden="true" />
                Add a mix
              </button>
            )}
          </div>
        </div>
      </PlanSheet>
    </section>
  );
}
