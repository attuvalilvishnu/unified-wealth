import { describe, expect, it } from 'vitest';
import {
  CONTRIBUTION_CSV_TEMPLATE,
  parseContributionCsv,
  reconcileContributionRows,
} from '@/lib/portfolio/contributionImport';
import { parseCraDocumentText } from '@/lib/portfolio/craParser';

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

  describe('totals from a CRA document', () => {
    const today = new Date('2026-12-20T12:00:00Z');
    const auto = {
      byType: [
        {
          accountType: 'RRSP',
          byYear: [
            { year: '2025', contributions: 20000 },
            { year: '2026', contributions: 6500 },
          ],
        },
        { accountType: 'FHSA', byYear: [{ year: '2025', contributions: 8000 }] },
      ],
    };
    const noa = (extra = '') =>
      parseCraDocumentText(
        `Notice of assessment
        Tax year: 2025
        Minus: Allowable RRSP contributions deducted for 2025 12,000
        FHSA contributions made in 2025 8,000
        ${extra}`,
        { sourceKind: 'cra_pdf' }
      ).rows;
    const reconcile = (candidateRows, existingManualEntries = []) =>
      reconcileContributionRows({
        candidateRows,
        autoContributions: auto,
        existingManualEntries,
        today,
      }).rows;

    it('always uses them, whether they match or not', () => {
      const rows = reconcile([
        ...noa(),
        { accountType: 'RRSP', taxYear: 2025, amount: 999, source: 'manual', action: 'additive' },
      ]);
      expect(rows.find((r) => r.accountType === 'RRSP')).toMatchObject({
        status: 'mismatch',
        amount: 12000,
        diff: -8000,
        lockedAction: 'override',
        action: 'override',
      });
      expect(rows.find((r) => r.accountType === 'FHSA')).toMatchObject({
        status: 'matched',
        action: 'override',
      });
    });

    it('shows a total that is already saved as updated', () => {
      const saved = (amount) => [
        { accountType: 'RRSP', taxYear: 2025, amount, mode: 'override', source: 'cra_pdf' },
      ];
      const rrsp = (entries) => reconcile(noa(), entries).find((r) => r.accountType === 'RRSP');
      expect(rrsp(saved(12000))).toMatchObject({ alreadySaved: true, action: 'skip' });
      // A newer notice with another amount still replaces it.
      expect(rrsp(saved(11000))).toMatchObject({ alreadySaved: false, action: 'override' });
    });

    it('leaves the choice open when the document is not the whole total', () => {
      const unused = noa(
        'Unused RRSP contributions previously reported and available to deduct for 2026 3,000'
      );
      expect(reconcile(unused).find((r) => r.accountType === 'RRSP').lockedAction).toBeNull();

      const receipt = parseCraDocumentText(
        'Wealthsimple RRSP Contribution Receipt\nMarch 2, 2025 to December 31, 2025 Amount contributed: $4,500.00',
        { sourceKind: 'cra_pdf' }
      ).rows;
      expect(receipt).toHaveLength(1);
      expect(reconcile(receipt)[0].lockedAction).toBeNull();
      // Nor does it replace a CRA total saved earlier: it is added beside it as a record, and
      // the room keeps coming from the CRA total alone
      const saved = [
        { accountType: 'RRSP', taxYear: 2025, amount: 12000, mode: 'override', source: 'cra_pdf' },
      ];
      expect(reconcile(receipt, saved)[0]).toMatchObject({ action: 'additive', recordOnly: true });
    });

    it('does not freeze a year that is still open', () => {
      const [row] = reconcile([
        { accountType: 'RRSP', taxYear: 2026, amount: 5000, source: 'cra_pdf', craFinal: true },
      ]);
      expect(row.craFinal).toBe(false);
      expect(row.lockedAction).toBeNull();
    });
  });
});
