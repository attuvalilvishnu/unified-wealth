import { describe, expect, it } from 'vitest';
import {
  commonMonths,
  growth,
  isUsListed,
  mixMonthlyReturns,
  mixStats,
  mixWeights,
  dividendsByYear,
  pastDividends,
  monthlyReturns,
  simulateMixes,
  trailingYield,
  weighted,
  withholdingFor,
  heldWithholding,
  heldWithholdingFor,
} from '@/lib/market/portfolioMix';

describe('the US tax withheld on dividends', () => {
  it('is lost in a TFSA, FHSA or RESP on US-listed securities only', () => {
    expect(isUsListed('AAPL', 'USD')).toBe(true);
    expect(isUsListed('VFV.TO', 'CAD')).toBe(false);
    expect(isUsListed('BTC-USD', 'USD')).toBe(false);
    expect(withholdingFor('AAPL', 'USD', 'TFSA')).toBe(0.15);
    expect(withholdingFor('AAPL', 'USD', 'RRSP')).toBe(0);
    // Taken back as the foreign tax credit in a taxable account
    expect(withholdingFor('AAPL', 'USD', 'TAXABLE')).toBe(0);
    // Withheld inside a Canadian-listed fund in every account, already in its prices
    expect(withholdingFor('VFV.TO', 'CAD', 'TFSA')).toBe(0);
  });
});

describe('monthly returns', () => {
  const history = [
    { date: '2024-01-31', close: 100 },
    { date: '2024-02-15', close: 103 },
    { date: '2024-02-29', close: 105 },
    { date: '2024-03-28', close: 102 },
    { date: '2024-04-10', close: 110 }, // April is still under way
  ];
  const dividends = [{ date: '2024-03-20', amount: 2 }];

  it('goes from month-end to month-end, with the dividends reinvested, and leaves out a month under way', () => {
    const r = monthlyReturns({ history, dividends, currency: 'CAD' });
    expect([...r.keys()]).toEqual(['2024-02', '2024-03']);
    expect(r.get('2024-02').total).toBeCloseTo(0.05, 10);
    expect(r.get('2024-03').price).toBeCloseTo(102 / 105 - 1, 10);
    expect(r.get('2024-03').total).toBeCloseTo(104 / 105 - 1, 10);
  });

  it('turns USD into CAD at the month-end rates, and takes the tax withheld off the dividends', () => {
    const usdCad = { '2024-01': 1.3, '2024-02': 1.35, '2024-03': 1.35 };
    const r = monthlyReturns({
      history,
      dividends,
      currency: 'USD',
      withholding: 0.15,
      usdCad,
    });
    expect(r.get('2024-02').total).toBeCloseTo((105 / 100) * (1.35 / 1.3) - 1, 10);
    expect(r.get('2024-03').total).toBeCloseTo((102 + 1.7) / 105 - 1, 10);
    // A month without a rate is left out
    expect(
      monthlyReturns({
        history,
        currency: 'USD',
        usdCad: { '2024-02': 1.3, '2024-03': 1.3 },
      }).has('2024-02'),
    ).toBe(false);
  });
});

describe('a mix', () => {
  const a = new Map([
    ['2024-01', { total: 0.1, price: 0.1 }],
    ['2024-02', { total: -0.1, price: -0.12 }],
    ['2024-03', { total: 0.05, price: 0.05 }],
  ]);
  const b = new Map([
    ['2023-12', { total: 0.02, price: 0.02 }],
    ['2024-02', { total: 0.0, price: 0.0 }],
    ['2024-03', { total: 0.01, price: 0.01 }],
  ]);

  it('reads the weights as percents of 100', () => {
    expect(
      mixWeights([
        { symbol: 'vfv.to', weight: '80' },
        { symbol: 'QQQM', weight: 20 },
        { symbol: '', weight: 5 },
      ]),
    ).toEqual({
      total: 100,
      weights: [
        { symbol: 'VFV.TO', share: 0.8 },
        { symbol: 'QQQM', share: 0.2 },
      ],
    });
  });

  it('uses the latest run of months every security has', () => {
    expect(commonMonths({ A: a, B: b }, ['A', 'B'])).toEqual(['2024-02', '2024-03']);
    expect(commonMonths({ A: a }, ['A', 'C'])).toEqual([]);
  });

  it('rebalances to its weights each month', () => {
    const r = mixMonthlyReturns(
      [
        { symbol: 'A', share: 0.5 },
        { symbol: 'B', share: 0.5 },
      ],
      { A: a, B: b },
      ['2024-02', '2024-03'],
    );
    expect(r[0].total).toBeCloseTo(-0.05, 10);
    expect(r[0].price).toBeCloseTo(-0.06, 10);
    expect(r[1].total).toBeCloseTo(0.03, 10);
  });

  it('grows the start and each month-end deposit', () => {
    expect(growth([0.1, 0], { start: 1000, monthly: 100 })).toEqual([1000, 1200, 1300]);
  });

  it('gives the yearly return, deepest fall and worst 12 months', () => {
    const series = Array.from({ length: 24 }, (_, i) => ({
      total: i === 5 ? -0.2 : 0.01,
      price: i === 5 ? -0.2 : 0.005,
    }));
    const s = mixStats(series);
    const end = 1.01 ** 23 * 0.8;
    expect(s.annualReturn).toBeCloseTo(end ** 0.5 - 1, 10);
    expect(s.maxDrawdown).toBeCloseTo(-0.2, 10);
    expect(s.worstYear).toBeCloseTo(1.01 ** 11 * 0.8 - 1, 10);
    expect(s.dividendAnnualReturn).toBeGreaterThan(0);
  });
});

describe('the years ahead', () => {
  it('is the same every time for the same inputs, and a steady mix has no spread', () => {
    const steady = Array(24).fill(0.01);
    const swings = Array.from({ length: 24 }, (_, i) => (i % 2 ? 0.08 : -0.06));
    const one = simulateMixes([steady, swings], {
      years: 5,
      start: 1000,
      monthly: 0,
      runs: 500,
      seed: 7,
    });
    const two = simulateMixes([steady, swings], {
      years: 5,
      start: 1000,
      monthly: 0,
      runs: 500,
      seed: 7,
    });
    expect(one).toEqual(two);
    expect(one.mixes[0].low).toBeCloseTo(1000 * 1.01 ** 60, 6);
    expect(one.mixes[0].high).toBeCloseTo(1000 * 1.01 ** 60, 6);
    expect(one.mixes[0].byYear).toHaveLength(5);
    expect(one.mixes[0].endedHighest + one.mixes[1].endedHighest).toBeCloseTo(1, 10);
    expect(one.deposited).toBe(1000);
  });

  it('counts the deposits put in', () => {
    const r = simulateMixes([Array(12).fill(0)], {
      years: 2,
      start: 1000,
      monthly: 50,
      runs: 10,
    });
    expect(r.deposited).toBe(1000 + 50 * 24);
    expect(r.mixes[0].typical).toBeCloseTo(2200, 6);
    expect(r.mixes[0].belowDeposits).toBe(0);
  });

  it('has a clear winner when one mix does better every month', () => {
    const r = simulateMixes([Array(12).fill(0.01), Array(12).fill(0.005)], {
      years: 3,
      runs: 50,
    });
    expect(r.mixes[0].endedHighest).toBe(1);
  });
});

describe('yields and weighted figures', () => {
  it('takes the last 12 months of dividends over the price, less tax withheld', () => {
    const dividends = [
      { date: '2025-11-01', amount: 9 },
      { date: '2026-03-01', amount: 1 },
      { date: '2026-09-01', amount: 1 },
    ];
    expect(
      trailingYield({
        dividends,
        price: 100,
        asOf: '2026-12-01',
        withholding: 0.15,
      }),
    ).toBeCloseTo(0.017, 10);
  });

  it('weighs a figure and says how much of the mix had none', () => {
    const mer = { A: 0.1, B: null };
    expect(
      weighted(
        [
          { symbol: 'A', share: 0.6 },
          { symbol: 'B', share: 0.4 },
        ],
        (s) => mer[s],
      ),
    ).toEqual({ value: 0.06, missing: 0.4 });
  });
});

describe('the dividends earned', () => {
  it('takes the dividend part of each month on the value at its start, reinvested', () => {
    // A 1% dividend and no price change each month, $1,000 and $100 a month
    const series = Array(13).fill({ total: 0.01, price: 0 });
    const d = pastDividends(series, { start: 1000, monthly: 100 });
    let value = 1000;
    const paid = [];
    for (let i = 0; i < 13; i += 1) {
      paid.push(value * 0.01);
      value = value * 1.01 + 100;
    }
    expect(d.total).toBeCloseTo(
      paid.reduce((a, b) => a + b, 0),
      8,
    );
    expect(d.lastYear).toBeCloseTo(
      paid.slice(1).reduce((a, b) => a + b, 0),
      8,
    );
  });
});

describe('the dividends year by year', () => {
  it('takes the yield on the typical amount over each year, and adds them up', () => {
    const d = dividendsByYear([{ typical: 12000 }, { typical: 15000 }], {
      start: 10000,
      yieldRate: 0.02,
    });
    expect(d.years).toEqual([
      { year: 1, paid: 0.02 * 11000 },
      { year: 2, paid: 0.02 * 13500 },
    ]);
    expect(d.total).toBeCloseTo(220 + 270, 10);
  });
});

describe('suggestions from the portfolio by risk', () => {
  const weights = [
    { symbol: 'XEQT.TO', share: 0.5 },
    { symbol: 'VFV.TO', share: 0.3 },
    { symbol: 'AAPL', share: 0.2 },
  ];
  const vol = { 'XEQT.TO': 0.12, 'VFV.TO': 0.14, AAPL: 0.28 };

  it('adds 40% bonds and leans to the steadier holdings for lower risk, 20% for medium', async () => {
    const { suggestMixes } = await import('@/lib/market/portfolioMix');
    const s = suggestMixes(weights, vol);
    const pctOf = (rows, sym) => Number(rows.find((r) => r.symbol === sym)?.weight || 0);
    const sum = (rows) => rows.reduce((a, r) => a + Number(r.weight), 0);
    for (const rows of [s.lower, s.medium, s.higher]) expect(sum(rows)).toBe(100);
    expect(pctOf(s.lower, 'ZAG.TO')).toBe(40);
    expect(pctOf(s.medium, 'ZAG.TO')).toBe(20);
    expect(pctOf(s.higher, 'ZAG.TO')).toBe(0);
    // Medium keeps the holdings' own weights: 80% × 50/30/20
    expect(pctOf(s.medium, 'XEQT.TO')).toBe(40);
    expect(pctOf(s.medium, 'VFV.TO')).toBe(24);
    expect(pctOf(s.medium, 'AAPL')).toBe(16);
    // Lower leans away from Apple, higher toward it
    expect(pctOf(s.lower, 'AAPL') / 60).toBeLessThan(0.2);
    expect(pctOf(s.higher, 'AAPL')).toBeGreaterThan(20);
  });

  it('measures the ups and downs over the last months, and needs 2 years of them', async () => {
    const { recentVolatility } = await import('@/lib/market/portfolioMix');
    const months = (n, r) =>
      new Map(
        Array.from({ length: n }, (_, i) => [
          `20${String(10 + Math.floor(i / 12))}-${String((i % 12) + 1).padStart(2, '0')}`,
          { total: r(i), price: 0 },
        ]),
      );
    expect(recentVolatility(months(12, () => 0.01))).toBeNull();
    expect(recentVolatility(months(36, () => 0.01))).toBeCloseTo(0, 10);
    expect(recentVolatility(months(36, (i) => (i % 2 ? 0.02 : -0.02)))).toBeGreaterThan(0.06);
  });

  it('works out the US tax withheld as the holdings sit across the accounts', () => {
    const held = heldWithholding([
      { symbol: 'AAPL', byAccountCad: { TFSA: 3000, RRSP: 1000 } },
      { symbol: 'QQQM', byAccountCad: { TAXABLE: 2000 } },
      { symbol: 'VFV.TO', byAccountCad: { FHSA: 4000 } },
    ]);
    // 3,000 of AAPL's 4,000 is in a TFSA; 7,000 of the 10,000 in all is in a TFSA or FHSA
    expect(held.bySymbol.AAPL).toBeCloseTo(0.75);
    expect(held.bySymbol.QQQM).toBe(0);
    expect(held.overall).toBeCloseTo(0.7);
    expect(heldWithholdingFor('AAPL', 'USD', held)).toBeCloseTo(0.1125);
    expect(heldWithholdingFor('QQQM', 'USD', held)).toBe(0);
    // One not held counts as the share of all the money in those accounts
    expect(heldWithholdingFor('MSFT', 'USD', held)).toBeCloseTo(0.105);
    // Listed in Canada: nothing withheld on its dividends in any account
    expect(heldWithholdingFor('VFV.TO', 'CAD', held)).toBe(0);
    expect(heldWithholding([]).overall).toBe(0);
  });
});
