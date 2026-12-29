// The shares traded across bars, or undefined when none of them has a volume
const sumVolume = (bars) =>
  bars.some((bar) => Number.isFinite(bar.volume))
    ? bars.reduce((sum, bar) => sum + (Number(bar.volume) || 0), 0)
    : undefined;

/**
 * Candles from price points ({ date, close, open?, high?, low? }, oldest first): at most `max`,
 * so a long range groups its bars (a candle's open is its first bar's, its close its last's, its
 * high and low the extremes). A bar with no open (a saved figure) opens at the close before it;
 * one with no high or low spans its open and close. Each candle keeps its last bar's other
 * fields (date, isIntraday…) and `from`, its first bar's date.
 */
export function toCandles(points, max = 80) {
  if (!Array.isArray(points) || points.length === 0) return [];
  const bars = points.map((pt, i) => {
    const close = Number(pt.close);
    const prev = i > 0 ? Number(points[i - 1].close) : close;
    const open = Number.isFinite(Number(pt.open)) && pt.open > 0 ? Number(pt.open) : prev;
    const high = Math.max(open, close, Number(pt.high) || -Infinity);
    const low = Math.min(open, close, Number(pt.low) > 0 ? Number(pt.low) : Infinity);
    return { ...pt, open, high, low, close };
  });
  const size = Math.max(1, Math.ceil(bars.length / max));
  if (size === 1) return bars.map((bar) => ({ ...bar, from: bar.date }));
  const candles = [];
  for (let i = 0; i < bars.length; i += size) {
    const group = bars.slice(i, i + size);
    const last = group[group.length - 1];
    candles.push({
      ...last,
      from: group[0].date,
      open: group[0].open,
      high: Math.max(...group.map((bar) => bar.high)),
      low: Math.min(...group.map((bar) => bar.low)),
      close: last.close,
      volume: sumVolume(group),
    });
  }
  return candles;
}

/**
 * A day's bars grouped into `minutes`-long ones, counted from the first bar (the market's open),
 * so 5 gives 9:30, 9:35…: each group opens at its first bar, closes at its last, with the high
 * and low of them all, and is dated by its last bar (so the last group ends at the close, 4 PM).
 * Points are { date (ISO time), close, open?, high?, low? }, oldest first.
 */
export function groupByMinutes(points, minutes) {
  if (!Array.isArray(points) || points.length === 0 || !(minutes > 1)) return points || [];
  const start = Date.parse(points[0].date);
  const step = minutes * 60 * 1000;
  const groups = new Map();
  for (const pt of points) {
    const key = Math.floor((Date.parse(pt.date) - start) / step);
    const group = groups.get(key);
    const open = Number(pt.open) > 0 ? Number(pt.open) : Number(pt.close);
    const high = Math.max(Number(pt.high) || -Infinity, open, pt.close);
    const low = Math.min(Number(pt.low) > 0 ? Number(pt.low) : Infinity, open, pt.close);
    if (!group) groups.set(key, { ...pt, open, high, low });
    else
      groups.set(key, {
        ...pt,
        open: group.open,
        high: Math.max(group.high, high),
        low: Math.min(group.low, low),
        close: pt.close,
        volume: sumVolume([group, pt]),
      });
  }
  return [...groups.values()];
}

/**
 * A live second's bar with one more trade price: { open, high, low, close } (the first trade
 * opens it).
 */
export function addTrade(bar, price) {
  const p = Number(price);
  if (!Number.isFinite(p) || p <= 0) return bar;
  if (!bar) return { open: p, high: p, low: p, close: p };
  return { open: bar.open, high: Math.max(bar.high, p), low: Math.min(bar.low, p), close: p };
}

/**
 * A second's bar of trades in one currency, as a chart point in another: each price times
 * `ratio` (the second currency's price over the first's), dated `date`.
 */
export function barToPoint(bar, ratio, date) {
  if (!bar || !(ratio > 0)) return null;
  return {
    date,
    open: bar.open * ratio,
    high: bar.high * ratio,
    low: bar.low * ratio,
    close: bar.close * ratio,
  };
}

/**
 * Live seconds grouped into `seconds`-long candles on the clock (30 gives :00 to :29 and :30 to
 * :59), each opening at its first price, closing at its last, with the high and low of them all,
 * dated by its last price. Points are { date, close, open?, high?, low? }, oldest first.
 */
export function groupByClock(points, seconds) {
  if (!Array.isArray(points) || points.length === 0 || !(seconds > 1)) return points || [];
  const step = seconds * 1000;
  const groups = new Map();
  for (const pt of points) {
    const key = Math.floor(Date.parse(pt.date) / step);
    const close = Number(pt.close);
    const open = Number(pt.open) > 0 ? Number(pt.open) : close;
    const high = Math.max(Number(pt.high) || -Infinity, open, close);
    const low = Math.min(Number(pt.low) > 0 ? Number(pt.low) : Infinity, open, close);
    const group = groups.get(key);
    if (!group) groups.set(key, { ...pt, open, high, low, close });
    else
      groups.set(key, {
        ...pt,
        open: group.open,
        high: Math.max(group.high, high),
        low: Math.min(group.low, low),
        close,
      });
  }
  return [...groups.values()];
}
