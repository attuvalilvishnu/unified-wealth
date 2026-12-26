import { describe, expect, it } from 'vitest';
import { calculateCanadianTax } from '@/lib/tax/canadianTax';
import { buildT1 } from '@/lib/tax/t1Return';
import { incomeSlipNumbers, readIncomeSlips } from '@/lib/tax/incomeSlips';

const tax = (input) => calculateCanadianTax({ taxYear: 2025, province: 'ON', employmentIncome: 80000, ...input });
const lineOf = (t1, number) => t1.steps.flatMap((step) => step.lines).find((row) => row.line === number);

describe('Home Buyers’ Plan and Lifelong Learning Plan repayments (Schedule 7)', () => {
  it('does not deduct the contributions marked as repayments', () => {
    const r = tax({ rrspContribution: 10000, hbpRepaymentDue: 2000, hbpRepaid: 2000 });
    expect(r.rrspDeduction).toBe(8000);
    expect(r.planRepayments).toBe(2000);
    expect(r.repaymentShortfall).toBe(0);
    expect(r.rrspIncome).toBe(0);
    expect(r.taxableIncome).toBe(tax({ rrspContribution: 8000 }).taxableIncome);
  });

  it('adds what falls short of the minimum to RRSP income (line 12900)', () => {
    const r = tax({ rrspContribution: 1000, hbpRepaymentDue: 2000, hbpRepaid: 1000, llpRepaymentDue: 500 });
    expect(r.repaymentShortfall).toBe(1500);
    expect(r.rrspIncome).toBe(1500);
    expect(r.rrspDeduction).toBe(0);
    expect(r.grossIncome).toBe(81500);
  });

  it('cannot mark more as repaid than was contributed', () => {
    const r = tax({ rrspContribution: 500, hbpRepaymentDue: 2000, hbpRepaid: 2000 });
    expect(r.planRepayments).toBe(500);
    expect(r.rrspDeduction).toBe(0);
  });

  it('shows the deduction and the shortfall on the T1, and keeps the amounts with the slips', () => {
    const slips = readIncomeSlips({ hbpRepaymentDue: '2000', hbpRepaid: '1500' });
    const values = { employmentIncome: 80000, rrspContribution: 6000, ...incomeSlipNumbers(slips) };
    const r = tax(values);
    const t1 = buildT1({ taxYear: 2025, province: 'ON', values, result: r });
    expect(lineOf(t1, '20800').amount).toBe(4500);
    expect(lineOf(t1, '20800').note).toMatch(/1500\.00 marked as Home Buyers/);
    expect(lineOf(t1, '12900').amount).toBe(500);
    expect(lineOf(t1, '12900').note).toMatch(/500\.00 of Home Buyers/);
  });
});
