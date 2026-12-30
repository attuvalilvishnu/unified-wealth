/**
 * Intraday paper trading by one rule, the opening-range breakout, on 5-minute bars of big US
 * ETFs and stocks. Every trade opens and closes the same day. Like the swing rules, the trades
 * are replayed from the start day each time, from completed bars only, so none can be missed.
 */
import { nyMoment } from '@/lib/swing/clock';

export const INTRADAY = {
  key: 'intraday',
  label: 'Intraday',
  description: 'Opening-range breakout on big US ETFs and stocks',
  symbols: ['SPY', 'QQQ', 'AAPL', 'MSFT', 'NVDA', 'AMZN', 'META', 'GOOGL'],
  slots: 3,
};

export const INTRADAY_RULES = {
  barMinutes: 5,
  // The opening range: the first 30 minutes (9:30 to 10:00)
  rangeBars: 6,
  // A full day has 78 bars of 5 minutes (9:30 to 4:00); a half day ends at 1:00 with 42
  dayBars: 78,
  // The spread paid each way, as a share of the price
  costEachWay: 0.0003,
};

/**
 * For the comparison table only, never a portfolio: V1's rules at V2's 0.05% each way, and also
 * bought at the next bar's open as V2 buys. V1 itself keeps its rules above.
 */
export const INTRADAY_V1_VARIANTS = {
  'v1-normalised': { rules: { ...INTRADAY_RULES, costEachWay: 0.0005 } },
  'v1-next-open': { rules: { ...INTRADAY_RULES, costEachWay: 0.0005, entry: 'next-open' } },
};

const BAR_SECONDS = INTRADAY_RULES.barMinutes * 60;
const FRESH_MS = 60 * 1000;
const cache = new Map();

const easternDay = (seconds) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(seconds * 1000));

/**
 * A symbol's 5-minute bars for the past 60 days from Yahoo, regular hours, completed bars only:
 * { 'YYYY-MM-DD': [{ t, o, h, l, c, v, session }] } (t: the bar's start, in seconds; v: its
 * volume; session: the day's { open, close }). Null when unavailable.
 */
export async function fetchFiveMinuteBars(symbol, now = Date.now()) {
  const hit = cache.get(symbol);
  if (hit && now - hit.at < FRESH_MS) return hit.value;
  try {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=60d&interval=5m`,
      {
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
        cache: 'no-store',
      },
    );
    if (!res.ok) return hit?.value ?? null;
    const result = (await res.json())?.chart?.result?.[0];
    const value = groupBars(result, now);
    cache.set(symbol, { at: now, value });
    return value;
  } catch {
    return hit?.value ?? null;
  }
}

/**
 * Each New York day's regular session from Yahoo's chart, its exchange calendar: { day: { open,
 * close } } in seconds. Yahoo lists every day the market traded with its own hours, so a half day
 * closes at 1:00 PM, a holiday is absent, and the clock change needs no rule of ours; today comes
 * from its current trading period. Nothing is assumed for a day it does not list.
 */
export function sessionsOf(meta) {
  const out = {};
  const add = (p) => {
    if (p?.start > 0 && p?.end > p.start)
      out[easternDay(p.start)] = { open: p.start, close: p.end };
  };
  const periods = Array.isArray(meta?.tradingPeriods)
    ? meta.tradingPeriods
    : meta?.tradingPeriods?.regular;
  (Array.isArray(periods) ? periods.flat() : []).forEach(add);
  add(meta?.currentTradingPeriod?.regular);
  return out;
}

/**
 * Yahoo's chart result as bars per New York day, regular hours only, leaving out the bar still
 * forming. A bar counts when it starts at the open or later and before the close: the bar Yahoo
 * adds at the closing bell (at 1:00 PM on a half day) is an after-hours placeholder, not a
 * trading bar. A day the calendar does not list is left out: its hours are not known.
 */
export function groupBars(result, now = Date.now()) {
  const q = result?.indicators?.quote?.[0] || {};
  const sessions = sessionsOf(result?.meta);
  const days = {};
  (result?.timestamp || []).forEach((t, i) => {
    const bar = {
      t,
      o: q.open?.[i],
      h: q.high?.[i],
      l: q.low?.[i],
      c: q.close?.[i],
      v: q.volume?.[i] ?? 0,
    };
    if (!(bar.c > 0 && bar.h > 0 && bar.l > 0)) return;
    if ((t + BAR_SECONDS) * 1000 > now) return;
    const day = easternDay(t);
    const session = sessions[day];
    if (!session || t < session.open || t >= session.close) return;
    (days[day] ||= []).push({ ...bar, session });
  });
  return days;
}

/** Every intraday symbol's bars: { SYM: { day: bars } }. */
export async function loadIntradayBars(now = Date.now()) {
  const out = {};
  await Promise.all(
    INTRADAY.symbols.map(async (s) => {
      out[s] = await fetchFiveMinuteBars(s, now);
    }),
  );
  return out;
}

/** A day's regular session ({ open, close } in seconds) from its bars; null when not known. */
export const sessionOfBars = (bars) => bars?.find((b) => b.session)?.session ?? null;

/**
 * Only the bars inside the session: starting at the open or later and before the close. The
 * price loader already keeps only these; the replays check again, so bars from any other source
 * (pre-market, after-hours, the closing-bell bar) are never traded.
 */
export const regularBars = (bars, session) =>
  (bars || []).filter((b) => b.t >= session.open && b.t < session.close);

/**
 * The day's session, from the hours on every bar of every symbol that day: { session } when they
 * all agree, { mismatch } (each symbol's differing hours) when they do not, and {} when no bar
 * carries them. The symbols are all US-listed, so their hours should agree; when they do not,
 * the day is not traded, rather than one symbol's hours silently used for all of them.
 */
export function sessionOfDay(barsOfDay, symbols) {
  const found = [];
  for (const symbol of symbols) {
    for (const b of barsOfDay[symbol] || []) {
      const x = b.session;
      if (x && !found.some((f) => f.symbol === symbol && f.open === x.open && f.close === x.close))
        found.push({ symbol, open: x.open, close: x.close });
    }
  }
  if (found.length === 0) return {};
  const [first] = found;
  const agree = found.every((f) => f.open === first.open && f.close === first.close);
  return agree ? { session: { open: first.open, close: first.close } } : { mismatch: found };
}

/** sessionOfDay for one day of bars by symbol: { SYM: { day: bars } }. */
const sessionOn = (barsBySymbol, symbols, day) =>
  sessionOfDay(Object.fromEntries(symbols.map((s) => [s, barsBySymbol[s]?.[day]])), symbols);

/**
 * The opening range from the bars starting 9:30 to 9:55 New York time, found by their times:
 * { hi, lo }, { forming: true } while it is still being made, or { missing: true } when one of
 * those bars never came. A range with a bar missing is not used.
 */
export function openingRange(bars, rules = INTRADAY_RULES) {
  if (!bars?.length) return { forming: true };
  const step = rules.barMinutes * 60;
  const first = Date.parse(nyMoment(easternDay(bars[0].t), '09:30')) / 1000;
  const range = bars.slice(0, rules.rangeBars);
  const whole = range.length === rules.rangeBars && range.every((b, k) => b.t === first + k * step);
  if (whole)
    return { hi: Math.max(...range.map((b) => b.h)), lo: Math.min(...range.map((b) => b.l)) };
  // Past 10:00, a gap in the first half hour will not fill
  return bars.at(-1).t >= first + rules.rangeBars * step ? { missing: true } : { forming: true };
}

// The day's last bar has ended at its close (1:00 PM on a half day)
const endsDay = (bars) => {
  const session = sessionOfBars(bars);
  return Boolean(session && bars.length && bars.at(-1).t + BAR_SECONDS >= session.close);
};

/**
 * One symbol's opening-range breakout on one day: the first 5-minute close above the opening
 * range's high buys; a fall to the range's low sells (the stop, or the bar's open when it opens
 * below); otherwise it sells at the day's last regular bar. Returns { hi, lo, trade, missing }
 * where trade is null or { i, j (null while open), entry, exit, reason, gap, atOpen }, and missing
 * marks a day skipped for a bar missing from the opening range. With rules.entry 'next-open' (the
 * comparison only) it buys at the open of the bar after the breakout: i is that bar, atOpen true.
 */
export function breakout(bars, rules = INTRADAY_RULES, finished = false) {
  const range = openingRange(bars, rules);
  if (range.forming || range.missing)
    return { hi: null, lo: null, trade: null, missing: Boolean(range.missing) };
  const { hi, lo } = range;
  // The day is over with its last bar at the close, or once the close has passed: Yahoo can
  // leave the last bars of a half day out
  const dayDone = finished || endsDay(bars);
  const atOpen = rules.entry === 'next-open';
  for (let k = rules.rangeBars; k < bars.length; k += 1) {
    if (bars[k].c <= hi) continue;
    // Bought at the last bar's close would be sold the same moment: no trade
    if (dayDone && k === bars.length - 1) break;
    // At the next bar's open: none yet while the day runs, so nothing is bought yet
    const i = atOpen ? k + 1 : k;
    if (i >= bars.length) break;
    const entry = atOpen ? bars[i].o : bars[i].c;
    for (let j = atOpen ? i : i + 1; j < bars.length; j += 1) {
      if (bars[j].l > lo) continue;
      // A bar that opens below the low sells at its open, the first price there was
      const gap = bars[j].o < lo;
      const exit = gap ? bars[j].o : lo;
      return { hi, lo, trade: { i, j, entry, exit, reason: 'stop', gap, atOpen } };
    }
    if (dayDone) {
      const j = bars.length - 1;
      return { hi, lo, trade: { i, j, entry, exit: bars[j].c, reason: 'close', atOpen } };
    }
    return { hi, lo, trade: { i, j: null, entry, exit: bars.at(-1).c, reason: null, atOpen } };
  }
  return { hi, lo, trade: null };
}

// A trade's return after the spread both ways
const netReturn = (entry, exit, cost) => (exit * (1 - cost)) / (entry * (1 + cost)) - 1;
const barEnd = (bar) => new Date((bar.t + BAR_SECONDS) * 1000).toISOString();
const barStart = (bar) => new Date(bar.t * 1000).toISOString();

/**
 * The start as { day (YYYY-MM-DD in New York), from (the moment, ISO, or null for the whole day) }.
 * Intraday starts from the moment Start was pressed: a breakout earlier that day is not a trade.
 */
export function intradayStartOf(start) {
  if (!start) return { day: null, from: null };
  if (/^\d{4}-\d{2}-\d{2}$/.test(start)) return { day: start, from: null };
  const ms = Date.parse(start);
  if (Number.isNaN(ms)) return { day: null, from: null };
  return { day: easternDay(ms / 1000), from: new Date(ms).toISOString() };
}

/**
 * Replays the rule from `start` (a moment as ISO, or a YYYY-MM-DD day; every day when null) over
 * the bars: { trades
 * (closed, oldest first), open (today's, still running), days [{ day, returnPct }], months,
 * growth, worstDrop, watch (each symbol on the latest day), asOf (the latest bar's end) }.
 */
export function simulateIntraday(
  barsBySymbol,
  { start = null, slots = INTRADAY.slots, rules = INTRADAY_RULES, now = Date.now() } = {},
) {
  const symbols = INTRADAY.symbols.filter((s) => barsBySymbol[s]);
  const allDays = [...new Set(symbols.flatMap((s) => Object.keys(barsBySymbol[s])))].sort();
  const result = {
    trades: [],
    open: [],
    days: [],
    months: {},
    growth: 1,
    worstDrop: 0,
    watch: [],
    asOf: null,
    // Days and symbols not traded, and why: no session from the calendar, symbols whose hours
    // disagree, or a bar missing from the opening range
    skipped: [],
  };
  if (allDays.length === 0) return result;
  let value = 1;
  let peak = 1;
  const latest = allDays.at(-1);
  const { day: startDay, from } = intradayStartOf(start);
  for (const day of allDays) {
    // Without the day's hours from the calendar, the day is not traded: a normal day is never
    // assumed
    const { session, mismatch } = sessionOn(barsBySymbol, symbols, day);
    if (!session) {
      result.skipped.push(
        mismatch
          ? { day, symbol: null, reason: 'session-mismatch', sessions: mismatch }
          : { day, symbol: null, reason: 'no-session' },
      );
      continue;
    }
    // Every symbol's breakout that day, by the time it bought
    const runs = symbols.map((s) => ({ s, bars: regularBars(barsBySymbol[s][day], session) }));
    const finished = dayFinished(day, now, session);
    const found = runs.map((r) => ({ ...r, ...breakout(r.bars, rules, finished) }));
    for (const f of found) {
      if (f.missing) result.skipped.push({ day, symbol: f.s, reason: 'opening-range' });
    }
    // On the start day, only what happened after Start was pressed counts; a day that ended
    // before it is not counted at all
    const lastEnd = found
      .flatMap((f) => (f.bars.length ? [barEnd(f.bars.at(-1))] : []))
      .sort()
      .at(-1);
    const endedBefore =
      from &&
      day === startDay &&
      (finished || found.every((f) => endsDay(f.bars))) &&
      lastEnd <= from;
    const traded = (!startDay || day >= startDay) && !endedBefore;
    const boughtAt = (f) =>
      f.trade.atOpen ? barStart(f.bars[f.trade.i]) : barEnd(f.bars[f.trade.i]);
    const after = (f) => !(from && day === startDay && boughtAt(f) <= from);
    const candidates = found
      .filter((f) => f.trade && after(f))
      .sort((a, b) => a.trade.i - b.trade.i);
    const taken = new Set();
    const busy = [];
    for (const f of candidates) {
      // A part comes free once its trade has sold, before this one buys
      for (let k = busy.length - 1; k >= 0; k -= 1) {
        if (busy[k] !== null && busy[k] < f.trade.i) busy.splice(k, 1);
      }
      if (busy.length >= slots) continue;
      busy.push(f.trade.j);
      taken.add(f.s);
    }
    if (traded) {
      let dayReturn = 0;
      for (const f of found) {
        if (!taken.has(f.s)) continue;
        const { i, j, entry, exit, reason } = f.trade;
        const r = netReturn(entry, exit, rules.costEachWay);
        dayReturn += r / slots;
        const row = {
          symbol: f.s,
          day,
          buyTime: boughtAt(f),
          buyPrice: entry,
          returnPct: r * 100,
        };
        if (j === null) result.open.push({ ...row, price: exit, stop: f.lo });
        else
          result.trades.push({
            ...row,
            // A sale at a bar's open (it opened below the stop) happens as the bar starts
            sellTime: f.trade.gap ? barStart(f.bars[j]) : barEnd(f.bars[j]),
            sellPrice: exit,
            reason,
            ...(f.trade.gap ? { gap: true } : {}),
          });
      }
      value *= 1 + dayReturn;
      peak = Math.max(peak, value);
      result.worstDrop = Math.min(result.worstDrop, value / peak - 1);
      result.days.push({ day, returnPct: dayReturn * 100 });
      const month = day.slice(0, 7);
      result.months[month] = (result.months[month] ?? 1) * (1 + dayReturn);
    }
    if (day === latest) {
      result.watch = found.map((f) => watchRow(f, taken.has(f.s), rules, finished));
      const lastBars = found.flatMap((f) => (f.bars.length ? [f.bars.at(-1)] : []));
      const last = lastBars.sort((a, b) => b.t - a.t)[0];
      result.asOf = last ? barEnd(last) : null;
    }
  }
  result.trades.sort((a, b) => a.sellTime.localeCompare(b.sellTime));
  result.growth = value;
  return result;
}

/**
 * One symbol on the latest day: { symbol, price, hi, lo, state, gapPct, returnPct }. state is
 * 'forming' (before 10:00), 'no-range' (a bar of the opening range never came: no trade today),
 * 'holding', 'done' (traded and sold), 'full' (broke out with every part in a trade), 'waiting'
 * (buys on a 5-minute close above hi, gapPct away) or 'none' (the day ended with no breakout).
 */
function watchRow(f, taken, rules, finished = false) {
  const price = f.bars.at(-1)?.c ?? null;
  const base = { symbol: f.s, price, hi: f.hi, lo: f.lo, gapPct: null, returnPct: null };
  if (f.missing) return { ...base, state: 'no-range' };
  if (f.hi === null) return { ...base, state: 'forming' };
  if (f.trade && taken) {
    const r = netReturn(f.trade.entry, f.trade.exit, rules.costEachWay) * 100;
    return { ...base, state: f.trade.j === null ? 'holding' : 'done', returnPct: r };
  }
  if (f.trade) return { ...base, state: 'full' };
  if (finished || endsDay(f.bars)) return { ...base, state: 'none' };
  return { ...base, state: 'waiting', gapPct: (f.hi / price - 1) * 100 };
}

/** A run's summary, as the swing lists show it. `days` counts the trading days replayed. */
export function summarizeIntraday(run) {
  const wins = run.trades.filter((t) => t.returnPct > 0);
  const losses = run.trades.filter((t) => t.returnPct <= 0);
  const mean = (list) =>
    list.length ? list.reduce((s, t) => s + t.returnPct, 0) / list.length : null;
  const days = run.days.length;
  return {
    returnPct: (run.growth - 1) * 100,
    perMonthPct: days >= 10 ? (run.growth ** (21 / days) - 1) * 100 : null,
    days,
    trades: run.trades.length,
    rightPct: run.trades.length ? (wins.length / run.trades.length) * 100 : null,
    avgWinPct: mean(wins),
    avgLossPct: mean(losses),
    daysUpPct: days ? (run.days.filter((d) => d.returnPct > 0).length / days) * 100 : null,
    worstDropPct: run.worstDrop * 100,
  };
}

/**
 * The intraday report for the page: { label, description, symbols, slots, rules, summary, open,
 * trades (newest first), months, watch, asOf, estimate (the whole 60 days), since, holdPct
 * (holding SPY over the same days) }.
 */
export function intradayReport(bars, start, saved = [], now = Date.now()) {
  // Saved days come first and are never replayed again; the replay goes on from the day after
  const lastSaved = saved.at(-1)?.day ?? null;
  const replay = simulateIntraday(bars, {
    start: start ? (lastSaved ? dayAfter(lastSaved) : start) : '9999-12-31',
    now,
  });
  const run = start && saved.length ? withSaved(replay, saved) : replay;
  const all = simulateIntraday(bars, { now });
  const spy = bars.SPY || {};
  const spyDays = Object.keys(spy).sort();
  // Holding SPY over the same days the rule traded
  const holdFrom = start ? (run.days[0]?.day ?? null) : null;
  const holdPct =
    holdFrom && spy[holdFrom]?.length
      ? (spy[spyDays.at(-1)].at(-1).c / spy[holdFrom][0].o - 1) * 100
      : null;
  return {
    key: INTRADAY.key,
    label: INTRADAY.label,
    description: INTRADAY.description,
    symbols: INTRADAY.symbols,
    slots: INTRADAY.slots,
    rules: INTRADAY_RULES,
    summary: start ? summarizeIntraday(run) : null,
    open: start ? run.open : [],
    trades: start ? [...run.trades].reverse() : [],
    months: start
      ? Object.entries(run.months).map(([month, g]) => ({ month, returnPct: (g - 1) * 100 }))
      : [],
    watch: run.watch,
    asOf: run.asOf,
    estimate: summarizeIntraday(all),
    since: all.days[0]?.day ?? null,
    holdPct,
    // Over the 60 days: days with no session from the calendar or with symbols whose hours
    // disagree, and symbols skipped for a bar missing from the opening range
    skipped: all.skipped,
    // Finished days of this run not saved yet (today counts once the market has closed)
    toSave: start
      ? replay.days
          .filter((d) => dayFinished(d.day, now, sessionOn(bars, INTRADAY.symbols, d.day).session))
          .map((d) => ({
            day: d.day,
            return_pct: d.returnPct,
            trades: replay.trades.filter((t) => t.day === d.day),
          }))
      : [],
  };
}

const dayAfter = (day) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

// A New York day is over at its close (4:00 PM, 1:00 PM on a half day); 5 minutes more leave
// the last bar time to come in. A day with no known session is never taken as over.
function dayFinished(day, now, session) {
  const today = easternDay(now / 1000);
  if (day < today) return true;
  if (day > today || !session) return false;
  return now >= (session.close + BAR_SECONDS) * 1000;
}

/** A replay with the run's saved days ({ day, return_pct, trades }) put before it. */
function withSaved(run, saved) {
  const days = [
    ...saved.map((r) => ({ day: r.day, returnPct: Number(r.return_pct) })),
    ...run.days,
  ];
  let value = 1;
  let peak = 1;
  let worstDrop = 0;
  const months = {};
  for (const d of days) {
    value *= 1 + d.returnPct / 100;
    peak = Math.max(peak, value);
    worstDrop = Math.min(worstDrop, value / peak - 1);
    const month = d.day.slice(0, 7);
    months[month] = (months[month] ?? 1) * (1 + d.returnPct / 100);
  }
  return {
    ...run,
    trades: [...saved.flatMap((r) => (Array.isArray(r.trades) ? r.trades : [])), ...run.trades],
    days,
    months,
    growth: value,
    worstDrop,
  };
}

/**
 * The paper buys and sells made after `afterTime` (ISO; all when null), for an alert:
 * [{ kind: 'buy' | 'sell', symbol, price, time, returnPct?, reason? }], oldest first.
 */
export function intradayEventsAfter(report, afterTime) {
  const events = [];
  const later = (time) => !afterTime || time > afterTime;
  for (const t of report.trades) {
    if (later(t.buyTime))
      events.push({ kind: 'buy', symbol: t.symbol, price: t.buyPrice, time: t.buyTime });
    if (later(t.sellTime))
      events.push({
        kind: 'sell',
        symbol: t.symbol,
        price: t.sellPrice,
        time: t.sellTime,
        returnPct: t.returnPct,
        reason: t.reason,
      });
  }
  for (const t of report.open) {
    if (later(t.buyTime))
      events.push({ kind: 'buy', symbol: t.symbol, price: t.buyPrice, time: t.buyTime });
  }
  return events.sort((a, b) => a.time.localeCompare(b.time));
}

/** The events as one alert: { title, body }, or null when there are none. */
export function intradayAlert(events) {
  if (events.length === 0) return null;
  const buys = events.filter((e) => e.kind === 'buy').length;
  const sells = events.length - buys;
  const parts = [
    buys ? `${buys} buy${buys === 1 ? '' : 's'}` : null,
    sells ? `${sells} sell${sells === 1 ? '' : 's'}` : null,
  ];
  const line = (e) =>
    e.kind === 'buy'
      ? `Buy ${e.symbol} at $${e.price.toFixed(2)}`
      : `Sell ${e.symbol} at $${e.price.toFixed(2)}, ${e.returnPct >= 0 ? '+' : '−'}${Math.abs(e.returnPct).toFixed(1)}% (${e.reason === 'stop' ? 'stop' : 'close'})`;
  return {
    title: `Intraday paper trades: ${parts.filter(Boolean).join(', ')}`,
    body: events.map(line).join('\n'),
  };
}
