"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { getInstrumentCatalogProfile } from "@/lib/market/etfCatalog";
import { SERIES_COLORS } from "@/lib/market/analyseMetrics";
import {
  commonMonths,
  growth,
  MAX_MIX_ROWS,
  MAX_MIXES,
  MIX_ACCOUNTS,
  MIX_RUNS,
  mixMonthlyReturns,
  mixStats,
  mixWeights,
  monthlyReturns,
  previousMonth,
  simulateMixes,
  trailingYield,
  weighted,
  withholdingFor,
} from "@/lib/market/portfolioMix";
import { formatCurrency } from "@/utils/format";
import styles from "./PortfolioMixCompare.module.css";

const MIX_NAMES = ["Mix A", "Mix B", "Mix C"];
const YEAR_CHOICES = [1, 2, 3, 5, 7, 10, 15, 20, 25, 30];
const DEFAULT_MIXES = [
  [
    { symbol: "VFV", weight: "50" },
    { symbol: "XEQT", weight: "30" },
    { symbol: "AAPL", weight: "20" },
  ],
  [
    { symbol: "VFV", weight: "80" },
    { symbol: "QQQM", weight: "20" },
  ],
];
// Fewer months than this give a range that leans on a few years of one market
const FEW_MONTHS = 60;
const PAD = { top: 12, right: 12, bottom: 28, left: 64 };

/** The symbol the prices are asked for: the catalog's (VFV is VFV.TO), else as typed. */
const lookupSymbol = (typed) => {
  const upper = String(typed || "")
    .trim()
    .toUpperCase();
  if (!upper) return "";
  return getInstrumentCatalogProfile(upper)?.symbol || upper;
};
const pct = (v, decimals = 1, signed = false) =>
  v === null || v === undefined || !Number.isFinite(v)
    ? "—"
    : `${signed && v > 0 ? "+" : ""}${(v * 100).toFixed(decimals)}%`;
const money = (v) => formatCurrency(v, "CAD", { decimals: 0 });
const monthLabel = (month) =>
  new Intl.DateTimeFormat("en-CA", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${month}-01T00:00:00Z`));
const span = (months) => {
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [
    y ? `${y} year${y > 1 ? "s" : ""}` : "",
    m ? `${m} month${m > 1 ? "s" : ""}` : "",
  ]
    .filter(Boolean)
    .join(" ");
};

function niceTicks(min, max, count = 4) {
  const range = max - min || Math.abs(max) || 1;
  const raw = range / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step =
    [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ||
    10 * power;
  const ticks = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step)
    ticks.push(v);
  return ticks;
}

/** Whole percents that add up to 100, from the holdings' market values (largest remainder). */
export function weightsFromHoldings(options = []) {
  const top = options
    .filter((o) => o.marketValueDisplay > 0)
    .slice(0, MAX_MIX_ROWS);
  const total = top.reduce((sum, o) => sum + o.marketValueDisplay, 0);
  if (!total) return [];
  const raw = top.map((o) => (o.marketValueDisplay / total) * 100);
  const floors = raw.map(Math.floor);
  let left = 100 - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((v, i) => [v - floors[i], i])
    .sort((a, b) => b[0] - a[0]);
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
    if (!el || typeof ResizeObserver === "undefined") return undefined;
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
  const ticks = niceTicks(Math.max(0, min * 0.95), max * 1.02);
  const lo = ticks[0];
  const hi = Math.max(ticks[ticks.length - 1], max);
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const n = months.length;
  const x = (i) => PAD.left + (n > 1 ? (i / (n - 1)) * plotW : 0);
  const y = (v) => PAD.top + plotH - ((v - lo) / (hi - lo || 1)) * plotH;
  const yearTicks = [];
  const every = Math.max(
    1,
    Math.ceil(n / 12 / Math.max(2, Math.floor(plotW / 56))),
  );
  months.forEach((m, i) => {
    if (m.endsWith("-01") && Number(m.slice(0, 4)) % every === 0)
      yearTicks.push({ i, label: m.slice(0, 4) });
  });
  const shown = hover ?? n - 1;
  return (
    <div ref={wrapRef}>
      <ul className={styles.legend} aria-label="Value on the date shown">
        <li className={styles.legendDate}>{monthLabel(months[shown])}</li>
        {lines.map((l) => (
          <li key={l.name}>
            <span
              className={styles.swatch}
              style={{ background: l.color }}
              aria-hidden="true"
            />
            {l.name}{" "}
            <strong className="tabular-nums">{money(l.values[shown])}</strong>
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
              {formatCurrency(t, "CAD", { compact: true, decimals: 0 })}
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
              .map(
                (v, i) =>
                  `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`,
              )
              .join("")}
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
            <span
              className={styles.swatch}
              style={{ background: colors[k] }}
              aria-hidden="true"
            />
            {names[k]}
          </span>
          <div
            className={styles.rangeTrack}
            title={`Low ${money(m.low)}, typical ${money(m.typical)}, high ${money(m.high)}`}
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
          <span className={`${styles.rangeValues} tabular-nums`}>
            {money(m.low)} · <strong>{money(m.typical)}</strong> ·{" "}
            {money(m.high)}
          </span>
        </div>
      ))}
      <p className={styles.note}>
        Bar: low to high (10th to 90th percentile). Dot: typical (median). Line:
        the {money(outcome.deposited)} put in.
      </p>
    </div>
  );
}

export function PortfolioMixCompare({ holdingOptions = [], catalog = [] }) {
  const [mixes, setMixes] = useState(DEFAULT_MIXES);
  const [years, setYears] = useState(10);
  const [start, setStart] = useState("10000");
  const [monthly, setMonthly] = useState("0");
  const [account, setAccount] = useState("TFSA");
  const [market, setMarket] = useState({});
  const [usdCad, setUsdCad] = useState(null);
  const requested = useRef(new Set());

  // The symbols, once typing has stopped for a moment
  const typedSymbols = useMemo(
    () =>
      [
        ...new Set(
          mixes.flatMap((rows) =>
            rows.map((r) => lookupSymbol(r.symbol)).filter(Boolean),
          ),
        ),
      ]
        .sort()
        .join(","),
    [mixes],
  );
  const [symbolsKey, setSymbolsKey] = useState(typedSymbols);
  useEffect(() => {
    const timer = setTimeout(() => setSymbolsKey(typedSymbols), 600);
    return () => clearTimeout(timer);
  }, [typedSymbols]);

  useEffect(() => {
    for (const symbol of symbolsKey.split(",").filter(Boolean)) {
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
        market[symbol]?.quote?.currency ||
          getInstrumentCatalogProfile(symbol)?.currency ||
          "CAD",
      ).toUpperCase(),
    [market],
  );
  const needsUsd = symbolsKey
    .split(",")
    .filter(Boolean)
    .some((s) => market[s] && currencyOf(s) === "USD");
  useEffect(() => {
    if (!needsUsd || usdCad) return;
    let live = true;
    fetch("/api/fx/usdcad?months=1")
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null)
      .then((json) => {
        if (live)
          setUsdCad(
            json?.rates && Object.keys(json.rates).length
              ? json.rates
              : { failed: true },
          );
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
    const symbols = [
      ...new Set(parsed.flatMap((p) => p.weights.map((w) => w.symbol))),
    ];
    if (parsed.some((p) => Math.abs(p.total - 100) > 0.001))
      return { state: "weights" };
    if (
      new Set(parsed.flatMap((p) => p.weights.map((w) => w.symbol))).size === 0
    )
      return { state: "weights" };
    const pending = symbols.filter((s) => !market[s]);
    if (pending.length) return { state: "loading" };
    const missing = symbols.filter(
      (s) => market[s].failed || !(market[s].history?.length >= 2),
    );
    if (missing.length) return { state: "missing", missing };
    const other = symbols.filter(
      (s) => !["CAD", "USD"].includes(currencyOf(s)),
    );
    if (other.length) return { state: "currency", other };
    if (symbols.some((s) => currencyOf(s) === "USD")) {
      if (!usdCad) return { state: "loading" };
      if (usdCad.failed) return { state: "fx" };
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
    if (months.length < 12) return { state: "short", months };
    const series = parsed.map((p) =>
      mixMonthlyReturns(p.weights, returnsBySymbol, months),
    );
    const startAmount = Math.max(0, Number(start) || 0);
    const monthlyAmount = Math.max(0, Number(monthly) || 0);
    const yieldOf = (s) => {
      const data = market[s];
      const asOf = data.history[data.history.length - 1]?.date;
      const y = trailingYield({
        dividends: data.dividends || [],
        price:
          data.quote?.price || data.history[data.history.length - 1]?.close,
        withholding: withholdingFor(s, currencyOf(s), account),
        asOf,
      });
      if (y !== null) return y;
      const listed = data.fundamentals?.dividendYieldPct;
      return listed === null || listed === undefined ? null : listed / 100;
    };
    const merOf = (s) => {
      const mer =
        market[s].fundamentals?.merPct ??
        getInstrumentCatalogProfile(s)?.merPct;
      if (mer !== null && mer !== undefined) return mer / 100;
      // A single stock has no expense ratio
      const type =
        market[s].quote?.instrumentType ||
        getInstrumentCatalogProfile(s)?.assetType;
      return /EQUITY|STOCK/i.test(String(type || "")) ? 0 : null;
    };
    return {
      state: "ready",
      months,
      stats: series.map((s) => mixStats(s)),
      past: series.map((s) =>
        growth(
          s.map((r) => r.total),
          { start: startAmount, monthly: monthlyAmount },
        ),
      ),
      outcome: simulateMixes(
        series.map((s) => s.map((r) => r.total)),
        { years, start: startAmount, monthly: monthlyAmount, runs: MIX_RUNS },
      ),
      yields: parsed.map((p) => weighted(p.weights, yieldOf)),
      mers: parsed.map((p) => weighted(p.weights, merOf)),
      withheld: symbols.filter(
        (s) => withholdingFor(s, currencyOf(s), account) > 0,
      ),
    };
  }, [parsed, market, currencyOf, usdCad, account, years, start, monthly]);

  const setRow = (k, i, patch) =>
    setMixes((prev) =>
      prev.map((rows, mk) =>
        mk !== k
          ? rows
          : rows.map((r, ri) => (ri === i ? { ...r, ...patch } : r)),
      ),
    );
  const names = mixes.map((_, k) => MIX_NAMES[k]);
  const colors = mixes.map((_, k) => SERIES_COLORS[k]);
  const ready = result.state === "ready";
  const best = ready
    ? result.outcome.mixes.reduce(
        (b, m, k, all) => (m.endedHighest > all[b].endedHighest ? k : b),
        0,
      )
    : 0;
  const suggestions = useMemo(
    () => [
      ...new Set([
        ...holdingOptions.map((o) => o.bare || o.symbol),
        ...catalog.map((c) => c.symbol.replace(/\.TO$/, "")),
      ]),
    ],
    [holdingOptions, catalog],
  );

  return (
    <section className={styles.wrap} aria-labelledby="mix-title">
      <div>
        <h2 id="mix-title" className={styles.title}>
          Compare portfolio mixes
        </h2>
        <p className={styles.note}>
          Put in the securities and their weights. Each mix is compared over the
          same past months, in Canadian dollars with dividends reinvested, then
          those months are replayed in random order for the years ahead.
        </p>
      </div>

      <datalist id="mix-symbols">
        {suggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>

      <div className={styles.mixes}>
        {mixes.map((rows, k) => {
          const total = parsed[k].total;
          return (
            <fieldset key={names[k]} className={styles.mix}>
              <legend className={styles.mixName}>
                <span
                  className={styles.swatch}
                  style={{ background: colors[k] }}
                  aria-hidden="true"
                />
                {names[k]}
              </legend>
              {mixes.length > 2 && (
                <button
                  type="button"
                  className={styles.removeMix}
                  aria-label={`Remove ${names[k]}`}
                  onClick={() =>
                    setMixes((prev) => prev.filter((_, mk) => mk !== k))
                  }
                >
                  <X size={14} aria-hidden="true" />
                </button>
              )}
              {rows.map((row, i) => (
                <div key={i} className={styles.row}>
                  <input
                    className={styles.symbol}
                    list="mix-symbols"
                    value={row.symbol}
                    placeholder="Ticker"
                    aria-label={`${names[k]} ticker ${i + 1}`}
                    autoCapitalize="characters"
                    onChange={(e) =>
                      setRow(k, i, { symbol: e.target.value.toUpperCase() })
                    }
                  />
                  <span className={styles.weightWrap}>
                    <input
                      className={styles.weight}
                      inputMode="decimal"
                      value={row.weight}
                      aria-label={`${names[k]} weight ${i + 1} in percent`}
                      onChange={(e) =>
                        setRow(k, i, {
                          weight: e.target.value.replace(/[^\d.]/g, ""),
                        })
                      }
                    />
                    %
                  </span>
                  <button
                    type="button"
                    className={styles.iconBtn}
                    aria-label={`Remove ${row.symbol || "row"} from ${names[k]}`}
                    disabled={rows.length <= 1}
                    onClick={() =>
                      setMixes((prev) =>
                        prev.map((r, mk) =>
                          mk !== k ? r : r.filter((_, ri) => ri !== i),
                        ),
                      )
                    }
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
              ))}
              <div className={styles.mixFoot}>
                <button
                  type="button"
                  className={styles.linkBtn}
                  disabled={rows.length >= MAX_MIX_ROWS}
                  onClick={() =>
                    setMixes((prev) =>
                      prev.map((r, mk) =>
                        mk !== k ? r : [...r, { symbol: "", weight: "" }],
                      ),
                    )
                  }
                >
                  <Plus size={14} aria-hidden="true" /> Add a security
                </button>
                {holdingOptions.length > 0 && (
                  <button
                    type="button"
                    className={styles.linkBtn}
                    onClick={() =>
                      setMixes((prev) =>
                        prev.map((r, mk) =>
                          mk !== k ? r : weightsFromHoldings(holdingOptions),
                        ),
                      )
                    }
                  >
                    Use my portfolio
                  </button>
                )}
                <span
                  className={
                    Math.abs(total - 100) > 0.001
                      ? styles.totalOff
                      : styles.total
                  }
                  aria-live="polite"
                >
                  {Math.abs(total - 100) > 0.001
                    ? `Total ${+total.toFixed(2)}%: ${total < 100 ? `add ${+(100 - total).toFixed(2)}%` : `${+(total - 100).toFixed(2)}% over`}`
                    : "Total 100%"}
                </span>
              </div>
            </fieldset>
          );
        })}
        {mixes.length < MAX_MIXES && (
          <button
            type="button"
            className={styles.addMix}
            onClick={() =>
              setMixes((prev) => [...prev, [{ symbol: "", weight: "100" }]])
            }
          >
            <Plus size={16} aria-hidden="true" /> Add a mix
          </button>
        )}
      </div>

      <div className={styles.settings}>
        <label>
          Years ahead
          <select
            value={years}
            onChange={(e) => setYears(Number(e.target.value))}
          >
            {YEAR_CHOICES.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>
        <label>
          Start with
          <input
            inputMode="decimal"
            value={start}
            onChange={(e) => setStart(e.target.value.replace(/[^\d.]/g, ""))}
          />
        </label>
        <label>
          Add each month
          <input
            inputMode="decimal"
            value={monthly}
            onChange={(e) => setMonthly(e.target.value.replace(/[^\d.]/g, ""))}
          />
        </label>
        <label>
          Account
          <select value={account} onChange={(e) => setAccount(e.target.value)}>
            {MIX_ACCOUNTS.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {result.state === "weights" && (
        <p className={styles.notice}>
          Each mix&rsquo;s weights need to add up to 100%.
        </p>
      )}
      {result.state === "loading" && (
        <p className={styles.notice}>Loading prices and dividends…</p>
      )}
      {result.state === "missing" && (
        <p className={styles.notice} role="alert">
          No prices found for{" "}
          {result.missing.map((s) => s.replace(/\.TO$/, "")).join(", ")}. Check
          the ticker
          {result.missing.length > 1 ? "s" : ""}: a Canadian one can be typed
          with .TO.
        </p>
      )}
      {result.state === "currency" && (
        <p className={styles.notice} role="alert">
          {result.other.join(", ")} {result.other.length > 1 ? "are" : "is"}{" "}
          priced in another currency than CAD or USD, which this comparison
          can&rsquo;t convert yet.
        </p>
      )}
      {result.state === "fx" && (
        <p className={styles.notice} role="alert">
          The Bank of Canada&rsquo;s USD/CAD rates couldn&rsquo;t be loaded, so
          the US-dollar securities can&rsquo;t be compared right now. Try again
          in a moment.
        </p>
      )}
      {result.state === "short" && (
        <p className={styles.notice} role="alert">
          These securities have less than a year of prices in common, too little
          to compare.
        </p>
      )}

      {ready && (
        <>
          <div className={styles.headline}>
            <p>
              Over {years} year{years > 1 ? "s" : ""},{" "}
              <strong>{names[best]}</strong> ended highest in{" "}
              <strong>{pct(result.outcome.mixes[best].endedHighest, 0)}</strong>{" "}
              of {MIX_RUNS.toLocaleString("en-CA")} replays of the past months
              {mixes.length === 2
                ? `; ${names[1 - best]} in ${pct(result.outcome.mixes[1 - best].endedHighest, 0)}.`
                : "."}
            </p>
            <p className={styles.note}>
              Based on {monthLabel(result.months[0])} to{" "}
              {monthLabel(result.months[result.months.length - 1])} (
              {span(result.months.length)}), the months every security has
              prices for. This is what the past would do again in another order,
              not a forecast.
              {result.months.length < FEW_MONTHS &&
                " That is less than 5 years, mostly one kind of market, so the range is less reliable."}
            </p>
          </div>

          <div>
            <h3 className={styles.subTitle}>After {years} years</h3>
            <OutcomeRanges
              outcome={result.outcome}
              names={names}
              colors={colors}
            />
          </div>

          <div>
            <h3 className={styles.subTitle}>
              What {money(Number(start) || 0)}
              {Number(monthly) > 0
                ? ` and ${money(Number(monthly))} a month`
                : ""}{" "}
              would have done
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

          <div className={styles.tableScroll}>
            <table className={styles.table}>
              <caption className={styles.srOnly}>
                The mixes side by side
              </caption>
              <thead>
                <tr>
                  <th scope="col" />
                  {names.map((name, k) => (
                    <th key={name} scope="col">
                      <span
                        className={styles.swatch}
                        style={{ background: colors[k] }}
                        aria-hidden="true"
                      />
                      {name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[
                  [
                    "Yearly return, past",
                    (k) => pct(result.stats[k].annualReturn, 1, true),
                  ],
                  [
                    "  from the price",
                    (k) => pct(result.stats[k].priceAnnualReturn, 1, true),
                  ],
                  [
                    "  from dividends",
                    (k) => pct(result.stats[k].dividendAnnualReturn, 1, true),
                  ],
                  [
                    "Dividend yield now",
                    (k) =>
                      `${pct(result.yields[k].value, 2)}${result.yields[k].missing > 0 ? " (part unknown)" : ""}`,
                  ],
                  [
                    "Expense ratio",
                    (k) =>
                      `${pct(result.mers[k].value, 3)}${result.mers[k].missing > 0 ? " (part unknown)" : ""}`,
                  ],
                  [
                    "Ups and downs (yearly volatility)",
                    (k) => pct(result.stats[k].volatility, 1),
                  ],
                  ["Deepest fall", (k) => pct(result.stats[k].maxDrawdown, 1)],
                  [
                    "Worst 12 months",
                    (k) => pct(result.stats[k].worstYear, 1, true),
                  ],
                  [
                    "Best 12 months",
                    (k) => pct(result.stats[k].bestYear, 1, true),
                  ],
                  [
                    `In ${years} years: low`,
                    (k) => money(result.outcome.mixes[k].low),
                  ],
                  [
                    `In ${years} years: typical`,
                    (k) => money(result.outcome.mixes[k].typical),
                  ],
                  [
                    `In ${years} years: high`,
                    (k) => money(result.outcome.mixes[k].high),
                  ],
                  [
                    "Chance of ending below what was put in",
                    (k) => pct(result.outcome.mixes[k].belowDeposits, 0),
                  ],
                  [
                    "Ended highest",
                    (k) => pct(result.outcome.mixes[k].endedHighest, 0),
                  ],
                ].map(([label, cell]) => (
                  <tr key={label}>
                    <th
                      scope="row"
                      className={
                        label.startsWith("  ") ? styles.indent : undefined
                      }
                    >
                      {label.trim()}
                    </th>
                    {names.map((name, k) => (
                      <td key={name} className="tabular-nums">
                        {cell(k)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className={styles.footnotes}>
            <li>
              ETF prices already have the expense ratio taken out, so it is
              shown but not subtracted again. Each mix is put back to its
              weights every month.
            </li>
            <li>
              {result.withheld.length
                ? `In a ${MIX_ACCOUNTS.find((a) => a.value === account).label}, the 15% US tax withheld on the dividends of ${result.withheld.join(", ")} is lost, so it is taken off.`
                : account === "RRSP"
                  ? "In an RRSP or RRIF, US dividends have no US tax withheld."
                  : account === "TAXABLE"
                    ? "In a non-registered account, the US tax withheld comes back as a foreign tax credit, so it isn’t taken off. Canadian income tax on the dividends and gains isn’t counted."
                    : "None of these is listed in the US, so no US tax is withheld on its dividends in this account."}{" "}
              A Canadian-listed fund of US stocks has that tax withheld inside
              the fund, already in its prices.
            </li>
            <li>
              US-dollar prices are turned into Canadian dollars at the Bank of
              Canada&rsquo;s month-end rate.
            </li>
          </ul>
        </>
      )}
    </section>
  );
}
