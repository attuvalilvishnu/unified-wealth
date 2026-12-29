import { describe, expect, it } from 'vitest';
import {
  addTrade,
  barToPoint,
  groupByClock,
  groupByMinutes,
  toCandles,
} from '@/lib/market/candles';

describe('toCandles', () => {
  it('keeps each bar as a candle when there are few', () => {
    const candles = toCandles([
      { date: 'd1', open: 10, high: 12, low: 9, close: 11 },
      { date: 'd2', open: 11, high: 11.5, low: 10, close: 10.5 },
    ]);
    expect(candles).toEqual([
      { date: 'd1', from: 'd1', open: 10, high: 12, low: 9, close: 11 },
      { date: 'd2', from: 'd2', open: 11, high: 11.5, low: 10, close: 10.5 },
    ]);
  });

  it('groups bars when there are more than the most it draws', () => {
    const bars = Array.from({ length: 6 }, (_, i) => ({
      date: `d${i}`,
      open: 10 + i,
      high: 12 + i,
      low: 9 + i,
      close: 11 + i,
    }));
    const candles = toCandles(bars, 3);
    expect(candles).toHaveLength(3);
    expect(candles[0]).toMatchObject({
      from: 'd0',
      date: 'd1',
      open: 10,
      high: 13,
      low: 9,
      close: 12,
    });
  });

  it('opens a bar with no open at the close before it', () => {
    const [, second] = toCandles([
      { date: 'd1', close: 10 },
      { date: 'd2', close: 12 },
    ]);
    expect(second).toMatchObject({ open: 10, high: 12, low: 10, close: 12 });
  });
});

describe('groupByMinutes', () => {
  // 9:30 to 9:39, one bar a minute, then the close point at 4:00 PM
  const minute = (m, close) => ({
    date: new Date(Date.UTC(2026, 11, 29, 14, 30 + m)).toISOString(),
    open: close - 0.1,
    high: close + 0.2,
    low: close - 0.3,
    close,
  });
  const day = [...Array.from({ length: 10 }, (_, m) => minute(m, 40 + m)), minute(390, 50)];

  it('groups minutes into 5-minute bars from the open, each dated by its last minute', () => {
    const bars = groupByMinutes(day, 5);
    expect(bars).toHaveLength(3);
    expect(bars[0]).toMatchObject({ open: 39.9, close: 44, high: 44.2, low: 39.7 });
    expect(bars[0].date).toBe(day[4].date);
    // The close stays its own bar, at 4 PM
    expect(bars[2].date).toBe(day[10].date);
  });

  it('keeps every minute for 1', () => {
    expect(groupByMinutes(day, 1)).toBe(day);
  });
});

describe('live trades', () => {
  it('opens a second at its first trade and keeps its high, low and last price', () => {
    let bar = null;
    for (const p of [100, 103, 98, 101]) bar = addTrade(bar, p);
    expect(bar).toEqual({ open: 100, high: 103, low: 98, close: 101 });
    expect(addTrade(bar, 'x')).toBe(bar);
  });

  it('turns a second of US-dollar trades into a point in another currency', () => {
    const point = barToPoint(
      { open: 100, high: 103, low: 98, close: 101 },
      1.5,
      '2026-12-29T23:00:01Z',
    );
    expect(point).toEqual({
      date: '2026-12-29T23:00:01Z',
      open: 150,
      high: 154.5,
      low: 147,
      close: 151.5,
    });
    expect(barToPoint(null, 1.5, 'x')).toBeNull();
    expect(barToPoint({ open: 1, high: 1, low: 1, close: 1 }, 0, 'x')).toBeNull();
  });
});

describe('groupByClock', () => {
  it('groups live seconds into 30-second candles on the clock', () => {
    const at = (s) => new Date(Date.UTC(2026, 11, 29, 15, 0, s)).toISOString();
    const pts = [
      { date: at(28), close: 10 },
      { date: at(29), open: 10, high: 12, low: 9, close: 11 },
      { date: at(30), close: 11.5 },
      { date: at(45), close: 11 },
    ];
    const out = groupByClock(pts, 30);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ date: at(29), open: 10, high: 12, low: 9, close: 11 });
    expect(out[1]).toMatchObject({ date: at(45), open: 11.5, high: 11.5, low: 11, close: 11 });
    expect(groupByClock(pts, 1)).toBe(pts);
  });
});
