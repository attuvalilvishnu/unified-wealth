const TYPES = { EQUITY: 'Stock', ETF: 'ETF', MUTUALFUND: 'Fund', INDEX: 'Index' };
const TIMEOUT_MS = 5000;
const CACHE_MS = 60 * 60 * 1000;
const cache = (globalThis.__symbolSearch ??= new Map());
// US listings have no suffix; Canadian ones end .TO (TSX), .V (Venture), .NE (Cboe) or .CN (CSE).
const NORTH_AMERICA = /^[A-Z0-9-]+(\.(TO|V|NE|CN))?$/;

/**
 * Stocks and funds matching part of a symbol or company name, from Yahoo's search, US and
 * Canadian listings only, as `[{ symbol, name, exchange, type }]` (empty when nothing matches),
 * or null when the search could not be reached, so the search box can still take the symbol as
 * typed. Kept an hour per query.
 */
export async function searchSymbols(q, { fetchImpl = fetch } = {}) {
  const key = q.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.results;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(
      `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=20&newsCount=0&listsCount=0`,
      { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: controller.signal, cache: 'no-store' },
    );
    if (!res.ok) return null;
    const data = await res.json();
    const results = (Array.isArray(data?.quotes) ? data.quotes : [])
      .filter((x) => x?.symbol && TYPES[x.quoteType] && NORTH_AMERICA.test(x.symbol))
      .filter((x) => x.longname || x.shortname)
      .slice(0, 8)
      .map((x) => ({
        symbol: x.symbol,
        name: x.longname || x.shortname || x.symbol,
        exchange: x.exchDisp || x.exchange || null,
        type: TYPES[x.quoteType],
      }));
    if (cache.size > 500) cache.clear();
    cache.set(key, { at: Date.now(), results });
    return results;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
