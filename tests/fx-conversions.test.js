import { describe, expect, it } from 'vitest';
import { buildFxConversionSummary } from '@/lib/portfolio/fxConversions';

describe('FX Conversions & Cost Tracker', () => {
  it('pairs Questrade FXT CAD/USD legs and computes All-Time, Yearly, and Monthly FX cost', () => {
    const txs = [
      {
        id: 'tx1',
        accountId: 'acc-rrsp',
        brokerageName: 'Questrade',
        accountName: 'Individual RRSP',
        transactionType: 'FXT',
        totalAmount: -14.7,
        fees: 0,
        currency: 'CAD',
        transactionDate: '2026-12-16',
        description: 'CONVERSION - CAD/USD',
      },
      {
        id: 'tx2',
        accountId: 'acc-rrsp',
        brokerageName: 'Questrade',
        accountName: 'Individual RRSP',
        transactionType: 'FXT',
        totalAmount: 10.0,
        fees: 0,
        currency: 'CAD',
        transactionDate: '2026-12-16',
        description: 'CONVERSION - CAD/USD',
      },
      {
        id: 'tx3',
        accountId: 'acc-tfsa',
        brokerageName: 'Questrade',
        accountName: 'Individual TFSA',
        transactionType: 'FXT',
        totalAmount: -29.23,
        fees: 0,
        currency: 'CAD',
        transactionDate: '2026-11-15',
        description: 'CONVERSION - CAD/USD',
      },
      {
        id: 'tx4',
        accountId: 'acc-tfsa',
        brokerageName: 'Questrade',
        accountName: 'Individual TFSA',
        transactionType: 'FXT',
        totalAmount: 19.96,
        fees: 0,
        currency: 'CAD',
        transactionDate: '2026-11-15',
        description: 'CONVERSION - CAD/USD',
      },
    ];

    const summary = buildFxConversionSummary({
      transactions: txs,
      fxRate: { rate: 1.432 },
      today: new Date('2026-12-17T12:00:00Z'),
    });

    expect(summary.allTime.count).toBe(2);
    expect(summary.thisYear.count).toBe(2);
    expect(summary.thisMonth.count).toBe(1);
    expect(summary.thisMonth.costCad).toBeCloseTo(0.38, 2);
    expect(summary.allTime.costCad).toBeCloseTo(1.03, 2);
    expect(summary.byMonth).toHaveLength(2);
    expect(summary.byYear).toHaveLength(1);
  });
});
