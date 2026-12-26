import { describe, expect, it } from 'vitest';
import { tfsaExcess } from '@/lib/tax/tfsaExcess';

const tx = (transactionDate, amount, kind = 'contribution') => ({ transactionDate, amount, kind });
const endOfYear = new Date('2025-12-31T12:00:00Z');

describe('TFSA over-contribution (1% a month on the highest excess)', () => {
  it('owes nothing within the room', () => {
    const r = tfsaExcess({ year: 2025, roomAtJan1: 7000, transactions: [tx('2025-02-01', 7000)], today: endOfYear });
    expect(r.highest).toBe(0);
    expect(r.tax).toBe(0);
  });

  it('charges 1% for each month the excess stays, until it is withdrawn', () => {
    // $1,000 over from March; withdrawn in June, so March to June have the excess.
    const r = tfsaExcess({
      year: 2025,
      roomAtJan1: 7000,
      transactions: [tx('2025-01-10', 7000), tx('2025-03-05', 1000), tx('2025-06-20', 1000, 'withdrawal')],
      today: endOfYear,
    });
    expect(r.months.filter((m) => m.excess > 0).map((m) => m.month)).toEqual([
      '2025-03',
      '2025-04',
      '2025-05',
      '2025-06',
    ]);
    expect(r.tax).toBe(40);
    expect(r.excessNow).toBe(0);
  });

  it('does not give back the room of a withdrawal in the same year', () => {
    const r = tfsaExcess({
      year: 2025,
      roomAtJan1: 7000,
      transactions: [tx('2025-01-10', 7000), tx('2025-04-01', 2000, 'withdrawal'), tx('2025-05-01', 2000)],
      today: endOfYear,
    });
    // May to December: 8 months of $2,000.
    expect(r.highest).toBe(2000);
    expect(r.tax).toBe(160);
  });

  it('leaves out other years, transfers, and the months still to come', () => {
    const r = tfsaExcess({
      year: 2025,
      roomAtJan1: 1000,
      transactions: [tx('2024-12-31', 5000), tx('2025-02-01', 500, 'transfer'), tx('2025-03-01', 1500)],
      today: new Date('2025-04-15T12:00:00Z'),
    });
    expect(r.months.map((m) => m.month)).toEqual(['2025-01', '2025-02', '2025-03', '2025-04']);
    expect(r.tax).toBe(10);
  });
});
