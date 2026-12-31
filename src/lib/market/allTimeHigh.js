/**
 * The highest close a stock or fund has had: { price, date, fromHighPct, atHigh } or null.
 * `history` is the page's closes ([{ date, close }], weekly before the last 10 years, daily
 * after; adjusted for splits); a price today above them all is the new high.
 */
export function allTimeHigh(history, price = null) {
  if (!Array.isArray(history) || history.length < 2) return null;
  let best = null;
  for (const point of history) {
    const close = Number(point?.close);
    if (Number.isFinite(close) && close > 0 && (!best || close > best.price)) {
      best = { price: close, date: point.date };
    }
  }
  if (!best) return null;
  const now = Number(price);
  if (Number.isFinite(now) && now > 0 && now > best.price) {
    return { price: now, date: null, fromHighPct: 0, atHigh: true };
  }
  // Level with the old high (a stock that has not traded since keeps repeating it): that day's high
  if (Number.isFinite(now) && now > 0 && now === best.price) {
    return { ...best, fromHighPct: 0, atHigh: true };
  }
  const fromHighPct =
    Number.isFinite(now) && now > 0 ? ((now - best.price) / best.price) * 100 : null;
  return { ...best, fromHighPct, atHigh: false };
}
