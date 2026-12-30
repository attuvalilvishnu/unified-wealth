/**
 * Intraday V2: the opening-range breakout of V1 with confirmation and its own risk limits, on the
 * same 8 US ETFs and stocks and the same completed 5-minute bars.
 *
 * Buy, at the next bar's open, after a completed bar that closes above the opening range's high
 * (9:30 to 10:00) when that bar's volume is above the average of the 20 bars before it and the
 * close is above the day's VWAP. A stock can buy again only once its last trade has sold, 15
 * minutes have passed, and its price makes a new high since that sale.
 * Sell at a 1% stop, a 2% target, a trailing stop 1% under the highest price once the trade is up
 * 1%, or at the day's last regular bar. When the day's realised loss reaches 2% of the amount, everything
 * still open sells at the next bar's open and nothing more buys that day.
 * At most 3 trades open at once, 2 buys of a stock and 6 buys in all a day. Nothing is held
 * overnight. Each trade pays `costEachWay` (spread and slippage) in and out.
 *
 * Like V1 the day is replayed from the start each time, from completed bars only.
 */
import { INTRADAY, openingRange, regularBars, sessionOfDay } from '@/lib/swing/intraday';
import { easternDayOf, inPause, nyMoment } from '@/lib/swing/clock';
import { openExit, stepBar } from '@/lib/swing/swingV2';
import { firstSeen } from '@/lib/swing/arrivals';

export const INTRADAY_V2 = {
  key: 'intraday-v2',
  label: 'V2',
  name: 'Breakout with VWAP and volume',
  description: 'The opening-range breakout, confirmed by volume and VWAP, with stops and targets',
  symbols: INTRADAY.symbols,
  slots: 3,
};

export const INTRADAY_V2_RULES = {
  barMinutes: 5,
  rangeBars: 6,
  dayBars: 78,
  // The 20 bars before the signal bar, across the previous session's end where needed; no
  // signal before 20 bars
  volumeBars: 20,
  // The breakout bar's volume must be above this many times the average of the bars before it
  volumeRatio: 1,
  stopPct: 1,
  targetPct: 2,
  trailStartPct: 1,
  trailPct: 1,
  cooldownMinutes: 15,
  maxEntriesPerSymbol: 2,
  maxEntriesPerDay: 6,
  maxOpen: 3,
  maxDailyLossPct: 2,
  // V1's spread of 0.03% and 0.02% for slippage, each way
  costEachWay: 0.0005,
  // For the page's feed banner only: a symbol with no completed bar for this long during the
  // session is shown as stale. Trading does not use it.
  staleMinutes: 15,
};

const iso = (ms) => new Date(ms).toISOString();

/**
 * Replays Intraday V2 over 5-minute bars ({ SYM: { day: [{ t, o, h, l, c, v }] } }) from `start`
 * (the moment Start was pressed, ISO; null for every day). `carry` ({ lastDay, equity }) starts
 * from saved history: days up to lastDay are not traded again, and the money starts at equity.
 * `arrivals` (live paper trading only) holds when the app first observed each bar in a price
 * read: the moment the app had it, not when the provider published it. A signal then buys at the
 * open of the first of that stock's actual bars starting strictly after that moment, never
 * earlier. Without it (a backtest, or before arrivals are recorded) a signal buys at the next
 * bar's open, with no feed delay modelled; a signal bar missing from a recorded day buys the same
 * way and is counted in arrivalGaps. Returns { trades, open, equity ([{ day, equity, returnPct }]),
 * events, watch, cash, asOf, feed, stoppedToday, skipped, unfilled, arrivalGaps }.
 */
export function simulateIntradayV2(
  barsBySymbol,
  {
    amount = 1000,
    start = null,
    now = Date.now(),
    pauses = [],
    carry = null,
    rules = INTRADAY_V2_RULES,
    arrivals = null,
    // For the trial export only: every breakout above the opening range from Start on, with the
    // reason it was not bought. Recording only; nothing it records changes a decision
    log = false,
  } = {},
) {
  const symbols = INTRADAY_V2.symbols.filter((s) => barsBySymbol[s]);
  const allDays = [...new Set(symbols.flatMap((s) => Object.keys(barsBySymbol[s])))].sort();
  const today = easternDayOf(now);
  const startMs = start ? Date.parse(start) : null;
  const startDay = startMs ? easternDayOf(startMs) : null;
  const cost = rules.costEachWay;
  const barMs = rules.barMinutes * 60 * 1000;
  const exits = {
    stopPct: rules.stopPct,
    targetPct: rules.targetPct,
    trailStartPct: rules.trailStartPct,
    trailPct: rules.trailPct,
  };
  const result = {
    trades: [],
    open: [],
    equity: [],
    events: [],
    watch: [],
    cash: carry?.equity ?? amount,
    asOf: null,
    feed: { ok: true, stale: [], missing: INTRADAY_V2.symbols.filter((s) => !barsBySymbol[s]) },
    stoppedToday: false,
    // Days and symbols not traded, and why: no session from the calendar, symbols whose hours
    // disagree, or a bar missing from the opening range
    skipped: [],
    // Signals whose buy could not happen before the close, waiting for a bar after they were seen
    unfilled: [],
    // Live signals whose bar had no observation record although arrivals were being kept
    arrivalGaps: 0,
    ...(log ? { signalLog: [] } : {}),
  };
  let cash = carry?.equity ?? amount;
  const vols = Object.fromEntries(symbols.map((s) => [s, []]));
  const canBuyAt = (ms) => (!startMs || ms > startMs) && !inPause(pauses, iso(ms));

  for (const D of allDays) {
    const traded =
      (!startDay || D >= startDay) && (!carry?.lastDay || D > carry.lastDay) && allDays.length > 0;
    const day = Object.fromEntries(symbols.map((s) => [s, barsBySymbol[s][D] || []]));
    // The day's hours from the exchange calendar; without them the day is not traded, and a
    // normal day is never assumed
    const { session, mismatch } = sessionOfDay(day, symbols);
    if (!session) {
      result.skipped.push(
        mismatch
          ? { day: D, symbol: null, reason: 'session-mismatch', sessions: mismatch }
          : { day: D, symbol: null, reason: 'no-session' },
      );
      continue;
    }
    // Regular-session bars only, whatever was supplied
    for (const s of symbols) day[s] = regularBars(day[s], session);
    // The actual close: 4:00 PM, or 1:00 PM on a half day
    const closeMs = session.close * 1000;
    const complete = D < today || now >= closeMs;
    const range = {};
    const noRange = new Set();
    for (const s of symbols) {
      const r = openingRange(day[s], rules);
      range[s] = r.forming || r.missing ? null : r;
      if (r.missing) {
        noRange.add(s);
        result.skipped.push({ day: D, symbol: s, reason: 'opening-range' });
      }
    }
    const times = [...new Set(symbols.flatMap((s) => day[s].map((b) => b.t)))].sort(
      (a, b) => a - b,
    );
    const at = Object.fromEntries(symbols.map((s) => [s, new Map(day[s].map((b, k) => [b.t, k]))]));
    const startEquity = cash;
    const positions = new Map();
    const pending = new Map();
    const entries = {};
    let entriesToday = 0;
    let realised = 0;
    let stopped = false;
    let closeAll = false;
    const lastExitMs = {};
    const highSinceExit = {};
    const vwap = Object.fromEntries(symbols.map((s) => [s, { pv: 0, v: 0 }]));
    const why = {};

    const sell = (s, pos, price, reason, endMs, gap) => {
      cash += pos.qty * price * (1 - cost);
      const fees = pos.feeIn + pos.qty * price * cost;
      const net = pos.qty * (price - pos.entryPrice) - fees;
      realised += net;
      const trade = {
        symbol: s,
        day: D,
        signalTime: pos.signalTime,
        signalPrice: pos.signalPrice,
        buyTime: pos.buyTime,
        buyPrice: pos.entryPrice,
        sellDay: D,
        sellTime: iso(endMs),
        sellPrice: price,
        qty: pos.qty,
        gross: pos.qty * (price - pos.entryPrice),
        fees,
        net,
        returnPct: (net / (pos.qty * pos.entryPrice)) * 100,
        minutes: Math.round((endMs - Date.parse(pos.buyTime)) / 60000),
        days: 0,
        reason,
        gap: Boolean(gap),
        ...(pos.arrival ? { arrival: pos.arrival } : {}),
      };
      result.trades.push(trade);
      result.events.push({ kind: 'sell', time: trade.sellTime, ...trade });
      positions.delete(s);
      lastExitMs[s] = endMs;
      highSinceExit[s] = -Infinity;
    };

    // The day's loss limit, checked the moment a sale could cross it: what is open sells at the
    // next bars' opens, and nothing more buys
    const checkLimit = (ms) => {
      if (traded && !stopped && realised <= (-amount * rules.maxDailyLossPct) / 100) {
        stopped = true;
        closeAll = true;
        pending.clear();
        result.events.push({ kind: 'limit', time: iso(ms), loss: realised });
      }
    };

    // Each time's bars are taken in the order things happen inside a bar, across all symbols:
    // sales at the open, buys at the open, sales during the bar, then signals at the close. A loss
    // that crosses the limit stops everything after it, whichever symbol it came from
    for (const t of times) {
      const startMsBar = t * 1000;
      const endMs = startMsBar + barMs;
      const bars = [];
      for (const s of symbols) {
        const k = at[s].get(t);
        if (k !== undefined) bars.push({ s, k, b: { ...day[s][k], end: iso(endMs) } });
      }
      if (traded) {
        // At the open: what the loss limit closes, and what opens through its stop or target
        for (const { s, b } of bars) {
          const pos = positions.get(s);
          if (!pos) continue;
          if (closeAll) sell(s, pos, b.o, 'limit', startMsBar, false);
          else {
            const out = openExit(pos, b);
            if (out) sell(s, pos, out.price, out.reason, startMsBar, true);
          }
        }
        // A loss known at the open stops buys at that same open
        checkLimit(startMsBar);
        for (const { s, b } of bars) {
          // The last bar's signal buys at this bar's open
          const p = pending.get(s);
          // A signal observed late waits for the first of this stock's bars starting after it
          if (p && !(p.processed !== null && startMsBar <= p.processed)) {
            pending.delete(s);
            if (!stopped && positions.size < rules.maxOpen && canBuyAt(startMsBar)) {
              const spend = Math.min(startEquity / INTRADAY_V2.slots, cash);
              if (spend >= 1) {
                const qty = spend / (b.o * (1 + cost));
                const feeIn = qty * b.o * cost;
                cash -= qty * b.o + feeIn;
                const pos = {
                  symbol: s,
                  signalTime: p.time,
                  signalPrice: p.price,
                  buyTime: iso(startMsBar),
                  entryPrice: b.o,
                  qty,
                  feeIn,
                  initialStop: b.o * (1 - rules.stopPct / 100),
                  stop: b.o * (1 - rules.stopPct / 100),
                  target: b.o * (1 + rules.targetPct / 100),
                  highest: b.o,
                  trailOn: false,
                  lastPrice: b.o,
                  fresh: true,
                  // The bar it filled at: the first actual bar after the signal was processed
                  arrival: p.arrival ? { ...p.arrival, eligible: iso(startMsBar) } : null,
                };
                positions.set(s, pos);
                entries[s] = (entries[s] || 0) + 1;
                entriesToday += 1;
                result.events.push({
                  kind: 'buy',
                  time: pos.buyTime,
                  symbol: s,
                  price: b.o,
                  qty,
                  stop: pos.stop,
                  target: pos.target,
                  ...(pos.arrival ? { arrival: pos.arrival } : {}),
                });
              }
            }
          }
        }
        // During the bar: stops, targets and the trailing stop
        for (const { s, b } of bars) {
          const pos = positions.get(s);
          if (!pos) continue;
          const wasOn = pos.trailOn;
          const out = stepBar(pos, b, exits);
          if (out) sell(s, pos, out.price, out.reason, out.gap ? startMsBar : endMs, out.gap);
          else {
            pos.lastPrice = b.c;
            if (!wasOn && pos.trailOn)
              result.events.push({
                kind: 'trail-on',
                time: b.end,
                symbol: s,
                stop: pos.stop,
                price: b.c,
              });
          }
        }
        // A loss taken during the bar stops the signals at its close
        checkLimit(endMs);
      }
      for (const { s, k, b } of bars) {
        // The day's VWAP, to this bar's close
        const typical = (b.h + b.l + b.c) / 3;
        vwap[s].pv += typical * (b.v || 0);
        vwap[s].v += b.v || 0;
        const vw = vwap[s].v > 0 ? vwap[s].pv / vwap[s].v : null;
        const past = vols[s];
        const avgVol =
          past.length >= rules.volumeBars ? past.reduce((x, y) => x + y, 0) / past.length : null;
        const r = range[s];
        // A signal at this bar's close, for a buy at the next bar's open
        if (r && k >= rules.rangeBars) {
          // No buy on a signal at the close: there is no bar after it to buy at
          const lastBar = endMs >= closeMs;
          let reason = null;
          if (positions.has(s)) reason = 'holding';
          else if (pending.has(s)) reason = 'pending';
          else if (b.c <= r.hi) reason = 'below';
          else if (stopped) reason = 'stopped';
          else if (!(avgVol > 0 && b.v > avgVol * rules.volumeRatio)) reason = 'volume';
          else if (!(vw && b.c > vw)) reason = 'vwap';
          else if (lastExitMs[s] && endMs - lastExitMs[s] < rules.cooldownMinutes * 60000)
            reason = 'cooldown';
          else if (lastExitMs[s] && !(b.c > highSinceExit[s])) reason = 'no-new-high';
          else if ((entries[s] || 0) >= rules.maxEntriesPerSymbol) reason = 'max-stock';
          else if (entriesToday + pending.size >= rules.maxEntriesPerDay) reason = 'max-day';
          else if (positions.size + pending.size >= rules.maxOpen) reason = 'full';
          else if (lastBar) reason = 'late';
          const decided = reason;
          const waitingBefore = pending.size;
          if (!reason && traded && canBuyAt(endMs)) {
            // Live: processed when the app first observed the bar (never before it ended); the
            // buy is at the first of this stock's bars starting strictly after that
            const seen = arrivals ? firstSeen(arrivals, s, t) : null;
            const processed = seen === null ? null : Math.max(seen, endMs);
            if (arrivals && seen === null) result.arrivalGaps += 1;
            pending.set(s, {
              time: b.end,
              price: b.c,
              processed,
              arrival: !arrivals
                ? null
                : {
                    signalBar: iso(startMsBar),
                    // When the app first observed the bar (null: no record was kept)
                    observedAt: seen === null ? null : iso(seen),
                    processed: processed === null ? null : iso(processed),
                    eligible: null,
                  },
            });
            result.events.push({ kind: 'signal', time: b.end, symbol: s, price: b.c });
            reason = 'pending';
          }
          if (log && traded && !['below', 'holding', 'pending'].includes(decided)) {
            result.signalLog.push({
              day: D,
              time: b.end,
              symbol: s,
              // 'signal' (a buy waits for the next bar), 'not-started' (before Start or paused),
              // or the reason it was not taken
              state: decided ?? (reason === 'pending' ? 'signal' : 'not-started'),
              price: b.c,
              rangeHigh: r.hi,
              vwap: vw,
              volRatio: avgVol ? b.v / avgVol : null,
              open: positions.size,
              waiting: waitingBefore,
              entriesToday,
              stopped,
            });
          }
          why[s] = { reason, price: b.c, vwap: vw, volRatio: avgVol ? b.v / avgVol : null };
        }
        past.push(b.v || 0);
        if (past.length > rules.volumeBars) past.shift();
        if (lastExitMs[s]) highSinceExit[s] = Math.max(highSinceExit[s], b.h);
      }
    }

    if (traded && complete) {
      for (const [s, p] of pending) {
        result.unfilled.push({
          symbol: s,
          day: D,
          signalTime: p.time,
          reason: 'day-ended',
          arrival: p.arrival,
        });
      }
      for (const [s, pos] of [...positions]) {
        const last = day[s].at(-1);
        sell(s, pos, last.c, 'close', last.t * 1000 + barMs, false);
      }
      result.equity.push({ day: D, equity: cash, returnPct: (cash / startEquity - 1) * 100 });
    }

    if (D === allDays.at(-1)) {
      result.stoppedToday = traded && stopped;
      const lastEnds = symbols
        .filter((s) => day[s].length)
        .map((s) => day[s].at(-1).t * 1000 + barMs);
      result.asOf = lastEnds.length ? iso(Math.max(...lastEnds)) : null;
      result.open = [...positions.values()].map((p) => ({
        symbol: p.symbol,
        day: D,
        signalTime: p.signalTime,
        ...(p.arrival ? { arrival: p.arrival } : {}),
        buyTime: p.buyTime,
        buyPrice: p.entryPrice,
        price: p.lastPrice,
        qty: p.qty,
        stop: p.stop,
        initialStop: p.initialStop,
        target: p.target,
        trailOn: p.trailOn,
        trailStop: p.trailOn ? p.stop : null,
        pnl: p.qty * (p.lastPrice - p.entryPrice) - p.feeIn,
        returnPct:
          ((p.qty * (p.lastPrice - p.entryPrice) - p.feeIn) / (p.qty * p.entryPrice)) * 100,
        status: p.trailOn ? 'trailing' : 'open',
      }));
      result.watch = symbols.map((s) => {
        const bars = day[s];
        const r = range[s];
        const price = bars.at(-1)?.c ?? null;
        const w = why[s] || {};
        let state = w.reason || 'waiting';
        if (noRange.has(s)) state = 'no-range';
        else if (!r) state = 'forming';
        else if (positions.has(s)) state = 'holding';
        else if (complete) state = (entries[s] || 0) > 0 ? 'done' : 'closed';
        return {
          symbol: s,
          price,
          hi: r?.hi ?? null,
          lo: r?.lo ?? null,
          vwap: w.vwap ?? null,
          volRatio: w.volRatio ?? null,
          entries: entries[s] || 0,
          gapPct: r && price ? (r.hi / price - 1) * 100 : null,
          state,
        };
      });
      // During the session, a symbol whose bars stopped coming is stale: no buys rest on it
      if (D === today && !complete && now >= Date.parse(nyMoment(D, '09:40'))) {
        result.feed.stale = symbols.filter((s) => {
          const last = day[s].at(-1);
          return !last || now - (last.t * 1000 + barMs) > rules.staleMinutes * 60000;
        });
      }
      result.feed.ok = result.feed.stale.length === 0 && result.feed.missing.length === 0;
    }
  }
  result.cash = cash;
  return result;
}
