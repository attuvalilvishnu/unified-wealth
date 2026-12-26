import { describe, expect, it } from 'vitest';
import { calculateCanadianTax } from '@/lib/tax/canadianTax';
import { creditNumbers, readCredits } from '@/lib/tax/credits';
import { taxInputsFromDraft } from '@/lib/tax/draftInputs';
import { buildT1 } from '@/lib/tax/t1Return';

// Amounts from CRA (rates.js, FEDERAL_CREDITS and PROVINCIAL_CREDITS, from the 2025 Forms 428).
const tax = (input) => calculateCanadianTax({ taxYear: 2025, province: 'ON', ...input });
const lineOf = (t1, number) => t1.steps.flatMap((step) => step.lines).find((row) => row.line === number);

describe('medical expenses (line 33099)', () => {
  it('counts what is over 3% of net income, or the threshold when that is lower', () => {
    expect(tax({ employmentIncome: 50000, medicalExpenses: 3000 }).parts.medicalExpenses).toBe(1500);
    // 3% of 120,000 is 3,600: the 2,834 threshold is lower.
    expect(tax({ employmentIncome: 120000, medicalExpenses: 3000 }).parts.medicalExpenses).toBeCloseTo(166, 0);
  });

  it('uses the province’s own threshold for its credit', () => {
    // Ontario 2025: 2,885; 3% of 120,000 is more.
    const r = tax({ employmentIncome: 120000, medicalExpenses: 3000 });
    const without = tax({ employmentIncome: 120000 });
    expect(r.provincialCredits - without.provincialCredits).toBeCloseTo((3000 - 2885) * 0.0505, 1);
  });
});

describe('disability, student loans and tuition', () => {
  it('gives the disability amount for self, and a transfer up to the amount', () => {
    const r = tax({ employmentIncome: 50000, disabilitySelf: true, disabilityTransfer: 20000 });
    expect(r.parts.disabilityAmount).toBe(10138 * 2);
    const t1 = buildT1({ taxYear: 2025, province: 'ON', values: { disabilitySelf: true, disabilityTransfer: 20000 }, result: r });
    expect(lineOf(t1, '31600').amount).toBe(10138);
    expect(lineOf(t1, '31800').amount).toBe(10138);
  });

  it('credits student loan interest federally and provincially', () => {
    const r = tax({ employmentIncome: 50000, studentLoanInterest: 1000 });
    const without = tax({ employmentIncome: 50000 });
    expect(r.federalCredits - without.federalCredits).toBeCloseTo(145, 1);
    expect(r.provincialCredits - without.provincialCredits).toBeCloseTo(50.5, 1);
  });

  it('uses only the tuition that brings federal tax to zero, and carries the rest', () => {
    const r = tax({ employmentIncome: 25000, tuition: 30000 });
    expect(r.parts.tuitionUsed).toBeGreaterThan(0);
    expect(r.parts.tuitionUsed).toBeLessThan(30000);
    expect(r.federalTax).toBeCloseTo(0, 1);
    expect(r.tuitionLeft).toBeCloseTo(30000 - r.parts.tuitionUsed, 2);
    expect(tax({ employmentIncome: 90000, tuition: 5000, tuitionCarryForward: 2000 }).parts.tuitionUsed).toBe(7000);
  });
});

describe('family, home and other deductions', () => {
  it('gives the eligible dependant amount like the spouse amount, never with it', () => {
    const r = tax({ employmentIncome: 50000, claimDependant: true, dependantNetIncome: 2000 });
    expect(r.parts.dependantAmount).toBe(16129 - 2000);
    // Ontario: 11,905 less the dependant's income, at most 10,823.
    expect(r.provincialCredits - tax({ employmentIncome: 50000 }).provincialCredits).toBeCloseTo(9905 * 0.0505, 1);
    expect(tax({ employmentIncome: 50000, claimDependant: true, claimSpouse: true }).parts.dependantAmount).toBe(0);
  });

  it('gives the provincial spouse amount outside Ontario too', () => {
    const ab = calculateCanadianTax({ taxYear: 2025, province: 'AB', employmentIncome: 80000, claimSpouse: true });
    const alone = calculateCanadianTax({ taxYear: 2025, province: 'AB', employmentIncome: 80000 });
    // Alberta 2025: 22,323 less the spouse's income, no maximum; lowest rate 6% for 2025's half-year average.
    expect(ab.provincialCredits).toBeGreaterThan(alone.provincialCredits + 1000);
  });

  it('gives the home buyers’ amount and takes moving expenses and support off income', () => {
    expect(tax({ employmentIncome: 60000, homeBuyers: true }).parts.homeBuyersAmount).toBe(10000);
    const r = tax({ employmentIncome: 60000, movingExpenses: 3000, supportPaid: 6000 });
    expect(r.netIncome).toBeLessThan(tax({ employmentIncome: 60000 }).netIncome - 8999);
    const t1 = buildT1({ taxYear: 2025, province: 'ON', values: {}, result: r });
    expect(lineOf(t1, '21900').amount).toBe(3000);
    expect(lineOf(t1, '22000').amount).toBe(6000);
  });
});

describe('Canada workers benefit (Schedule 6)', () => {
  it('phases in at 27% over $3,000 of working income, up to the maximum', () => {
    expect(tax({ employmentIncome: 6000 }).canadaWorkersBenefit).toBeCloseTo(810, 1);
    expect(tax({ employmentIncome: 15000 }).canadaWorkersBenefit).toBeCloseTo(1633, 1);
  });

  it('phases out at 15% of net income over the threshold, and adds to the refund', () => {
    const r = tax({ employmentIncome: 30000 });
    expect(r.canadaWorkersBenefit).toBeCloseTo(1633 - 0.15 * (30000 - 26855), 1);
    expect(tax({ employmentIncome: 50000 }).canadaWorkersBenefit).toBe(0);
    const t1 = buildT1({ taxYear: 2025, province: 'ON', values: {}, result: r });
    expect(lineOf(t1, '45300').amount).toBeCloseTo(r.canadaWorkersBenefit, 2);
  });

  it('uses the family amounts with a spouse, counting their income', () => {
    const r = tax({ employmentIncome: 20000, hasSpouse: true, spouseNetIncome: 5000 });
    expect(r.canadaWorkersBenefit).toBeCloseTo(2813, 1);
  });
});

describe('saved credits', () => {
  it('reads back the amounts and flags, and the linked spouse’s return uses them', () => {
    const saved = { medicalExpenses: '4000', disabilitySelf: true };
    expect(creditNumbers(readCredits(saved))).toMatchObject({ medicalExpenses: 4000, disabilitySelf: true, homeBuyers: false });
    expect(taxInputsFromDraft({ credits: saved }, 2025)).toMatchObject({ medicalExpenses: 4000, disabilitySelf: true });
  });
});
