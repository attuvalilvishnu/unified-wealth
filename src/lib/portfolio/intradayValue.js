import { convertCurrency, normalizeAssetClass } from './calculator';
import { quoteSymbolOf } from './dayChange';
import { formatSymbol } from '@/utils/format';

/**
 * The portfolio's value through the last market day, 9:30 AM to 4 PM Toronto time, from 5-minute
 * prices: today's holdings at each moment's price. It starts at yesterday's close.
 */

export const SESSION_OPEN = 9 * 60 + 30;
export const SESSION_CLOSE = 16 * 60;
const BAR_MINUTES = 5;

const torontoTime = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** `{ day: 'YYYY-MM-DD', minutes }` in Toronto time. */
export function torontoMoment(iso) {
  const parts = Object.fromEntries(torontoTime.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minutes: (Number(parts.hour) % 24) * 60 + Number(parts.minute) };
}

/** Whether the market day is over: an earlier day, or after 4 PM. */
export function isSessionOver(day, now = new Date()) {
  const moment = torontoMoment(now.toISOString());
  return day < moment.day || moment.minutes >= SESSION_CLOSE;
}

/** 570 → "9:30 AM" */
export function timeLabel(minutes) {
  const h = Math.floor(minutes / 60);
  const m = String(minutes % 60).padStart(2, '0');
  return `${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
}

/**
 * @param {object} options
 * @param {object[]} options.holdings today's holdings
 * @param {Record<string, {points: {timestamp: string, close: number}[], previousClose: number|null}>} options.intraday
 * @returns {null | { day: string, points: {minutes: number, value: number}[] }}
 */
export function intradayValuePoints({
  holdings = [],
  intraday = {},
  currency = 'CAD',
  usdToCad = null,
  // Live prices (symbol → { price, currency }), for a last point at the time now while the market
  // day is under way
  liveQuotes = null,
  now = null,
}) {
  // The market day is the exchanges' last day: crypto trades every day, weekends included, so it
  // doesn't decide it (on a Saturday the chart shows Friday, not Saturday's crypto prices)
  const cryptoSymbols = new Set(
    holdings
      .filter((holding) => String(holding.assetType || '').toLowerCase() === 'crypto')
      .map((holding) => quoteSymbolOf(holding))
  );
  const series = {};
  let day = null;
  let anyDay = null;
  for (const [symbol, data] of Object.entries(intraday)) {
    // A bar's close is the price at its end (the 9:30 bar gives 9:35). The day's last one is the
    // closing price itself, stamped at the close (4 PM, or 1 PM on an early close): it stays there.
    const moments = [...(data?.points || [])]
      .sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)))
      .map((point) => ({ ...torontoMoment(point.timestamp), close: Number(point.close) }));
    const bars = moments
      .map((bar, i) => {
        const next = moments[i + 1];
        const lastOfDay = !next || next.day !== bar.day;
        return { ...bar, minutes: lastOfDay ? bar.minutes : Math.min(bar.minutes + BAR_MINUTES, next.minutes) };
      })
      .filter((bar) => bar.close > 0 && bar.minutes > SESSION_OPEN && bar.minutes <= SESSION_CLOSE);
    series[symbol] = bars;
    for (const bar of bars) {
      if (!anyDay || bar.day > anyDay) anyDay = bar.day;
      if (!cryptoSymbols.has(symbol) && (!day || bar.day > day)) day = bar.day;
    }
  }
  day = day || anyDay;
  if (!day) return null;
  for (const symbol of Object.keys(series)) series[symbol] = series[symbol].filter((bar) => bar.day === day);

  const grid = [SESSION_OPEN, ...new Set(Object.values(series).flatMap((bars) => bars.map((bar) => bar.minutes)))].sort(
    (a, b) => a - b
  );
  const priced = holdings.map((holding) => {
    const symbol = quoteSymbolOf(holding);
    const bars = (symbol && series[symbol]) || [];
    const previousClose = Number(intraday[symbol]?.previousClose) || null;
    const current = Number(holding.currentPrice) || 0;
    return { holding, bars, start: previousClose || bars[0]?.close || current, current };
  });

  const points = [];
  for (const minutes of grid) {
    let value = 0;
    for (const { holding, bars, start } of priced) {
      let price = start;
      for (const bar of bars) {
        if (bar.minutes > minutes) break;
        price = bar.close;
      }
      const shown = convertCurrency((Number(holding.quantity) || 0) * price, holding.currency || 'CAD', currency, usdToCad);
      if (shown === null) return null;
      value += shown;
    }
    points.push({ minutes, value });
  }
  // A live price moves the line past its last 5-minute price, up to the time now
  const lastPrice = ({ bars, start }) => (bars.length > 0 ? bars[bars.length - 1].close : start);
  const liveEnd = (entry) => {
    const last = lastPrice(entry);
    const quote = liveQuotes?.[quoteSymbolOf(entry.holding)];
    const price = Number(quote?.price);
    if (!(price > 0) || !(last > 0) || quote.currency !== entry.holding.currency) return last;
    return Math.abs(price / last - 1) < 0.25 ? price : last;
  };
  let live = false;
  if (liveQuotes && now) {
    const moment = torontoMoment(now.toISOString());
    const lastMinutes = points[points.length - 1]?.minutes ?? SESSION_OPEN;
    if (moment.day === day && moment.minutes > lastMinutes && moment.minutes < SESSION_CLOSE) {
      let value = 0;
      for (const entry of priced) {
        const shown = convertCurrency(
          (Number(entry.holding.quantity) || 0) * liveEnd(entry),
          entry.holding.currency || 'CAD',
          currency,
          usdToCad
        );
        if (shown === null) return null;
        value += shown;
      }
      points.push({ minutes: moment.minutes, value, live: true });
      live = true;
    }
  }
  // What moved it: each holding's change since yesterday's close, one row per stock
  const byKey = new Map();
  for (const entry of priced) {
    const { holding, start } = entry;
    if (!quoteSymbolOf(holding)) continue;
    const end = live ? liveEnd(entry) : lastPrice(entry);
    const gain = convertCurrency((Number(holding.quantity) || 0) * (end - start), holding.currency || 'CAD', currency, usdToCad);
    if (gain === null) continue;
    const key = formatSymbol(String(holding.ticker || '').toUpperCase());
    const row = byKey.get(key) || { key, ticker: holding.ticker, symbol: quoteSymbolOf(holding), name: holding.securityName || '', assetClass: normalizeAssetClass(holding.assetType), gain: 0, estimated: false };
    row.gain += gain;
    byKey.set(key, row);
  }
  const rows = [...byKey.values()].sort((a, b) => Math.abs(b.gain) - Math.abs(a.gain));
  const moves = { rows, dividends: 0, total: rows.reduce((sum, row) => sum + row.gain, 0), unknown: [] };
  return points.length >= 2 ? { day, points, moves } : null;
}
