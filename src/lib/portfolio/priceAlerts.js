import { formatCurrency, formatSymbol } from '@/utils/format';

// The list is part of the login, which has to stay small.
export const MAX_PRICE_ALERTS = 10;

/** The saved alerts of a user: [{ id, symbol, currency, when: 'below' | 'above', price }]. */
export function readPriceAlerts(user) {
  const saved = user?.user_metadata?.price_alerts;
  return Array.isArray(saved)
    ? saved.filter(
        (alert) =>
          alert?.id && alert.symbol && alert.price > 0 && ['below', 'above'].includes(alert.when)
      )
    : [];
}

export const pctText = (pct) => `${pct > 0 ? '+' : ''}${pct}%`;

/** The change from one price to another, to one decimal. */
export const pctBetween = (from, to) => Math.round((to / from - 1) * 1000) / 10;

/**
 * "below $42.06 (-5%)". The change is from the price when it was set; an alert from before that
 * was kept goes by `price`, the price now.
 */
export function describePriceAlert(alert, price = null) {
  const pct = alert.pct || (price > 0 ? pctBetween(price, alert.price) : null);
  return `${alert.when} ${formatCurrency(alert.price, alert.currency)}${pct ? ` (${pctText(pct)})` : ''}`;
}

/** Whether a price that was not there yet when the alert was made has been reached. */
export function isPriceReached(alert, quote) {
  const price = Number(quote?.price);
  if (!(price > 0) || quote.currency !== alert.currency) return false;
  return alert.when === 'below' ? price <= alert.price : price >= alert.price;
}

export function priceAlertMessage(alert, quote) {
  const symbol = formatSymbol(alert.symbol);
  return {
    title: `${symbol} is ${describePriceAlert(alert)}`,
    body: `It is now at ${formatCurrency(quote.price, quote.currency)}.`,
    url: `/positions/${encodeURIComponent(alert.symbol)}`,
  };
}
