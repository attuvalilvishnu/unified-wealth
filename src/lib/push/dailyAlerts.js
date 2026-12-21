import { fetchLiveQuotesBatch } from '../market/instrumentMarketData';
import { dayAfter, marketDayFrom, marketHoursOn } from '../market/marketHours';
import { buildPortfolioSummary } from '../portfolio/calculator';
import { computeDayChange, findDayChange, marketDayOf, quoteSymbolOf } from '../portfolio/dayChange';
import { recurringBuysBetween } from '../portfolio/recurringPurchases';
import { formatCurrency, formatPercent, formatShortDate, formatSymbol, getAccountDisplayName } from '@/utils/format';

const pctText = (pct) => formatPercent(pct, { signed: true, decimals: 1 });

/**
 * How the day went, in percentages only because it shows on the lock screen: "You are up 0.7%
 * today. Best: XEQT +1.2%. Worst: VFV -0.4%." Null without prices from today.
 */
export function describeDay({ data, quotes, now = Date.now() }) {
  const { holdings } = buildPortfolioSummary({
    holdings: data.holdings,
    accounts: data.accounts,
    fxRate: data.fxRate,
    displayCurrency: 'CAD',
  });
  const change = computeDayChange({ holdings, quotes });
  if (!change || change.day !== marketDayOf(now)) return null;

  const bySymbol = new Map();
  for (const holding of holdings) {
    const day = findDayChange(holding, quotes);
    if (day?.day === change.day) bySymbol.set(formatSymbol(holding.ticker), day.pct);
  }
  const ranked = Array.from(bySymbol, ([symbol, pct]) => ({ symbol, pct })).sort(
    (a, b) => b.pct - a.pct
  );
  const best = ranked[0];
  const worst = ranked.at(-1);
  const size = Math.abs(change.pct).toFixed(1);
  return [
    size === '0.0'
      ? 'Your investments barely moved today.'
      : `You are ${change.pct > 0 ? 'up' : 'down'} ${size}% today.`,
    best?.pct > 0.05 && `Best: ${best.symbol} ${pctText(best.pct)}.`,
    worst?.pct < -0.05 && `Worst: ${worst.symbol} ${pctText(worst.pct)}.`,
  ]
    .filter(Boolean)
    .join(' ');
}

export async function loadDaySummary(data, now = Date.now()) {
  // The largest first: prices are limited to 60 investments.
  const symbols = [...data.holdings]
    .sort((a, b) => Number(b.marketValue || 0) - Number(a.marketValue || 0))
    .map(quoteSymbolOf)
    .filter(Boolean);
  return describeDay({ data, quotes: await fetchLiveQuotesBatch(symbols), now });
}

/** The warning on the last market day before a recurring buy that the cash does not cover. */
export function lowCashMessage(data, now = Date.now()) {
  const today = marketDayOf(now);
  const buys = recurringBuysBetween({ ...data, from: dayAfter(today), days: 7 });
  const problems = [];
  for (const { day, items, short } of buys) {
    for (const { accountId, amount, currency } of short) {
      const due = items.filter((item) => item.accountId === accountId);
      const market = due[0].currency === 'USD' ? 'us' : 'canada';
      if (!marketHoursOn(market, today) || marketDayFrom(market, dayAfter(today)) !== day) continue;
      const account = data.accounts.find((item) => item.id === accountId);
      const symbols = Array.from(new Set(due.map((item) => item.symbol))).join(' and ');
      problems.push(
        `${getAccountDisplayName(account)} needs ${formatCurrency(amount, currency)} more to buy ${symbols} on ${formatShortDate(`${day}T12:00:00Z`)}.`
      );
    }
  }
  if (problems.length === 0) return null;
  const more = problems.length - 2;
  return {
    title: 'Low cash for a recurring buy',
    body: [...problems.slice(0, 2), more > 0 && `${more} more ${more === 1 ? 'account is' : 'accounts are'} short.`]
      .filter(Boolean)
      .join(' '),
    url: '/transactions?tab=recurring',
  };
}
