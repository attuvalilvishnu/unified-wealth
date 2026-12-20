import { describe, expect, it } from 'vitest';
import {
  detectRecurringPurchases,
  estimateNextRecurringDate,
  evaluateRecurringFunding,
  roundRecurringBucket,
} from '@/lib/portfolio/recurringPurchases';

describe('Recurring purchase detection', () => {
  it('moves an estimated recurring date on the weekend to the next weekday', () => {
    expect(
      estimateNextRecurringDate(
        { isActive: true, lastDate: '2026-12-18', cadence: 'Daily' },
        new Date('2026-12-19T17:43:45-05:00')
      )
    ).toBe('2026-12-21');
  });

  it('snaps fractional-share buy amounts to clean target buckets', () => {
    expect(roundRecurringBucket(-4.98)).toBe(5);
    expect(roundRecurringBucket(-14.99)).toBe(15);
    expect(roundRecurringBucket(-49.98)).toBe(50);
    expect(roundRecurringBucket(-2.5)).toBe(2.5);
  });

  it('detects daily & weekly recurring purchases per broker and deduplicates same-day settlement rows', () => {
    const transactions = [
      // Wealthsimple daily $50 VFV.TO
      {
        brokerageName: 'Wealthsimple',
        accountId: 'ws-fhsa',
        accountName: 'FHSA',
        ticker: 'VFV.TO',
        transactionType: 'BUY',
        totalAmount: -49.98,
        currency: 'CAD',
        transactionDate: '2026-12-15',
        description: 'BUY VFV.TO (Executed Order)',
      },
      {
        brokerageName: 'Wealthsimple',
        accountId: 'ws-fhsa',
        accountName: 'FHSA',
        ticker: 'VFV.TO',
        transactionType: 'BUY',
        totalAmount: -49.98,
        currency: 'CAD',
        transactionDate: '2026-12-14',
        description: 'Bought 0.27650 of VFV.TO',
      },
      {
        brokerageName: 'Wealthsimple',
        accountId: 'ws-fhsa',
        accountName: 'FHSA',
        ticker: 'VFV.TO',
        transactionType: 'BUY',
        totalAmount: -49.97,
        currency: 'CAD',
        transactionDate: '2026-12-11',
        description: 'BUY VFV.TO (Executed Order)',
      },
      // Questrade daily $5 VGT with same-day duplicate settlement row
      {
        brokerageName: 'Questrade',
        accountId: 'qt-rrsp',
        accountName: 'Individual RRSP',
        ticker: 'VGT',
        transactionType: 'BUY',
        totalAmount: -4.9995,
        currency: 'USD',
        transactionDate: '2026-12-15',
        description: 'BUY VGT (Executed Order)',
      },
      {
        brokerageName: 'Questrade',
        accountId: 'qt-rrsp',
        accountName: 'Individual RRSP',
        ticker: 'VGT',
        transactionType: 'BUY',
        totalAmount: -4.9955,
        currency: 'USD',
        transactionDate: '2026-12-14',
        description: 'BUY VGT (Executed Order)',
      },
      {
        brokerageName: 'Questrade',
        accountId: 'qt-rrsp',
        accountName: 'Individual RRSP',
        ticker: 'VGT',
        transactionType: 'BUY',
        totalAmount: -5.0,
        currency: 'CAD',
        transactionDate: '2026-12-14',
        description: 'VANGUARD SECTOR INDEX FDS WE ACTED AS AGENT',
      },
      // Old paused weekly buy (> 21 days ago)
      {
        brokerageName: 'Questrade',
        accountId: 'qt-tfsa',
        accountName: 'Individual TFSA',
        ticker: 'XEQT.TO',
        transactionType: 'BUY',
        totalAmount: -100,
        currency: 'CAD',
        transactionDate: '2026-10-01',
      },
      {
        brokerageName: 'Questrade',
        accountId: 'qt-tfsa',
        accountName: 'Individual TFSA',
        ticker: 'XEQT.TO',
        transactionType: 'BUY',
        totalAmount: -100,
        currency: 'CAD',
        transactionDate: '2026-10-08',
      },
    ];

    const res = detectRecurringPurchases(transactions, {
      now: new Date('2026-12-16T00:00:00Z'),
    });

    expect(res.activeCount).toBe(2);
    expect(res.byBrokerage).toHaveLength(2);

    const ws = res.byBrokerage.find((b) => b.brokerageName === 'Wealthsimple');
    const qt = res.byBrokerage.find((b) => b.brokerageName === 'Questrade');

    expect(ws.items[0]).toMatchObject({
      symbol: 'VFV',
      typicalAmount: 50,
      cadence: 'Daily',
      executionCount: 3,
      isActive: true,
    });

    const vgt = qt.items.find((i) => i.symbol === 'VGT');
    const xeqt = qt.items.find((i) => i.symbol === 'XEQT');
    expect(vgt).toMatchObject({
      typicalAmount: 5,
      cadence: 'Daily',
      executionCount: 2, // Dec 14 duplicate collapsed into 1 execution
      isActive: true,
    });
    expect(xeqt).toMatchObject({
      cadence: 'Weekly',
      isActive: false,
    });
  });

  it('checks account cash sufficiency and identifies funding source & low-cash shortfall', () => {
    const items = [
      {
        id: 'rec-1',
        brokerageName: 'Wealthsimple',
        accountId: 'ws-tfsa',
        accountName: 'TFSA',
        ticker: 'VFV.TO',
        symbol: 'VFV',
        currency: 'CAD',
        typicalAmount: 15,
        isActive: true,
      },
      {
        id: 'rec-2',
        brokerageName: 'Wealthsimple',
        accountId: 'ws-tfsa',
        accountName: 'TFSA',
        ticker: 'VDY.TO',
        symbol: 'VDY',
        currency: 'CAD',
        typicalAmount: 10,
        isActive: true,
      },
    ];

    const accounts = [
      {
        id: 'ws-tfsa',
        brokerageName: 'Wealthsimple',
        accountName: 'Wealthsimple Trade TFSA',
        nickname: 'TFSA Main',
        accountType: 'TFSA',
        currency: 'CAD',
        cashBalance: 12, // covers $10 VDY individually, short for $15 VFV and $25 batch
      },
      {
        id: 'ws-cash',
        brokerageName: 'Wealthsimple',
        accountName: 'Wealthsimple Cash',
        accountType: 'MSB',
        currency: 'CAD',
        cashBalance: 500,
      },
    ];

    const transactions = [
      {
        accountId: 'ws-tfsa',
        transactionType: 'INTERNAL_CASH_TRANSFER_IN',
        description: 'Transfer from Cash',
      },
    ];

    const { byItemId, byAccountId } = evaluateRecurringFunding({
      items,
      accounts,
      transactions,
    });

    expect(byAccountId.get('ws-tfsa').isInsufficientForAccount).toBe(true);
    expect(byAccountId.get('ws-tfsa').shortfallAccountNative).toBe(13);
    expect(byAccountId.get('ws-tfsa').paidFromLabel).toBe('TFSA Main Cash');
    expect(byAccountId.get('ws-tfsa').linkedCashAccount.id).toBe('ws-cash');

    expect(byItemId.get('rec-1').status).toBe('insufficient');
    expect(byItemId.get('rec-2').status).toBe('batch_shortfall');
  });
});
