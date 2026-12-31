import { expect, it } from 'vitest';
import {
  lastTrade,
  latestDay,
  rangesWithTrades,
  dropSpikes,
  noTradeSince,
} from '@/lib/market/tradedHistory';

const RANGES = [
  { value: '1D', days: 1 },
  { value: '1W', days: 7 },
  { value: '1M', days: 30 },
  { value: '1Y', days: 365 },
  { value: '5Y', days: 1825 },
  { value: 'MAX', days: null },
];

// A thinly traded stock: its last trade repeated every day since, with no volume.
const thin = [
  { date: '2022-09-27', close: 40.6, volume: 300 },
  { date: '2022-09-28', close: 40.6, volume: 0 },
  { date: '2025-11-07', close: 65.21, volume: 1531 },
  { date: '2025-11-10', close: 65.21, volume: 0 },
  { date: '2026-12-30', close: 65.21, volume: 0 },
];

it('finds the last real trade, not the repeated price after it', () => {
  expect(lastTrade(thin)).toEqual({ date: '2025-11-07', close: 65.21 });
});

it('offers only the ranges with a real trade in them', () => {
  expect(rangesWithTrades(RANGES, lastTrade(thin), latestDay(thin)).map((r) => r.value)).toEqual([
    '5Y',
    'MAX',
  ]);
});

it('keeps every range for a stock that trades each day', () => {
  const busy = [
    { date: '2026-12-29', close: 10, volume: 5000 },
    { date: '2026-12-30', close: 10.1, volume: 4000 },
  ];
  expect(rangesWithTrades(RANGES, lastTrade(busy), latestDay(busy))).toEqual(RANGES);
  // A price that moved counts even without volume figures (funds, indexes).
  expect(
    lastTrade([
      { date: '2026-12-29', close: 5 },
      { date: '2026-12-30', close: 5 },
    ]),
  ).toEqual({
    date: '2026-12-30',
    close: 5,
  });
  expect(rangesWithTrades(RANGES, lastTrade([]), latestDay([]))).toEqual(RANGES);
});

it("today's minutes count as a trade when the daily closes lag", () => {
  const daily = [{ date: '2026-12-15', close: 43.25 }];
  const minutes = [
    { date: '2026-12-31T14:30:00Z', close: 44 },
    { date: '2026-12-31T14:31:00Z', close: 44.1 },
  ];
  expect(lastTrade(daily, minutes)).toEqual({ date: '2026-12-31', close: 44.1 });
  // Minutes that only repeat a price with no volume are not a trade.
  const flat = [
    { date: '2026-12-31T14:30:00Z', close: 65.21, volume: 0 },
    { date: '2026-12-31T14:31:00Z', close: 65.21, volume: 0 },
  ];
  expect(lastTrade(thin, flat)).toEqual({ date: '2025-11-07', close: 65.21 });
});

it('a quiet day with no volume but a moved close still counts', () => {
  expect(
    lastTrade([
      { date: '2026-12-29', close: 10, volume: 100 },
      { date: '2026-12-30', close: 10.4, volume: 0 },
    ]),
  ).toEqual({ date: '2026-12-30', close: 10.4 });
});

it('says when the prices run on past the last trade, without looking at the clock', async () => {
  const { noTradeSince } = await import('@/lib/market/tradedHistory');
  expect(noTradeSince(lastTrade(thin), latestDay(thin))).toBe(true);
  // Old test data whose last price was a trade is not stale.
  const old = [
    { date: '2026-12-14', close: 43 },
    { date: '2026-12-15', close: 43.25 },
  ];
  expect(noTradeSince(lastTrade(old), latestDay(old))).toBe(false);
  expect(noTradeSince(null, '2026-12-30')).toBe(false);
});

it('drops a one-point bad print but keeps real moves', () => {
  const hist = [
    { date: '2009-09-24', close: 13.5 },
    { date: '2009-10-01', close: 684.78 },
    { date: '2009-10-08', close: 13.9 },
    { date: '2009-10-15', close: 30 },
    { date: '2009-10-22', close: 31 },
  ];
  expect(dropSpikes(hist).map((p) => p.close)).toEqual([13.5, 13.9, 30, 31]);
  expect(dropSpikes([])).toEqual([]);
});

it('says a stock with no trade in a year has no 52-week range', () => {
  const last = { date: '2025-11-07', close: 65.21 };
  expect(noTradeSince(last, '2026-12-30', 365)).toBe(true);
  expect(noTradeSince(last, '2026-06-30', 365)).toBe(false);
});
