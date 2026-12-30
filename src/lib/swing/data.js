import { STRATEGIES, alignSeries, simulate, summarize } from '@/lib/swing/strategy';

const DAY = 24 * 60 * 60 * 1000;
// Prices change through the day; a symbol's history is read again after this long
const FRESH_MS = 10 * 60 * 1000;
const cache = new Map();

/**
 * A symbol's daily prices for the past 10 years from Yahoo: [{ date, close, adjClose }], oldest
 * first (adjClose counts dividends, for returns). Null when unavailable.
 */
export async function fetchDailyPrices(symbol) {
  const hit = cache.get(symbol);
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.value;
  try {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
        symbol,
      )}?range=10y&interval=1d`,
      {
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
        cache: 'no-store',
      },
    );
    if (!res.ok) return hit?.value ?? null;
    const result = (await res.json())?.chart?.result?.[0];
    const closes = result?.indicators?.quote?.[0]?.close || [];
    const adj = result?.indicators?.adjclose?.[0]?.adjclose || [];
    const stamps = result?.timestamp || [];
    // Yahoo's daily history can leave the latest close empty for a while after the close; its
    // quote of that same day fills it in, so one late symbol does not hold a whole list back
    const meta = result?.meta;
    const last = stamps.length - 1;
    const isoDay = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 10);
    const quote =
      last >= 0 &&
      !(Number(closes[last]) > 0) &&
      Number(meta?.regularMarketPrice) > 0 &&
      meta?.regularMarketTime &&
      isoDay(meta.regularMarketTime) === isoDay(stamps[last])
        ? Number(meta.regularMarketPrice)
        : null;
    const value = stamps
      .map((seconds, i) => {
        const close = i === last && quote ? quote : Number(closes[i]);
        return {
          date: isoDay(seconds),
          close,
          adjClose: Number(adj[i]) > 0 ? Number(adj[i]) : close,
        };
      })
      .filter((p) => p.close > 0);
    cache.set(symbol, { at: Date.now(), value });
    return value;
  } catch {
    return hit?.value ?? null;
  }
}

/** Every strategy's symbols' prices, lined up per strategy: { medium: aligned, higher: aligned }. */
export async function loadStrategyPrices() {
  const symbols = [...new Set(Object.values(STRATEGIES).flatMap((s) => s.symbols))];
  const series = {};
  await Promise.all(
    symbols.map(async (s) => {
      series[s] = await fetchDailyPrices(s);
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
