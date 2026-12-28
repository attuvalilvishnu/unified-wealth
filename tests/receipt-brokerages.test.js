import { describe, expect, it } from 'vitest';
import {
  buildRegisteredContributions,
  contributionBrokerages,
  scopeContributionsToBrokerage,
} from '../src/lib/portfolio/contributions';
import { otherBrokerages } from '../src/lib/portfolio/settingsData';

const entry = (over) => ({
  accountType: 'RRSP',
  taxYear: 2025,
  amount: 100,
  withdrawals: 0,
  mode: 'additive',
  source: 'cra_pdf',
  institution: 'Example Life',
  description: 'RRSP · Mar–Dec 2025',
  createdAt: '2026-12-28T10:00:00Z',
  ...over,
});

describe('brokers named by tax receipts', () => {
  it('are listed once, without CRA totals or names that are not a broker', () => {
    expect(
      contributionBrokerages([
        entry(),
        entry({ institution: 'example life' }),
        entry({ institution: 'CRA', mode: 'override', source: 'cra_pdf' }),
        entry({ institution: 'RRSP receipt' }),
        entry({ institution: '' }),
      ]),
    ).toEqual(['Example Life']);
  });

  it('show their receipts in their own part of the contributions', () => {
    const empty = { byType: [], cashflowTransactions: [] };
    const scoped = scopeContributionsToBrokerage(empty, 'Example Life', [
      entry({ amount: 951.9 }),
      entry({ amount: 222.11, description: 'Spousal RRSP · First 60 days of 2026' }),
      entry({ institution: 'Other Bank', amount: 5000 }),
    ]);
    expect(scoped.byType).toHaveLength(1);
    expect(scoped.byType[0].accountType).toBe('RRSP');
    expect(scoped.byType[0].totalContributions).toBeCloseTo(1174.01);
    expect(scoped.byType[0].manualEntries).toHaveLength(2);
    expect(scoped.years).toEqual(['2025']);
  });

  it('are listed in Settings, unless they have an account already', () => {
    const rows = otherBrokerages(
      [{ brokerage_name: 'Wealthsimple' }],
      [],
      [],
      [entry(), entry({ institution: 'Wealthsimple' })],
    );
    expect(rows).toEqual([
      expect.objectContaining({ brokerageName: 'Example Life', provider: 'receipts' }),
    ]);
  });
});

describe("a group plan's receipts with its accounts added", () => {
  const accounts = [
    { id: 'q1', brokerageName: 'Questrade', accountType: 'RRSP', accountName: 'RRSP' },
    {
      id: 'manual:Example Life:Group RRSP',
      brokerageName: 'Example Life',
      accountType: 'RRSP',
      accountName: 'Group RRSP',
    },
    {
      id: 'manual:Example Life:Spousal RRSP',
      brokerageName: 'Example Life',
      accountType: 'RRSP',
      accountName: 'For my partner',
    },
  ];
  const built = () =>
    buildRegisteredContributions({
      accounts,
      transactions: [],
      manualEntries: [
        entry({ id: 'a', taxYear: 2026, amount: 600, description: 'RRSP · Mar–Dec 2026' }),
        entry({ id: 'b', taxYear: 2026, amount: 200, description: 'Spousal RRSP · Mar–Dec 2026' }),
        entry({
          id: 'c',
          taxYear: 2026,
          amount: 50,
          institution: '',
          source: 'manual',
          description: '',
        }),
      ],
    });

  it('counts each in its account, own or spousal, and leaves the rest as an adjustment', () => {
    const rrsp = built().byType.find((g) => g.accountType === 'RRSP');
    const of = (id) => rrsp.accounts.find((a) => a.accountId === id);
    expect(of('manual:Example Life:Group RRSP').byYearMap['2026'].contributions).toBe(600);
    expect(of('manual:Example Life:Spousal RRSP').byYearMap['2026'].contributions).toBe(200);
    expect(of('q1').totalContributions).toBe(0);
    // The type's total counts each once
    expect(rrsp.byYearMap['2026'].contributions).toBe(850);
    expect(rrsp.manualEntries.filter((e) => !e.accountId).map((e) => e.amount)).toEqual([50]);
  });

  it('counts them in their accounts in a year the CRA gives the total, which stays the CRA’s', () => {
    const rrsp = buildRegisteredContributions({
      accounts,
      transactions: [],
      manualEntries: [
        entry({ id: 'cra', amount: 2000, mode: 'override', source: 'cra_pdf', institution: 'CRA' }),
        entry({ id: 'a', amount: 600 }),
        entry({ id: 'b', amount: 300, description: 'Spousal RRSP · Mar–Dec 2025' }),
      ],
    }).byType.find((g) => g.accountType === 'RRSP');
    const of = (id) => rrsp.accounts.find((a) => a.accountId === id);
    expect(of('manual:Example Life:Group RRSP').totalContributions).toBe(600);
    expect(of('manual:Example Life:Spousal RRSP').totalContributions).toBe(300);
    expect(rrsp.byYearMap['2025'].contributions).toBe(2000);
  });

  it('shows them once on the broker’s tab', () => {
    const contributions = built();
    const scoped = scopeContributionsToBrokerage(contributions, 'Example Life', [
      entry({ taxYear: 2026, amount: 600, description: 'RRSP · Mar–Dec 2026' }),
    ]);
    expect(scoped.byType[0].totalContributions).toBe(800);
  });
});
