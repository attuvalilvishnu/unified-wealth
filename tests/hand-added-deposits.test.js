import { describe, expect, it } from 'vitest';
import { computeInvestmentReturn } from '../src/lib/portfolio/calculator';
import { createFlowBetween, handAddedBrokerages } from '../src/lib/portfolio/valuePoints';

const point = (date, value, byBrokerage = null) => ({
  date,
  time: Date.parse(`${date}T00:00:00Z`),
  value,
  isRebuilt: false,
  byBrokerage,
});

describe('a broker added by hand', () => {
  it('is one whose holdings were all added by hand', () => {
    expect(
      handAddedBrokerages([
        { brokerageName: 'Example Life', source: 'manual' },
        { brokerageName: 'Synced Co', source: 'snaptrade' },
        { brokerageName: 'Synced Co', source: 'manual' },
      ]),
    ).toEqual(['Example Life']);
  });

  it('counts its value as money put in when it comes and when it changes, not as a gain', () => {
    const points = [
      point('2026-12-01', 1000),
      point('2026-12-27', 1100, { 'Synced Co': { valueCad: 1100 } }),
      point('2026-12-28', 11800, {
        'Synced Co': { valueCad: 1150 },
        'Example Life': { valueCad: 10650 },
      }),
      point('2026-12-29', 11850, {
        'Synced Co': { valueCad: 1150 },
        'Example Life': { valueCad: 10700 },
      }),
    ];
    const flowBetween = createFlowBetween({
      points,
      transactions: [],
      currency: 'CAD',
      usdToCadRate: 1.4,
      handAdded: ['Example Life'],
    });
    expect(flowBetween(points[0], points[2])).toBe(10650);
    expect(flowBetween(points[2], points[3])).toBe(50);
    // Without it, the whole of it would be a gain
    expect(
      createFlowBetween({ points, transactions: [], currency: 'CAD', usdToCadRate: 1.4 })(
        points[0],
        points[2],
      ),
    ).toBe(0);
  });

  it('is left out of the total return, and named', () => {
    const accounts = [
      { id: 'a', brokerageName: 'Synced Co', accountType: 'TFSA', currency: 'CAD', cashBalance: 0 },
      {
        id: 'manual:Example Life:Group RRSP',
        brokerageName: 'Example Life',
        accountType: 'RRSP',
        currency: 'CAD',
        cashBalance: 0,
      },
    ];
    const holdings = [
      {
        id: 'h1',
        accountId: 'a',
        brokerageName: 'Synced Co',
        ticker: 'XEQT',
        assetType: 'ETF',
        quantity: 10,
        currentPrice: 120,
        marketValue: 1200,
        currency: 'CAD',
        source: 'snaptrade',
      },
      {
        id: 'h2',
        accountId: 'manual:Example Life:Group RRSP',
        brokerageName: 'Example Life',
        ticker: 'GROUP-RRSP-1',
        assetType: 'Other',
        quantity: 1,
        currentPrice: 10000,
        marketValue: 10000,
        currency: 'CAD',
        source: 'manual',
      },
    ];
    const transactions = [
      {
        id: 't1',
        accountId: 'a',
        transactionType: 'CONTRIBUTION',
        totalAmount: 1000,
        currency: 'CAD',
        transactionDate: '2024-01-15',
      },
    ];
    const result = computeInvestmentReturn({
      accounts,
      holdings,
      transactions,
      displayCurrency: 'CAD',
    });
    expect(result.leftOut).toEqual(['Example Life']);
    expect(result.status).not.toBe('missing-deposits');
    if (result.estimate) expect(result.estimate.totalReturnValue).toBeLessThan(1000);
  });
});
