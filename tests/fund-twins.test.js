import { describe, expect, it } from 'vitest';
import { cheaperTwin, cheapestOfTwins, twinSymbols } from '@/lib/market/fundTwins';

const FEES = {
  'VFV.TO': 0.09,
  'XUS.TO': 0.1,
  'ZSP.TO': 0.09,
  'HXS.TO': 0.1,
  QQQ: 0.2,
  QQQM: 0.15,
  'VEQT.TO': 0.24,
  'XEQT.TO': 0.2,
  'ZEQT.TO': 0.2,
  VOO: 0.03,
  SPY: 0.09,
};
const merOf = (s) => FEES[s] ?? null;

describe('fund twins', () => {
  it('finds the cheapest fund on the same index, in the same currency', () => {
    const twin = cheaperTwin('QQQ', merOf, { amount: 10000 });
    expect(twin).toMatchObject({ symbol: 'QQQM', merPct: 0.15, ownMerPct: 0.2, gapPct: 0.05 });
    expect(twin.savesPerYear).toBeCloseTo(5);
    expect(twin.group).toBe('Nasdaq-100, in USD');
  });

  it('writes the twin as the fund was written, with or without .TO', () => {
    expect(cheaperTwin('VEQT', merOf).symbol).toBe('XEQT');
    expect(cheaperTwin('VEQT.TO', merOf).symbol).toBe('XEQT.TO');
    expect(cheaperTwin('VEQT', merOf).close).toBe(true);
  });

  it('has none for the cheapest, a fee gap under 0.02, or an unknown fund', () => {
    expect(cheaperTwin('VOO', merOf)).toBeNull();
    expect(cheaperTwin('XUS', merOf)).toBeNull(); // 0.10 vs 0.09
    expect(cheaperTwin('AAPL', merOf)).toBeNull();
    expect(cheaperTwin('XEQT', merOf)).toBeNull();
  });

  it('never crosses currencies or swaps a swap fund for one that holds the stocks', () => {
    // VFV (CAD) is never sent to VOO (USD)
    expect(cheaperTwin('VFV', merOf)).toBeNull();
    // SPY goes to VOO, both USD
    expect(cheaperTwin('SPY', merOf).symbol).toBe('VOO');
    const cheapVfv = (s) => (s === 'VFV.TO' ? 0.01 : merOf(s));
    expect(cheaperTwin('HXS', cheapVfv)).toBeNull();
    expect(cheaperTwin('XUS', cheapVfv).symbol).toBe('VFV');
  });

  it('leaves out a twin without a known fee, and a fund without its own', () => {
    expect(cheaperTwin('QQQ', (s) => (s === 'QQQ' ? 0.2 : null))).toBeNull();
    expect(cheaperTwin('QQQ', (s) => (s === 'QQQM' ? 0.15 : null))).toBeNull();
  });

  it('lists the funds to know the fees of', () => {
    expect(twinSymbols(['QQQ', 'AAPL']).sort()).toEqual(['QQQ', 'QQQM']);
    expect(twinSymbols(['XEQT'])).toEqual(['XEQT.TO', 'VEQT.TO', 'ZEQT.TO']);
  });

  it('says when a fund already has the lowest fee, ties included', () => {
    expect(cheapestOfTwins('VOO', merOf)).toMatchObject({ group: 'S&P 500, in USD', merPct: 0.03 });
    expect(cheapestOfTwins('XEQT', merOf).twins).toEqual(['VEQT', 'ZEQT']);
    expect(cheapestOfTwins('QQQ', merOf)).toBeNull();
    expect(cheapestOfTwins('AAPL', merOf)).toBeNull();
  });
});
