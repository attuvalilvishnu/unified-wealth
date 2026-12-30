/**
 * The V2 strategies as paper runs: each its own start, amount, alerts and pauses, kept with the
 * member's other paper trading choices ('swing_paper'.runs). Swing V2A, V2B and V2C each trade
 * both lists, Medium and Higher, as separate portfolios; Intraday V2 trades one.
 */
import { PAPER_AMOUNTS } from '@/lib/swing/paper';
import { STRATEGIES, alignSeries, simulate, summarize } from '@/lib/swing/strategy';
import {
  SWING_V2,
  SWING_V2_RULES,
  CANCEL_REASONS,
  V1_NORMALISED,
  V1_RISK_VARIANTS,
  prepareDaily,
  simulateSwingV2,
  summarizeV2,
} from '@/lib/swing/swingV2';
import { COMMON_START } from '@/lib/swing/metrics';
import { nyMoment } from '@/lib/swing/clock';
import { tradeStats } from '@/lib/swing/compare';
import { INTRADAY_V2, INTRADAY_V2_RULES, simulateIntradayV2 } from '@/lib/swing/intradayV2';

export const SWING_RUN_KEYS = ['swing-v2a', 'swing-v2b', 'swing-v2c', 'swing-v2d'];
export const RUN_KEYS = [...SWING_RUN_KEYS, 'intraday-v2'];

const isMoment = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));

/** One run's choices: { start (ISO or null), amount, alerts, lastAlerted, pauses, paused }. */
export function readRun(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const pauses = (Array.isArray(value.pauses) ? value.pauses : [])
    .filter((p) => p && isMoment(p.from) && (p.to === undefined || p.to === null || isMoment(p.to)))
    .map((p) => ({ from: p.from, to: p.to ?? null }));
  return {
    start: isMoment(value.start) ? value.start : null,
    amount: PAPER_AMOUNTS.includes(Number(value.amount)) ? Number(value.amount) : 2000,
    alerts: value.alerts !== false,
    lastAlerted: isMoment(value.lastAlerted) ? value.lastAlerted : null,
    lastProblem: typeof value.lastProblem === 'string' ? value.lastProblem : null,
    pauses,
    paused: pauses.some((p) => !p.to),
  };
}

/** Every run's choices, by key. */
export function readRuns(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  return Object.fromEntries(RUN_KEYS.map((k) => [k, readRun(value[k])]));
}

/** A run after an action: 'start' (with an amount), 'stop', 'pause' or 'resume'. */
export function applyRunAction(run, action, { amount, now = new Date().toISOString() } = {}) {
  switch (action) {
    case 'start':
      return {
        ...run,
        start: now,
        lastAlerted: now,
        amount: PAPER_AMOUNTS.includes(Number(amount)) ? Number(amount) : run.amount,
        pauses: [],
      };
    case 'stop':
      return { ...run, start: null, pauses: [], lastAlerted: null };
    case 'pause':
      return run.paused ? run : { ...run, pauses: [...run.pauses, { from: now, to: null }] };
    case 'resume':
      return { ...run, pauses: run.pauses.map((p) => (p.to ? p : { ...p, to: now })) };
    default:
      return run;
  }
}

const versionOf = (key) => SWING_V2[key.replace('swing-', '')];

const prepareAll = (daily) =>
  Object.fromEntries(Object.entries(daily).map(([s, rows]) => [s, prepareDaily(rows || [])]));

let swingEstimates = null;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Each Swing V2 version's record on each list over all the prices: { [key]: { [list]: { all,
 * firstHalf, secondHalf, hourly, since, hourlySince } } }, worked out once a day. `all` starts
 * once 200 days of prices allow a signal; `hourly` covers the part with hourly bars.
 */
export function swingV2Estimates(data, now = Date.now()) {
  if (swingEstimates && now - swingEstimates.at < swingEstimates.keep) return swingEstimates.value;
  // Hourly prices that could not be read: each list using them is marked incomplete
  const hourlyFailed = data.hourlyFailed ?? [];
  const daily = prepareAll(data.daily);
  const runs = {};
  const value = {};
  // The comparison-only calculations beside the run versions: V1 normalised and V1 with V2's
  // risk exits (never portfolios, never paper traded)
  const estimateVersion = (key) =>
    key === 'v1-normalised' ? V1_NORMALISED : (V1_RISK_VARIANTS[key] ?? versionOf(key));
  for (const key of [...SWING_RUN_KEYS, 'v1-normalised', ...Object.keys(V1_RISK_VARIANTS)]) {
    runs[key] = {};
    value[key] = {};
    for (const list of Object.values(STRATEGIES)) {
      const run = simulateSwingV2(daily, data.hourly, {
        version: estimateVersion(key),
        symbols: list.symbols,
        amount: 10000,
        now,
      });
      const days = run.equity.map((e) => e.day).slice(SWING_V2_RULES.trendDays + 1);
      if (days.length === 0) continue;
      runs[key][list.key] = run;
      const mid = days[Math.floor(days.length / 2)];
      const firstPart = {
        ...run,
        equity: run.equity.filter((e) => e.day < mid),
        trades: run.trades.filter((t) => t.sellDay < mid),
      };
      const missing = list.symbols.filter((s) => hourlyFailed.includes(s));
      value[key][list.key] = {
        // Incomplete: these symbols' hourly prices could not be read, so their stops and targets
        // were judged on daily bars from the hourly period on
        incomplete: missing.length
          ? { hourly: missing, from: run.firstHourlyDay, to: days.at(-1) }
          : null,
        since: days[0],
        mid,
        hourlySince: run.firstHourlyDay,
        all: summarizeV2(run, 10000, { from: days[0] }),
        firstHalf: summarizeV2(firstPart, 10000, { from: days[0] }),
        secondHalf: summarizeV2(run, 10000, { from: mid }),
        hourly: run.firstHourlyDay ? summarizeV2(run, 10000, { from: run.firstHourlyDay }) : null,
      };
    }
  }
  // V1 as it runs (its own calendar, its close, no costs), on the same prices
  const v1Aligned = Object.fromEntries(
    Object.values(STRATEGIES).map((list) => [list.key, alignSeries(data.daily, list.symbols)]),
  );
  // The comparison window: from Oct 24, 2017, or later where any strategy's prices start later,
  // to the latest day every one of them has
  const starts = [
    COMMON_START,
    ...Object.values(v1Aligned).map((a) => a.days[SWING_V2_RULES.trendDays + 1]),
    ...Object.values(value).flatMap((byList) => Object.values(byList).map((e) => e.since)),
  ].filter(Boolean);
  const ends = [
    ...Object.values(v1Aligned).map((a) => a.days.at(-1)),
    ...Object.values(runs).flatMap((byList) =>
      Object.values(byList).map((r) => r.equity.at(-1)?.day),
    ),
  ].filter(Boolean);
  const common = { start: starts.sort().at(-1), end: ends.sort().at(0) };
  for (const [key, byList] of Object.entries(runs)) {
    for (const [listKey, run] of Object.entries(byList)) {
      const cut = {
        ...run,
        equity: run.equity.filter((e) => e.day <= common.end),
        trades: run.trades.filter((t) => t.sellDay <= common.end),
        open: [],
      };
      value[key][listKey].common = summarizeV2(cut, 10000, { from: common.start });
      // The V1 variants' stops taken on a day with only a daily bar that also reached the
      // target: the stop is assumed first, the worse case, and the count is shown with the row
      if (V1_RISK_VARIANTS[key]) {
        value[key][listKey].common.ambiguous = cut.trades.filter(
          (t) => t.sellDay >= common.start && t.ambiguous,
        ).length;
      }
    }
  }
  value.v1 = {};
  for (const [listKey, aligned] of Object.entries(v1Aligned)) {
    const cut = { ...aligned, days: aligned.days.filter((d) => d <= common.end) };
    const run = simulate(cut, { slots: STRATEGIES[listKey].slots, start: common.start });
    value.v1[listKey] = { common: { ...summarize(run), ...tradeStats(run.trades) } };
  }
  value.common = common;
  value.hourlyFailed = hourlyFailed;
  // An incomplete result is worked out again within the hour
  const keep = hourlyFailed.length || data.failed?.length ? 60 * 60 * 1000 : DAY_MS;
  swingEstimates = { at: now, keep, value };
  return value;
}

/** The newest first, as the trade lists show them. */
const newestFirst = (list) => [...list].reverse();

/**
 * A Swing V2 run's report: { key, label, name, description, rules, version, settings, asOf,
 * failed, portfolios: { medium, higher: { key, label, description, summary, open, pending,
 * trades, signals, months } }, estimates }.
 */
export function swingV2Report(
  key,
  data,
  settings,
  now = Date.now(),
  estimates = null,
  { log = false } = {},
) {
  const version = versionOf(key);
  const daily = prepareAll(data.daily);
  const portfolios = {};
  let asOf = null;
  for (const list of Object.values(STRATEGIES)) {
    const run = simulateSwingV2(daily, data.hourly, {
      version,
      symbols: list.symbols,
      amount: settings.amount,
      // Before Start, only the latest signals: a start at this moment
      start: settings.start || new Date(now).toISOString(),
      pauses: settings.pauses,
      now,
      log,
    });
    asOf = run.asOf;
    portfolios[list.key] = {
      key: list.key,
      label: list.label,
      description: list.description,
      symbols: list.symbols,
      summary: settings.start ? summarizeV2(run, settings.amount) : null,
      open: settings.start ? run.open : [],
      pending: run.pending,
      trades: settings.start ? newestFirst(run.trades) : [],
      signals: run.signals,
      candidates: run.candidates,
      // V2D entries that could not buy at their open, with the reason (latest first)
      cancelled: settings.start ? newestFirst(run.cancelled) : [],
      asOf: run.asOf,
      months: settings.start
        ? Object.entries(run.months).map(([month, g]) => ({ month, returnPct: (g - 1) * 100 }))
        : [],
      events: settings.start ? run.events : [],
      // For the trial export only (with `log`): the value at each close from Start on, and every
      // signal with its state
      ...(log
        ? {
            equity: settings.start
              ? run.equity.filter((e) => nyMoment(e.day, '16:00') > settings.start)
              : [],
            signalLog: settings.start ? run.signalLog : [],
          }
        : {}),
    };
  }
  return {
    key,
    label: version.label,
    name: version.name,
    description: version.description,
    version,
    rules: SWING_V2_RULES,
    settings,
    asOf,
    failed: data.failed || [],
    hourlyFailed: data.hourlyFailed || [],
    portfolios,
    estimates: estimates ?? swingV2Estimates(data, now),
  };
}

const nextDay = (day) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

/**
 * Intraday V2's report: the saved days (rows of { day, equity, return_pct, trades }, oldest first)
 * and then the replay of the days after them. Returns { key, label, name, description, rules,
 * settings, summary, open, trades, days, events, watch, feed, asOf, estimate, stoppedToday,
 * toSave (complete days not saved yet), arrivals ('recorded' when live buys wait for a bar after
 * their signal was observed, 'partial' when some signal bars had no record, 'not-recorded' when
 * the times could not be kept) }. `arrivals` is the
 * Map of first sightings for the live run; the backtest never uses it.
 */
export function intradayV2Report(
  bars,
  settings,
  saved = [],
  now = Date.now(),
  arrivals = null,
  { log = false } = {},
) {
  const last = saved.at(-1);
  const run = simulateIntradayV2(bars, {
    amount: settings.amount,
    start: settings.start || new Date(now).toISOString(),
    pauses: settings.pauses,
    carry: last ? { lastDay: last.day, equity: Number(last.equity) } : null,
    now,
    arrivals,
    log,
  });
  const savedDays = saved.map((r) => ({
    day: r.day,
    equity: Number(r.equity),
    returnPct: Number(r.return_pct),
  }));
  const savedTrades = saved.flatMap((r) => (Array.isArray(r.trades) ? r.trades : []));
  const merged = {
    trades: [...savedTrades, ...run.trades],
    open: run.open,
    cash: run.cash,
    equity: [...savedDays, ...run.equity],
  };
  const all = simulateIntradayV2(bars, { amount: 10000, now });
  const allSummary = summarizeV2(all, 10000);
  const started = Boolean(settings.start);
  return {
    key: INTRADAY_V2.key,
    label: INTRADAY_V2.label,
    name: INTRADAY_V2.name,
    description: INTRADAY_V2.description,
    symbols: INTRADAY_V2.symbols,
    rules: INTRADAY_V2_RULES,
    settings,
    summary: started
      ? { ...summarizeV2(merged, settings.amount), avgMinutes: avgMinutes(merged.trades) }
      : null,
    open: started ? run.open : [],
    trades: started ? newestFirst(merged.trades) : [],
    days: started ? newestFirst(merged.equity) : [],
    events: started ? run.events : [],
    watch: run.watch,
    feed: run.feed,
    asOf: run.asOf,
    stoppedToday: run.stoppedToday,
    // 'not-recorded': no observation times could be kept or read; 'partial': some signal bars had
    // none and were timed at the next bar's open
    arrivals: !arrivals ? 'not-recorded' : run.arrivalGaps > 0 ? 'partial' : 'recorded',
    unfilled: started ? run.unfilled : [],
    skipped: all.skipped,
    // For the trial export only (with `log`): every breakout from Start on with its outcome, the
    // run's own skipped days and symbols, and how many live signals had no arrival record
    ...(log
      ? {
          signalLog: started ? run.signalLog : [],
          runSkipped: started ? run.skipped : [],
          arrivalGaps: run.arrivalGaps,
        }
      : {}),
    estimate: {
      ...allSummary,
      avgMinutes: avgMinutes(all.trades),
      perMonthPct:
        all.equity.length >= 10
          ? ((1 + allSummary.returnPct / 100) ** (21 / all.equity.length) - 1) * 100
          : null,
      since: all.equity[0]?.day ?? null,
    },
    toSave: started
      ? run.equity.map((e) => ({
          day: e.day,
          equity: e.equity,
          return_pct: e.returnPct,
          trades: run.trades.filter((t) => t.day === e.day),
        }))
      : [],
  };
}

function avgMinutes(trades) {
  return trades.length ? trades.reduce((s, t) => s + (t.minutes || 0), 0) / trades.length : null;
}

export { nextDay };

const REASONS = {
  stop: 'stop',
  trail: 'trailing stop',
  target: 'target',
  time: 'time up',
  close: 'the close',
  limit: 'loss limit',
};
const tick = (symbol) => symbol.replace(/\.TO$/, '');
const usd = (n) => `$${Number(n).toFixed(2)}`;

/**
 * A V2 report's events after `afterTime` (ISO; all when null), oldest first, each with its
 * portfolio's label for swing: [{ kind, time, symbol, price, ..., portfolio }].
 */
export function runEventsAfter(report, afterTime) {
  const later = (e) => !afterTime || e.time > afterTime;
  const events = report.portfolios
    ? Object.values(report.portfolios).flatMap((p) =>
        (p.events || []).filter(later).map((e) => ({ ...e, portfolio: p.label })),
      )
    : (report.events || []).filter(later);
  return events.sort((a, b) => a.time.localeCompare(b.time));
}

/** The events as one alert: { title, body }, or null when there are none. */
export function runAlert(report, events) {
  if (!events.length) return null;
  const kind = report.portfolios ? 'Swing' : 'Intraday';
  const buys = events.filter((e) => e.kind === 'buy').length;
  const sells = events.filter((e) => e.kind === 'sell').length;
  const parts = [
    buys ? `${buys} buy${buys === 1 ? '' : 's'}` : null,
    sells ? `${sells} sell${sells === 1 ? '' : 's'}` : null,
  ].filter(Boolean);
  const where = (e) => (e.portfolio ? ` (${e.portfolio})` : '');
  const line = (e) => {
    switch (e.kind) {
      case 'signal':
        return `Signal: ${tick(e.symbol)} buys at the next open${where(e)}`;
      case 'buy':
        return `Bought ${tick(e.symbol)} at ${usd(e.price)}, stop ${usd(e.stop)}${e.target ? `, target ${usd(e.target)}` : ''}${where(e)}`;
      case 'candidate':
        return `Watching ${tick(e.symbol)}: a dip, waiting for a recovery close${where(e)}`;
      case 'confirmed':
        return `Recovery: ${tick(e.symbol)} buys at the next open${where(e)}`;
      case 'expired':
        return `No recovery for ${tick(e.symbol)} in 5 days: dropped${where(e)}`;
      case 'cancelled':
        return `Not bought: ${tick(e.symbol)} could not buy at the open (${CANCEL_REASONS[e.reason] || e.reason}), and is not tried again${where(e)}`;
      case 'trail-on':
        return `Trailing stop on for ${tick(e.symbol)} at ${usd(e.stop)}${where(e)}`;
      case 'sell':
        return `Sold ${tick(e.symbol)} at ${usd(e.price)}, ${e.returnPct >= 0 ? '+' : '−'}${Math.abs(e.returnPct).toFixed(1)}% (${REASONS[e.reason] || e.reason})${where(e)}`;
      case 'limit':
        return 'Daily loss limit reached: what was open is sold, no more buys today';
      default:
        return null;
    }
  };
  const lines = events.map(line).filter(Boolean);
  if (!lines.length) return null;
  const head = parts.length
    ? parts.join(', ')
    : events.some((e) => e.kind === 'limit')
      ? 'loss limit'
      : 'signals';
  return {
    title: `${kind} ${report.label} paper trades: ${head}`,
    body: lines.join('\n'),
  };
}
