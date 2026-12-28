import { describe, expect, it } from 'vitest';
import { planGainLine, planGainTotal } from '@/components/accounts/AccountDetailClient';

const plan = (accountId, growth, sinceFirst) => ({
  accountId,
  source: 'manual',
  quantity: 10,
  currentPrice: 114,
  growthLog: [{ asOf: '2026-09-30', growth, addedOn: '2026-12-28' }],
  planReturns: { sinceFirst, firstContribution: '2026-01-30' },
});

describe('the gain of accounts added by hand, on the account page', () => {
  it('adds up each account’s gain and the money put in', () => {
    const total = planGainTotal([plan('a', 5, 14), plan('b', 5, 14)]);
    expect(total.approximate).toBe(true);
    expect(total.gain).toBeCloseTo(280, 2);
    expect(total.putIn).toBeCloseTo(2000, 2);
    expect(total.pct).toBeCloseTo(14, 2);
  });

  it('is not shown beside an account synced from a broker', () => {
    expect(planGainTotal([plan('a', 5, 14), { accountId: 'c', source: 'snaptrade' }])).toBeNull();
  });

  it('names the account’s gain, the money put in and the missing statements', () => {
    expect(planGainLine([plan('a', 5, 14)])).toBe(
      "+$140.00 gain (approx.) since Jan 30, 2026, $1,000.00 put in · from the statement's 14% return · exact with the Mar 31, 2026, Jun 30, 2026 statements",
    );
  });
});
