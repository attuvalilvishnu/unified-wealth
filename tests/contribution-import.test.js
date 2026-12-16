import { describe, expect, it } from 'vitest';
import {
  CONTRIBUTION_CSV_TEMPLATE,
  parseContributionCsv,
  reconcileContributionRows,
} from '@/lib/portfolio/contributionImport';

describe('Contribution CSV parser and reconciliation', () => {
  it('parses the built-in summary CSV template cleanly', () => {
    const parsed = parseContributionCsv(CONTRIBUTION_CSV_TEMPLATE);
    expect(parsed.format).toBe('summary');
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.rows[0]).toMatchObject({
      accountType: 'RRSP',
      taxYear: 2024,
      amount: 12000,
      currency: 'CAD',
      source: 'csv',
    });
  });

  it('parses brokerage activity CSV with CRA first-60-days rule and skips transfers', () => {
    const activityCsv = [
      'Date,Account,Type,Description,Amount,Currency,Institution',
      '2025-02-15,RRSP,Contribution,Prior year RRSP top-up,2000.00,CAD,Wealthsimple',
      '2024-07-10,Spousal RRSP,Contribution,Regular RRSP contribution,3000.00,CAD,Wealthsimple',
      '2025-03-10,RRSP,INTERNAL_CASH_TRANSFER_IN,146(16) Institutional transfer in,9000.00,CAD,Questrade',
      '2024-05-01,TFSA,Deposit,TFSA deposit,7000.00,CAD,Wealthsimple',
    ].join('\n');

    const parsed = parseContributionCsv(activityCsv);
    expect(parsed.format).toBe('activity');
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toHaveLength(2);

    const rrsp2024 = parsed.rows.find((r) => r.accountType === 'RRSP' && r.taxYear === 2024);
    const tfsa2024 = parsed.rows.find((r) => r.accountType === 'TFSA' && r.taxYear === 2024);
    expect(rrsp2024.amount).toBe(5000);
    expect(tfsa2024.amount).toBe(7000);
  });

  it('reconciles uploaded rows against auto-synced totals as matched, mismatch, or new', () => {
    const autoContributions = {
      byType: [
        {
          accountType: 'RRSP',
          byYear: [
            { year: 2026, autoContributions: 6500, autoWithdrawals: 0 },
            { year: 2025, autoContributions: 12000, autoWithdrawals: 0 },
          ],
        },
      ],
    };

    const candidates = [
      { accountType: 'RRSP', taxYear: 2026, amount: 6500, currency: 'CAD', source: 'cra_pdf' },
      { accountType: 'RRSP', taxYear: 2025, amount: 14500, currency: 'CAD', source: 'cra_pdf' },
      { accountType: 'RRSP', taxYear: 2024, amount: 10000, currency: 'CAD', source: 'cra_pdf' },
    ];

    const result = reconcileContributionRows({
      candidateRows: candidates,
      autoContributions,
      targetCurrency: 'CAD',
    });

    expect(result.summary).toMatchObject({
      totalRows: 3,
      matchedCount: 1,
      mismatchCount: 1,
      newCount: 1,
    });

    const row2026 = result.rows.find((r) => r.taxYear === 2026);
    const row2025 = result.rows.find((r) => r.taxYear === 2025);
    const row2024 = result.rows.find((r) => r.taxYear === 2024);

    expect(row2026.status).toBe('matched');
    expect(row2026.defaultAction).toBe('skip');

    expect(row2025.status).toBe('mismatch');
    expect(row2025.diff).toBe(2500);
    expect(row2025.defaultAction).toBe('override');

    expect(row2024.status).toBe('new');
    expect(row2024.defaultAction).toBe('additive');
  });
});
