import { describe, expect, it } from 'vitest';
import {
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
