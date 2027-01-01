import { describe, expect, it } from 'vitest';
import {
  buildContributionRoom,
  getRoomStatus,
  getRrspDollarLimit,
  getTfsaAnnualLimit,
} from '@/lib/portfolio/contributionLimits';
import { parseCraDocumentText } from '@/lib/portfolio/craParser';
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
    expect(getTfsaAnnualLimit(2027)).toBe(7500);
    expect(getRrspDollarLimit(2027)).toBe(35390);
    expect(getRrspDollarLimit(2028)).toBe(36390);
    // A year not announced yet uses the latest announced limit
    expect(getTfsaAnnualLimit(2030)).toBe(7500);
  });

  it('carries the unused TFSA room from the last CRA figure into a new year, until its CRA figure is in', () => {
    const transactions = [
      tx('t1', 'tfsa', 4000, '2026-03-01'),
      { ...tx('w1', 'tfsa', 1000, '2026-09-01'), transactionType: 'WITHDRAWAL' },
      tx('t2', 'tfsa', 500, '2027-01-01'),
    ];
    const contributions = buildRegisteredContributions({ accounts, transactions });
    const tfsaOn = (today, overrides) =>
      buildContributionRoom({ contributions, today: new Date(today), overrides }).find(
        (r) => r.accountType === 'TFSA'
      );

    // 2026 CRA room 10,000, less 4,000 put in = 6,000 at the end of 2026; the 1,000 taken out in
    // 2026 comes back in 2027, with the 7,500 limit
    const room = tfsaOn('2027-01-01T17:00:00Z', { 2026: { TFSA: 10000 } });
    expect(room).toMatchObject({ year: 2027, limit: 14500, carriedForward: 7000, previousYearClosing: 6000, withdrawalsBack: 1000, annualLimit: 7500, contributed: 500, remaining: 14000, isEstimate: true });
    expect(room.note).toMatch(/not final/);
    expect(room.note).toMatch(/\$6,000 room at the end of 2026/);
    expect(room.note).toMatch(/\$1,000 taken out in 2026/);

    // In USD the figures and the note's CRA amounts are in US dollars
    const usd = buildContributionRoom({
      contributions: buildRegisteredContributions({ accounts, transactions, fxRate: { rate: 1.4 }, targetCurrency: 'USD' }),
      today: new Date('2027-01-01T17:00:00Z'),
      overrides: { 2026: { TFSA: 10000 } },
      fxRate: { rate: 1.4 },
      targetCurrency: 'USD',
    }).find((r) => r.accountType === 'TFSA');
    expect(usd.previousYearClosing).toBeCloseTo(6000 / 1.4, 2);
    expect(usd.withdrawalsBack).toBeCloseTo(1000 / 1.4, 2);
    expect(usd.limit).toBeCloseTo(14500 / 1.4, 2);
    expect(usd.note).toMatch(/\$4,286 room at the end of 2026/);
    expect(usd.note).not.toMatch(/CAD/);

    // Once the 2027 CRA figure is in, it is used as it is; last year's room left still shows beside it
    expect(tfsaOn('2027-01-01T17:00:00Z', { 2026: { TFSA: 10000 }, 2027: { TFSA: 12000 } })).toMatchObject({ limit: 12000, isPersonal: true, previousYearClosing: 6000 });
    // No CRA figure at all: nothing to show for last year
    expect(tfsaOn('2027-01-01T17:00:00Z', {}).previousYearClosing).toBeNull();

    // Years later with no newer CRA figure: each year between adds its limit (2027: 7,500) and
    // a year the CRA has not announced uses the latest limit, and says so
    const later = tfsaOn('2028-06-01T12:00:00Z', { 2026: { TFSA: 10000 } });
    expect(later.carriedForward).toBe(7000 + 7500 - 500);
    expect(later.limit).toBe(14000 + 7500);
    expect(later.previousYearClosing).toBe(7000 + 7500 - 500);
    expect(later.note).toMatch(/room at the end of 2027/);
    expect(later.note).toMatch(/not announced the 2028 limit/);
  });

  it('estimates TFSA and FHSA room, but not RRSP, until a CRA document states it', () => {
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

    expect(by.TFSA).toMatchObject({ year: 2026, limit: 7000, contributed: 3000, remaining: 4000, isEstimate: true });
    expect(by.RRSP).toMatchObject({ year: 2026, limit: null, contributed: 6500, remaining: null, isEstimate: false, estimatedLimit: 33810 });
    // FHSA opened 2025, fully used that year -> no carry-forward
    expect(by.FHSA).toMatchObject({ year: 2026, limit: 8000, contributed: 4000, remaining: 4000, isEstimate: true });
    expect(by.FHSA.lifetimeRemaining).toBe(28000);
    expect(by.RESP).toMatchObject({ limit: 2500, contributed: 1000, remaining: 1500 });
    expect(by.RESP.lifetimeRemaining).toBe(49000);
  });

  it('uses the room from the CRA and estimates the FHSA carry-forward', () => {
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

  it('takes RRSP and FHSA room from a Notice of Assessment and subtracts this year', () => {
    const noa = parseCraDocumentText(
      `Notice of assessment
      Tax year: 2025
      Equals: RRSP deduction limit for 2026 31,000
      Your available RRSP contribution room for 2026 30,000
      Your FHSA participation room for 2025 8,000
      FHSA participation room for 2025 minus total contributions and transfers (go to 0
      Your FHSA participation room for 2026 12,000`,
      { sourceKind: 'cra_pdf' }
    );
    const overrides = {};
    for (const lim of noa.roomLimits) {
      overrides[lim.year] = { ...overrides[lim.year], [lim.accountType]: lim.amount };
    }
    expect(overrides).toEqual({ 2025: { FHSA: 8000 }, 2026: { RRSP: 30000, FHSA: 12000 } });

    const contributions = buildRegisteredContributions({
      accounts,
      transactions: [
        tx('r1', 'rrsp', 6500, '2026-06-01'),
        tx('r0', 'rrsp', 2000, '2026-02-10'),
        tx('f1', 'fhsa', 4000, '2026-04-01'),
      ],
    });
    const room = buildContributionRoom({
      contributions,
      today: new Date('2026-12-15T12:00:00Z'),
      overrides,
    });
    const by = Object.fromEntries(room.map((r) => [r.accountType, r]));
    expect(by.RRSP).toMatchObject({ limit: 30000, remaining: 23500 });
    expect(by.FHSA).toMatchObject({ limit: 12000, remaining: 8000, isEstimate: false });
  });

  it.each([
    ['TFSA contribution room on January 1, 2026: $14,500.00', 14500],
    ['Your 2026 TFSA contribution room: $7,000', 7000],
    ['2026 TFSA contribution room\n$7,000.00', 7000],
    ['Available TFSA contribution room for 2026 0', 0],
  ])('reads TFSA room from pasted CRA text: %s', (text, amount) => {
    expect(parseCraDocumentText(text).roomLimits).toEqual([
      { accountType: 'TFSA', year: 2026, amount },
    ]);
  });

  it('does not take the room from a year-end amount or a brokerage receipt', () => {
    expect(
      parseCraDocumentText('Unused TFSA contribution room at the end of 2025: $7,500.00').roomLimits
    ).toEqual([]);
    expect(
      parseCraDocumentText('Questrade official tax receipt\n2026 TFSA contribution room $7,000.00')
        .roomLimits
    ).toEqual([]);
  });

  it('warns as the room runs out', () => {
    const at = (contributed) => {
      const [tfsa] = buildContributionRoom({
        contributions: buildRegisteredContributions({
          accounts,
          transactions: [tx('t', 'tfsa', contributed, '2026-05-01')],
        }),
        today: new Date('2026-12-15T12:00:00Z'),
        overrides: { 2026: { TFSA: 7000 } },
      });
      return getRoomStatus(tfsa);
    };
    expect([at(3000), at(6300), at(7000), at(7100)]).toEqual(['ok', 'low', 'full', 'over']);
    expect(getRoomStatus({ limit: null })).toBe('unknown');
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
