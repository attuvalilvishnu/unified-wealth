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

const SYMBOL = /^[A-Z0-9.\-^=]{1,20}$/;
const symbolsOf = (list) => [
  ...new Set(
    (Array.isArray(list) ? list : [])
      .map((s) => String(s || '').trim().toUpperCase())
      .filter((s) => SYMBOL.test(s))
  ),
].slice(0, 200);

/**
 * The member's own list on the Watchlist (My list): `order`, the symbols they put on it, in the
 * order they set. Watching a symbol does not put it there; they add it themselves.
 */
export function normalizeMyList(value) {
  return { order: symbolsOf(value?.order) };
}

export const readMyList = (user) => normalizeMyList(user?.user_metadata?.watchlist_custom);

/**
 * The watched rows on My list, in the member's order; one no longer watched is left out.
 * `symbolOf(row)` gives a row's symbol.
 */
export function myListRows(rows, myList, symbolOf = (row) => row.symbol) {
  const at = new Map(normalizeMyList(myList).order.map((s, i) => [s, i]));
  const key = (row) => String(symbolOf(row)).toUpperCase();
  return rows.filter((row) => at.has(key(row))).sort((a, b) => at.get(key(a)) - at.get(key(b)));
}

/**
 * A new order for My list after some of its rows were dragged: `all`, every symbol on it in its
 * order now; `before` and `after`, the ones shown (a filter may hide some) before and after the
 * drag. The hidden keep their places; the shown take the new order in the places the shown had.
 */
export function mergedOrder(all, before, after) {
  const shown = new Set(before);
  const next = [...after];
  return all.map((s) => (shown.has(s) ? next.shift() : s));
}
