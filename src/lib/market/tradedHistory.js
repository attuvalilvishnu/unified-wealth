const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The points where a stock really traded. Yahoo repeats a thinly traded stock's last price every
 * day with no volume, which would chart as a flat line and a 0.00% change. A point counts when it
 * had volume or its close moved; one without a volume figure always counts.
 */
function tradedPoints(history) {
  if (!Array.isArray(history)) return [];
  const out = [];
  let prev = null;
  for (const pt of history) {
    const close = Number(pt?.close);
    if (!Number.isFinite(close)) continue;
    const volume = pt.volume;
    if (volume == null || Number(volume) > 0 || (prev !== null && close !== prev)) out.push(pt);
    prev = close;
  }
  return out;
}

const dayOf = (pt) => String(pt?.date || pt?.timestamp || '').slice(0, 10) || null;

/**
 * The last day it really traded: { date, close }, or null. Given several histories (daily closes
 * and today's minutes), the latest of them.
 */
export function lastTrade(...histories) {
  let last = null;
  for (const history of histories) {
    const pt = tradedPoints(history).at(-1);
    const date = dayOf(pt);
    if (date && (!last || date >= last.date)) last = { date, close: Number(pt.close) };
  }
  return last;
}

/** The latest day any of the histories has a price for, traded or repeated. */
export function latestDay(...histories) {
  let latest = null;
  for (const history of histories) {
    const date = Array.isArray(history) ? dayOf(history.at(-1)) : null;
    if (date && (!latest || date > latest)) latest = date;
  }
  return latest;
}

const daysBetween = (from, to) =>
  (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS;

/**
 * Whether the prices run on more than `days` (four by default, for a weekend or holiday) past the
 * last real trade, so the latest of them only repeat it.
 */
export function noTradeSince(last, latest, days = 4) {
  return Boolean(last && latest) && daysBetween(last.date, latest) > days;
}

/**
 * The history without one-point spikes: a close over three times both the one before and the one
 * after is a bad print (Yahoo has a week of a $13 stock at $685), not a price it traded at.
 */
export function dropSpikes(history) {
  if (!Array.isArray(history) || history.length < 3) return history;
  return history.filter((pt, i) => {
    if (i === 0 || i === history.length - 1) return true;
    const close = Number(pt?.close);
    const before = Number(history[i - 1]?.close);
    const after = Number(history[i + 1]?.close);
    if (!(close > 0 && before > 0 && after > 0)) return true;
    return !(close > 3 * before && close > 3 * after);
  });
}

/**
 * The chart ranges that reach back to the last real trade, so none is only a repeated price,
 * counted back from the latest price. MAX always stays; 1D and 1W allow four days.
 */
export function rangesWithTrades(ranges, last, latest) {
  if (!last || !latest) return ranges;
  const gap = daysBetween(last.date, latest);
  return ranges.filter((r) => r.days == null || gap <= Math.max(r.days, 4));
}
