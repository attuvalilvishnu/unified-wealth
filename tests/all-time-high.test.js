import { describe, expect, it } from 'vitest';
import { allTimeHigh } from '@/lib/market/allTimeHigh';

const history = [
  { date: '2020-03-02', close: 50 },
  { date: '2021-11-08', close: 120 },
  { date: '2024-06-03', close: 90 },
];

describe('allTimeHigh', () => {
  it('finds the highest close and how far the price is below it', () => {
    const high = allTimeHigh(history, 96);
    expect(high).toMatchObject({ price: 120, date: '2021-11-08', atHigh: false });
    expect(high.fromHighPct).toBeCloseTo(-20, 5);
  });

  it('counts a price above every close as the new high', () => {
    expect(allTimeHigh(history, 130)).toEqual({
      price: 130,
      date: null,
      fromHighPct: 0,
      atHigh: true,
    });
  });

  it('gives the high without a gap when there is no price', () => {
    expect(allTimeHigh(history, null)).toMatchObject({ price: 120, fromHighPct: null });
  });

  it('needs a history', () => {
    expect(allTimeHigh([], 10)).toBeNull();
    expect(allTimeHigh([{ date: '2024-01-01', close: 5 }], 10)).toBeNull();
  });
  it('keeps the old high and its date when the price only repeats it', () => {
    const flat = [
      { date: '2025-11-07', close: 65.21 },
      { date: '2025-12-01', close: 60 },
    ];
    expect(allTimeHigh(flat, 65.21)).toEqual({
      price: 65.21,
      date: '2025-11-07',
      fromHighPct: 0,
      atHigh: true,
    });
  });
});
