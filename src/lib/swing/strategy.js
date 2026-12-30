/**
 * Swing trading by rules, for paper trading: buy a sharp dip while the long-term trend is up,
 * sell on the bounce or after a week at most. The same rules give the 10-year estimate, the
 * paper trades from a start day, and the day's alerts.
 *
 * Buy (at the day's close): the close is above its 200-day average, and the 2-day RSI is under
 * 10 (two sharp down days). The most oversold go first (of equals, the biggest 2-day fall), while
 * a slot is free.
 * Sell (at the day's close): the close is above its 5-day average, or 5 trading days have passed.
 * The money is split in `slots` equal parts; a part not in a trade earns `cashRate` a year.
 */
import { nyMoment } from '@/lib/swing/clock';
import { calendarCagrPct } from '@/lib/swing/metrics';

export const STRATEGIES = {
  medium: {
    key: 'medium',
    label: 'Medium',
    description: 'Broad ETFs and big steady stocks',
    symbols: [
      'VFV.TO',
      'XIC.TO',
      'QQQ',
      'MSFT',
      'AAPL',
      'COST',
      'RY.TO',
      'TD.TO',
      'CNR.TO',
      'BN.TO',
    ],
    slots: 3,
  },
  higher: {
    key: 'higher',
    label: 'Higher',
    description: 'Adds faster-moving stocks',
    symbols: [
      'VFV.TO',
      'QQQ',
      'MSFT',
      'AAPL',
      'NVDA',
      'AMZN',
      'META',
      'GOOGL',
      'SHOP.TO',
      'RY.TO',
      'BN.TO',
      'CSU.TO',
    ],
    slots: 3,
  },
};

export const RULES = {
  trendDays: 200,
  rsiBuyBelow: 10,
  exitAverageDays: 5,
  maxHoldDays: 5,
  cashRate: 0.025,
};

const TRADING_DAYS = 252;

/** The 2-day RSI at day i of closes c (0 to 100; 100 when it only rose). */
export function rsi2(c, i) {
  let gains = 0;
  let losses = 0;
  for (const k of [i - 1, i]) {
    const d = c[k] - c[k - 1];
    if (d > 0) gains += d;
    else losses -= d;
  }
  return losses === 0 ? 100 : 100 - 100 / (1 + gains / losses);
}

const average = (c, from, to) => {
  let sum = 0;
  for (let k = from; k < to; k += 1) sum += c[k];
  return sum / (to - from);
};

/**
 * Lines the symbols' prices up on the days they all traded: { days, adj: {sym: []}, close:
 * {sym: []} }. `series` is { SYM: [{ date, close, adjClose? }] }, oldest first; adjClose (with
 * dividends) measures returns, close is the price shown.
 */
export function alignSeries(series, symbols) {
  const present = symbols.filter((s) => series[s]?.length);
  if (present.length === 0) return { days: [], adj: {}, close: {}, symbols: [] };
  const maps = Object.fromEntries(
    present.map((s) => [s, new Map(series[s].map((p) => [p.date, p]))]),
  );
  const days = [...maps[present[0]].keys()]
    .filter((d) => present.every((s) => maps[s].has(d)))
    .sort();
  const adj = {};
  const close = {};
  for (const s of present) {
    adj[s] = days.map((d) => maps[s].get(d).adjClose ?? maps[s].get(d).close);
    close[s] = days.map((d) => maps[s].get(d).close);
  }
  return { days, adj, close, symbols: present };
}

/**
 * Runs a strategy over aligned prices, taking new trades only from `start` (a YYYY-MM-DD day;
 * earlier days only feed the averages). Returns { trades (closed), open, months
 * ({ 'YYYY-MM': growth }), growth (since start), days (traded since start), worstDrop,
 * setupsToday }.
 */
export function simulate(aligned, { slots = 3, start = null, rules = RULES } = {}) {
  const { days, adj, close, symbols } = aligned;
  // A start after the latest prices (they can lag a day) trades nothing yet: never the past
  const from = start ? firstDayFrom(days, start) : 0;
  const first = Math.max(rules.trendDays + 1, from < 0 ? days.length : from);
  const result = {
    trades: [],
    open: [],
    months: {},
    growth: 1,
    days: 0,
    worstDrop: 0,
    setupsToday: [],
    watch: [],
    interest: 0,
  };
  if (first >= days.length) {
    // Nothing traded yet, but the page still shows each stock at the latest close
    const last = days.length - 1;
    if (last > rules.trendDays) {
      const setups = setupsAt(aligned, last, new Map(), rules);
      result.setupsToday = setups.map((x) => ({ ...x, taken: false }));
      result.watch = watchList(aligned, last, new Map(), setups, [], rules);
    }
    return result;
  }
  const cashDay = (1 + rules.cashRate) ** (1 / TRADING_DAYS) - 1;
  const open = new Map();
  let value = 1;
  let peak = 1;
  for (let i = first; i < days.length; i += 1) {
    // The day's change: each part in a trade moves with its stock, the rest earns interest
    let r = 0;
    if (i > first) {
      for (const s of open.keys()) r += (adj[s][i] / adj[s][i - 1] - 1) / slots;
      const interest = ((slots - open.size) / slots) * cashDay;
      r += interest;
      // For the page only: the part of the gain that is the assumed interest on cash
      result.interest += value * interest;
    }
    value *= 1 + r;
    peak = Math.max(peak, value);
    result.worstDrop = Math.min(result.worstDrop, value / peak - 1);
    const month = days[i].slice(0, 7);
    result.months[month] = (result.months[month] ?? 1) * (1 + r);

    // Sells at the close
    for (const [s, entry] of [...open]) {
      const c = adj[s];
      const bounced = c[i] > average(c, i - rules.exitAverageDays, i);
      const held = i - entry;
      if (bounced || held >= rules.maxHoldDays) {
        result.trades.push({
          symbol: s,
          buyDate: days[entry],
          buyPrice: close[s][entry],
          sellDate: days[i],
          sellPrice: close[s][i],
          returnPct: (adj[s][i] / adj[s][entry] - 1) * 100,
          days: held,
          reason: bounced ? 'bounce' : 'time',
        });
        open.delete(s);
      }
    }
    // Buys at the close: the most oversold first, while a part is free
    const setups = setupsAt(aligned, i, open, rules);
    const taken = setups.slice(0, slots - open.size);
    for (const { symbol } of taken) open.set(symbol, i);
    if (i === days.length - 1) {
      result.setupsToday = setups.map((x) => ({
        ...x,
        taken: taken.some((t) => t.symbol === x.symbol),
      }));
      result.watch = watchList(aligned, i, open, setups, taken, rules);
    }
  }
  const last = days.length - 1;
  result.open = [...open].map(([s, entry]) => ({
    symbol: s,
    buyDate: days[entry],
    buyPrice: close[s][entry],
    price: close[s][last],
    returnPct: (adj[s][last] / adj[s][entry] - 1) * 100,
    days: last - entry,
    sellBy:
      last - entry >= rules.maxHoldDays - 1
        ? 'next close'
        : `${rules.maxHoldDays - (last - entry)} days`,
  }));
  result.growth = value;
  result.days = days.length - first;
  // The value is 1 at the first day's close and is measured to the last day's close
  result.firstDay = days[first];
  result.lastDay = days[last];
  return result;
}

/**
 * The index of the first day that trades from `start`. A day (YYYY-MM-DD, as older starts were
 * kept) counts from that day's close; a moment (ISO) counts from the first close after it, so a
 * start after the close never buys at a close that had already passed.
 */
export function firstDayFrom(days, start) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(start)) return days.findIndex((d) => d >= start);
  const ms = Date.parse(start);
  if (Number.isNaN(ms)) return -1;
  return days.findIndex((d) => Date.parse(nyMoment(d, '16:00')) > ms);
}

/** The buy setups on day i, most oversold first: [{ symbol, rsi, dropPct }]. */
function setupsAt({ adj, symbols }, i, open, rules) {
  const setups = [];
  for (const s of symbols) {
    if (open.has(s)) continue;
    const c = adj[s];
    if (c[i] <= average(c, i - rules.trendDays, i)) continue;
    const rsi = rsi2(c, i);
    // Its fall over the 2 days, in percent: of equally oversold stocks (two down days give an
    // RSI of 0), the one that fell most goes first
    if (rsi < rules.rsiBuyBelow)
      setups.push({ symbol: s, rsi, dropPct: (c[i] / c[i - 2] - 1) * 100 });
  }
  return setups.sort((a, b) => a.rsi - b.rsi || a.dropPct - b.dropPct);
}

/**
 * Every symbol of a list on day i, for the page: { symbol, price, changePct (that day),
 * trendGapPct (above or below its long average), state, nextPct }. state is 'holding',
 * 'bought' (at that close), 'full' (a buy signal, but every part was in a trade), 'possible'
 * (a buy at the next close if the price ends below nextPct percent from here), 'trend' (below
 * its long average: no buys) or 'far' (the fall it needs would take it below that average).
 */
export function watchList(aligned, i, open, setups, taken, rules = RULES) {
  const { adj, close, symbols } = aligned;
  // RSI under b means gains / losses < k over the 2 days
  const k = rules.rsiBuyBelow / (100 - rules.rsiBuyBelow);
  return symbols.map((s) => {
    const c = adj[s];
    const base = {
      symbol: s,
      price: close[s][i],
      changePct: (c[i] / c[i - 1] - 1) * 100,
      trendGapPct: (c[i] / average(c, i - rules.trendDays, i) - 1) * 100,
      nextPct: null,
    };
    if (open.has(s)) {
      return { ...base, state: taken.some((t) => t.symbol === s) ? 'bought' : 'holding' };
    }
    if (setups.some((x) => x.symbol === s)) return { ...base, state: 'full' };
    // The next close's highest price that still makes a buy: after a rise today it must fall
    // more than that rise / k; after a fall, it may rise by at most k times the fall
    const move = c[i] - c[i - 1];
    const highest = move > 0 ? c[i] - move / k : c[i] - move * k;
    // ...and it must close above its long average of the days before it, known already
    const nextTrend = average(c, i - rules.trendDays + 1, i + 1);
    if (c[i] <= nextTrend) return { ...base, state: 'trend' };
    if (highest <= nextTrend) return { ...base, state: 'far' };
    return { ...base, state: 'possible', nextPct: (highest / c[i] - 1) * 100 };
  });
}

/** A run's summary: { returnPct, perYearPct, trades, rightPct, avgWinPct, avgLossPct, monthsUpPct }. */
export function summarize(run) {
  const wins = run.trades.filter((t) => t.returnPct > 0);
  const losses = run.trades.filter((t) => t.returnPct <= 0);
  const mean = (list) =>
    list.length ? list.reduce((s, t) => s + t.returnPct, 0) / list.length : null;
  const months = Object.values(run.months);
  return {
    returnPct: (run.growth - 1) * 100,
    // Of that, the assumed interest on money not in a trade, in percent of the starting amount
    interestPct: (run.interest ?? 0) * 100,
    perYearPct: calendarCagrPct(run.growth, run.firstDay, run.lastDay),
    trades: run.trades.length,
    rightPct: run.trades.length ? (wins.length / run.trades.length) * 100 : null,
    avgWinPct: mean(wins),
    avgLossPct: mean(losses),
    monthsUpPct: months.length ? (months.filter((g) => g > 1).length / months.length) * 100 : null,
    worstDropPct: run.worstDrop * 100,
  };
}
