import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { calculateCanadianTax } from '@/lib/tax/canadianTax';
import { businessNumbers, readBusiness, rentalIncomeOf, selfEmploymentOf } from '@/lib/tax/businessIncome';
import { taxInputsFromDraft } from '@/lib/tax/draftInputs';
import { buildT1 } from '@/lib/tax/t1Return';
import { TaxCalculatorClient } from '@/components/tax/TaxCalculatorClient';
import { SAMPLE_FX_RATE } from '@/lib/sample/portfolioSample';

const lineOf = (t1, number) => t1.steps.flatMap((step) => step.lines).find((row) => row.line === number);
const tax = (input) => calculateCanadianTax({ taxYear: 2025, province: 'ON', ...input });

describe('rental income (T776)', () => {
  it('is gross rents less the expenses, at your share, then CCA', () => {
    const r = rentalIncomeOf(
      readBusiness({ rentGross: '24000', rentInterest: '6000', rentPropertyTax: '3000', rentSharePct: '50', rentCca: '1000' })
    );
    expect(r.beforeCca).toBe(7500);
    expect(r.cca).toBe(1000);
    expect(r.net).toBe(6500);
  });

  it('counts all of it with the share left blank, and never lets CCA make a loss', () => {
    const r = rentalIncomeOf(readBusiness({ rentGross: '12000', rentRepairs: '11000', rentCca: '5000' }));
    expect(r.sharePct).toBe(100);
    expect(r.cca).toBe(1000);
    expect(r.net).toBe(0);
  });

  it('takes a rental loss off other income, and shows it on line 12600', () => {
    const numbers = businessNumbers(readBusiness({ rentGross: '10000', rentInterest: '14000' }));
    expect(numbers.rentalIncome).toBe(-4000);
    const r = tax({ employmentIncome: 60000, ...numbers });
    expect(r.grossIncome).toBe(56000);
    const t1 = buildT1({ taxYear: 2025, province: 'ON', values: { employmentIncome: 60000, ...numbers }, result: r });
    expect(lineOf(t1, '12599').amount).toBe(10000);
    expect(lineOf(t1, '12600').amount).toBe(-4000);
  });
});

describe('self-employment (T2125) and CPP on it (Schedule 8)', () => {
  it('leaves out the business use of home that would make a loss', () => {
    const se = selfEmploymentOf(readBusiness({ seGross: '10000', seExpenses: '9000', seHomeOffice: '3000' }));
    expect(se.homeOffice).toBe(1000);
    expect(se.homeOfficeCarried).toBe(2000);
    expect(se.net).toBe(0);
  });

  it('charges both shares of CPP with no employment: 9.9% base, 2% first additional', () => {
    // 2025: 50,000 − 3,500 = 46,500 of earnings, all under the maximum of 71,300
    const r = tax({ selfEmploymentGross: 50000, selfEmploymentIncome: 50000 });
    expect(r.selfEmployedCppPayable).toBeCloseTo(46500 * 0.119, 1);
    expect(r.selfEmployedCppCredit).toBeCloseTo((46500 * 0.099) / 2, 1);
    expect(r.selfEmployedCppDeduction).toBeCloseTo((46500 * 0.099) / 2 + 46500 * 0.02, 1);
    expect(r.totalTax).toBeCloseTo(r.federalTax + r.provincialTax + r.selfEmployedCppPayable, 1);
  });

  it('adds the second additional 8% over the maximum, and stops at the additional maximum', () => {
    const r = tax({ selfEmploymentGross: 120000, selfEmploymentIncome: 120000 });
    // 67,800 × 11.9% + 9,900 × 8% = 8,068.20 + 792
    expect(r.selfEmployedCppPayable).toBeCloseTo(8068.2 + 792, 1);
  });

  it('counts what was paid through employment first', () => {
    // Employment already at the maximum: only the second tier is left on the business income.
    // CPP 4,034.10 and CPP2 148 (4% of 75,000 − 71,300) through work; 85,000 in all owes CPP2 of
    // 4% of 81,200 − 71,300 = 396, so 248 is left, doubled.
    const r = tax({ employmentIncome: 75000, cppPaid: 4034.1 + 148, selfEmploymentGross: 10000, selfEmploymentIncome: 10000 });
    expect(r.selfEmployedCppPayable).toBeCloseTo(496, 1);
  });

  it('says Form T2203 replaces Form 428 when some of it was earned outside the province', () => {
    const numbers = businessNumbers(readBusiness({ seGross: '40000', seExpenses: '5000', otherJurisdictions: true }));
    expect(numbers.otherJurisdictions).toBe(true);
    const t1 = buildT1({ taxYear: 2025, province: 'ON', values: numbers, result: tax({ ...numbers }) });
    expect(lineOf(t1, '42800').note).toMatch(/Form T2203 replaces Form 428/);
    // Without self-employment income it means nothing
    expect(businessNumbers(readBusiness({ otherJurisdictions: true })).otherJurisdictions).toBe(false);
  });

  it('puts the lines for the kind of income on the T1', () => {
    const numbers = businessNumbers(readBusiness({ seKind: 'professional', seGross: '40000', seExpenses: '5000' }));
    const r = tax({ ...numbers });
    const t1 = buildT1({ taxYear: 2025, province: 'ON', values: numbers, result: r });
    expect(lineOf(t1, '13699').amount).toBe(40000);
    expect(lineOf(t1, '13700').amount).toBe(35000);
    expect(lineOf(t1, '13500')).toBeUndefined();
    expect(lineOf(t1, '22200').amount).toBeCloseTo(r.selfEmployedCppDeduction, 2);
    expect(lineOf(t1, '31000').amount).toBeCloseTo(r.selfEmployedCppCredit, 2);
    expect(lineOf(t1, '42100').amount).toBeCloseTo(r.selfEmployedCppPayable, 2);
  });

  it('works out a linked spouse’s saved rental and business income', () => {
    const inputs = taxInputsFromDraft({ business: { rentGross: '5000', seGross: '2000' } }, 2025);
    expect(inputs.rentalIncome).toBe(5000);
    expect(inputs.selfEmploymentIncome).toBe(2000);
  });
});

describe('rental and self-employment on the tax page', () => {
  it('takes the amounts in on the Income tab and shows the net rental income', () => {
    window.localStorage.clear();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
    const year = new Date().getFullYear();
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={{ [String(year)]: { province: 'ON', noT4: true, updatedAt: 1 } }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    const section = screen.getByRole('region', { name: 'Rental and self-employment income' });
    const rental = within(section).getByRole('group', { name: 'Rental income' });
    const [gross, interest] = within(rental).getAllByRole('textbox');
    fireEvent.change(gross, { target: { value: '20000' } });
    fireEvent.change(interest, { target: { value: '5000' } });
    expect(within(rental).getByRole('status')).toHaveTextContent('Net rental income (line 12600): $15,000.00');
    const business = within(section).getByRole('group', { name: 'Self-employment' });
    fireEvent.click(within(business).getByRole('button', { name: 'Commission' }));
    fireEvent.change(within(business).getAllByRole('textbox')[0], { target: { value: '30000' } });
    expect(within(business).getByRole('status')).toHaveTextContent('Net commission income (line 13900): $30,000.00');
    expect(within(business).getByRole('status')).toHaveTextContent(/CPP on it/);
    vi.unstubAllGlobals();
  });
});
