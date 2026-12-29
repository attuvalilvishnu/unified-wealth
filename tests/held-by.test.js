import { describe, expect, it } from 'vitest';
import { MAJOR_FUNDS, buildHeldByIndex, stockKey } from '@/lib/market/heldBy';

describe('ETFs that hold a stock', () => {
  it('keys a stock the same however its ticker is written', () => {
    expect(stockKey('NVDA')).toBe('NVDA');
    expect(stockKey('BRK.B')).toBe(stockKey('BRK-B'));
    expect(stockKey('BRK B')).toBe('BRKB');
    expect(stockKey('RY.TO')).toBe('RY');
  });

  it("lists each fund that holds a stock, biggest weight first, adding a stock's lines in one fund", () => {
    const voo = { symbol: 'VOO', name: 'Vanguard S&P 500 ETF' };
    const smh = { symbol: 'SMH', name: 'VanEck Semiconductor ETF' };
    const veqt = { symbol: 'VEQT.TO', name: 'Vanguard All-Equity ETF Portfolio' };
    const index = buildHeldByIndex([
      {
        fund: voo,
        list: {
          source: 'SEC filing (N-PORT)',
          asOf: '2026-09-30',
          holdings: [
            { symbol: 'NVDA', weightPct: 8.4 },
            { symbol: 'BRK.B', weightPct: 1.6 },
          ],
        },
      },
      { fund: smh, list: { asOf: '2026-09-30', holdings: [{ symbol: 'NVDA', weightPct: 19.4 }] } },
      {
        fund: veqt,
        list: {
          asOf: null,
          holdings: [
            { symbol: 'NVDA', weightPct: 2 },
            { symbol: 'NVDA', weightPct: 1.25 },
            { symbol: null, name: 'Cash', weightPct: 0.5 },
          ],
        },
      },
      { fund: { symbol: 'XX', name: 'Unreadable' }, list: null },
    ]);
    expect(index.NVDA.map((r) => [r.fund, r.weightPct])).toEqual([
      ['SMH', 19.4],
      ['VOO', 8.4],
      ['VEQT.TO', 3.25],
    ]);
    expect(index.NVDA[1]).toMatchObject({ name: voo.name, asOf: '2026-09-30' });
    expect(index.BRKB).toHaveLength(1);
    expect(Object.keys(index)).toEqual(['NVDA', 'BRKB']);
  });

  it('checks each major fund once', () => {
    const symbols = MAJOR_FUNDS.map((f) => f.symbol);
    expect(new Set(symbols).size).toBe(symbols.length);
  });
});
