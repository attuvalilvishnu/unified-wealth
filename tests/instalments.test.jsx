import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TaxCalculatorClient } from '@/components/tax/TaxCalculatorClient';
import { calculateCanadianTax } from '@/lib/tax/canadianTax';
import { instalmentPlan } from '@/lib/tax/instalments';
import { buildT1 } from '@/lib/tax/t1Return';

describe('net tax owing, as CRA’s instalment chart has it', () => {
  it('is the tax less what was deducted, without the CPP and EI overpayments', () => {
    const result = calculateCanadianTax({ taxYear: 2025, province: 'ON', employmentIncome: 90000, taxDeducted: 10000 });
    expect(result.netTaxOwing).toBeCloseTo(result.federalTax + result.provincialTax - 10000, 2);
    expect(result.instalmentTotal).toBeCloseTo(Math.max(0, result.netTaxOwing), 2);
  });

  it('adds CPP on self-employment only to the amount due', () => {
    const result = calculateCanadianTax({ taxYear: 2025, province: 'ON', selfEmploymentIncome: 80000 });
    expect(result.selfEmployedCppPayable).toBeGreaterThan(0);
    expect(result.instalmentTotal).toBeCloseTo(result.netTaxOwing + result.selfEmployedCppPayable, 2);
  });
});

describe('instalments paid (line 47600)', () => {
  it('are a credit on the return, and not taken off the net tax owing', () => {
    const base = { taxYear: 2025, province: 'ON', employmentIncome: 90000, taxDeducted: 10000 };
    const without = calculateCanadianTax(base);
    const paid = calculateCanadianTax({ ...base, instalmentsPaid: 2000 });
    expect(paid.refundOrOwing).toBeCloseTo(without.refundOrOwing + 2000, 2);
    expect(paid.netTaxOwing).toBeCloseTo(without.netTaxOwing, 2);
    const t1 = buildT1({ taxYear: 2025, province: 'ON', values: { ...base, instalmentsPaid: 2000 }, result: paid, personal: {} });
    const lines = t1.steps.flatMap((step) => step.lines);
    expect(lines.find((entry) => entry.line === '47600').amount).toBe(2000);
    const final = lines.at(-1);
    expect(Math.abs(final.amount)).toBeCloseTo(Math.abs(paid.refundOrOwing), 2);
  });
});

describe('instalmentPlan', () => {
  it('asks nothing at $3,000 or less', () => {
    expect(instalmentPlan({ year: 2025, province: 'ON', owingByYear: { 2025: 3000 } })).toMatchObject({ thisYear: false, nextYear: null });
  });

  it('over $3,000 this year: the next year’s prior-year option, in 4 parts', () => {
    const plan = instalmentPlan({ year: 2025, province: 'ON', owingByYear: { 2025: 5000, 2024: 1000, 2023: 0 }, amountDue: 6000 });
    expect(plan).toMatchObject({ thisYear: false, thisYearUnknown: false, nextYear: { year: 2026, payment: 1500, total: 6000 } });
    expect(plan.nextYear.dates).toEqual(['March 15', 'June 15', 'September 15', 'December 15']);
  });

  it('this year’s own instalments when one of the 2 years before was over too, or unknown without them', () => {
    expect(instalmentPlan({ year: 2025, province: 'ON', owingByYear: { 2025: 5000, 2023: 3500 } }).thisYear).toBe(true);
    expect(instalmentPlan({ year: 2025, province: 'ON', owingByYear: { 2025: 5000 } })).toMatchObject({ thisYear: false, thisYearUnknown: true });
  });

  it('uses $1,800 in Quebec', () => {
    expect(instalmentPlan({ year: 2025, province: 'QC', owingByYear: { 2025: 2000 } }).threshold).toBe(1800);
    expect(instalmentPlan({ year: 2025, province: 'QC', owingByYear: { 2025: 2000 } }).nextYear).not.toBeNull();
  });
});

describe('instalments on the Tax page', () => {
  beforeEach(() => window.localStorage.clear());
  const year = new Date().getFullYear();
  const open = (drafts) =>
    render(<TaxCalculatorClient accounts={[]} transactions={[]} contributionEntries={[]} initialSavedDrafts={drafts} />);

  it('says when the net tax owing is over $3,000, with last year’s return', () => {
    // Made-up numbers: income with no tax deducted, this year and last
    open({
      [String(year)]: { province: 'ON', employmentIncome: '60000', taxDeducted: '0', updatedAt: 2 },
      [String(year - 1)]: { province: 'ON', employmentIncome: '55000', taxDeducted: '0', updatedAt: 1 },
    });
    const note = screen.getByRole('note', { name: 'Instalments' });
    expect(note).toHaveTextContent(`tax for ${year} was due by instalments`);
    expect(note).toHaveTextContent(`CRA may ask for instalments for ${year + 1}`);
  });

  it('says nothing when the tax was deducted at source', () => {
    open({ [String(year)]: { province: 'ON', employmentIncome: '60000', taxDeducted: '12000', updatedAt: 2 } });
    expect(screen.queryByRole('note', { name: 'Instalments' })).toBeNull();
  });
});
