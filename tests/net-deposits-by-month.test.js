import { describe, expect, it } from 'vitest';
import { netDepositsByMonth } from '@/lib/portfolio/valuePoints';

const snap = (date, netDepositsCad, source = 'rebuilt') => ({
  snapshotDate: date,
  snapshotSource: source,
  netDepositsCad,
  totalValueCad: 1000,
  totalValueUsd: 700,
  fxRateUsed: 1.4,
});
const tx = (date, type, amount, extra = {}) => ({
  id: `${date}-${type}-${amount}`,
  accountId: 'a1',
  transactionDate: date,
  transactionType: type,
  totalAmount: amount,
  currency: 'CAD',
  ...extra,
});

describe('netDepositsByMonth', () => {
  it('counts the rebuilt net deposits, then the deposits recorded after them', () => {
    const snapshots = [
      snap('2025-02-05', 10000),
      snap('2025-02-12', 10000),
      snap('2025-03-05', 12500),
      snap('2025-04-01', 50000, 'live'),
    ];
    const transactions = [
      // Before the last rebuilt value: already counted in it
      tx('2025-02-05', 'DEPOSIT', 10000),
      tx('2025-03-01', 'DEPOSIT', 2500),
      tx('2025-04-10', 'DEPOSIT', 1000),
      tx('2025-05-02', 'WITHDRAWAL', 300),
    ];
    const byMonth = netDepositsByMonth({ snapshots, transactions, usdToCadRate: 1.4 });
    expect(Object.fromEntries(byMonth)).toEqual({
      '2025-02': 10000,
      '2025-03': 2500,
      '2025-04': 1000,
      '2025-05': -300,
    });
  });

  it('uses the transactions alone without rebuilt values', () => {
    const byMonth = netDepositsByMonth({
      snapshots: [snap('2025-01-01', 0, 'live')],
      transactions: [tx('2025-01-03', 'DEPOSIT', 500), tx('2025-02-03', 'CONTRIBUTION', 200)],
      usdToCadRate: 1.4,
    });
    expect(Object.fromEntries(byMonth)).toEqual({ '2025-01': 500, '2025-02': 200 });
  });
});
