import { describe, expect, it } from 'vitest';
import {
  buildContributionRoom,
  getRrspDollarLimit,
  getTfsaAnnualLimit,
} from '@/lib/portfolio/contributionLimits';
import { buildRegisteredContributions } from '@/lib/portfolio/contributions';

const accounts = [
  { id: 'tfsa', brokerageName: 'WS', accountName: 'TFSA', accountType: 'TFSA' },
  { id: 'rrsp', brokerageName: 'QT', accountName: 'RRSP', accountType: 'RRSP' },
  { id: 'fhsa', brokerageName: 'WS', accountName: 'FHSA', accountType: 'FHSA' },
  { id: 'resp', brokerageName: 'WS', accountName: 'RESP', accountType: 'RESP' },
];

const tx = (id, accountId, amount, date) => ({
  id,
  accountId,
  transactionType: 'CONTRIBUTION',
  totalAmount: amount,
  currency: 'CAD',
  transactionDate: date,
});

describe('Contribution room', () => {
  it('knows 2026 CRA limits', () => {
    expect(getTfsaAnnualLimit(2026)).toBe(7000);
    expect(getRrspDollarLimit(2026)).toBe(33810);
    expect(getTfsaAnnualLimit(2030)).toBe(7000);
  });

  it('computes remaining room per account type for the current year', () => {
    const contributions = buildRegisteredContributions({
      accounts,
      transactions: [
        tx('t1', 'tfsa', 3000, '2026-05-01'),
        tx('r1', 'rrsp', 6500, '2026-06-01'),
        tx('r0', 'rrsp', 2000, '2026-02-10'), // counts toward 2025 (first 60 days)
        tx('f0', 'fhsa', 8000, '2025-04-01'),
        tx('f1', 'fhsa', 4000, '2026-04-01'),
        tx('e1', 'resp', 1000, '2026-03-01'),
      ],
    });

    const room = buildContributionRoom({
      contributions,
      today: new Date('2026-12-15T12:00:00Z'),
    });
    const by = Object.fromEntries(room.map((r) => [r.accountType, r]));

    expect(by.TFSA).toMatchObject({ year: 2026, limit: 7000, contributed: 3000, remaining: 4000 });
    expect(by.RRSP).toMatchObject({ year: 2026, limit: 33810, contributed: 6500, remaining: 27310 });
    // FHSA opened 2025, fully used that year -> no carry-forward
    expect(by.FHSA).toMatchObject({ year: 2026, limit: 8000, contributed: 4000, remaining: 4000 });
    expect(by.FHSA.lifetimeRemaining).toBe(28000);
    expect(by.RESP).toMatchObject({ limit: 2500, contributed: 1000, remaining: 1500 });
    expect(by.RESP.lifetimeRemaining).toBe(49000);
  });

  it('adds FHSA carry-forward and honors personal CRA room overrides', () => {
    const contributions = buildRegisteredContributions({
      accounts,
      transactions: [tx('f0', 'fhsa', 2000, '2025-04-01'), tx('t1', 'tfsa', 10000, '2026-02-01')],
    });

    const room = buildContributionRoom({
      contributions,
      today: new Date('2026-12-15T12:00:00Z'),
      overrides: { 2026: { TFSA: 25500, RRSP: 21400 } },
    });
    const by = Object.fromEntries(room.map((r) => [r.accountType, r]));

    expect(by.FHSA.limit).toBe(14000); // 8,000 + 6,000 carry-forward
    expect(by.TFSA).toMatchObject({ limit: 25500, remaining: 15500, isPersonal: true });
    expect(by.RRSP).toMatchObject({ limit: 21400, remaining: 21400, isPersonal: true });
  });

  it('uses the prior RRSP tax year during the first 60 days', () => {
    const contributions = buildRegisteredContributions({
      accounts,
      transactions: [tx('r0', 'rrsp', 5000, '2027-01-20')],
    });
    const room = buildContributionRoom({
      contributions,
      today: new Date('2027-02-01T12:00:00Z'),
    });
    const rrsp = room.find((r) => r.accountType === 'RRSP');
    expect(rrsp.year).toBe(2026);
    expect(rrsp.contributed).toBe(5000);
  });
});
