import { STRATEGIES, alignSeries, simulate, summarize } from '@/lib/swing/strategy';
import { easternDayOf, nyMoment } from '@/lib/swing/clock';

const DAY = 24 * 60 * 60 * 1000;
// Prices change through the day; a symbol's history is read again after this long
const FRESH_MS = 10 * 60 * 1000;
// Kept on globalThis so the local dev server keeps the prices when it reloads this file after an
// edit, instead of reading them all again (one copy per server either way)
const cache = (globalThis.__swingDailyPrices ||= new Map());

/**
 * A symbol's daily prices for the past 10 years from Yahoo: [{ date, open, high, low, close,
 * adjClose }], oldest first (adjClose counts dividends, for returns). Null when unavailable.
 */
export function fetchDailyPrices(symbol) {
  return shared(dailyReads, symbol, () => readDaily(symbol));
}

// Reads under way, by symbol: loads at the same moment (the page asks twice in development, and
// a V2 report and its estimates both read every symbol) share one read from Yahoo instead of
// each sending its own, which left them all waiting minutes
const dailyReads = (globalThis.__swingDailyReads ||= new Map());
const hourlyReads = (globalThis.__swingHourlyReads ||= new Map());

// A read still under way after this long is treated as stuck: the next caller starts its own
const STUCK_READ_MS = 30 * 1000;

/** A shared promise, or, if it has not settled within `ms`, the caller's own work instead. */
export function waitAtMost(promise, ms, own) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(own()), Math.max(0, ms));
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

function shared(reads, key, read) {
  const going = reads.get(key);
  // Joined, but never waited on for longer than that: a read left hanging (its request went
  // away) must not hold the next ones forever
  if (going && Date.now() - going.at < STUCK_READ_MS)
    return waitAtMost(going.promise, STUCK_READ_MS - (Date.now() - going.at), read);
  const entry = { at: Date.now() };
  entry.promise = read().finally(() => {
    if (reads.get(key) === entry) reads.delete(key);
  });
  reads.set(key, entry);
  return entry.promise;
}

async function readDaily(symbol) {
  const hit = cache.get(symbol);
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.value;
  try {
    const json = await yahooJson(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
        symbol,
      )}?range=10y&interval=1d`,
      8000,
    );
    if (!json) return hit?.value ?? null;
    const result = json?.chart?.result?.[0];
    const quote = result?.indicators?.quote?.[0] || {};
    const closes = quote.close || [];
    const adj = result?.indicators?.adjclose?.[0]?.adjclose || [];
    const stamps = result?.timestamp || [];
    const isoDay = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 10);
    const value = stamps
      .map((seconds, i) => ({
        date: isoDay(seconds),
        open: Number(quote.open?.[i]) || null,
        high: Number(quote.high?.[i]) || null,
        low: Number(quote.low?.[i]) || null,
        close: Number(closes[i]),
        adjClose: Number(adj[i]) > 0 ? Number(adj[i]) : Number(closes[i]),
      }))
      .filter((p) => p.close > 0);
    // Yahoo's daily history can leave the latest day's close empty, or leave the day out, for a
    // while after the close; its quote of that day fills it in, so one late symbol does not hold
    // a whole list back a day
    const meta = result?.meta;
    const price = Number(meta?.regularMarketPrice);
    if (price > 0 && meta?.regularMarketTime) {
      const quoteDay = isoDay(meta.regularMarketTime);
      if (!value.length || value.at(-1).date < quoteDay) {
        value.push({
          date: quoteDay,
          open: null,
          high: Number(meta.regularMarketDayHigh) || null,
          low: Number(meta.regularMarketDayLow) || null,
          close: price,
          adjClose: price,
        });
      }
    }
    cache.set(symbol, { at: Date.now(), value });
    return value;
  } catch {
    return hit?.value ?? null;
  }
}

/**
 * Daily rows without today's while the market is still open: before 4:00 pm New York, Yahoo's
 * row for today holds the latest price, not the close, and V1 buys and sells at the close.
 */
export function completedDays(rows, now = Date.now()) {
  if (!rows?.length) return rows;
  const today = easternDayOf(now);
  if (now >= Date.parse(nyMoment(today, '16:00'))) return rows;
  return rows.at(-1).date === today ? rows.slice(0, -1) : rows;
}

/**
 * Every strategy's symbols' prices, lined up per strategy: { medium: aligned, higher: aligned }.
 * Completed days only, so V1 never trades on a close that has not happened yet.
 */
export async function loadStrategyPrices(now = Date.now()) {
  const symbols = [...new Set(Object.values(STRATEGIES).flatMap((s) => s.symbols))];
  const series = {};
  await Promise.all(
    symbols.map(async (s) => {
      series[s] = completedDays(await fetchDailyPrices(s), now);
    }),
  );
  return Object.fromEntries(
    Object.values(STRATEGIES).map((s) => [s.key, alignSeries(series, s.symbols)]),
  );
}

let estimates = null;

/**
 * Each strategy's 10-year record (its summary over all the history), worked out once a day: the
 * estimate paper trading is measured against.
 */
export function strategyEstimates(prices) {
  if (estimates && Date.now() - estimates.at < DAY) return estimates.value;
  const value = Object.fromEntries(
    Object.values(STRATEGIES).map((s) => {
      const aligned = prices[s.key];
      const run = simulate(aligned, { slots: s.slots });
      return [s.key, { ...summarize(run), since: aligned.days[201] ?? null }];
    }),
  );
  estimates = { at: Date.now(), value };
  return value;
}

/** Holding XEQT from a day to the latest close: its change in percent, or null. */
export async function holdReturnPct(start, symbol = 'XEQT.TO') {
  const prices = await fetchDailyPrices(symbol);
  if (!prices?.length || !start) return null;
  const from = prices.find((p) => p.date >= start);
  if (!from) return null;
  return (prices.at(-1).adjClose / from.adjClose - 1) * 100;
}

const hourlyCache = (globalThis.__swingHourlyPrices ||= new Map());
const recentCache = (globalThis.__swingRecentPrices ||= new Map());

/**
 * A symbol's hourly bars for about the last 3 years from Yahoo, regular hours, completed bars
 * only: { 'YYYY-MM-DD': [{ t, o, h, l, c, end }] } (t: the bar's start in seconds, end: when it
 * closed, ISO; the last bar of a day is half an hour). Null when unavailable. The 3 years are
 * read once a day; the last 5 days again every 10 minutes, on top of them.
 */
export function fetchHourlyBars(symbol, now = Date.now()) {
  return shared(hourlyReads, symbol, () => readHourlyBars(symbol, now));
}

const recentHistory = (globalThis.__swingRecentHistory ||= new Map());

/**
 * A symbol's hourly bars for the last 60 days only: enough for a paper run started within them,
 * and read in a fraction of the 3 years' time. The 3 years are used instead when already in
 * memory. Re-read every 10 minutes, as the recent bars are.
 */
export function fetchRecentHourlyBars(symbol, now = Date.now()) {
  const full = hourlyCache.get(symbol);
  if (full && now - full.at < DAY) return fetchHourlyBars(symbol, now);
  return shared(hourlyReads, `${symbol}:60d`, async () => {
    const hit = recentHistory.get(symbol);
    if (hit && now - hit.at < FRESH_MS) return hit.value;
    const value = await readHourly(symbol, '60d', now);
    if (value) recentHistory.set(symbol, { at: now, value });
    return value ?? hit?.value ?? null;
  });
}

async function readHourlyBars(symbol, now) {
  const full = hourlyCache.get(symbol);
  const base = full && now - full.at < DAY ? full.value : await readHourly(symbol, '730d', now);
  if (!base) return full?.value ?? null;
  if (!full || full.value !== base) hourlyCache.set(symbol, { at: now, value: base });
  const hit = recentCache.get(symbol);
  if (hit && now - hit.at < FRESH_MS) return { ...base, ...hit.value };
  const recent = await readHourly(symbol, '5d', now);
  if (recent) recentCache.set(symbol, { at: now, value: recent });
  return { ...base, ...(recent ?? hit?.value ?? {}) };
}

async function readHourly(symbol, range, now) {
  const json = await yahooJson(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      symbol,
    )}?range=${range}&interval=60m`,
    10000,
  );
  return json ? groupHourly(json?.chart?.result?.[0], now) : null;
}

const RETRY_AFTER_MS = 1000;

/**
 * A Yahoo chart read as JSON, or null when it fails twice: a read that fails (an error, a timeout
 * or a refusal) is tried once more a second later, so a one-off failure does not mark a symbol's
 * prices missing.
 */
export async function yahooJson(url, timeoutMs, { retryAfterMs = RETRY_AFTER_MS } = {}) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, retryAfterMs));
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
        cache: 'no-store',
      });
      if (res.ok) return await res.json();
    } catch {
      // tried again below, once
    }
  }
  return null;
}

/** Yahoo's hourly chart result as completed bars per New York day. */
export function groupHourly(result, now = Date.now()) {
  const q = result?.indicators?.quote?.[0] || {};
  const days = {};
  const closes = {};
  (result?.timestamp || []).forEach((t, i) => {
    const bar = { t, o: q.open?.[i], h: q.high?.[i], l: q.low?.[i], c: q.close?.[i] };
    if (!(bar.o > 0 && bar.c > 0 && bar.h > 0 && bar.l > 0)) return;
    const day = easternDayOf(t * 1000);
    closes[day] ||= Date.parse(nyMoment(day, '16:00'));
    // Yahoo adds a bar at the closing bell itself; the day's last real bar already ends there
    if (t * 1000 >= closes[day]) return;
    const end = Math.min((t + 3600) * 1000, closes[day]);
    if (end > now) return;
    (days[day] ||= []).push({ ...bar, end: new Date(end).toISOString() });
  });
  return days;
}

/**
 * Everything Swing V2 needs, for every list's symbols: { daily: { SYM: rows }, hourly: { SYM:
 * bars }, failed: [symbols whose prices could not be read], hourlyFailed: [symbols with daily
 * prices but no hourly ones] }.
 */
export async function loadSwingV2Data(
  now = Date.now(),
  { hourly: withHourly = true, recentHourly = false } = {},
) {
  const symbols = [...new Set(Object.values(STRATEGIES).flatMap((s) => s.symbols))];
  const daily = {};
  const hourly = {};
  await Promise.all(
    symbols.map(async (s) => {
      const [d, h] = await Promise.all([
        fetchDailyPrices(s),
        withHourly
          ? recentHourly
            ? fetchRecentHourlyBars(s, now)
            : fetchHourlyBars(s, now)
          : null,
      ]);
      daily[s] = d;
      hourly[s] = h;
    }),
  );
  return {
    daily,
    hourly,
    failed: symbols.filter((s) => !daily[s]?.length),
    // Hourly prices that could not be read: their stops and targets fall back to daily bars, so
    // results using them are incomplete, never shown as complete
    hourlyFailed: withHourly ? symbols.filter((s) => daily[s]?.length && !hourly[s]) : [],
  };
}
