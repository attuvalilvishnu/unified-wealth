import { hasMarketPrice } from '@/lib/portfolio/planAccounts';
const isCrypto = (holding) => String(holding.assetType || '').toLowerCase() === 'crypto';
const isCash = (holding) => String(holding.assetType || '').toLowerCase() === 'cash';

const marketDayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The calendar day (YYYY-MM-DD) at the exchanges in Toronto and New York. */
export function marketDayOf(time) {
  const date = new Date(time);
  return Number.isNaN(date.getTime()) ? null : marketDayFormat.format(date);
}

const marketDayLabel = new Intl.DateTimeFormat('en-CA', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

/** Whether prices are from today. Until the market opens they are from the last market day. */
export function isMarketToday(day, now = Date.now()) {
  return !day || day === marketDayOf(now);
}

/** "Today" once the market has opened, else the last market day, such as "Fri, Dec 18". */
export function marketDayName(day, now = Date.now()) {
  return isMarketToday(day, now) ? 'Today' : marketDayLabel.format(new Date(day));
}

/** Crypto needs its currency: a bare ticker such as BTC is also the ticker of a US fund. */
export function quoteSymbolOf(holding) {
  const ticker = String(holding.ticker || '').trim().toUpperCase();
  // A group plan's fund (GROUP-…) has no market price: valued from its statements only.
  if (!ticker || isCash(holding) || !hasMarketPrice(ticker)) return null;
  return isCrypto(holding) ? `${ticker}-${holding.currency || 'CAD'}` : ticker;
}

/** The day change of a holding with its market day; null without a price of the same instrument. */
export function findDayChange(holding, quotes = {}) {
  const quote = quotes[quoteSymbolOf(holding)];
  const pct = Number(quote?.dayChangePct);
  const day = quote?.marketTime ? marketDayOf(quote.marketTime) : null;
  const isSameInstrument =
    quote?.currency === holding.currency &&
    Math.abs(Number(quote?.price) / Number(holding.currentPrice) - 1) < 0.25;
  return day && isSameInstrument && Number.isFinite(pct) && pct > -100 ? { pct, day } : null;
}

/** Whether any holding is crypto, whose price moves at any hour. */
export function holdsCrypto(holdings = []) {
  return holdings.some((h) => isCrypto(h) && Number(h.quantity) > 0);
}

/**
 * The holdings at their live prices: each with a quote of the same instrument (its currency, and
 * within 25% of the saved price) is valued at the quote; the rest stay as saved. The same list
 * back when nothing changes, so what is worked out from it is not done again.
 */
export function withLivePrices(holdings = [], quotes = {}) {
  let changed = false;
  const next = holdings.map((holding) => {
    const quote = quotes[quoteSymbolOf(holding)];
    const price = Number(quote?.price);
    const saved = Number(holding.currentPrice);
    if (!(price > 0) || !(saved > 0) || price === saved) return holding;
    if (quote.currency !== holding.currency || Math.abs(price / saved - 1) >= 0.25) return holding;
    const value = Number(holding.marketValue);
    changed = true;
    return {
      ...holding,
      currentPrice: price,
      // The saved value moved by the price, so a value a broker gave (with its own rounding) stays close
      marketValue: Number.isFinite(value) && holding.marketValue !== null && holding.marketValue !== undefined
        ? (value * price) / saved
        : holding.marketValue,
    };
  });
  return changed ? next : holdings;
}

/**
 * What crypto did on a day the market day change leaves out (a weekend or a holiday, when only
 * crypto trades): its change over its latest day, in the currency of `marketValueDisplay`. Null
 * when no crypto is held, or its day is the market day already counted.
 */
export function cryptoDayChange({ holdings = [], quotes = {}, marketDay = null }) {
  const priced = [];
  for (const holding of holdings) {
    const value = Number(holding.marketValueDisplay);
    if (!(value > 0) || !isCrypto(holding)) continue;
    const change = findDayChange(holding, quotes);
    if (change) priced.push({ value, ...change });
  }
  const day = priced.map((p) => p.day).sort().at(-1);
  if (!day || day === marketDay) return null;
  let amount = 0;
  let before = 0;
  for (const p of priced.filter((x) => x.day === day)) {
    const start = p.value / (1 + p.pct / 100);
    amount += p.value - start;
    before += start;
  }
  return before > 0 ? { amount, pct: (amount / before) * 100, day } : null;
}

/**
 * What the last market day did to the investments held now, in the currency of
 * `marketValueDisplay`. Null when prices are missing for a large part of them.
 */
export function computeDayChange({ holdings = [], quotes = {} }) {
  const priced = [];
  let totalValue = 0;
  for (const holding of holdings) {
    const value = Number(holding.marketValueDisplay);
    if (!(value > 0) || isCash(holding)) continue;
    totalValue += value;
    const change = findDayChange(holding, quotes);
    if (!change) continue;
    priced.push({ value, ...change, crypto: isCrypto(holding) });
  }

  const marketDays = priced.filter((p) => !p.crypto).map((p) => p.day);
  const day = (marketDays.length > 0 ? marketDays : priced.map((p) => p.day)).sort().at(-1);
  if (!day) return null;

  // Crypto also trades at weekends; a change from another day would not belong in the sum.
  const counted = priced.filter((p) => p.day === day);
  const otherDayCrypto = priced
    .filter((p) => p.crypto && p.day !== day)
    .reduce((sum, p) => sum + p.value, 0);
  // One whose market was closed that day (Toronto on a Canadian holiday, while New York is open)
  // did not move that day: it counts with no change, rather than leaving the day blank
  const closed = priced
    .filter((p) => !p.crypto && p.day < day)
    .reduce((sum, p) => sum + p.value, 0);
  const value = counted.reduce((sum, p) => sum + p.value, 0) + closed;
  if (value < (totalValue - otherDayCrypto) * 0.8) return null;

  const before = counted.reduce((sum, p) => sum + p.value / (1 + p.pct / 100), 0) + closed;
  return { amount: value - before, pct: ((value - before) / before) * 100, day };
}
