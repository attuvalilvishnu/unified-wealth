import { formatSymbol } from '@/utils/format';
import { fetchInstrumentMarketData } from '../instrumentMarketData';
import { countryName } from '../regions';

/**
 * A fund that holds one other fund (VFV holds VOO; QQC holds QQQM): its countries and sectors are
 * that fund's, taken from the fund details list, where that fund is read automatically. Its fees
 * are its own, and come from the market data feed. A fund that holds one stock (YNVD holds
 * NVIDIA, over 100% with its leverage) is that stock's country, from the stock's live company
 * profile. Returns null when the fund doesn't hold just one fund in the fund list or one stock
 * (95% or more).
 */
export async function readFollow(row, { getRow, market = fetchInstrumentMarketData } = {}) {
  const top = (await market(row.symbol).catch(() => null))?.fundamentals?.topHoldings || [];
  const main = top[0];
  if (!main?.symbol || !(main.weightPct >= 95) || !getRow) return null;
  const symbol = String(main.symbol).toUpperCase();
  const inner = await getRow(symbol);
  // Not in the fund list: a single stock gives its country; anything else, nothing to follow
  if (!inner) return readSingleStock(main, market);
  // Only a fund that is itself read automatically, not one entered by hand
  if (inner.status !== 'ok' || inner.issuer === 'follow') {
    throw new Error(`It holds ${formatSymbol(symbol)}, which isn't read automatically yet.`);
  }
  const data = inner.data || {};
  return {
    values: {
      geographicAllocation: data.geographicAllocation || null,
      sectorAllocation: data.sectorAllocation || null,
      underlyingEtfs: [{ symbol, name: main.name || symbol, region: null, weightPct: main.weightPct }],
      holdingsCountLabel: data.holdingsCountLabel ? `${data.holdingsCountLabel} (via ${formatSymbol(symbol)})` : null,
    },
    checks: {},
    sourceUrl: inner.source_url || null,
    sourceDate: inner.source_date || null,
    sourceLabel: `Follows ${formatSymbol(symbol)}, from ${inner.source_label}`,
  };
}

/** A fund holding one stock: the stock's country, from its live company profile. */
async function readSingleStock(main, market) {
  const stock = await market(main.symbol).catch(() => null);
  // A stock only (a fund or anything else isn't followed this way)
  const type = stock?.fundamentals?.quoteType;
  if (type && String(type).toUpperCase() !== 'EQUITY') return null;
  const country = countryName(stock?.fundamentals?.country);
  if (!country) return null;
  const symbol = String(main.symbol).toUpperCase();
  return {
    values: {
      geographicAllocation: [{ name: country, weightPct: 100 }],
    },
    checks: {},
    sourceUrl: null,
    sourceDate: new Date().toISOString().slice(0, 10),
    sourceLabel: `Holds ${formatSymbol(symbol)} (${main.name || symbol}) only; its country from Yahoo Finance`,
  };
}
