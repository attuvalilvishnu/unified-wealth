'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ArrowUpRight,
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  Pencil,
  Plus,
  SlidersHorizontal,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { PlanSheet } from '@/components/calculator/PlanSheet';
import { getInstrumentCatalogProfile } from '@/lib/market/etfCatalog';
import { useSymbolSearch } from '@/lib/market/useSymbolSearch';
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
  pastByYear,
  reachMonths,
  spreadMixReturns,
  wholeYears,
  withStandIn,
  realDeposits,
  previousMonth,
  recentVolatility,
  SUGGESTION_BOND,
  suggestMixes,
  simulateMixes,
  trailingYield,
  weighted,
  withholdingFor,
  wholePercents,
  HELD_ACCOUNT,
  US_WITHHOLDING_RATE,
  heldWithholding,
  heldWithholdingFor,
} from '@/lib/market/portfolioMix';
import { PillSwitch } from '@/components/common/PillSwitch';
import { formatCurrency, formatEstimate } from '@/utils/format';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { MAX_SAVED_MIXES, newMixId } from '@/lib/portfolio/savedMixes';
import styles from './PortfolioMixCompare.module.css';
// The amount boxes look as they do on My plan
import calc from '@/components/calculator/CalculatorView.module.css';
import { standInFor, standInName } from '@/lib/market/standIns';
import { cheaperTwin, twinSymbols } from '@/lib/market/fundTwins';
import { CheaperTwinNote } from '@/components/common/CheaperTwinNote';
import { loadProfiles } from '@/components/watchlist/useWatchlistRows';

const MIX_NAMES = ['Mix A', 'Mix B', 'Mix C', 'Mix D', 'Mix E'];
// A long mix shows its first holdings, so the others can be seen without scrolling far
const FOLD_AT = 6;

/**
 * Which letter and colour each mix has, by place: a mix keeps its own when moved. Unknown or
 * repeated ones are dropped and the missing filled with the first free letters.
 */
export function fitTags(tags, count) {
  const kept = [];
  for (const t of Array.isArray(tags) ? tags : []) {
    if (kept.length >= count) break;
    if (Number.isInteger(t) && t >= 0 && t < MIX_NAMES.length && !kept.includes(t)) kept.push(t);
  }
  for (let t = 0; kept.length < count && t < MIX_NAMES.length; t += 1)
    if (!kept.includes(t)) kept.push(t);
  return kept;
}
// As on My plan: a few common spans, and a slider for any from 1 to 50
const YEAR_PRESETS = [1, 5, 10, 15, 20, 30];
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
// Prices and dividends fetched this visit, so a security isn't fetched again for 10 minutes
const MARKET_CACHE = new Map();
const MARKET_CACHE_MS = 10 * 60 * 1000;
const cachedMarket = () => {
  const now = Date.now();
  const fresh = {};
  for (const [symbol, entry] of MARKET_CACHE) {
    if (now - entry.at < MARKET_CACHE_MS) fresh[symbol] = entry.data;
    else MARKET_CACHE.delete(symbol);
  }
  return fresh;
};

/** Forgets the prices fetched this visit (for tests). */
export const clearMarketCache = () => MARKET_CACHE.clear();

// The most of a mix that can be left out for lack of prices, as a share of it
const MAX_LEFT_OUT = 0.1;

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
// The comparison works in CAD. With the page in USD its amounts are shown in US dollars: CAD
// divided by `rate`, the CAD a US dollar buys
function moneyFormats(rate = 1, currency = 'CAD') {
  const money = (v) => formatCurrency(v / rate, currency, { decimals: 0 });
  return {
    rate,
    money,
    signedMoney: (v) => (v > 0 ? `+${money(v)}` : money(v)),
    // Rounded to read at a glance in the result cards: $53.5K, $1.1M
    short: (v) => formatEstimate(v / rate, currency),
    // On a chart's axis
    compact: (v) => formatCurrency(v / rate, currency, { compact: true, decimals: 0 }),
  };
}
const CAD_FORMATS = moneyFormats();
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

export const MAX_MIX_LABEL = 24;

/** A name for a mix that was not given one, from its holdings: "VFV 80 · QQQM 20". */
export function nameFromRows(weights) {
  const parts = weights.map(
    (w) => `${w.symbol.replace(/\.(TO|NE|V|CN)$/, '')} ${Math.round(w.share * 100)}`,
  );
  let name = '';
  for (const part of parts) {
    const next = name ? `${name} · ${part}` : part;
    if (next.length > MAX_MIX_LABEL)
      return name ? `${name} …`.slice(0, MAX_MIX_LABEL) : part.slice(0, MAX_MIX_LABEL);
    name = next;
  }
  return name || 'My mix';
}

/** Where a saved mix was made for: the kind of account, or all of them. */
export const SAVED_FOR = {
  ALL: 'All accounts',
  TFSA: 'TFSA',
  RRSP: 'RRSP',
  FHSA: 'FHSA',
  RESP: 'RESP',
  TAXABLE: 'Non-registered',
};

/** Names given to the mixes, by their letter (0 for A): only short, non-empty text. */
export function readLabels(raw) {
  const labels = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return labels;
  for (let t = 0; t < MIX_NAMES.length; t += 1) {
    const name = text(raw[t], MAX_MIX_LABEL).trim();
    if (name) labels[t] = name;
  }
  return labels;
}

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
    if (mixes.length < 1) return null;
    return {
      mixes,
      // Any whole number of years a plan can have, not only the choices shown
      years: Number.isInteger(raw.years) && raw.years >= 1 && raw.years <= 50 ? raw.years : 10,
      linked:
        raw.linked && typeof raw.linked === 'object'
          ? {
              start: raw.linked.start !== false,
              monthly: raw.linked.monthly !== false,
              years: raw.linked.years !== false,
            }
          : null,
      start: text(raw.start),
      monthly: text(raw.monthly),
      every: raw.every === 'year' ? 'year' : 'month',
      account:
        MIX_ACCOUNTS.some((a) => a.value === raw.account) ||
        (raw.account === HELD_ACCOUNT && raw.scope === 'all')
          ? raw.account
          : 'TFSA',
      scope: raw.scope === 'all' ? 'all' : 'account',
      tab: raw.tab === 'past' ? 'past' : 'ahead',
      tags: fitTags(raw.tags, mixes.length),
      labels: readLabels(raw.labels),
      suggestOpen: raw.suggestOpen === true,
      pastMoney: raw.pastMoney === 'typed' ? 'typed' : 'real',
      // Securities left out to look further back
      skip: Array.isArray(raw.skip)
        ? raw.skip
            .filter((x) => typeof x === 'string')
            .slice(0, MAX_MIX_ROWS)
            .map((x) => text(x))
        : [],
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

/**
 * A mix as small boxes, ticker and weight, largest first; past `max` the rest fold into "+N
 * more". The plain line stays for screen readers.
 */
function MixChips({ rows, max = 8, empty = 'Nothing in it yet' }) {
  const used = rows
    .filter((r) => String(r.symbol || '').trim() && Number(r.weight) > 0)
    .map((r) => ({ symbol: r.symbol.trim().toUpperCase(), weight: Number(r.weight) }))
    .sort((a, b) => b.weight - a.weight);
  if (!used.length) return <span className={styles.chipsEmpty}>{empty}</span>;
  const shown = used.slice(0, max);
  const more = used.length - shown.length;
  return (
    <>
      <span className={styles.srOnly}>{mixLine(rows)}</span>
      <span className={styles.chips} aria-hidden="true">
        {shown.map((r, i) => (
          <span key={i} className={styles.chip}>
            <span className={styles.chipSymbol}>{r.symbol}</span>
            <span className={styles.chipWeight}>{+r.weight.toFixed(2)}%</span>
          </span>
        ))}
        {more > 0 && (
          <span
            className={styles.chipMore}
            title={used
              .slice(max)
              .map((r) => r.symbol)
              .join(', ')}
          >
            +{more} more
          </span>
        )}
      </span>
    </>
  );
}

/** A mix's rows as one string: the same securities and weights give the same key. */
const mixKey = (rows) =>
  rows
    .map((r) => `${lookupSymbol(r.symbol)}:${Number(r.weight) || 0}`)
    .filter((key) => !key.startsWith(':'))
    .sort()
    .join(',');

/** A symbol as it would be typed: VFV for VFV.TO when the catalog knows it, else in full. */
const typedForm = (symbol) => {
  const bare = String(symbol || '').replace(/\.TO$/, '');
  return lookupSymbol(bare) === symbol ? bare : symbol;
};

/** The account picked, as the choice and the summary name it. */
const accountLabel = (account) =>
  account === HELD_ACCOUNT
    ? 'As I hold them'
    : MIX_ACCOUNTS.find((a) => a.value === account)?.label || account;

/** What the amounts in the sheet come from: the portfolio, the plan, or what was typed. */
function fromPlanNote({
  fromPlan,
  planMonthly,
  planYearly,
  every,
  planYears,
  accountWord,
  hasPlan,
  fmt = CAD_FORMATS,
}) {
  const { money } = fmt;
  const parts = [];
  if (fromPlan.start) parts.push(`the start is what your ${accountWord} holds today`);
  if (fromPlan.monthly)
    parts.push(
      planMonthly > 0
        ? `${money(every === 'year' ? planYearly : planMonthly)} a ${every} is what your plan adds to your ${accountWord}`
        : `your plan adds nothing to your ${accountWord}`,
    );
  if (fromPlan.years) parts.push(`${planYears} years is your plan's`);
  if (!parts.length) return 'Your own amounts. ';
  const text = parts.join('; ');
  return `${hasPlan ? 'From your plan' : 'From your portfolio'}: ${text}. Type over any to try another. `;
}

/** The footnote on the US tax withheld, as the holdings sit across the accounts. */
function heldNote(shares, overall) {
  if (!shares.length)
    return 'As you hold them, none of these loses US tax withheld: it is lost only in a TFSA, FHSA or RESP, on a security listed in the US.';
  const parts = shares.map((h) => `${h.symbol} (${Math.round(h.share * 100)}%)`).join(', ');
  const notHeld = shares.some((h) => !h.own)
    ? ` One you don't hold counts as ${Math.round(overall * 100)}%, the share of your money in those accounts.`
    : '';
  return `As you hold them, the 15% US tax withheld is lost on the part of ${parts} that sits in a TFSA, FHSA or RESP, so that part is taken off; an RRSP, RRIF or non-registered account doesn't lose it.${notHeld}`;
}

/** What the account picked is called in a sentence. */
const ACCOUNT_WORDS = {
  TFSA: 'TFSA',
  RRSP: 'RRSP or RRIF',
  FHSA: 'FHSA',
  RESP: 'RESP',
  TAXABLE: 'non-registered account',
};

/**
 * Percents adding up to 100 from the holdings' market values, largest first: whole percents, or
 * tenths when a small holding would otherwise round to 0%.
 */
export function weightsFromHoldings(options = []) {
  const top = options.filter((o) => o.marketValueDisplay > 0).slice(0, MAX_MIX_ROWS);
  const total = top.reduce((sum, o) => sum + o.marketValueDisplay, 0);
  if (!total) return [];
  return wholePercents(
    top.map((o) => ({
      symbol: typedForm(lookupSymbol(o.symbol || o.bare)),
      share: o.marketValueDisplay / total,
    })),
  );
}

function PastChart({
  months,
  lines,
  label,
  gain = false,
  format = CAD_FORMATS.money,
  fmt = CAD_FORMATS,
  pointLabels = null,
  axisTicks = null,
}) {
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
  // Values start at $0 at most; a gain can go below it, so $0 (what was put in) is kept in view
  // Round in the currency shown, so the axis reads $50K, $100K in US dollars too
  const ticks = niceTicks(
    (gain ? Math.min(0, min) : Math.max(0, min)) / fmt.rate,
    Math.max(max, gain ? 0 : max) / fmt.rate,
  ).map((t) => t * fmt.rate);
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const n = months.length;
  const x = (i) => PAD.left + (n > 1 ? (i / (n - 1)) * plotW : 0);
  const y = (v) => PAD.top + plotH - ((v - lo) / (hi - lo || 1)) * plotH;
  // Month by month for the past; the chart ahead brings its own points and ticks, by year
  const yearTicks = axisTicks ? [...axisTicks] : [];
  const every = Math.max(1, Math.ceil(n / 12 / Math.max(2, Math.floor(plotW / 56))));
  if (!axisTicks)
    months.forEach((m, i) => {
      if (m.endsWith('-01') && Number(m.slice(0, 4)) % every === 0)
        yearTicks.push({ i, label: m.slice(0, 4) });
    });
  const shown = hover ?? n - 1;
  const readMonth = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const ratio = Math.max(0, Math.min(1, (relX - PAD.left) / plotW));
    setHover(Math.round(ratio * (n - 1)));
  };
  // A line that runs within a couple of pixels of one drawn before it would hide it: it is
  // drawn dashed, so the one under it shows through, and the chart says they overlap
  const hidden = lines.map((l, k) =>
    lines
      .slice(0, k)
      .filter((o) => l.values.every((v, i) => Math.abs(y(v) - y(o.values[i])) < 3))
      .map((o) => o.name),
  );
  const overlaps = lines
    .map((l, k) => (hidden[k].length ? `${l.name} lies on top of ${hidden[k].join(' and ')}` : ''))
    .filter(Boolean);
  return (
    <div ref={wrapRef}>
      <ul className={styles.legend} aria-label="Value on the date shown">
        <li className={styles.legendDate}>
          {pointLabels ? pointLabels[shown] : monthLabel(months[shown])}
        </li>
        {lines.map((l, k) => (
          <li key={k}>
            <span className={styles.swatch} style={{ background: l.color }} aria-hidden="true" />
            {l.name} <strong className="tabular-nums">{format(l.values[shown])}</strong>
          </li>
        ))}
      </ul>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={styles.chartSvg}
        role="img"
        aria-label={label}
        // A finger as well as a mouse, as on My plan's chart: a touch or a sideways drag reads the
        // month under it; up and down still scrolls the page
        onPointerLeave={(e) => e.pointerType === 'mouse' && setHover(null)}
        onPointerDown={(e) => readMonth(e)}
        onPointerMove={(e) => readMonth(e)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(t)}
              y2={y(t)}
              stroke={gain && t === 0 ? 'var(--border-strong)' : 'var(--border-subtle)'}
              strokeDasharray={gain && t === 0 ? undefined : '4 4'}
              strokeWidth="1"
            />
            <text
              x={PAD.left - 8}
              y={y(t) + 4}
              textAnchor="end"
              fill="var(--text-muted)"
              fontSize="11"
            >
              {fmt.compact(t)}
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
        {lines.map((l, k) => (
          <path
            key={k}
            d={l.values
              .map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`)
              .join('')}
            fill="none"
            stroke={l.color}
            strokeWidth="2"
            strokeDasharray={hidden[k].length ? '6 6' : undefined}
            strokeLinecap={hidden[k].length ? 'butt' : 'round'}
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
            {lines.map((l, k) => (
              <circle
                key={k}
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
      {overlaps.length > 0 && (
        <p className={styles.chartNote}>
          {overlaps.join('; ')}: they grew almost the same, so the dashed line shows both.
        </p>
      )}
    </div>
  );
}

/** Gain over the money put in, or the value: the same choice for the chart ahead and the past. */
function ChartViewSwitch({ value, onChange }) {
  return (
    <PillSwitch
      label="Show"
      value={value}
      options={[
        ['gain', 'Gain'],
        ['value', 'Value'],
      ]}
      onChange={onChange}
    />
  );
}

/** The typical amount for each mix at the end of each year ahead, from the replays. */
function AheadChart({ outcome, names, colors, start, monthly, view, fmt = CAD_FORMATS }) {
  const { money, signedMoney } = fmt;
  const n = outcome.years + 1;
  const deposited = (y) => start + monthly * 12 * y;
  const every = outcome.years <= 10 ? 1 : 5;
  const ticks = [];
  for (let y = 0; y <= outcome.years; y += 1)
    if (y % every === 0 || y === outcome.years)
      ticks.push({ i: y, label: y === 0 ? 'Now' : `${y}y` });
  const labels = Array.from({ length: n }, (_, y) =>
    y === 0 ? 'Now' : `In ${y} ${y === 1 ? 'year' : 'years'}, typical`,
  );
  const gain = view === 'gain';
  return (
    <PastChart
      months={labels}
      pointLabels={labels}
      axisTicks={ticks}
      label={
        gain ? 'Typical gain over the money put in, year by year' : 'Typical amount, year by year'
      }
      gain={gain}
      format={gain ? signedMoney : money}
      fmt={fmt}
      lines={outcome.mixes.map((m, k) => ({
        name: names[k],
        color: colors[k],
        values: [start, ...m.byYear.map((y) => y.typical)].map((v, y) =>
          gain ? v - deposited(y) : v,
        ),
      }))}
    />
  );
}

function OutcomeRanges({ outcome, names, colors, fmt = CAD_FORMATS }) {
  const { money, short } = fmt;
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
        <div key={k} className={styles.rangeRow}>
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
const TABLE_GROUPS = (years, { money, short, signedMoney } = CAD_FORMATS) => [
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

// False on the server and while the page first loads in the browser, true after: the mixes
// start from what was last entered on this device (browser storage the server can't read), so
// they are drawn only once in the browser, never as the server guessed
const noSubscribe = () => () => {};
function useInBrowser() {
  return useSyncExternalStore(noSubscribe, () => true, () => false);
}

export function PortfolioMixCompare(props) {
  const inBrowser = useInBrowser();
  if (!inBrowser) return <p className={styles.loadingMixes}>Loading your mixes…</p>;
  return <MixCompare {...props} />;
}

function MixCompare({
  holdingOptions = [],
  catalog = [],
  plan = null,
  savedMixes = [],
  onSavedMix = null,
  onUseInPlan = null,
  // Real money in and out each month, by kind of account ({ ALL, TFSA, … }: month → CAD)
  deposits = null,
  // The CAD a US dollar buys, with the page in USD; 1 in CAD
  usdToCad = 1,
}) {
  // Worked out in CAD, shown in the page's currency; amounts typed in USD are kept in CAD
  const { displayCurrency } = usePreferences();
  const rate = displayCurrency === 'USD' && usdToCad > 0 ? usdToCad : 1;
  const fmt = useMemo(
    () => moneyFormats(rate, rate === 1 ? 'CAD' : 'USD'),
    [rate],
  );
  const shownAmount = (cad) =>
    rate === 1 || cad === '' || !Number.isFinite(Number(cad))
      ? cad
      : String(Math.round(Number(cad) / rate));
  const keptAmount = (typed) =>
    rate === 1 || typed === '' ? typed : String(Math.round(Number(typed) * rate * 100) / 100);
  const { money, signedMoney, short } = fmt;
  // What was last entered on this device, else your example to start from
  const [saved] = useState(readSavedMixes);
  const [mixes, setMixes] = useState(saved?.mixes || DEFAULT_MIXES);
  const [tagState, setTags] = useState(saved?.tags || []);
  const tags = useMemo(() => fitTags(tagState, mixes.length), [tagState, mixes.length]);
  // Names given to mixes, by letter, so a name stays with its mix when moved
  const [labels, setLabels] = useState(saved?.labels || {});
  const [renaming, setRenaming] = useState(null);
  // Young securities left out on request, so the mixes can be compared over more years
  const [skip, setSkip] = useState(saved?.skip || []);
  // The past with your real deposits and withdrawals, or with the amounts in Edit mixes
  const [pastMoney, setPastMoney] = useState(saved?.pastMoney || 'real');
  const leaveOut = (symbols) => setSkip((prev) => [...new Set([...prev, ...symbols])]);
  const putBack = (symbol) => setSkip((prev) => prev.filter((s) => s !== symbol));
  // Long mixes opened in full, by letter
  const [unfolded, setUnfolded] = useState(() => new Set());
  const toggleFold = (tag) =>
    setUnfolded((prev) => {
      const next = new Set(prev);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
  const rename = (k, value) => {
    const name = text(value, MAX_MIX_LABEL).trim();
    setLabels((prev) => {
      const next = { ...prev };
      if (name) next[tags[k]] = name;
      else delete next[tags[k]];
      return next;
    });
    setRenaming(null);
  };
  // Moves a mix earlier or later: the order the cards, charts and tables show them in
  const moveMix = (from, to) => {
    if (from === to || to < 0 || to >= mixes.length) return;
    const moved = (list) => {
      const next = [...list];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    };
    setMixes(moved);
    setTags(moved(tags));
  };
  const removeMix = (k) => {
    // Its name goes with it: a new mix that takes the letter starts with none
    setLabels((prev) => {
      const next = { ...prev };
      delete next[tags[k]];
      return next;
    });
    setMixes((prev) => prev.filter((_, mk) => mk !== k));
    setTags(tags.filter((_, mk) => mk !== k));
  };
  // A mix being dragged by its handle, and where from
  const [dragArmed, setDragArmed] = useState(null);
  const [dragFrom, setDragFrom] = useState(null);
  // What was typed; shown unless the field takes its amount from the plan (see below)
  const [yearsTyped, setYearsTyped] = useState(saved?.years || 10);
  const [startTyped, setStartTyped] = useState(saved?.start ?? '10000');
  // What is added, in its own unit: a month or a year, as on My plan
  const [monthlyTyped, setMonthlyTyped] = useState(saved?.monthly ?? '0');
  const [everyTyped, setEveryTyped] = useState(saved?.every || 'month');
  // Each of the three follows the plan (and the start, the portfolio) until typed over
  const [linked, setLinked] = useState(
    saved?.linked || { start: true, monthly: true, years: true },
  );
  const typeStart = (value) => {
    setStartTyped(value);
    setLinked((l) => ({ ...l, start: false }));
  };
  const typeMonthly = (value) => {
    setMonthlyTyped(value);
    setLinked((l) => ({ ...l, monthly: false }));
  };
  const pickYears = (value) => {
    setYearsTyped(value);
    setLinked((l) => ({ ...l, years: false }));
  };
  const [account, setAccount] = useState(saved?.account || 'TFSA');
  // My portfolio: the holdings in the kind of account picked, or every holding in every account
  const [scope, setScope] = useState(saved?.scope || 'account');
  // The results come in two tabs, the years ahead and the past; the one last looked at is kept
  const [resultTab, setResultTab] = useState(saved?.tab || 'ahead');
  // The suggestions by risk fold to one line until opened
  const [suggestOpen, setSuggestOpen] = useState(Boolean(saved?.suggestOpen));
  const allAccounts = scope === 'all';
  // All the accounts together sit in several kinds of account, so the US tax withheld is then
  // worked out as they are held; back to one kind of account, the account is a real one again
  const pickScope = (next) => {
    setScope(next);
    setAccount((a) => (next === 'all' ? HELD_ACCOUNT : a === HELD_ACCOUNT ? 'TFSA' : a));
  };
  useEffect(() => {
    try {
      window.localStorage.setItem(
        MIX_STORAGE_KEY,
        JSON.stringify({
          mixes,
          tags,
          labels,
          years: yearsTyped,
          start: startTyped,
          monthly: monthlyTyped,
          every: everyTyped,
          linked,
          account,
          scope,
          tab: resultTab,
          suggestOpen,
          skip,
          pastMoney,
        }),
      );
    } catch {
      // Private browsing or a full store: the mixes just aren't remembered
    }
  }, [
    mixes,
    tags,
    labels,
    yearsTyped,
    startTyped,
    monthlyTyped,
    everyTyped,
    linked,
    account,
    scope,
    resultTab,
    suggestOpen,
    skip,
    pastMoney,
  ]);
  const [editOpen, setEditOpen] = useState(false);
  // The mix a security was just added to: its new first row gets the cursor once drawn
  const focusRow = useRef(null);
  useEffect(() => {
    if (focusRow.current === null) return;
    const { k, i } = focusRow.current;
    const input = document.getElementById(`mix-${k}-ticker-${i}`);
    input?.focus();
    input?.scrollIntoView?.({ block: 'nearest' });
    focusRow.current = null;
  }, [mixes]);
  const closeEdit = useCallback(() => setEditOpen(false), []);
  // The past chart: the gain over the money put in, which shows the mixes apart, or the value
  const [chartView, setChartView] = useState('gain');
  const [market, setMarket] = useState(cachedMarket);
  // Fetched already, or on the way: not asked for again
  const [requested] = useState(() => new Set(Object.keys(market)));
  const [usdCad, setUsdCad] = useState(null);

  // The holdings in the kind of account picked, as a mix; once a mix matches it, its button says so
  const accountHoldings = useMemo(
    () =>
      holdingOptions
        .map((o) => ({
          ...o,
          marketValueDisplay:
            o.byAccount && !allAccounts ? o.byAccount[account] || 0 : o.marketValueDisplay,
        }))
        .filter((o) => o.marketValueDisplay > 0)
        .sort((a, b) => b.marketValueDisplay - a.marketValueDisplay),
    [holdingOptions, account, allAccounts],
  );
  const portfolioRows = useMemo(() => weightsFromHoldings(accountHoldings), [accountHoldings]);
  const portfolioKey = mixKey(portfolioRows);
  // What the holdings in the account picked (or in all of them) are worth, in CAD: the start
  // amount for that portfolio
  const cadIn = (o) => {
    if (!o.byAccountCad) return o.marketValueDisplay || 0;
    if (!allAccounts) return o.byAccountCad[account] || 0;
    return Object.values(o.byAccountCad).reduce((sum, v) => sum + (Number(v) || 0), 0);
  };
  const accountValue = Math.round(holdingOptions.reduce((sum, o) => sum + cadIn(o), 0));

  // From the plan: what it adds to this kind of account (or to all of them) a month, and its
  // years. The start is what the holdings there are worth today.
  const planYearly = !plan ? null : allAccounts ? plan.yearly : plan.byAccount?.[account] || 0;
  const planMonthly = planYearly === null ? null : Math.round(planYearly / 12);
  const planYears = plan?.years || null;
  const planStart = holdingOptions.length > 0 ? accountValue : null;
  const fromPlan = {
    start: linked.start && planStart !== null,
    monthly: linked.monthly && planMonthly !== null,
    years: linked.years && planYears !== null,
  };
  const start = fromPlan.start ? String(planStart) : startTyped;
  // A month or a year at a time, as on My plan; the replays add it month by month
  const every = fromPlan.monthly ? plan.every || 'month' : everyTyped;
  const added = fromPlan.monthly
    ? String(every === 'year' ? planYearly : planMonthly)
    : monthlyTyped;
  const monthly = every === 'year' ? String((Number(added) || 0) / 12) : added;
  // Switching carries the amount over: $500 a month becomes $6,000 a year
  const chooseEvery = (next) => {
    if (next === every) return;
    const amount = Number(added) || 0;
    // From the plan, its own figure for the other unit, not one rounded twice
    const carried = fromPlan.monthly
      ? next === 'year'
        ? planYearly
        : planMonthly
      : Math.round(next === 'year' ? amount * 12 : amount / 12);
    setMonthlyTyped(String(carried));
    setEveryTyped(next);
    setLinked((l) => ({ ...l, monthly: false }));
  };
  const addedText = `${money(Number(added) || 0)} a ${every}`;
  const years = fromPlan.years ? planYears : yearsTyped;
  const setStart = setStartTyped;
  const backToPlan = () => {
    setLinked({ start: true, monthly: true, years: true });
  };
  const canBeFromPlan = planStart !== null || planMonthly !== null || planYears !== null;
  const allFromPlan =
    (planStart === null || fromPlan.start) &&
    (planMonthly === null || fromPlan.monthly) &&
    (planYears === null || fromPlan.years);

  const takePortfolio = (k) => {
    setMixes((prev) => prev.map((rows, mk) => (mk !== k ? rows : portfolioRows)));
    if (accountValue > 0) setStart(String(accountValue));
  };
  // A mix taken from the portfolio follows it when another account is picked, and so does the
  // start amount if it is still that portfolio's value. A mix of all the accounts together, as
  // the button took it before it went by account, follows too.
  const allAccountsKey = useMemo(
    () => mixKey(weightsFromHoldings(holdingOptions)),
    [holdingOptions],
  );
  const [followed, setFollowed] = useState({ key: portfolioKey, value: accountValue });
  if (followed.key !== portfolioKey || followed.value !== accountValue) {
    setFollowed({ key: portfolioKey, value: accountValue });
    const follows = (rows) => {
      const key = mixKey(rows);
      return Boolean(key) && (key === followed.key || key === allAccountsKey);
    };
    if (portfolioRows.length && mixes.some(follows)) {
      setMixes((prev) => prev.map((rows) => (follows(rows) ? portfolioRows : rows)));
      if (followed.value > 0 && Number(start) === followed.value && accountValue > 0) {
        setStart(String(accountValue));
      }
    }
  }
  const accountWord = allAccounts ? 'portfolio' : ACCOUNT_WORDS[account] || 'account';
  // How much of each security sits in a TFSA, FHSA or RESP, for the tax withheld as held
  const held = useMemo(
    () =>
      heldWithholding(
        holdingOptions.map((o) => ({
          symbol: lookupSymbol(o.symbol || o.bare),
          byAccountCad: o.byAccountCad,
        })),
      ),
    [holdingOptions],
  );
  // The holdings and the bond fund, for the suggestions by risk
  const suggestionSymbols = useMemo(
    () =>
      portfolioRows.length
        ? [...new Set([...portfolioRows.map((row) => lookupSymbol(row.symbol)), SUGGESTION_BOND])]
        : [],
    [portfolioRows],
  );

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

  // Older funds on the same index as the young ones, to look further back in the past
  const standInSymbols = useMemo(
    () => [
      ...new Set(
        symbolsKey
          .split(',')
          .filter(Boolean)
          .flatMap((s) => (standInFor(s) || []).map((p) => p.symbol)),
      ),
    ],
    [symbolsKey],
  );

  useEffect(() => {
    for (const symbol of [
      ...symbolsKey.split(',').filter(Boolean),
      ...suggestionSymbols,
      ...standInSymbols,
    ]) {
      if (requested.has(symbol)) continue;
      requested.add(symbol);
      fetch(`/api/instruments/${encodeURIComponent(symbol)}`)
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null)
        .then((data) => {
          if (data) MARKET_CACHE.set(symbol, { at: Date.now(), data });
          setMarket((prev) => ({
            ...prev,
            [symbol]: data || { failed: true },
          }));
        });
    }
  }, [symbolsKey, suggestionSymbols, standInSymbols, requested]);

  const currencyOf = useCallback(
    (symbol) =>
      String(
        market[symbol]?.quote?.currency || getInstrumentCatalogProfile(symbol)?.currency || 'CAD',
      ).toUpperCase(),
    [market],
  );
  // The share of a security's dividends lost to US tax withheld, in the account picked
  const withholdingOf = useCallback(
    (symbol) =>
      account === HELD_ACCOUNT
        ? heldWithholdingFor(symbol, currencyOf(symbol), held)
        : withholdingFor(symbol, currencyOf(symbol), account),
    [account, currencyOf, held],
  );
  const needsUsd = [
    ...symbolsKey.split(',').filter(Boolean),
    ...suggestionSymbols,
    ...standInSymbols,
  ].some((s) => market[s] && !market[s].failed && currencyOf(s) === 'USD');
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
    // Shown with what has loaded so far, and worked out again as the rest arrives: a security
    // still loading (or in US dollars before the exchange rates are in) waits outside the mixes
    const arrived = symbols.filter((s) => market[s]);
    const missing = arrived.filter((s) => market[s].failed || !(market[s].history?.length >= 2));
    const other = arrived.filter(
      (s) => !missing.includes(s) && !['CAD', 'USD'].includes(currencyOf(s)),
    );
    if (other.length) return { state: 'currency', other };
    if (usdCad?.failed && arrived.some((s) => !missing.includes(s) && currencyOf(s) === 'USD'))
      return { state: 'fx' };
    const pending = symbols.filter(
      (s) => !market[s] || (!usdCad && !missing.includes(s) && currencyOf(s) === 'USD'),
    );
    const priced = arrived.filter((s) => !missing.includes(s) && !pending.includes(s));
    const returnsBySymbol = {};
    for (const s of priced) {
      returnsBySymbol[s] = monthlyReturns({
        history: market[s].history,
        dividends: market[s].dividends || [],
        currency: currencyOf(s),
        withholding: withholdingOf(s),
        usdCad: usdCad && !usdCad.failed ? usdCad : {},
      });
    }
    // A small holding with no prices, or under a year of them, is left out and the rest of its
    // mix scaled back up to 100%, so one new listing or odd name doesn't stop the comparison. A
    // big one stops it instead: leaving it out would change the mix too much.
    const young = priced.filter((s) => returnsBySymbol[s].size < 12);
    const left = [...missing, ...young];
    const shareOf = (p, list) =>
      p.weights.filter((w) => list.includes(w.symbol)).reduce((a, w) => a + w.share, 0);
    if (parsed.some((p) => shareOf(p, left) > MAX_LEFT_OUT + 1e-9)) {
      if (missing.length) return { state: 'missing', missing };
      return { state: 'short', young };
    }
    left.push(...pending);
    // Left out on request, as long as something of each mix is left
    const chosen = skip.filter(
      (s) =>
        priced.includes(s) &&
        !left.includes(s) &&
        parsed.every((p) => shareOf(p, [...left, s]) < 1 - 1e-9),
    );
    left.push(...chosen);
    const leftShare = parsed.map((p) => shareOf(p, left));
    // Nothing of a mix has loaded yet: nothing to show for it
    if (leftShare.some((share) => share > 1 - 1e-9)) return { state: 'loading' };
    const kept = parsed.map((p, k) => ({
      ...p,
      weights: p.weights
        .filter((w) => !left.includes(w.symbol))
        .map((w) => ({ ...w, share: w.share / (1 - leftShare[k]) })),
    }));
    const used = symbols.filter((s) => !left.includes(s));
    const months = commonMonths(returnsBySymbol, used);
    if (months.length < 12) return { state: 'short', young: [] };
    // What sets the start: the securities with the shortest history, and how much further back
    // the rest could go without them (only offered for a year or more, and never a whole mix)
    const firstMonth = (sym) => [...returnsBySymbol[sym].keys()].sort()[0];
    const limiting = used.filter((sym) => firstMonth(sym) >= months[0]);
    let limit = null;
    if (limiting.length && limiting.length < used.length) {
      const without = used.filter((sym) => !limiting.includes(sym));
      const longer = commonMonths(returnsBySymbol, without);
      const emptied = parsed.some((p) => shareOf(p, [...left, ...limiting]) > 1 - 1e-9);
      if (!emptied && longer.length >= months.length + 12) {
        limit = {
          symbols: limiting,
          shares: limiting.map((sym) => ({
            symbol: sym,
            mixes: parsed
              .map((p, k) => ({ k, share: p.weights.find((w) => w.symbol === sym)?.share || 0 }))
              .filter((m) => m.share > 0),
          })),
          from: longer[0],
          months: longer.length,
        };
      }
    }
    const series = kept.map((p) => mixMonthlyReturns(p.weights, returnsBySymbol, months));
    const startAmount = Math.max(0, Number(start) || 0);
    const monthlyAmount = Math.max(0, Number(monthly) || 0);
    const yieldOf = (s) => {
      const data = market[s];
      const asOf = data.history[data.history.length - 1]?.date;
      const y = trailingYield({
        dividends: data.dividends || [],
        price: data.quote?.price || data.history[data.history.length - 1]?.close,
        withholding: withholdingOf(s),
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
    // The past: your real money in and out, month by month, in these accounts, if asked and known
    const byMonth = deposits?.[allAccounts ? 'ALL' : account];
    const real = pastMoney === 'real' ? realDeposits(byMonth, months) : null;
    // Money put in after the last month that is over: not in the past yet
    let pastLater = 0;
    if (real) for (const [m, amount] of byMonth) if (m > months.at(-1)) pastLater += amount;
    // With real money, the past starts at the first month any went in, not with months of nothing
    const firstIn =
      real && real.start <= 0
        ? Math.max(
            0,
            real.each.findIndex((d) => d > 0),
          )
        : 0;
    // With the amounts typed, the past is the years picked, whole calendar years, as far back as
    // each mix goes: a security not listed yet has its share spread over the rest of its mix
    // A young security reaches back with its stand-in, where there is one and its prices are in;
    // without, its share is spread over the rest of its mix until its own prices start
    const pastReturns = { ...returnsBySymbol };
    const standIns = [];
    if (!real) {
      for (const sym of used) {
        const parts = standInFor(sym);
        const ready =
          parts &&
          parts.every(
            (p) =>
              market[p.symbol]?.history?.length >= 2 &&
              (currencyOf(p.symbol) === 'CAD' || (usdCad && !usdCad.failed)),
          );
        if (!ready) continue;
        const lengthened = withStandIn(
          returnsBySymbol[sym],
          parts.map((p) => ({
            share: p.share,
            returns: monthlyReturns({
              history: market[p.symbol].history,
              dividends: market[p.symbol].dividends || [],
              currency: currencyOf(p.symbol),
              withholding: withholdingOf(p.symbol),
              usdCad: usdCad && !usdCad.failed ? usdCad : {},
            }),
          })),
        );
        if (lengthened.size > returnsBySymbol[sym].size) {
          pastReturns[sym] = lengthened;
          standIns.push({ symbol: sym, parts, until: firstMonth(sym) });
        }
      }
    }
    const reach = real
      ? []
      : reachMonths(
          pastReturns,
          kept.map((p) => p.weights),
          months.at(-1),
        );
    const whole = real ? [] : wholeYears(reach, years);
    const pastMonths = real ? months.slice(firstIn) : whole.length ? whole : reach;
    const pastSeries = real
      ? series.map((s) => s.slice(firstIn))
      : kept.map((p) => spreadMixReturns(p.weights, pastReturns, pastMonths));
    // The securities that came later than the past's start, and from when
    const pastSpread = real
      ? []
      : used
          .filter((sym) => [...pastReturns[sym].keys()].sort()[0] > pastMonths[0])
          .map((sym) => ({ symbol: sym, from: [...pastReturns[sym].keys()].sort()[0] }))
          .sort((a, b) => a.from.localeCompare(b.from));
    const pastStart = real ? real.start : startAmount;
    const pastDeposits = real ? real.each.slice(firstIn) : null;
    const pastMoneyIn = [pastStart];
    pastMonths.forEach((_, i) =>
      pastMoneyIn.push(pastMoneyIn[i] + (pastDeposits ? pastDeposits[i] : monthlyAmount)),
    );
    const outcome = simulateMixes(
      series.map((s) => s.map((r) => r.total)),
      { years, start: startAmount, monthly: monthlyAmount, runs: MIX_RUNS },
    );
    const yields = kept.map((p) => weighted(p.weights, yieldOf));
    return {
      state: 'ready',
      startAmount,
      monthlyAmount,
      months,
      stats: series.map((s) => mixStats(s)),
      pastReal: Boolean(real),
      // The years picked go back further than the prices
      pastSpread,
      // Stand-ins used in the months shown
      pastStandIns: standIns.filter((x) => x.until > pastMonths[0]),
      // Fewer whole years there than picked
      pastShort: !real && pastMonths.length < years * 12,
      pastStart,
      pastMoneyIn,
      pastMonths,
      past: pastSeries.map((s) =>
        growth(
          s.map((r) => r.total),
          { start: pastStart, monthly: monthlyAmount, deposits: pastDeposits },
        ),
      ),
      outcome,
      yields,
      dividendYears: outcome.mixes.map((m, k) =>
        dividendsByYear(m.byYear, { start: startAmount, yieldRate: yields[k].value }),
      ),
      dividends: pastSeries.map((s) =>
        pastDividends(s, { start: pastStart, monthly: monthlyAmount, deposits: pastDeposits }),
      ),
      pastLater,
      pastYears: pastSeries.map((s) =>
        pastByYear(s, pastMonths, {
          start: pastStart,
          monthly: monthlyAmount,
          deposits: pastDeposits,
        }),
      ),
      mers: kept.map((p) => weighted(p.weights, merOf)),
      left: left
        .filter((s) => !pending.includes(s) && !chosen.includes(s))
        .map((s) => ({ symbol: s, why: missing.includes(s) ? 'none' : 'young' })),
      chosen,
      limit,
      pending,
      withheld: used.filter((s) => withholdingOf(s) > 0),
      heldShares: used
        .filter((s) => withholdingOf(s) > 0)
        .map((s) => ({
          symbol: s,
          share: withholdingOf(s) / US_WITHHOLDING_RATE,
          own: s in held.bySymbol,
        })),
    };
  }, [
    parsed,
    market,
    currencyOf,
    usdCad,
    withholdingOf,
    held,
    years,
    start,
    monthly,
    skip,
    pastMoney,
    deposits,
    allAccounts,
    account,
  ]);

  // Lower, medium and higher risk versions of the portfolio in the account picked
  const suggested = useMemo(() => {
    if (!suggestionSymbols.length) return null;
    if (suggestionSymbols.some((sym) => !market[sym])) return { state: 'loading' };
    const fxReady = usdCad && !usdCad.failed;
    const priced = (sym) =>
      !market[sym].failed &&
      market[sym].history?.length >= 2 &&
      (currencyOf(sym) === 'CAD' || (currencyOf(sym) === 'USD' && fxReady));
    if (
      !usdCad &&
      suggestionSymbols.some((sym) => !market[sym].failed && currencyOf(sym) === 'USD')
    )
      return { state: 'loading' };
    const returns = {};
    for (const sym of suggestionSymbols.filter(priced)) {
      returns[sym] = monthlyReturns({
        history: market[sym].history,
        dividends: market[sym].dividends || [],
        currency: currencyOf(sym),
        withholding: withholdingOf(sym),
        usdCad: fxReady ? usdCad : {},
      });
    }
    const weightsOf = (rows) => {
      const used = mixWeights(
        rows.map((row) => ({ symbol: lookupSymbol(row.symbol), weight: row.weight })),
      ).weights.filter((w) => returns[w.symbol]?.size >= 12);
      const total = used.reduce((a, w) => a + w.share, 0);
      return used.map((w) => ({ symbol: w.symbol, share: w.share / total }));
    };
    const current = weightsOf(portfolioRows);
    if (!current.length || !returns[SUGGESTION_BOND]?.size) return { state: 'none' };
    const volOf = Object.fromEntries(
      Object.entries(returns).map(([sym, ret]) => [sym, recentVolatility(ret)]),
    );
    const versions = suggestMixes(current, volOf);
    const levels = [
      { key: 'current', label: `Your ${accountWord}`, rows: portfolioRows },
      { key: 'lower', label: 'Lower risk', rows: versions.lower },
      { key: 'medium', label: 'Medium risk', rows: versions.medium },
      { key: 'higher', label: 'Higher risk', rows: versions.higher },
    ].map((level) => ({
      ...level,
      rows: level.rows.map((row) => ({ ...row, symbol: typedForm(lookupSymbol(row.symbol)) })),
    }));
    // Compared over the same months, at most the last 5 years
    const months = commonMonths(
      returns,
      Object.keys(returns).filter((sym) => returns[sym].size >= 12),
    ).slice(-60);
    return {
      state: 'ready',
      months,
      left: portfolioRows
        .filter((row) => !(returns[lookupSymbol(row.symbol)]?.size >= 12))
        .map((row) => row.symbol),
      levels: levels.map((level) => ({
        ...level,
        stats:
          months.length >= 12
            ? mixStats(mixMonthlyReturns(weightsOf(level.rows), returns, months))
            : null,
      })),
    };
  }, [suggestionSymbols, market, currencyOf, usdCad, withholdingOf, portfolioRows, accountWord]);

  // The mixes as they were before a suggestion took their place, to go back to
  const [mixesBefore, setMixesBefore] = useState(null);
  const trySuggested = (next) => {
    setMixesBefore((before) => before || { mixes, tags, labels });
    setMixes(next);
    setTags([]);
    setLabels({});
  };
  const backToMixes = () => {
    setMixes(mixesBefore.mixes);
    setTags(mixesBefore.tags);
    setLabels(mixesBefore.labels || {});
    setMixesBefore(null);
  };

  // The fees of the funds in the mixes and of their twins, to point out a cheaper twin
  const [twinFees, setTwinFees] = useState({});
  const twinKey = twinSymbols(mixes.flat().map((r) => String(r.symbol || '').trim()))
    .sort()
    .join(',');
  useEffect(() => {
    if (!twinKey) return undefined;
    let active = true;
    loadProfiles(twinKey.split(','))
      .then((loaded) => {
        if (active) setTwinFees((before) => ({ ...before, ...loaded }));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [twinKey]);
  const twinOf = (symbol) =>
    String(symbol || '').trim()
      ? cheaperTwin(symbol.trim(), (s) => twinFees[s.toUpperCase()]?.merPct ?? null)
      : null;

  const setRow = (k, i, patch) =>
    setMixes((prev) =>
      prev.map((rows, mk) =>
        mk !== k ? rows : rows.map((r, ri) => (ri === i ? { ...r, ...patch } : r)),
      ),
    );
  // The mix that is your holdings goes by their name (Your TFSA), easier to read; the others
  // keep their letter
  const portfolioAt = portfolioRows.length
    ? mixes.findIndex((rows) => mixKey(rows) === portfolioKey)
    : -1;
  // A name given to a mix comes first
  const names = mixes.map(
    (_, k) => labels[tags[k]] || (k === portfolioAt ? `Your ${accountWord}` : MIX_NAMES[tags[k]]),
  );
  const colors = mixes.map((_, k) => SERIES_COLORS[tags[k]]);

  // Saving a mix, for My plan to use as an expected return: by letter, how the save went
  const [saveStates, setSaveStates] = useState({});
  const savedFor = allAccounts ? 'ALL' : account;
  const savedNameOf = (k) =>
    labels[tags[k]] || (k === portfolioAt ? names[k] : nameFromRows(parsed[k].weights));
  const savedMatch = (k) => {
    const name = savedNameOf(k).toLowerCase();
    return savedMixes.find((m) => m.name.toLowerCase() === name) || null;
  };
  // Saved already: a saved mix of this name holding the same
  const holdingSig = (k) =>
    parsed[k].weights.map((w) => `${w.symbol}:${Math.round(w.share * 1000)}`).join();
  const isSaved = (k) => {
    const match = savedMatch(k);
    const sig = holdingSig(k);
    if (!sig) return false;
    if (saveStates[tags[k]]?.state === 'saved' && saveStates[tags[k]].sig === sig) return true;
    return Boolean(
      match && match.rows.map((r) => `${r.symbol}:${Math.round(r.weight * 10)}`).join() === sig,
    );
  };
  const saveStateOf = (k) => saveStates[tags[k]]?.state;
  const saveMix = async (k) => {
    if (!onSavedMix || result.state !== 'ready') return;
    const tag = tags[k];
    const sig = holdingSig(k);
    setSaveStates((prev) => ({ ...prev, [tag]: { state: 'saving', sig } }));
    const months = result.months;
    const ok = await onSavedMix({
      mix: {
        id: savedMatch(k)?.id || newMixId(),
        name: savedNameOf(k),
        rows: parsed[k].weights.map((w) => ({
          symbol: w.symbol,
          weight: Math.round(w.share * 1000) / 10,
        })),
        returnPct: result.stats[k].annualReturn * 100,
        yieldPct: (result.yields[k]?.value || 0) * 100,
        months: months.length,
        from: months[0],
        to: months[months.length - 1],
        account: savedFor,
      },
    });
    setSaveStates((prev) => ({ ...prev, [tag]: { state: ok ? 'saved' : 'failed', sig } }));
  };
  // A saved mix taken back in: a new mix with its name, or in place of the last when full
  // Where a saved mix is being compared already (the same holdings), or -1
  const shownAt = (saved) => {
    const sig = saved.rows.map((r) => `${r.symbol}:${Math.round(r.weight * 10)}`).join();
    return mixes.findIndex((_, k) => holdingSig(k) === sig);
  };
  // Tapped again, a saved mix being compared is taken out: never a second copy
  const toggleSaved = (saved) => {
    const at = shownAt(saved);
    if (at < 0) loadSaved(saved);
    else if (mixes.length > 1) removeMix(at);
  };
  const loadSaved = (saved) => {
    const rows = saved.rows.map((r) => ({ symbol: r.symbol, weight: String(r.weight) }));
    const at = mixes.length < MAX_MIXES ? mixes.length : mixes.length - 1;
    const nextMixes = [...mixes.slice(0, at), rows];
    const nextTags = fitTags(tags.slice(0, at), nextMixes.length);
    setMixes(nextMixes);
    setTags(nextTags);
    setLabels((prev) => ({ ...prev, [nextTags[at]]: saved.name }));
  };
  const ready = result.state === 'ready';
  const best = ready
    ? result.outcome.mixes.reduce(
        (b, m, k, all) => (m.endedHighest > all[b].endedHighest ? k : b),
        0,
      )
    : 0;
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
  // The ticker box being typed in, looked up with the app's stock and fund search
  const [symbolQuery, setSymbolQuery] = useState('');
  const symbolSearch = useSymbolSearch(symbolQuery);
  const onlineSymbols = useMemo(() => {
    const listed = new Set(suggestions);
    return (symbolSearch.results || []).filter(
      (r) => !listed.has(r.symbol) && !listed.has(r.symbol.replace(/\.TO$/, '')),
    );
  }, [symbolSearch.results, suggestions]);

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
            <span key={k} className={styles.summaryMix} style={{ '--mix-color': colors[k] }}>
              <span className={styles.summaryName}>
                <span className={styles.swatch} aria-hidden="true" />
                {names[k]}
              </span>
              <span className={styles.summaryRows}>
                <MixChips rows={rows} />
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
              addedText,
              `${years} ${years === 1 ? 'year' : 'years'}`,
              accountLabel(account),
            ].join(' · ')}
          </span>
        </span>
        <span className={styles.summaryEdit}>
          <SlidersHorizontal size={14} aria-hidden="true" />
          Edit mixes
        </span>
      </button>

      {suggested && (
        <div className={styles.panel}>
          <div className={`${styles.panelHead} ${suggestOpen ? '' : styles.panelHeadFolded}`}>
            <div>
              <h3 className={styles.subTitle}>
                <button
                  type="button"
                  className={styles.foldBtn}
                  aria-expanded={suggestOpen}
                  aria-controls="mix-suggestions"
                  onClick={() => setSuggestOpen((open) => !open)}
                >
                  Suggestions from your {accountWord}
                  <ChevronDown
                    size={16}
                    aria-hidden="true"
                    className={suggestOpen ? styles.foldOpen : undefined}
                  />
                </button>
              </h3>
              {suggestOpen && (
                <p className={styles.note}>
                  Your holdings reweighted for less or more risk. Lower and medium add ZAG, a broad
                  Canadian bond fund. Worked out from past prices: an illustration, not advice.
                </p>
              )}
            </div>
            <span className={styles.panelActions}>
              {mixesBefore && (
                <button type="button" className={styles.linkBtn} onClick={backToMixes}>
                  <Undo2 size={14} aria-hidden="true" /> Back to your mixes
                </button>
              )}
              {suggestOpen && suggested.state === 'ready' && (
                <button
                  type="button"
                  className={styles.linkBtn}
                  onClick={() => trySuggested(suggested.levels.slice(1).map((level) => level.rows))}
                >
                  Compare all three
                </button>
              )}
            </span>
          </div>
          {suggestOpen && (
            <div id="mix-suggestions">
              {suggested.state === 'loading' && (
                <p className={styles.note}>Working them out from your holdings…</p>
              )}
              {suggested.state === 'none' && (
                <p className={styles.note}>
                  There aren&rsquo;t enough prices for your holdings to suggest anything yet.
                </p>
              )}
              {suggested.state === 'ready' && (
                <>
                  <div className={styles.levels}>
                    {suggested.levels.map((level) => (
                      <article key={level.key} className={styles.level} aria-label={level.label}>
                        <p className={styles.levelName}>{level.label}</p>
                        <p className={styles.levelRows}>
                          <MixChips rows={level.rows} max={6} />
                        </p>
                        {level.stats && (
                          <dl className={styles.levelFacts}>
                            <div>
                              <dt>Ups and downs</dt>
                              <dd>{pct(level.stats.volatility, 1)} a year</dd>
                            </div>
                            <div>
                              <dt>Return</dt>
                              <dd>{pct(level.stats.annualReturn, 1, true)} a year</dd>
                            </div>
                          </dl>
                        )}
                        {level.key === 'current' && (
                          <span className={styles.levelNow}>What you hold now</span>
                        )}
                        {level.key !== 'current' && (
                          <button
                            type="button"
                            className={styles.linkBtn}
                            aria-label={`Compare ${level.label.toLowerCase()} with your ${accountWord}`}
                            onClick={() => trySuggested([suggested.levels[0].rows, level.rows])}
                          >
                            Compare with mine
                          </button>
                        )}
                      </article>
                    ))}
                  </div>
                  <p className={styles.note}>
                    {suggested.months.length >= 12
                      ? `Ups and downs and returns from ${monthLabel(suggested.months[0])} to ${monthLabel(suggested.months[suggested.months.length - 1])}, in Canadian dollars with dividends reinvested.`
                      : 'Too few months of prices in common to show their ups and downs.'}
                    {suggested.left.length > 0 &&
                      ` Left out, with no prices or under a year of them: ${suggested.left.join(', ')}.`}
                  </p>
                </>
              )}
            </div>
          )}
        </div>
      )}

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
          {result.young.length
            ? `${result.young.map((s) => s.replace(/\.TO$/, '')).join(', ')} ${result.young.length > 1 ? 'have' : 'has'} less than a year of prices, too little to compare. Take ${result.young.length > 1 ? 'them' : 'it'} out or swap for an older fund.`
            : 'These securities have less than a year of prices in common, too little to compare.'}
        </p>
      )}

      {ready && result.pending.length > 0 && (
        <p className={styles.leftOut} role="status" aria-live="polite">
          Still loading {result.pending.map((s) => s.replace(/\.TO$/, '')).join(', ')}: shown
          without {result.pending.length > 1 ? 'them' : 'it'} for now, and worked out again as{' '}
          {result.pending.length > 1 ? 'they arrive' : 'it arrives'}.
        </p>
      )}
      {ready && result.left.length > 0 && (
        <p className={styles.leftOut} role="status">
          Left out:{' '}
          {result.left
            .map(
              (l) =>
                `${l.symbol.replace(/\.TO$/, '')} (${l.why === 'none' ? 'no prices found' : 'under a year of prices'})`,
            )
            .join(', ')}
          . The rest of each mix is scaled up to make 100%.
        </p>
      )}
      {ready && result.limit && (
        <p className={styles.leftOut} role="status">
          These mixes go back only to {monthLabel(result.months[0])} ({span(result.months.length)}):{' '}
          {result.limit.shares
            .map(
              ({ symbol, mixes: inMixes }) =>
                `${symbol.replace(/\.TO$/, '')} (${inMixes
                  .map(({ k, share }) => `${pct(share, share < 0.1 ? 1 : 0)} of ${names[k]}`)
                  .join(', ')})`,
            )
            .join(', ')}{' '}
          {result.limit.symbols.length > 1 ? 'have' : 'has'} prices only from then.{' '}
          <button
            type="button"
            className={styles.linkBtn}
            onClick={() => leaveOut(result.limit.symbols)}
          >
            Leave {result.limit.symbols.length > 1 ? 'them' : 'it'} out to look back to{' '}
            {monthLabel(result.limit.from)} ({span(result.limit.months)})
          </button>
        </p>
      )}
      {ready && result.chosen.length > 0 && (
        <p className={styles.leftOut} role="status">
          Left out by you, to look further back:{' '}
          {result.chosen.map((sym, i) => (
            <span key={sym}>
              {i > 0 && ', '}
              {sym.replace(/\.TO$/, '')}{' '}
              <button type="button" className={styles.linkBtn} onClick={() => putBack(sym)}>
                Put back
              </button>
            </span>
          ))}
          . The rest of each mix is scaled up to make 100%.
        </p>
      )}
      {ready && (
        <>
          <div className={styles.results}>
            {mixes.length === 1 ? (
              <p className={styles.verdict}>
                Over {years} year{years > 1 ? 's' : ''}, <strong>{names[0]}</strong> ended at a
                typical <strong>{money(result.outcome.mixes[0].typical)}</strong> in{' '}
                {MIX_RUNS.toLocaleString('en-CA')} replays of the past months. Add a mix to compare.
              </p>
            ) : (
              <p className={styles.verdict}>
                Over {years} year{years > 1 ? 's' : ''}, <strong>{names[best]}</strong> ended
                highest in <strong>{pct(result.outcome.mixes[best].endedHighest, 0)}</strong> of{' '}
                {MIX_RUNS.toLocaleString('en-CA')} replays of the past months
                {mixes.length === 2
                  ? `; ${names[1 - best]} in ${pct(result.outcome.mixes[1 - best].endedHighest, 0)}.`
                  : '.'}
              </p>
            )}
            <div className={styles.tiles}>
              {result.outcome.mixes.map((m, k) => (
                <article
                  key={tags[k]}
                  className={`${styles.tile} ${k === best ? styles.tileBest : ''} ${mixes.length > 1 ? styles.tileDraggable : ''} ${dragFrom !== null && dragFrom !== k ? styles.dropTarget : ''}`}
                  style={{ '--mix-color': colors[k] }}
                  aria-label={names[k]}
                  title={mixes.length > 1 ? 'Drag to change the order' : undefined}
                  draggable={mixes.length > 1}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', names[k]);
                    setDragFrom(k);
                  }}
                  onDragOver={(e) => {
                    if (dragFrom !== null) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragFrom !== null) moveMix(dragFrom, k);
                    setDragFrom(null);
                  }}
                  onDragEnd={() => setDragFrom(null)}
                >
                  <div className={styles.tileHead}>
                    <span className={styles.mixName}>
                      <span className={styles.swatch} aria-hidden="true" />
                      {names[k]}
                    </span>
                    <span className={styles.tileActions}>
                      {k === best && mixes.length > 1 && (
                        <span className={styles.badge}>Most often ahead</span>
                      )}
                      {onSavedMix && (
                        <button
                          type="button"
                          className={`${styles.saveBtn} ${isSaved(k) ? styles.saveDone : ''}`}
                          aria-label={`Save ${names[k]} for My plan`}
                          title={
                            saveStateOf(k) === 'failed'
                              ? 'Could not save. Try again.'
                              : isSaved(k)
                                ? 'Saved. Save again to update it'
                                : 'Save, to use its return in My plan'
                          }
                          disabled={
                            saveStateOf(k) === 'saving' ||
                            (!savedMatch(k) && savedMixes.length >= MAX_SAVED_MIXES)
                          }
                          onClick={() => saveMix(k)}
                        >
                          {isSaved(k) ? (
                            <BookmarkCheck size={14} aria-hidden="true" />
                          ) : (
                            <Bookmark size={14} aria-hidden="true" />
                          )}
                          {saveStateOf(k) === 'saving'
                            ? 'Saving…'
                            : isSaved(k)
                              ? 'Saved'
                              : saveStateOf(k) === 'failed'
                                ? 'Try again'
                                : 'Save'}
                        </button>
                      )}
                    </span>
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
                    {mixes.length > 1 && (
                      <div>
                        <dt>Ended highest</dt>
                        <dd>{pct(m.endedHighest, 0)}</dd>
                      </div>
                    )}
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
                  {onUseInPlan && isSaved(k) && savedMatch(k) && (
                    <button
                      type="button"
                      className={styles.usePlan}
                      onClick={() => onUseInPlan(savedMatch(k))}
                    >
                      Use in My plan
                      <ArrowUpRight size={13} aria-hidden="true" />
                    </button>
                  )}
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

          <PillSwitch
            label="Results"
            value={resultTab}
            options={[
              ['ahead', 'Years ahead'],
              ['past', 'The past'],
            ]}
            onChange={setResultTab}
            className={styles.resultTabs}
          />

          {resultTab === 'ahead' && (
            <>
              <div className={styles.panel}>
                <div className={styles.panelHead}>
                  <h3 className={styles.subTitle}>
                    The next {years} {years === 1 ? 'year' : 'years'}, typical
                  </h3>
                  <ChartViewSwitch value={chartView} onChange={setChartView} />
                </div>
                <AheadChart
                  outcome={result.outcome}
                  names={names}
                  colors={colors}
                  start={result.startAmount}
                  monthly={result.monthlyAmount}
                  view={chartView}
                  fmt={fmt}
                />
                <p className={styles.chartNote}>
                  The middle of 2,000 replays of the past months for each year: half ended higher
                  and half lower.
                  {chartView === 'gain' ? ' Gain is the amount less the money put in by then.' : ''}
                </p>
              </div>

              <div className={styles.panel}>
                <h3 className={styles.subTitle}>The range after {years} years</h3>
                <OutcomeRanges outcome={result.outcome} names={names} colors={colors} fmt={fmt} />
              </div>

              <div className={styles.panel}>
                <h3 className={styles.subTitle}>Year by year: value, gain and dividends</h3>
                <div className={styles.tableScroll}>
                  <table className={styles.table}>
                    <caption className={styles.srOnly}>
                      The dividends each mix would pay in each year ahead, typical
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Year</th>
                        <th scope="col" className={styles.moneyCol}>
                          Money in so far
                          <span className={styles.yearNote}>
                            {money(result.startAmount)} to start
                            {result.monthlyAmount > 0 ? ` + ${addedText}` : ''}
                          </span>
                        </th>
                        {names.map((name, k) => (
                          <th key={tags[k]} scope="col" style={{ '--mix-color': colors[k] }}>
                            <span className={styles.swatch} aria-hidden="true" />
                            {name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {shownYears(years).map((y) => {
                        // Year 1 is the year from now: the next calendar year
                        const thisYear = new Date().getFullYear();
                        const moneyIn = result.startAmount + result.monthlyAmount * 12 * y;
                        return (
                          <tr key={y}>
                            <th scope="row">
                              Year {y} ({thisYear + y})
                              {/* On a phone the money in goes here, its column left out */}
                              <span className={`${styles.yearNote} ${styles.moneyInline}`}>
                                {money(moneyIn)} in
                              </span>
                            </th>
                            <td className={`tabular-nums ${styles.moneyCol}`}>{money(moneyIn)}</td>
                            {names.map((name, k) => {
                              const paid = result.dividendYears[k].years[y - 1].paid;
                              const value = result.outcome.mixes[k].byYear[y - 1].typical;
                              return (
                                <td key={tags[k]} className="tabular-nums">
                                  {money(value)}
                                  <span
                                    className={`${styles.yearReturn} ${value < moneyIn ? styles.yearDown : ''}`}
                                  >
                                    {signedMoney(value - moneyIn)} gain
                                  </span>
                                  <span className={styles.yearNote}>
                                    {money(paid)} a year in dividends · {money(paid / 12)} a month
                                  </span>
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                      <tr className={styles.totalRow}>
                        <th scope="row">Total dividends over {years} years</th>
                        <td className={styles.moneyCol} />
                        {names.map((name, k) => (
                          <td key={tags[k]} className="tabular-nums">
                            {money(result.dividendYears[k].total)}
                          </td>
                        ))}
                      </tr>
                    </tbody>
                  </table>
                </div>
                <p className={styles.note}>
                  The typical value at the end of each year (the middle of the replays), the gain
                  over the money in by then, and the dividends at today&rsquo;s yield, after any tax
                  withheld. The money in is the amounts in Edit mixes. The dividends grow with the
                  value; the yield itself can change.
                </p>
              </div>
            </>
          )}

          {resultTab === 'past' && (
            <>
              <div className={styles.panel}>
                <div className={styles.panelHead}>
                  <h3 className={styles.subTitle}>
                    {result.pastReal
                      ? `What your real deposits${allAccounts ? '' : ` to your ${accountWord}`} would have done`
                      : `What ${money(Number(start) || 0)}${Number(added) > 0 ? ` and ${addedText}` : ''} would have done, ${result.pastMonths[0].slice(0, 4)} to ${result.pastMonths.at(-1).slice(0, 4)}`}
                  </h3>
                  <ChartViewSwitch value={chartView} onChange={setChartView} />
                </div>
                {deposits?.[allAccounts ? 'ALL' : account]?.size > 0 && (
                  <PillSwitch
                    label="Money in the past"
                    value={pastMoney}
                    options={[
                      ['real', 'Your real deposits'],
                      ['typed', `Last ${years} ${years === 1 ? 'year' : 'years'}`],
                    ]}
                    onChange={setPastMoney}
                    className={styles.pastMoney}
                  />
                )}
                {!result.pastReal && (
                  <p className={styles.chartNote}>
                    {monthLabel(result.pastMonths[0])} to {monthLabel(result.pastMonths.at(-1))}
                    {result.pastShort
                      ? `: the prices of these mixes go back only this far, ${span(result.pastMonths.length)}, not the ${years} years picked.`
                      : `, the last ${years} whole ${years === 1 ? 'year' : 'years'}.`}{' '}
                    {result.pastMonths.at(-1) < result.months.at(-1) &&
                      `${result.months.at(-1).slice(0, 4)} shows once December is over. `}
                    {result.pastStandIns.length > 0 &&
                      `Stand-ins for the years before a fund began: ${result.pastStandIns
                        .map(
                          (x) =>
                            `${standInName(x.parts)} for ${x.symbol.replace(/\.(TO|NE)$/, '')} until ${monthLabel(x.until)}`,
                        )
                        .join(', ')}, older funds on the same index. `}
                    {result.pastSpread.length > 0 &&
                      `Prices only from: ${result.pastSpread
                        .map((x) => `${x.symbol.replace(/\.TO$/, '')} ${monthLabel(x.from)}`)
                        .join(
                          ', ',
                        )}. Before that, each one's share is spread over the rest of its mix, in their proportions. `}
                    Change the years in Edit mixes to look back further or less far.
                  </p>
                )}
                {pastMoney === 'real' && !result.pastReal && (
                  <p className={styles.chartNote}>
                    No deposits to your {accountWord} on record, so the amounts in Edit mixes are
                    used.
                  </p>
                )}
                {chartView === 'gain' ? (
                  <>
                    {/* The deposits are the same for every mix and dwarf what sets them apart, so
                    the gain over them shows the difference */}
                    <PastChart
                      months={[previousMonth(result.pastMonths[0]), ...result.pastMonths]}
                      label="What each mix gained over the money put in"
                      gain
                      format={signedMoney}
                      fmt={fmt}
                      lines={result.past.map((values, k) => ({
                        name: names[k],
                        color: colors[k],
                        values: values.map((v, i) => v - result.pastMoneyIn[i]),
                      }))}
                    />
                    <p className={styles.chartNote}>
                      Value less the money put in by that month. $0 is breaking even.
                    </p>
                  </>
                ) : (
                  <PastChart
                    months={[previousMonth(result.pastMonths[0]), ...result.pastMonths]}
                    label="What each mix would have grown to"
                    format={money}
                    fmt={fmt}
                    lines={result.past.map((values, k) => ({
                      name: names[k],
                      color: colors[k],
                      values,
                    }))}
                  />
                )}
              </div>

              <div className={styles.panel}>
                <h3 className={styles.subTitle}>Year by year</h3>
                <div className={styles.tableScroll}>
                  <table className={styles.table}>
                    <caption className={styles.srOnly}>The past run, a year at a time</caption>
                    <thead>
                      <tr>
                        <th scope="col">Year</th>
                        <th scope="col" className={styles.moneyCol}>
                          Money in so far
                          <span className={styles.yearNote}>
                            {result.pastReal
                              ? 'your deposits less withdrawals'
                              : `${money(result.startAmount)} to start${result.monthlyAmount > 0 ? ` + ${addedText}` : ''}`}
                          </span>
                        </th>
                        {names.map((name, k) => (
                          <th key={tags[k]} scope="col" style={{ '--mix-color': colors[k] }}>
                            <span className={styles.swatch} aria-hidden="true" />
                            {name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {result.pastYears[0].map((y, i) => (
                        <tr key={y.to}>
                          <th scope="row">
                            {y.year}
                            {y.months !== 12 && (
                              <span className={styles.yearNote}>
                                {y.from === y.to
                                  ? monthLabel(y.from)
                                  : `${monthLabel(y.from).split(' ')[0]} – ${monthLabel(y.to).split(' ')[0]}`}
                                , {y.months} month{y.months > 1 ? 's' : ''}
                              </span>
                            )}
                            {/* On a phone the money in goes here, its column left out */}
                            <span className={`${styles.yearNote} ${styles.moneyInline}`}>
                              {money(y.putIn)} in
                            </span>
                          </th>
                          <td className={`tabular-nums ${styles.moneyCol}`}>
                            {money(y.putIn)}
                            <span className={styles.yearNote}>
                              {signedMoney(
                                y.putIn -
                                  (i > 0 ? result.pastYears[0][i - 1].putIn : result.pastStart),
                              )}{' '}
                              {y.months !== 12 ? 'in these months' : 'that year'}
                            </span>
                          </td>
                          {result.pastYears.map((years, k) => {
                            const row = years[i];
                            return (
                              <td key={tags[k]} className="tabular-nums">
                                {money(row.value)}
                                <span
                                  className={`${styles.yearReturn} ${row.returnRate < 0 ? styles.yearDown : ''}`}
                                >
                                  {pct(row.returnRate, 1, true)}
                                  {y.months !== 12 ? ` in these ${y.months} months` : ' that year'}
                                </span>
                                <span className={styles.yearNote}>
                                  {signedMoney(row.value - row.putIn)} over the money in
                                </span>
                                <span className={styles.yearNote}>
                                  {money(row.dividends)} in dividends
                                </span>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className={styles.chartNote}>
                  {result.pastReal
                    ? `Your real money: ${result.pastStart > 0 ? `${money(result.pastStart)} put in before ${monthLabel(result.pastMonths[0])}, then` : `from your first deposit, in ${monthLabel(result.pastMonths[0])},`} each month's deposits less withdrawals, as if each mix had held it.`
                    : `Not what you put in: the amounts in Edit mixes (${money(result.startAmount)} at the start${result.monthlyAmount > 0 ? `, then ${addedText}` : ''}), as if put into each mix back then.`}{' '}
                  Each year shows the mix&rsquo;s value at its end, its own return that year
                  (dividends in, deposits aside), and the dividends it paid. The yearly return,
                  past, is these years averaged, with the ups and downs smoothed out.
                  {result.pastReal && Math.abs(result.pastLater) >= 1 && (
                    <>
                      {' '}
                      Not in yet: {signedMoney(result.pastLater)} put in since{' '}
                      {monthLabel(result.pastMonths.at(-1))}. The past ends with the last month that
                      is over, so a month under way waits until it ends.
                    </>
                  )}
                </p>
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
                          <th key={tags[k]} scope="col" style={{ '--mix-color': colors[k] }}>
                            <span className={styles.swatch} aria-hidden="true" />
                            {name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    {TABLE_GROUPS(years, fmt).map(({ title, rows }) => (
                      <tbody key={title}>
                        <tr className={styles.groupRow}>
                          <th scope="rowgroup" colSpan={names.length + 1}>
                            {title}
                          </th>
                        </tr>
                        {rows
                          // With one mix there is nothing to be ahead of
                          .filter(([label]) => names.length > 1 || label !== 'Ended highest')
                          .map(([label, cell, indent], i) => (
                            // Labels repeat across rows ('a month'), so the place in the group is the key
                            <tr key={`${title}-${i}`}>
                              <th scope="row" className={indent ? styles.indent : undefined}>
                                {label}
                              </th>
                              {names.map((name, k) => (
                                <td key={tags[k]} className="tabular-nums">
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
            </>
          )}

          <ul className={styles.footnotes}>
            <li>
              ETF prices already have the expense ratio taken out, so it is shown but not subtracted
              again. Each mix is put back to its weights every month.
            </li>
            <li>
              {account === HELD_ACCOUNT
                ? heldNote(result.heldShares, held.overall)
                : result.withheld.length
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
              <strong>{names[best]}</strong>
              {mixes.length > 1
                ? ` ended highest in ${pct(result.outcome.mixes[best].endedHighest, 0)} of replays ·`
                : ':'}{' '}
              typical {money(result.outcome.mixes[best].typical)} in {years} years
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
            {/* The same boxes as on My plan */}
            <label className={`${calc.field} ${styles.startField}`}>
              <span className={calc.label}>Start with</span>
              <span className={calc.inputWrap}>
                <span className={calc.affix}>$</span>
                <input
                  id="mix-start"
                  aria-label="Start with"
                  className={calc.input}
                  inputMode="decimal"
                  value={withCommas(shownAmount(start))}
                  onChange={(e) => typeStart(keptAmount(amountTyped(e.target.value)))}
                />
              </span>
            </label>
            <div className={`${calc.field} ${styles.addField}`}>
              <span className={calc.label}>Add</span>
              <div className={calc.addRow}>
                <span className={calc.inputWrap}>
                  <span className={calc.affix}>$</span>
                  <input
                    id="mix-monthly"
                    aria-label={every === 'year' ? 'Add each year' : 'Add each month'}
                    className={calc.input}
                    inputMode="decimal"
                    value={withCommas(shownAmount(added))}
                    onChange={(e) => typeMonthly(keptAmount(amountTyped(e.target.value)))}
                  />
                </span>
                <div className={calc.segments} role="group" aria-label="How often">
                  {[
                    ['month', 'Each month'],
                    ['year', 'Each year'],
                  ].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={every === value}
                      className={`${calc.segment} ${every === value ? calc.segmentActive : ''}`}
                      onClick={() => chooseEvery(value)}
                    >
                      <strong>{label}</strong>
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className={`${calc.field} ${styles.startField}`}>
              <span className={calc.label} id="mix-years-label">
                Years
                {/* The number picked, also while the slider is dragged */}
                <span className={calc.yearsValue} aria-hidden="true">
                  {years} {years === 1 ? 'year' : 'years'}
                </span>
              </span>
              <div className={calc.segments} role="group" aria-labelledby="mix-years-label">
                {YEAR_PRESETS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={years === value}
                    className={`${calc.segment} ${years === value ? calc.segmentActive : ''}`}
                    onClick={() => pickYears(value)}
                  >
                    <strong>{value}</strong>
                  </button>
                ))}
              </div>
              <input
                className={calc.slider}
                type="range"
                min="1"
                max="50"
                aria-label="Years"
                aria-valuetext={`${years} ${years === 1 ? 'year' : 'years'}`}
                value={years}
                onChange={(e) => pickYears(Number(e.target.value))}
              />
            </div>
            {canBeFromPlan && (
              <p className={styles.fromPlan} role="status">
                {fromPlanNote({
                  fromPlan,
                  planMonthly,
                  planYearly,
                  every,
                  planYears,
                  accountWord,
                  hasPlan: Boolean(plan),
                  fmt,
                })}
                {!allFromPlan && (
                  <button type="button" className={styles.linkBtn} onClick={backToPlan}>
                    <Undo2 size={14} aria-hidden="true" /> Back to plan amounts
                  </button>
                )}
              </p>
            )}
            <div className={styles.field}>
              <span className={styles.fieldLabel} aria-hidden="true">
                My portfolio
              </span>
              <PillSwitch
                label="My portfolio"
                value={scope}
                options={[
                  ['account', 'This account type'],
                  ['all', 'All my accounts'],
                ]}
                onChange={pickScope}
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
                options={[
                  ...(allAccounts ? [[HELD_ACCOUNT, accountLabel(HELD_ACCOUNT)]] : []),
                  ...MIX_ACCOUNTS.map((a) => [a.value, a.label]),
                ]}
                onChange={setAccount}
                className={styles.pills}
              />
            </div>
          </div>

          <datalist id="mix-symbols">
            {suggestions.map((s) => (
              <option key={s} value={s} />
            ))}
            {onlineSymbols.map((r) => (
              <option key={`s-${r.symbol}`} value={r.symbol} label={r.name} />
            ))}
          </datalist>

          {savedMixes.length > 0 && (
            <div className={styles.savedList} role="group" aria-labelledby="saved-mixes-label">
              <span className={styles.fieldLabel} id="saved-mixes-label">
                Saved mixes{' '}
                <span className={styles.savedHint}>
                  · tap to compare, tap again to take out
                  {mixes.length >= MAX_MIXES ? '; a new one takes the last place' : ''}
                </span>
              </span>
              <span className={styles.chips}>
                {savedMixes.map((m) => (
                  <span key={m.id} className={styles.savedChip}>
                    <button
                      type="button"
                      className={`${styles.savedLoad} ${shownAt(m) >= 0 ? styles.savedShown : ''}`}
                      aria-label={`Compare ${m.name}`}
                      aria-pressed={shownAt(m) >= 0}
                      title={
                        shownAt(m) >= 0
                          ? mixes.length > 1
                            ? 'Being compared: tap to take it out'
                            : 'Being compared'
                          : 'Tap to compare it'
                      }
                      onClick={() => toggleSaved(m)}
                    >
                      <strong>
                        {shownAt(m) >= 0 && <Check size={12} aria-hidden="true" />}
                        {m.name}
                      </strong>
                      <span>
                        {SAVED_FOR[m.account] || 'Any account'} · {m.returnPct}% a year
                      </span>
                    </button>
                    {onUseInPlan && (
                      <button
                        type="button"
                        className={styles.iconBtn}
                        aria-label={`Use ${m.name} in My plan`}
                        title="Use its return in My plan"
                        onClick={() => {
                          closeEdit();
                          onUseInPlan(m);
                        }}
                      >
                        <ArrowUpRight size={14} aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      className={styles.iconBtn}
                      aria-label={`Delete saved mix ${m.name}`}
                      title="Delete"
                      onClick={() => onSavedMix?.({ removeId: m.id })}
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </span>
            </div>
          )}

          <div className={styles.mixes}>
            {mixes.map((rows, k) => {
              const total = parsed[k].total;
              const off = Math.abs(total - 100) > 0.001;
              return (
                <fieldset
                  key={tags[k]}
                  className={`${styles.mix} ${dragFrom !== null && dragFrom !== k ? styles.dropTarget : ''}`}
                  style={{ '--mix-color': colors[k] }}
                  aria-labelledby={`mix-name-${k}`}
                  draggable={dragArmed === k}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = 'move';
                    setDragFrom(k);
                  }}
                  onDragOver={(e) => {
                    if (dragFrom !== null) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragFrom !== null) moveMix(dragFrom, k);
                    setDragFrom(null);
                    setDragArmed(null);
                  }}
                  onDragEnd={() => {
                    setDragFrom(null);
                    setDragArmed(null);
                  }}
                >
                  <div className={styles.mixHead}>
                    <span className={styles.mixTitle}>
                      <span id={`mix-name-${k}`} className={styles.mixName}>
                        {mixes.length > 1 && (
                          <span
                            className={styles.dragHandle}
                            title="Drag to change the order"
                            aria-hidden="true"
                            onPointerDown={() => setDragArmed(k)}
                            onPointerUp={() => setDragArmed(null)}
                          >
                            <GripVertical size={14} />
                          </span>
                        )}
                        <span className={styles.swatch} aria-hidden="true" />
                        {renaming === k ? (
                          <input
                            className={styles.renameInput}
                            aria-label={`Name of ${names[k]}`}
                            defaultValue={labels[tags[k]] || names[k]}
                            maxLength={MAX_MIX_LABEL}
                            autoFocus
                            onFocus={(e) => e.target.select()}
                            onBlur={(e) => rename(k, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                rename(k, e.currentTarget.value);
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                e.stopPropagation();
                                setRenaming(null);
                              }
                            }}
                          />
                        ) : (
                          <>
                            <span className={styles.nameText} title={names[k]}>
                              {names[k]}
                            </span>
                            <button
                              type="button"
                              className={`${styles.iconBtn} ${styles.renameBtn}`}
                              aria-label={`Rename ${names[k]}`}
                              title="Rename"
                              onClick={() => setRenaming(k)}
                            >
                              <Pencil size={13} aria-hidden="true" />
                            </button>
                          </>
                        )}
                      </span>
                      <span className={off ? styles.totalOff : styles.total} aria-live="polite">
                        {totalText(total)}
                      </span>
                    </span>
                    <span className={styles.headActions}>
                      {onSavedMix && (
                        <button
                          type="button"
                          className={`${styles.addRow} ${isSaved(k) ? styles.saveDone : ''}`}
                          aria-label={`Save ${names[k]}`}
                          title={
                            result.state !== 'ready'
                              ? 'Save, once the results are in'
                              : saveStateOf(k) === 'failed'
                                ? 'Could not save. Try again.'
                                : isSaved(k)
                                  ? 'Saved. Save again to update it'
                                  : 'Save, to use its return in My plan'
                          }
                          disabled={
                            result.state !== 'ready' ||
                            parsed[k].weights.length === 0 ||
                            saveStateOf(k) === 'saving' ||
                            (!savedMatch(k) && savedMixes.length >= MAX_SAVED_MIXES)
                          }
                          onClick={() => saveMix(k)}
                        >
                          {isSaved(k) ? (
                            <BookmarkCheck size={15} aria-hidden="true" />
                          ) : (
                            <Bookmark size={15} aria-hidden="true" />
                          )}
                        </button>
                      )}
                      {/* At the top, so a long mix needs no scrolling to it; the new row goes last,
                          opened to and in view */}
                      <button
                        type="button"
                        className={styles.addRow}
                        aria-label="Add a security"
                        title="Add a security"
                        disabled={rows.length >= MAX_MIX_ROWS}
                        onClick={() => {
                          setMixes((prev) =>
                            prev.map((r, mk) =>
                              mk !== k ? r : [...r, { symbol: '', weight: '' }],
                            ),
                          );
                          if (rows.length + 1 > FOLD_AT + 1)
                            setUnfolded((prev) => new Set(prev).add(tags[k]));
                          focusRow.current = { k, i: rows.length };
                        }}
                      >
                        <Plus size={16} aria-hidden="true" />
                      </button>
                      {mixes.length > 1 ? (
                        <button
                          type="button"
                          className={styles.deleteMix}
                          aria-label={`Remove ${names[k]}`}
                          title={`Remove ${names[k]}`}
                          onClick={() => removeMix(k)}
                        >
                          <Trash2 size={15} aria-hidden="true" />
                        </button>
                      ) : (
                        // The last mix is emptied, with its name, to fill again
                        <button
                          type="button"
                          className={styles.deleteMix}
                          aria-label={`Clear ${names[k]}`}
                          title={`Clear ${names[k]}`}
                          disabled={rows.length === 1 && !rows[0].symbol && !labels[tags[k]]}
                          onClick={() => {
                            setLabels((prev) => {
                              const next = { ...prev };
                              delete next[tags[k]];
                              return next;
                            });
                            setMixes([[{ symbol: '', weight: '100' }]]);
                          }}
                        >
                          <Trash2 size={15} aria-hidden="true" />
                        </button>
                      )}
                    </span>
                  </div>
                  <div className={styles.totalBar} aria-hidden="true">
                    <span
                      className={off ? styles.totalFillOff : styles.totalFill}
                      style={{ width: `${Math.min(100, total)}%` }}
                    />
                  </div>
                  <div className={styles.rows}>
                    {(rows.length > FOLD_AT + 1 && !unfolded.has(tags[k])
                      ? rows.slice(0, FOLD_AT)
                      : rows
                    ).map((row, i) => (
                      <Fragment key={i}>
                        <div className={styles.row}>
                          <input
                            id={`mix-${k}-ticker-${i}`}
                            className={styles.symbol}
                            list="mix-symbols"
                            value={row.symbol}
                            placeholder="Ticker"
                            aria-label={`${names[k]} ticker ${i + 1}`}
                            autoCapitalize="characters"
                            spellCheck={false}
                            onFocus={(e) => setSymbolQuery(e.target.value)}
                            onChange={(e) => {
                              setRow(k, i, { symbol: e.target.value.toUpperCase() });
                              setSymbolQuery(e.target.value);
                            }}
                          />
                          <span className={styles.weightWrap}>
                            <input
                              className={styles.weight}
                              inputMode="decimal"
                              value={row.weight}
                              placeholder="0"
                              aria-label={`${names[k]} weight ${i + 1} in percent`}
                              onChange={(e) =>
                                setRow(k, i, { weight: amountTyped(e.target.value) })
                              }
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
                        {twinOf(row.symbol) && (
                          <CheaperTwinNote
                            twin={twinOf(row.symbol)}
                            symbol={row.symbol}
                            action={
                              <button
                                type="button"
                                className={styles.linkBtn}
                                onClick={() => setRow(k, i, { symbol: twinOf(row.symbol).symbol })}
                              >
                                Use {twinOf(row.symbol).symbol.replace(/\.TO$/, '')} instead
                              </button>
                            }
                          />
                        )}
                      </Fragment>
                    ))}
                    {rows.length > FOLD_AT + 1 && (
                      <button
                        type="button"
                        className={styles.foldBtn}
                        aria-expanded={unfolded.has(tags[k])}
                        onClick={() => toggleFold(tags[k])}
                      >
                        {unfolded.has(tags[k]) ? (
                          <>
                            <ChevronDown size={14} aria-hidden="true" className={styles.foldUp} />
                            Show fewer
                          </>
                        ) : (
                          <>
                            <ChevronDown size={14} aria-hidden="true" />
                            Show all {rows.length} ({rows.length - FOLD_AT} more)
                          </>
                        )}
                      </button>
                    )}
                  </div>
                  <div className={styles.mixFoot}>
                    {mixes.length > 1 && (
                      <span className={styles.moveBtns}>
                        <button
                          type="button"
                          className={styles.moveBtn}
                          aria-label={`Move ${names[k]} earlier`}
                          title="Move earlier"
                          disabled={k === 0}
                          onClick={() => moveMix(k, k - 1)}
                        >
                          <ChevronLeft size={15} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className={styles.moveBtn}
                          aria-label={`Move ${names[k]} later`}
                          title="Move later"
                          disabled={k === mixes.length - 1}
                          onClick={() => moveMix(k, k + 1)}
                        >
                          <ChevronRight size={15} aria-hidden="true" />
                        </button>
                      </span>
                    )}
                    {holdingOptions.length > 0 && (
                      <button
                        type="button"
                        className={`${styles.linkBtn} ${isPortfolioMix(rows) ? styles.linkBtnDone : ''}`}
                        disabled={!portfolioRows.length || isPortfolioMix(rows)}
                        onClick={() => takePortfolio(k)}
                      >
                        {!portfolioRows.length ? (
                          `No holdings in your ${accountWord}`
                        ) : isPortfolioMix(rows) ? (
                          <>
                            <Check size={14} aria-hidden="true" /> Your {accountWord}
                          </>
                        ) : (
                          `Use my ${accountWord}`
                        )}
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
