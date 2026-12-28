import { describe, expect, it } from 'vitest';
import {
  planGainLine,
  planGainTotal,
  planRangeGain,
} from '@/components/accounts/AccountDetailClient';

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
    expect(total.gain).toBeCloseTo(146.11, 1);
    expect(total.putIn).toBeCloseTo(2133.89, 1);
    expect(total.pct).toBeCloseTo(6.85, 1);
  });

  it('gives one account’s 1-year return, not one for several accounts', () => {
    const withYear = {
      ...plan('a', 5, 14),
      planReturns: { sinceFirst: 14, oneYear: 18.2, firstContribution: '2026-01-30' },
    };
    expect(planGainTotal([withYear]).oneYear).toBe(18.2);
    expect(planGainTotal([withYear, plan('b', 5, 14)]).oneYear).toBeNull();
    expect(planGainLine([withYear])).toContain('· 18.2% in 1 year ·');
  });

  it('follows the range picked on the chart: the change in value less the money put in', () => {
    const allTime = planGainTotal([plan('a', 5, 14)]);
    const snap = (value, putIn) => ({ totalValueCad: value, totalInvestedCad: putIn });
    expect(
      planRangeGain(allTime, { timeframe: 'ALL', snapshots: [snap(0, 0), snap(1140, 1000)] }),
    ).toBe(allTime);
    const sixMonths = planRangeGain(allTime, {
      timeframe: '6M',
      snapshots: [snap(600, 560), snap(800, 700), snap(1140, 1066.94)],
    });
    expect(sixMonths).toMatchObject({ timeframe: '6M', putIn: 506.94, oneYear: null });
    expect(sixMonths.gain).toBeCloseTo(33.06, 2);
    expect(sixMonths.pct).toBeCloseTo((33.06 / (600 + 506.94 / 2)) * 100, 2);
  });

  it('is not shown beside an account synced from a broker', () => {
    expect(planGainTotal([plan('a', 5, 14), { accountId: 'c', source: 'snaptrade' }])).toBeNull();
  });

  it('names the account’s gain, the money put in and the missing statements', () => {
    expect(planGainLine([plan('a', 5, 14)])).toBe(
      "+$73.06 gain (approx.) since Jan 30, 2026, $1,066.94 put in · from the statement's 14% return · exact with the Mar 31, 2026, Jun 30, 2026 statements",
    );
  });
});
