import { readPriceAlerts } from './priceAlerts';

// The list is part of the login, which has to stay small.
export const MAX_WATCHED = 30;

/**
 * The symbols a user follows, as the price source knows them. One with a price alert is always
 * among them; whoever removes an alert saves this list with it, so that the symbol stays.
 */
export function readWatchlist(user) {
  const saved = user?.user_metadata?.watchlist;
  return [
    ...new Set([
      ...(Array.isArray(saved) ? saved : []).filter((symbol) => symbol && typeof symbol === 'string'),
      ...readPriceAlerts(user).map((alert) => alert.symbol),
    ]),
  ];
}

/** The change in percent from the price now to the nearest alert; null without one. */
export function nearestAlertPct(alerts, price) {
  if (!(price > 0) || alerts.length === 0) return null;
  return Math.min(...alerts.map((alert) => Math.abs(alert.price / price - 1) * 100));
}
