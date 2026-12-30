/**
 * Swing V2: the same buy signal as Swing V1 (the close above its 200-day average and the 2-day
 * RSI under 10, the most oversold first), with three ways out, each its own strategy:
 *   V2A: a fixed 3% stop and a 4% target
 *   V2B: a 3% stop that trails 2% under the highest price once the trade is up 2%
 *   V2C: both, the 4% target, the 3% stop and the trailing stop
 * and, for all three, a sale at the close of the 5th trading day held.
 *
 * Unlike V1, which buys at the signal's own close, V2 buys at the next session's open: the signal
 * is only known after that close. Stops and targets are checked bar by bar on hourly prices
 * (about the last 3 years) and on the day's open, high, low and close before that. Where one bar
 * touches both the stop and the target, the stop is taken (the order inside a bar is unknown, so
 * the worse one is assumed). A price that opens past a stop or target is filled at that open, not
 * at the stop. Each trade pays `costEachWay` (spread and slippage) on the way in and out.
 *
 * Like V1, the trades are replayed from the start each time from completed prices only, so a
 * restart can neither miss a trade nor make one twice. Each list is its own portfolio with its own
 * cash: a trade in one never touches another, and the same stock can be held by several.
 */
import { RULES as V1_RULES, rsi2 } from '@/lib/swing/strategy';
import { easternDayOf, inPause, nyMoment } from '@/lib/swing/clock';
import { calendarCagrPct } from '@/lib/swing/metrics';

export const SWING_V2 = {
  v2a: {
    key: 'v2a',
    label: 'V2A',
    name: 'Fixed stop and target',
    description: 'Sells at a 3% loss or a 4% gain, or after 5 trading days',
    stopPct: 3,
    targetPct: 4,
    trailStartPct: null,
    trailPct: null,
  },
  v2b: {
    key: 'v2b',
    label: 'V2B',
    name: 'Trailing stop',
    description: 'A 3% stop that follows the price up 2% behind it once a trade is up 2%',
    stopPct: 3,
    targetPct: null,
    trailStartPct: 2,
    trailPct: 2,
  },
  v2c: {
    key: 'v2c',
    label: 'V2C',
    name: 'Stop, target and trailing stop',
    description: 'A 4% target, a 3% stop, and a trailing stop 2% behind once up 2%',
    stopPct: 3,
    targetPct: 4,
    trailStartPct: 2,
    trailPct: 2,
  },
  v2d: {
    key: 'v2d',
    label: 'V2D',
    name: 'Recovery hybrid',
    description:
      'Waits after the dip for a close above the day before’s high, then V2C’s stop, target and trailing stop',
    stopPct: 3,
    targetPct: 4,
    trailStartPct: 2,
    trailPct: 2,
    // A dip only makes a candidate; it buys once a later close tops the day before's high
    entry: 'recovery',
    // A candidate waits this many sessions after its dip at most
    candidateDays: 5,
  },
};

/**
 * Swing V1's own buy and sell rules on V2's terms, for the comparison only (never a portfolio):
 * the same signal, bought at the next session's open, sold at the close above the 5-day average or
 * at the 5th session's close, 0.05% each way, V2's sizing, calendar and cash. V1 has no stop,
 * target, wait after a sale or limit on buys of a stock, so none apply here either.
 */
export const V1_NORMALISED = {
  key: 'v1n',
  label: 'V1 normalised',
  name: 'V1 normalised: next open, 0.05% each way',
  description: "V1's rules bought at the next open and charged 0.05% each way, as V2 is",
  stopPct: null,
  targetPct: null,
  trailStartPct: null,
  trailPct: null,
  exit: 'bounce',
  exitAverageDays: V1_RULES.exitAverageDays,
  noEntryLimits: true,
};

/**
 * Swing V1 with V2's risk exits, for the comparison only (never a portfolio, never paper traded):
 * V1's signal bought at that signal day's own close, as V1 is, sold at the close above the 5-day
 * average or at the 5th session's close, as V1 is, and also at V2's 3% stop, 4% target or
 * trailing stop (2% behind once up 2%). V2's costs (0.05% each way), sizing, calendar and cash.
 * A buy at the close assumes the order is placed just before it, on a signal judged a moment
 * early. Like V1, no wait after a sale and no limit on buys of a stock.
 */
const V1_RISK_BASE = {
  exit: 'bounce',
  exitAverageDays: V1_RULES.exitAverageDays,
  noEntryLimits: true,
  // Bought at the signal day's close, not the next open
  entryAt: 'close',
  comparisonOnly: true,
};
export const V1_RISK_VARIANTS = {
  'v1-stop': {
    ...V1_RISK_BASE,
    key: 'v1-stop',
    label: 'V1 + stop',
    name: 'V1 + stop: signal-day close, 3% stop',
    description: "V1's rules with V2A's 3% stop",
    stopPct: 3,
    targetPct: null,
    trailStartPct: null,
    trailPct: null,
  },
  'v1-stop-target': {
    ...V1_RISK_BASE,
    key: 'v1-stop-target',
    label: 'V1 + stop + target',
    name: 'V1 + stop + target: signal-day close, 3% stop, 4% target',
    description: "V1's rules with V2A's 3% stop and 4% target",
    stopPct: 3,
    targetPct: 4,
    trailStartPct: null,
    trailPct: null,
  },
  'v1-trail': {
    ...V1_RISK_BASE,
    key: 'v1-trail',
    label: 'V1 + trailing stop',
    name: 'V1 + trailing stop: signal-day close, 3% stop trailing 2% once up 2%',
    description: "V1's rules with V2B's 3% stop that trails 2% behind once up 2%",
    stopPct: 3,
    targetPct: null,
    trailStartPct: 2,
    trailPct: 2,
  },
};

/** What the Compare table and its PDF say about the V1 variants. */
export const V1_VARIANTS_NOTE =
  "V1 + stop, V1 + stop + target and V1 + trailing stop are comparisons only, never paper traded: V1's signal is bought at that day's own close, which assumes the order is placed just before the close, and sold on V1's bounce or at the 5th session's close, or earlier at V2's 3% stop, 4% target or trailing stop (2% behind once up 2%), at 0.05% each way. Where only daily prices exist and a day touched both the stop and the target, the stop is assumed first and those trades are counted beside the row. None of these comparison rows is a portfolio.";

// Why a V2D entry could not buy at its open
export const CANCEL_REASONS = {
  paused: 'new buys paused',
  'before-start': 'before Start',
  holding: 'already held',
  full: '3 trades open',
  cooldown: 'the wait after a sale',
  limit: '2 buys in 5 days',
  cash: 'not enough cash',
  exposure: 'the cap on money in trades',
  position: 'the cap on one trade',
  risk: 'the 1% risk budget',
  'no-price': 'no opening price',
};

export const SWING_V2_RULES = {
  trendDays: 200,
  rsiBuyBelow: 10,
  // Sold at the close of the 5th trading day held (the buy day counts as the first)
  maxHoldDays: 5,
  slots: 3,
  // Each trade risks 1% of the portfolio down to its stop: with a 3% stop, a third of it
  riskPct: 1,
  maxPositionPct: 100 / 3,
  maxExposurePct: 100,
  // Spread and slippage paid each way, as a share of the price
  costEachWay: 0.0005,
  // After a sale, one full session must pass before the stock can signal again
  cooldownSessions: 1,
  // At most 2 buys of a stock in any 5 trading days
  maxEntriesPerWindow: 2,
  entryWindowDays: 5,
  cashRate: 0.025,
};

const TRADING_DAYS = 252;

/** A symbol's daily rows ([{ date, open, high, low, close, adjClose }]) as arrays for the engine. */
export function prepareDaily(rows) {
  const out = { days: [], o: [], h: [], l: [], c: [], adj: [] };
  for (const r of rows || []) {
    if (!(r.close > 0)) continue;
    out.days.push(r.date);
    out.o.push(r.open > 0 ? r.open : null);
    out.h.push(r.high > 0 ? r.high : null);
    out.l.push(r.low > 0 ? r.low : null);
    out.c.push(r.close);
    out.adj.push(r.adjClose > 0 ? r.adjClose : r.close);
  }
  return out;
}

const average = (a, from, to) => {
  let sum = 0;
  for (let k = from; k < to; k += 1) sum += a[k];
  return sum / (to - from);
};

const stopReason = (pos) => (pos.trailOn && pos.stop > pos.initialStop ? 'trail' : 'stop');

/**
 * A position's sale at a bar's open, when the bar opens through its stop or target ({ price,
 * reason, gap: true }), or null. Never on the bar it was bought at the open of.
 */
export function openExit(pos, bar) {
  if (pos.fresh) return null;
  if (bar.o <= pos.stop) return { price: bar.o, reason: stopReason(pos), gap: true };
  if (pos.target && bar.o >= pos.target) return { price: bar.o, reason: 'target', gap: true };
  return null;
}

/**
 * One bar for a position: its sale ({ price, reason, gap, ambiguous }) or null, moving the trailing
 * stop up after the bar (inside a bar the order of its high and low is unknown, so a stop raised by
 * a bar's high only counts from the next bar). `pos.fresh` marks the bar it was bought at the open
 * of. `ambiguous` marks a stop taken in a bar that also reached the target: the order inside the
 * bar is unknown, so the stop is assumed first.
 */
export function stepBar(pos, bar, version) {
  const atOpen = openExit(pos, bar);
  if (atOpen) return atOpen;
  pos.fresh = false;
  if (bar.l <= pos.stop) {
    const ambiguous = Boolean(pos.target && bar.h >= pos.target);
    return { price: pos.stop, reason: stopReason(pos), gap: false, ambiguous };
  }
  if (pos.target && bar.h >= pos.target) return { price: pos.target, reason: 'target', gap: false };
  if (bar.h > pos.highest) pos.highest = bar.h;
  if (version.trailStartPct != null) {
    if (!pos.trailOn && pos.highest >= pos.entryPrice * (1 + version.trailStartPct / 100)) {
      pos.trailOn = true;
      pos.trailOnAt = bar.end;
    }
    if (pos.trailOn) pos.stop = Math.max(pos.stop, pos.highest * (1 - version.trailPct / 100));
  }
  return null;
}

/**
 * Replays one strategy version on one list. `daily` is { SYM: prepareDaily(rows) }, `hourly` is
 * { SYM: { 'YYYY-MM-DD': [{ t, o, h, l, c, end }] } } (completed bars only). `start` is the
 * moment Start was pressed (ISO; null replays all the history, for the estimate), `pauses` the
 * times new buys were paused ([{ from, to? }]). Returns { trades, open, pending, signals, equity
 * ([{ day, equity }]), months, events, cash, asOf, firstHourlyDay }.
 */
export function simulateSwingV2(
  daily,
  hourly,
  {
    version,
    symbols,
    amount = 2000,
    start = null,
    now = Date.now(),
    pauses = [],
    rules = SWING_V2_RULES,
    // Tests only: records each V2D entry's limit decision at its signal close and at its open
    trace = false,
    // For the trial export only: every signal from Start on, bought or not, with its state.
    // Recording only; nothing it records changes a decision
    log = false,
  },
) {
  const v = typeof version === 'string' ? SWING_V2[version] : version;
  const syms = symbols.filter((s) => daily[s]?.days?.length);
  const index = Object.fromEntries(
    syms.map((s) => [s, new Map(daily[s].days.map((d, i) => [d, i]))]),
  );
  const allDays = [...new Set(syms.flatMap((s) => daily[s].days))].sort();
  const today = easternDayOf(now);
  const startMs = start ? Date.parse(start) : null;
  const startDay = startMs ? easternDayOf(startMs) : null;
  const cost = rules.costEachWay;
  const cashDay = (1 + rules.cashRate) ** (1 / TRADING_DAYS) - 1;
  const firstHourlyDay =
    syms
      .flatMap((s) => Object.keys(hourly?.[s] || {}))
      .sort()
      .at(0) ?? null;

  const result = {
    ...(trace ? { limitChecks: [], blockedChecks: [] } : {}),
    ...(log ? { signalLog: [] } : {}),
    trades: [],
    open: [],
    pending: [],
    signals: [],
    candidates: [],
    cancelled: [],
    equity: [],
    months: {},
    events: [],
    cash: amount,
    asOf: null,
    firstHourlyDay,
  };
  if (allDays.length === 0) return result;

  let cash = amount;
  const positions = new Map();
  // V2D's recovery candidates: symbol -> { day, index, price, rsi, sma }
  const candidates = new Map();
  let pending = [];
  const lastExit = {};
  const entries = {};
  let lastEquity = amount;

  let begin = 0;
  if (startDay) {
    const k = allDays.findIndex((d) => d >= startDay);
    begin = k < 0 ? allDays.length - 1 : Math.max(0, k - 1);
  }
  const canBuyAt = (iso) => (!startMs || Date.parse(iso) > startMs) && !inPause(pauses, iso);

  const closeOf = (s, i, fallback) => (i === undefined ? fallback : daily[s].c[i]);
  const factor = (s, i) => (i === undefined ? 1 : daily[s].adj[i] / daily[s].c[i]);

  // The day's bars of a symbol: hourly when there are any, else the whole day as one bar (only
  // once the day is over: a day still trading has no daily bar to rely on)
  const pathFor = (s, D, complete, closeAt) => {
    const hb = hourly?.[s]?.[D];
    if (hb?.length) return hb;
    const i = index[s].get(D);
    if (i === undefined || !complete) return [];
    const d = daily[s];
    const c = d.c[i];
    const o = d.o[i] ?? c;
    return [
      {
        o,
        h: Math.max(d.h[i] ?? 0, o, c),
        l: Math.min(d.l[i] ?? Infinity, o, c),
        c,
        end: closeAt,
        daily: true,
      },
    ];
  };

  // The existing limits on a new buy of a stock at day index i: null when it may buy
  const entryBlock = (s, i) => {
    if (positions.has(s)) return 'holding';
    if (v.noEntryLimits) return null;
    if (lastExit[s] !== undefined && i - lastExit[s] < rules.cooldownSessions) return 'cooldown';
    if (
      (entries[s] || []).filter((e) => e > i + 1 - rules.entryWindowDays).length >=
      rules.maxEntriesPerWindow
    )
      return 'limit';
    return null;
  };
  // V2D: a confirmed entry that cannot buy at its one open is cancelled with its reason, never
  // dropped silently and never tried again
  const cancel = (p, reason, at, live) => {
    const row = {
      symbol: p.symbol,
      signalDay: p.signalDay,
      since: p.candidateDay,
      reason,
      time: at,
    };
    result.cancelled.push(row);
    if (live) result.events.push({ kind: 'cancelled', ...row });
  };

  const sell = (s, pos, price, reason, at, D, gap, bar = null) => {
    const i = index[s].get(D);
    const dividend = factor(s, i) / pos.factorIn;
    const proceeds = pos.qty * price * dividend;
    const fees = pos.feeIn + pos.qty * price * cost;
    cash += proceeds - pos.qty * price * cost;
    const net = proceeds - pos.qty * pos.entryPrice - fees;
    const trade = {
      symbol: s,
      signalDay: pos.signalDay,
      signalPrice: pos.signalPrice,
      buyDay: pos.buyDay,
      buyTime: pos.buyTime,
      buyPrice: pos.entryPrice,
      sellDay: D,
      sellTime: at,
      sellPrice: price,
      qty: pos.qty,
      gross: proceeds - pos.qty * pos.entryPrice,
      fees,
      net,
      returnPct: (net / (pos.qty * pos.entryPrice)) * 100,
      // Trading days held, the buy day and the sale day both counted
      days: reason === 'time' ? pos.sessions : pos.sessions + 1,
      reason,
      gap: Boolean(gap),
      // A stop taken where the bar also reached the target: the order inside it is unknown
      ambiguous: Boolean(bar?.ambiguous),
      // The prices a stop or target sale was decided on: 'hourly' bars, or the whole 'daily' bar
      // where there are none (null for a sale at the close: time up, or V1's bounce)
      resolution: bar ? (bar.daily ? 'daily' : 'hourly') : null,
    };
    result.trades.push(trade);
    result.events.push({ kind: 'sell', time: at, ...trade });
    positions.delete(s);
    if (i !== undefined) lastExit[s] = i;
  };

  // The comparison-only V1 variants' buy at the signal's own close (no V2 version uses it). The
  // first bar that can sell it is the next session's open
  const buyAtClose = (row, D, g, closeAt, equity, live) => {
    const s = row.symbol;
    const i = index[s].get(D);
    if (!canBuyAt(closeAt)) {
      row.state = 'before-start';
      return;
    }
    const invested = [...positions.values()].reduce((sum, x) => sum + x.qty * x.lastPrice, 0);
    const byRisk = v.stopPct ? (equity * rules.riskPct) / 100 / (v.stopPct / 100) : Infinity;
    const spend = Math.min(
      cash,
      (equity * rules.maxExposurePct) / 100 - invested,
      (equity * rules.maxPositionPct) / 100,
      byRisk,
    );
    if (!(spend >= 1)) {
      row.state = 'cash';
      return;
    }
    const price = daily[s].c[i];
    const qty = spend / (price * (1 + cost));
    const feeIn = qty * price * cost;
    cash -= qty * price + feeIn;
    const pos = {
      symbol: s,
      signalDay: D,
      signalPrice: price,
      buyDay: D,
      buyTime: closeAt,
      entryPrice: price,
      qty,
      feeIn,
      initialStop: v.stopPct ? price * (1 - v.stopPct / 100) : null,
      stop: v.stopPct ? price * (1 - v.stopPct / 100) : null,
      target: v.targetPct ? price * (1 + v.targetPct / 100) : null,
      highest: price,
      trailOn: false,
      trailOnAt: null,
      sessions: 0,
      lastPrice: price,
      factorIn: factor(s, i),
      // Bought at a close: the next session's open can already gap through its stop or target
      fresh: false,
    };
    positions.set(s, pos);
    (entries[s] ||= []).push(i);
    if (live || g === begin)
      result.events.push({
        kind: 'buy',
        time: closeAt,
        symbol: s,
        price,
        qty,
        stop: pos.stop,
        target: pos.target,
      });
  };

  for (let g = begin; g < allDays.length; g += 1) {
    const D = allDays[g];
    const openAt = nyMoment(D, '09:30');
    const closeAt = nyMoment(D, '16:00');
    const complete = D < today || now >= Date.parse(closeAt);
    const live = !startDay || D >= startDay;
    // Cash earns a day's interest only for a session that closes after the start: a start after
    // the close earns nothing that day
    if (live && complete && (!startMs || Date.parse(closeAt) > startMs)) cash *= 1 + cashDay;

    // Yesterday's signals buy at today's open, the most oversold first
    const stillPending = [];
    for (const [k, p] of pending.entries()) {
      const s = p.symbol;
      const i = index[s].get(D);
      const first = hourly?.[s]?.[D]?.[0];
      const open = (i !== undefined ? daily[s].o[i] : null) ?? first?.o ?? null;
      if (i === undefined && !first) {
        // Its exchange is closed today (a holiday): it waits for its next session, if still free
        stillPending.push(p);
        continue;
      }
      if (!open) {
        if (!complete) stillPending.push(p);
        else if (p.candidate) cancel(p, 'no-price', openAt, live);
        continue;
      }
      if (trace && p.candidate) {
        result.limitChecks.push({
          symbol: s,
          signalDay: p.signalDay,
          close: p.closeCheck,
          open: {
            limit: entryBlock(s, p.signalIndex),
            // Slots free at this open, after the entries before it in this open have bought
            slotsFree: rules.slots - positions.size,
            // Entries still holding a reservation, this one included: those not yet processed
            // at this open and those carried over a holiday
            reserved: pending.length - k + stillPending.length,
          },
        });
      }
      if (!canBuyAt(openAt) || positions.has(s) || positions.size >= rules.slots) {
        if (p.candidate) {
          const reason = inPause(pauses, openAt)
            ? 'paused'
            : !canBuyAt(openAt)
              ? 'before-start'
              : positions.has(s)
                ? 'holding'
                : 'full';
          cancel(p, reason, openAt, live);
        }
        continue;
      }
      // V2D rechecks every existing limit at the open it buys at. The limits are judged as of the
      // signal close, as for V2A to V2C: the wait after a sale counts sessions from the sale to
      // the signal, and the 5-day window already runs to the buy day (e > i + 1 - window).
      // Nothing they count can change between that close and this open: no sale happens
      // overnight, and no other entry of the stock can buy first
      const limit = p.candidate ? entryBlock(s, p.signalIndex) : null;
      if (limit) {
        cancel(p, limit, openAt, live);
        continue;
      }
      const invested = [...positions.values()].reduce((sum, x) => sum + x.qty * x.lastPrice, 0);
      const riskBudget = (p.equity * rules.riskPct) / 100;
      const byRisk = v.stopPct ? riskBudget / (v.stopPct / 100) : Infinity;
      const room = (p.equity * rules.maxExposurePct) / 100 - invested;
      const caps = {
        cash,
        exposure: room,
        position: (p.equity * rules.maxPositionPct) / 100,
        risk: byRisk,
      };
      const spend = Math.min(...Object.values(caps));
      if (!(spend >= 1)) {
        // The reason is the cap that left too little to buy (cash first when two are equal)
        if (p.candidate)
          cancel(
            p,
            Object.keys(caps).find((k) => caps[k] === spend),
            openAt,
            live,
          );
        continue;
      }
      const qty = spend / (open * (1 + cost));
      const feeIn = qty * open * cost;
      cash -= qty * open + feeIn;
      const pos = {
        symbol: s,
        signalDay: p.signalDay,
        signalPrice: p.price,
        buyDay: D,
        buyTime: openAt,
        entryPrice: open,
        qty,
        feeIn,
        initialStop: v.stopPct ? open * (1 - v.stopPct / 100) : null,
        stop: v.stopPct ? open * (1 - v.stopPct / 100) : null,
        target: v.targetPct ? open * (1 + v.targetPct / 100) : null,
        highest: open,
        trailOn: false,
        trailOnAt: null,
        sessions: 0,
        lastPrice: open,
        factorIn: factor(s, i),
        fresh: true,
      };
      positions.set(s, pos);
      (entries[s] ||= []).push(i ?? daily[s].days.length);
      result.events.push({
        kind: 'buy',
        time: openAt,
        symbol: s,
        price: open,
        qty,
        stop: pos.stop,
        target: pos.target,
      });
    }
    pending = stillPending;

    // Stops, targets and the trailing stop, bar by bar
    for (const [s, pos] of [...positions]) {
      const bars = pathFor(s, D, complete, closeAt);
      if (bars.length === 0) continue;
      let sold = false;
      for (const bar of bars) {
        const wasOn = pos.trailOn;
        const out = stepBar(pos, bar, v);
        if (out) {
          sell(s, pos, out.price, out.reason, bar.end, D, out.gap, {
            ambiguous: out.ambiguous,
            daily: bar.daily,
          });
          sold = true;
          break;
        }
        pos.lastPrice = bar.c;
        if (!wasOn && pos.trailOn) {
          result.events.push({
            kind: 'trail-on',
            time: bar.end,
            symbol: s,
            stop: pos.stop,
            price: bar.c,
          });
        }
      }
      if (sold || !complete) continue;
      const i = index[s].get(D);
      if (i === undefined) continue;
      pos.lastPrice = daily[s].c[i];
      pos.sessions += 1;
      // V1's own sale (the normalised comparison): the close back above its 5-day average
      const a = daily[s].adj;
      if (
        v.exit === 'bounce' &&
        i >= v.exitAverageDays &&
        a[i] > average(a, i - v.exitAverageDays, i)
      )
        sell(s, pos, daily[s].c[i], 'bounce', closeAt, D, false);
      else if (pos.sessions >= rules.maxHoldDays)
        sell(s, pos, daily[s].c[i], 'time', closeAt, D, false);
    }

    if (!complete) continue;

    // The day's value at the close
    for (const [s, pos] of positions) pos.lastPrice = closeOf(s, index[s].get(D), pos.lastPrice);
    const equity = cash + [...positions.values()].reduce((sum, p) => sum + p.qty * p.lastPrice, 0);
    if (live) {
      result.equity.push({ day: D, equity });
      const month = D.slice(0, 7);
      result.months[month] = (result.months[month] ?? 1) * (equity / lastEquity);
      lastEquity = equity;
    }

    // The signals at the close, for a buy at the next open
    const signals = [];
    const blocked = entryBlock;
    if (v.entry === 'recovery') {
      // V2D: a dip on Day 0 makes a candidate; a close above the day before's high (still above the
      // long average) on Days 1 to `candidateDays` confirms it, for a buy at the next open only.
      // A confirmation the existing limits block keeps watching; after the last day's close a
      // candidate with no buy waiting expires, confirmed that day or not
      for (const s of syms) {
        const i = index[s].get(D);
        if (i === undefined || i <= rules.trendDays) continue;
        const a = daily[s].adj;
        const sma = average(a, i - rules.trendDays, i);
        const cand = candidates.get(s);
        if (cand) {
          const prevHigh = daily[s].h[i - 1] ?? daily[s].c[i - 1];
          if (i > cand.index && daily[s].c[i] > prevHigh && a[i] > sma) {
            const state = blocked(s, i) || 'buy';
            signals.push({
              symbol: s,
              rsi: cand.rsi,
              dropPct: 0,
              price: daily[s].c[i],
              state,
              candidateDay: cand.day,
              candidate: cand,
              index: i,
            });
          }
          continue;
        }
        if (positions.has(s) || a[i] <= sma) continue;
        const rsi = rsi2(a, i);
        if (rsi >= rules.rsiBuyBelow) continue;
        const fresh = { day: D, index: i, price: daily[s].c[i], rsi, sma };
        candidates.set(s, fresh);
        if (live || g === begin)
          result.events.push({
            kind: 'candidate',
            time: closeAt,
            symbol: s,
            price: fresh.price,
            rsi,
          });
      }
    }
    for (const s of v.entry === 'recovery' ? [] : syms) {
      const i = index[s].get(D);
      if (i === undefined || i <= rules.trendDays) continue;
      const a = daily[s].adj;
      if (a[i] <= average(a, i - rules.trendDays, i)) continue;
      const rsi = rsi2(a, i);
      if (rsi >= rules.rsiBuyBelow) continue;
      signals.push({
        symbol: s,
        rsi,
        dropPct: (a[i] / a[i - 2] - 1) * 100,
        price: daily[s].c[i],
        state: blocked(s, i) || 'buy',
      });
    }
    signals.sort((x, y) => x.rsi - y.rsi || x.dropPct - y.dropPct);
    let free = rules.slots - positions.size - pending.length;
    for (const row of signals) {
      if (row.state !== 'buy') continue;
      // For the trace: the slots free when this signal's turn came
      if (trace) row.slotsFree = free;
      if (free <= 0) row.state = 'full';
      else if (v.entryAt === 'close') {
        // The comparison-only V1 variants: bought at this signal's own close, as V1 is
        free -= 1;
        buyAtClose(row, D, g, closeAt, equity, live);
      } else {
        free -= 1;
        pending.push({
          symbol: row.symbol,
          signalDay: D,
          price: row.price,
          rsi: row.rsi,
          equity,
          ...(row.candidate
            ? { candidate: true, candidateDay: row.candidateDay, signalIndex: row.index }
            : {}),
          // The decision at this close, for the trace: the limits, the slots free at its turn and
          // the slot it reserves (1 to slots)
          ...(trace && row.candidate
            ? {
                closeCheck: {
                  limit: blocked(row.symbol, row.index),
                  slotsFree: row.slotsFree,
                  slot: rules.slots - row.slotsFree + 1,
                },
              }
            : {}),
        });
        // A confirmed recovery becomes an entry for the next open; its candidate ends here
        if (row.candidate) candidates.delete(row.symbol);
        if (live || g === begin)
          result.events.push({
            kind: row.candidate ? 'confirmed' : 'signal',
            time: closeAt,
            symbol: row.symbol,
            price: row.price,
            rsi: row.rsi,
          });
      }
    }
    // A confirmation the limits blocked keeps watching, with the reason shown
    for (const row of signals) {
      const cand = row.candidate && candidates.get(row.symbol);
      if (cand) cand.blocked = row.state;
      if (trace && cand) {
        result.blockedChecks.push({
          symbol: row.symbol,
          day: D,
          state: row.state,
          limit: blocked(row.symbol, row.index),
          slotsFree: row.slotsFree ?? null,
        });
      }
    }
    // After the close: a candidate with no buy waiting expires once its last day has passed
    for (const [s, cand] of [...candidates]) {
      const i = index[s].get(D);
      if (i === undefined || i - cand.index < v.candidateDays) continue;
      candidates.delete(s);
      if (live) result.events.push({ kind: 'expired', time: closeAt, symbol: s, since: cand.day });
    }
    if (log && live) {
      for (const row of signals) {
        result.signalLog.push({
          day: D,
          time: closeAt,
          symbol: row.symbol,
          // 'buy' (a buy waits for the next open), 'full', or the limit that blocked it
          state: row.state,
          price: row.price,
          rsi: row.rsi,
          dropPct: row.dropPct,
          ...(row.candidate ? { confirmation: true, candidateDay: row.candidateDay } : {}),
        });
      }
    }
    result.signals = signals.map(({ candidate, index: _i, ...row }) => ({ ...row, day: D }));
    result.candidates = [...candidates.entries()].map(([symbol, c]) => ({
      symbol,
      day: c.day,
      price: c.price,
      rsi: c.rsi,
      sma: c.sma,
      sessionsLeft: Math.max(0, v.candidateDays - (index[symbol].get(D) ?? c.index) + c.index),
      // Why its latest recovery close did not buy ('holding', 'cooldown', 'limit' or 'full')
      blocked: c.blocked ?? null,
    }));
  }

  const lastDay = allDays.at(-1);
  result.asOf = lastDay;
  result.open = [...positions.values()].map((p) => ({
    symbol: p.symbol,
    signalDay: p.signalDay,
    buyDay: p.buyDay,
    buyTime: p.buyTime,
    buyPrice: p.entryPrice,
    price: p.lastPrice,
    qty: p.qty,
    stop: p.stop,
    initialStop: p.initialStop,
    target: p.target,
    trailOn: p.trailOn,
    trailStop: p.trailOn ? p.stop : null,
    highest: p.highest,
    days: p.sessions,
    pnl: p.qty * (p.lastPrice - p.entryPrice) - p.feeIn,
    returnPct: ((p.qty * (p.lastPrice - p.entryPrice) - p.feeIn) / (p.qty * p.entryPrice)) * 100,
    status: p.trailOn ? 'trailing' : 'open',
  }));
  result.pending = pending.map((p) => ({
    symbol: p.symbol,
    signalDay: p.signalDay,
    price: p.price,
    rsi: p.rsi,
  }));
  result.cash = cash;
  return result;
}

/**
 * The figures a portfolio shows: { startCapital, cash, invested, value, realised, unrealised,
 * returnPct, worstDropPct, trades, rightPct, avgWinPct, avgLossPct, avgTradePct, profitFactor,
 * avgDays, fees, perYearPct, days }. With `from` (a day), only that part of the history: the
 * value then is the starting point, and only trades sold from that day count.
 */
export function summarizeV2(run, amount, { from = null } = {}) {
  const eq = from ? run.equity.filter((e) => e.day >= from) : run.equity;
  const before = from ? run.equity.filter((e) => e.day < from).at(-1) : null;
  const base = before?.equity ?? amount;
  const trades = from ? run.trades.filter((t) => t.sellDay >= from) : run.trades;
  const invested = run.open.reduce((s, p) => s + p.qty * p.price, 0);
  const value = from ? (eq.at(-1)?.equity ?? base) : run.cash + invested;
  let peak = base;
  let worst = 0;
  for (const e of [...eq.map((x) => x.equity), ...(from ? [] : [value])]) {
    peak = Math.max(peak, e);
    worst = Math.min(worst, e / peak - 1);
  }
  const wins = trades.filter((t) => t.net > 0);
  const losses = trades.filter((t) => t.net <= 0);
  const mean = (list, f) => (list.length ? list.reduce((s, t) => s + f(t), 0) / list.length : null);
  const lossSum = -losses.reduce((s, t) => s + t.net, 0);
  const winSum = wins.reduce((s, t) => s + t.net, 0);
  const days = eq.length;
  const growth = value / base;
  // Measured from the close before the first day shown (the start, when there is none) to the last
  const fromDay = before?.day ?? eq[0]?.day ?? null;
  const toDay = eq.at(-1)?.day ?? null;
  return {
    startCapital: base,
    cash: from ? null : run.cash,
    invested: from ? null : invested,
    value,
    realised: trades.reduce((s, t) => s + t.net, 0),
    unrealised: from ? 0 : run.open.reduce((s, p) => s + p.pnl, 0),
    returnPct: (growth - 1) * 100,
    perYearPct: calendarCagrPct(growth, fromDay, toDay),
    worstDropPct: worst * 100,
    trades: trades.length,
    rightPct: trades.length ? (wins.length / trades.length) * 100 : null,
    avgWinPct: mean(wins, (t) => t.returnPct),
    avgLossPct: mean(losses, (t) => t.returnPct),
    avgTradePct: mean(trades, (t) => t.returnPct),
    profitFactor: lossSum > 0 ? winSum / lossSum : null,
    avgDays: mean(trades, (t) => t.days),
    fees: trades.reduce((s, t) => s + t.fees, 0),
    days,
  };
}
