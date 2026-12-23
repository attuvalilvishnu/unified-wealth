import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { calculateCanadianTax } from '@/lib/tax/canadianTax';
import { taxInputsFromDraft, taxResultFromDraft } from '@/lib/tax/draftInputs';
import { filingGroups } from '@/lib/tax/filingLines';
import { hasIncomeSlips, incomeSlipNumbers, readIncomeSlips } from '@/lib/tax/incomeSlips';
import { buildT1 } from '@/lib/tax/t1Return';
import { TaxCalculatorClient } from '@/components/tax/TaxCalculatorClient';
import { SAMPLE_ACCOUNTS, SAMPLE_FX_RATE, SAMPLE_TRANSACTIONS } from '@/lib/sample/portfolioSample';

// Made-up numbers; the thresholds are CRA's (rates.js, SOCIAL_BENEFITS_REPAYMENT).
const tax = (input) => calculateCanadianTax({ taxYear: 2025, province: 'AB', ...input });
const lineOf = (t1, number) => t1.steps.flatMap((step) => step.lines).find((row) => row.line === number);

describe('pensions, benefits and other slips', () => {
  it('puts each slip on its T1 line and adds the tax deducted on them', () => {
    const r = tax({
      oasPension: 8000,
      cppBenefits: 9000,
      pensionIncome: 20000,
      eiBenefits: 3000,
      rrspIncome: 4000,
      scholarships: 1000,
      t4aOtherIncome: 500,
      taxDeducted: 100,
      slipTaxDeducted: 2500,
    });
    expect(r.oasPension).toBe(8000);
    expect(r.cppBenefits).toBe(9000);
    expect(r.pensionIncome).toBe(20000);
    expect(r.eiBenefits).toBe(3000);
    expect(r.rrspIncome).toBe(4000);
    expect(r.otherIncome).toBe(500);
    expect(r.scholarships).toBe(1000);
    expect(r.grossIncome).toBe(45500);
    expect(r.taxDeducted).toBe(2600);
    expect(r.socialBenefitsRepayment).toBe(0);
    expect(r.netIncome).toBe(r.netIncomeBeforeAdjustments);
  });

  it('counts RRIF payments as pension income at 65 or older, else as other income', () => {
    expect(tax({ rrifIncome: 6000, age65: true })).toMatchObject({ pensionIncome: 6000, otherIncome: 0 });
    expect(tax({ rrifIncome: 6000 })).toMatchObject({ pensionIncome: 0, otherIncome: 6000 });
  });

  it('takes back 15% of net income over the OAS threshold, at most the OAS received', () => {
    // 118,800 before adjustments: 15% of 25,346 over 93,454
    const r = tax({ pensionIncome: 110800, oasPension: 8000 });
    expect(r.netIncomeBeforeAdjustments).toBe(118800);
    expect(r.oasRecovery).toBeCloseTo(3801.9, 2);
    expect(r.netIncome).toBeCloseTo(118800 - 3801.9, 2);
    expect(r.totalTax).toBeCloseTo(r.federalTax + r.provincialTax + 3801.9, 2);
    expect(tax({ pensionIncome: 300000, oasPension: 8000 }).oasRecovery).toBe(8000);
    expect(tax({ pensionIncome: 80000, oasPension: 8000 }).oasRecovery).toBe(0);
  });

  it('works out the EI repayment first, then the OAS recovery on what is left', () => {
    // 105,000: EI 30% of the lesser of 5,000 and 22,875 over 82,125; OAS 15% of (105,000 − 1,500 − 93,454)
    const r = tax({ pensionIncome: 92000, eiBenefits: 5000, eiRepayable: 5000, oasPension: 8000 });
    expect(r.eiRepayment).toBe(1500);
    expect(r.oasRecovery).toBeCloseTo(1506.9, 2);
    expect(r.socialBenefitsRepayment).toBeCloseTo(3006.9, 2);
    // Without box 15 (box 7 not at 30%), nothing of the EI is paid back
    expect(tax({ pensionIncome: 92000, eiBenefits: 5000 }).eiRepayment).toBe(0);
  });

  it('uses each year’s thresholds', () => {
    const at = (taxYear) => calculateCanadianTax({ taxYear, province: 'AB', pensionIncome: 92000, oasPension: 8000 });
    expect(at(2024).oasRecovery).toBeCloseTo(0.15 * (100000 - 90997), 2);
    expect(at(2026).oasRecovery).toBeCloseTo(0.15 * (100000 - 95323), 2);
    // 82,000 of net income: over 2024's 79,000, under 2025's 82,125 and 2026's 86,125
    const ei = (taxYear) =>
      calculateCanadianTax({ taxYear, province: 'AB', employmentIncome: 72000, eiBenefits: 10000, eiRepayable: 10000 });
    expect(ei(2024).eiRepayment).toBeCloseTo(0.3 * 3000, 2);
    expect(ei(2025).eiRepayment).toBe(0);
    expect(ei(2026).eiRepayment).toBe(0);
  });

  it('shows the slips and the repayment on the T1 worksheet, with the refund adding up', () => {
    const values = { pensionIncome: 92000, eiBenefits: 5000, eiRepayable: 5000, oasPension: 8000, slipTaxDeducted: 20000 };
    const result = tax(values);
    const t1 = buildT1({ taxYear: 2025, province: 'AB', values, result });
    expect(lineOf(t1, '11300').amount).toBe(8000);
    expect(lineOf(t1, '11500').amount).toBe(92000);
    expect(lineOf(t1, '11900').amount).toBe(5000);
    expect(lineOf(t1, '23400').amount).toBe(105000);
    expect(lineOf(t1, '23500').amount).toBeCloseTo(3006.9, 2);
    expect(lineOf(t1, '23500').note).toMatch(/EI benefits repayment 1500.00; OAS recovery tax 1506.90/);
    expect(lineOf(t1, '42200').amount).toBeCloseTo(3006.9, 2);
    expect(lineOf(t1, '43500').amount).toBeCloseTo(result.totalTax, 2);
    expect(lineOf(t1, '43700').note).toMatch(/20000.00 deducted on pension/);
    const refund = lineOf(t1, '48400') || lineOf(t1, '48500');
    expect(refund.amount).toBeCloseTo(Math.abs(result.refundOrOwing), 2);
  });

  it('lists the slips in the Lines window', () => {
    const values = { oasPension: 8000, rrifIncome: 6000, age65: false };
    const { groups } = filingGroups(values, tax(values));
    const slips = groups.find((group) => group.id === 'slips');
    expect(slips.rows.map((row) => row.label)).toEqual(['Old age security pension (line 11300)', 'RRIF payments (line 13000)']);
  });

  it('reads a saved year, and a year saved before the slips were asked for is unchanged', () => {
    expect(readIncomeSlips()).toMatchObject({ oasPension: '0', age65: false });
    expect(hasIncomeSlips(readIncomeSlips())).toBe(false);
    expect(incomeSlipNumbers({ cppBenefits: '1200.5', age65: true })).toMatchObject({ cppBenefits: 1200.5, age65: true });
    const draft = { province: 'ON', employmentIncome: '50000', incomeSlips: { cppBenefits: '6000' } };
    expect(taxInputsFromDraft(draft, 2025).cppBenefits).toBe(6000);
    expect(taxResultFromDraft(draft, 2025).grossIncome).toBe(56000);
    const old = { province: 'ON', employmentIncome: '50000' };
    expect(taxResultFromDraft(old, 2025)).toEqual(calculateCanadianTax({ taxYear: 2025, province: 'ON', employmentIncome: 50000 }));
  });

  it('asks for the slips on the Income tab and says when OAS is paid back', () => {
    const year = new Date().getFullYear();
    render(
      <TaxCalculatorClient
        accounts={SAMPLE_ACCOUNTS}
        transactions={SAMPLE_TRANSACTIONS}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={{
          [String(year)]: { province: 'AB', noT4: true, incomeSlips: { pensionIncome: '150000', age65: true }, updatedAt: 1 },
        }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    const slips = screen.getByRole('region', { name: 'Pensions, benefits and other slips' });
    expect(within(slips).getByDisplayValue('150,000')).toBeTruthy();
    expect(within(slips).getByRole('checkbox', { name: /65 or older/ })).toBeChecked();
    expect(within(slips).queryByRole('status')).toBeNull();
    const oas = within(slips).getByRole('group', { name: 'Government pensions' });
    fireEvent.change(within(oas).getAllByRole('textbox')[0], { target: { value: '8000' } });
    expect(within(slips).getByRole('status').textContent).toMatch(/\$8,000\.00 of OAS to pay back/);
  });
});
