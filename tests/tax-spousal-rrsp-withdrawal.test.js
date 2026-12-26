import { describe, expect, it } from 'vitest';
import { calculateCanadianTax } from '@/lib/tax/canadianTax';
import { buildT1 } from '@/lib/tax/t1Return';

const tax = (input) => calculateCanadianTax({ taxYear: 2025, province: 'ON', ...input });
const lineOf = (t1, number) => t1.steps.flatMap((step) => step.lines).find((row) => row.line === number);

describe('spousal RRSP withdrawals within 3 years (Form T2205)', () => {
  it('moves the withdrawal, up to the spouse’s deposits of the 3 years, off the annuitant’s line 12900', () => {
    const r = tax({ rrspIncome: 10000, spousalRrspWithdrawal: 8000, spouseSpousalContributions: 5000, slipTaxDeducted: 1000 });
    expect(r.spousalRrspAttributedAway).toBe(5000);
    expect(r.rrspIncome).toBe(5000);
    // The tax deducted on the slip stays with the annuitant.
    expect(r.taxDeducted).toBe(1000);
  });

  it('keeps all of it with no deposits in the 3 years', () => {
    expect(tax({ rrspIncome: 8000, spousalRrspWithdrawal: 8000 }).rrspIncome).toBe(8000);
  });

  it('adds it to the contributor’s line 12900, with a note on each T1', () => {
    const contributor = tax({ employmentIncome: 90000, attributedRrspIncome: 5000 });
    expect(contributor.rrspIncome).toBe(5000);
    expect(contributor.grossIncome).toBe(95000);
    const t1 = buildT1({ taxYear: 2025, province: 'ON', values: {}, result: contributor });
    expect(lineOf(t1, '12900').note).toMatch(/5000\.00 your spouse took out/);
    const annuitant = tax({ rrspIncome: 8000, spousalRrspWithdrawal: 8000, spouseSpousalContributions: 5000 });
    expect(lineOf(buildT1({ taxYear: 2025, province: 'ON', values: {}, result: annuitant }), '12900').note).toMatch(
      /Leaves out 5000\.00/
    );
  });
});
