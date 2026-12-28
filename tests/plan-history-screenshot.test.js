import { describe, expect, it } from 'vitest';
import { parseCraDocumentText } from '../src/lib/portfolio/craParser';
import { reconcileContributionRows } from '../src/lib/portfolio/contributionImport';

// Made-up numbers, laid out as a group plan's app shows its contribution history
const TEXT = `History
ACTIVITY CONTRIBUTIONS
RRSP
12345678 GEID 99999999
Contribution period Amount ($)
2025 - Total 900.00
2026 - First 60 days 1,500.50
2026 - March to December 600.25
RPP
87654321 GEID 99999999
Contribution period Amount ($)
2025 - Total 1,400.00
2026 - Year-to-date 3,900.75`;

describe('a contribution history screenshot', () => {
  it('reads each RRSP period into the tax year it counts for, and the RPP totals', () => {
    const { rows, warnings } = parseCraDocumentText(TEXT, { sourceKind: 'screenshot' });
    expect(rows.map((r) => [r.accountType, r.taxYear, r.amount, r.description])).toEqual([
      ['RRSP', 2025, 900, 'RRSP · Mar–Dec 2025'],
      ['RRSP', 2025, 1500.5, 'RRSP · First 60 days of 2026'],
      ['RRSP', 2026, 600.25, 'RRSP · Mar–Dec 2026'],
      ['RPP', 2025, 1400, 'Your RPP contributions in 2025'],
      ['RPP', 2026, 3900.75, 'Your RPP contributions so far in 2026'],
    ]);
    expect(rows.every((r) => r.source === 'screenshot')).toBe(true);
    expect(rows.filter((r) => r.accountType === 'RPP').every((r) => r.mode === 'override')).toBe(
      true,
    );
    expect(warnings.join(' ')).toMatch(/2025 total is taken as March to December 2025/);
  });

  it('reads OCR spacing and dashes as well', () => {
    const { rows } = parseCraDocumentText(
      'RRSP\n2026 – First 60days $1,500.50\n2026-March to December 600.25',
      {
        sourceKind: 'screenshot',
      },
    );
    expect(rows.map((r) => r.amount)).toEqual([1500.5, 600.25]);
  });
});

describe('a screenshot of periods your receipts prove', () => {
  const saved = [
    {
      id: 'a',
      accountType: 'RRSP',
      taxYear: 2025,
      amount: 900,
      mode: 'additive',
      source: 'cra_pdf',
      institution: 'Example Life',
      description: 'RRSP · Mar–Dec 2025',
    },
    {
      id: 'b',
      accountType: 'RRSP',
      taxYear: 2025,
      amount: 1000,
      mode: 'additive',
      source: 'cra_pdf',
      institution: 'Example Life',
      description: 'RRSP · First 60 days of 2026',
    },
    {
      id: 'c',
      accountType: 'RRSP',
      taxYear: 2025,
      amount: 400,
      mode: 'additive',
      source: 'cra_pdf',
      institution: 'Example Life',
      description: 'RRSP · First 60 days of 2026',
    },
  ];
  const shot = (amount, description, taxYear = 2025) => ({
    accountType: 'RRSP',
    taxYear,
    amount,
    currency: 'CAD',
    source: 'screenshot',
    institution: 'Example Life',
    description,
  });

  it('adds only the period with no receipt, and gives the receipts’ total to check', () => {
    const { rows } = reconcileContributionRows({
      candidateRows: [
        shot(900, 'RRSP · Mar–Dec 2025'),
        shot(1500.5, 'RRSP · First 60 days of 2026'),
        shot(600.25, 'RRSP · Mar–Dec 2026', 2026),
      ],
      existingManualEntries: saved,
    });
    const byAmount = Object.fromEntries(
      rows.map((r) => [r.amount, [r.duplicate, r.action, r.receiptsTotal]])
    );
    expect(byAmount).toEqual({
      900: [true, 'skip', 900],
      1500.5: [true, 'skip', 1400],
      600.25: [false, 'additive', null],
    });
  });
});
