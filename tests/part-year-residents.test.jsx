import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TaxCalculatorClient } from '@/components/tax/TaxCalculatorClient';
import { calculateCanadianTax, residenceDays } from '@/lib/tax/canadianTax';
import { fillCraPdf, t1FormFields } from '@/lib/tax/craForms';
import { residenceNumbers, residenceProblem } from '@/lib/tax/residence';
import { buildT1 } from '@/lib/tax/t1Return';

describe('days resident', () => {
  it('counts the day of entry and the day of departure as resident', () => {
    expect(residenceDays(2025, '2025-04-01', '')).toMatchObject({ days: 275, daysInYear: 365, partYear: true });
    expect(residenceDays(2025, '', '2025-01-31')).toMatchObject({ days: 31, partYear: true });
    expect(residenceDays(2024, '2024-03-01', '2024-03-31')).toMatchObject({ days: 31, daysInYear: 366 });
    expect(residenceDays(2025, '', '')).toEqual({ days: 365, daysInYear: 365, share: 1, partYear: false });
    // A date of another year is not this year's
    expect(residenceDays(2025, '2024-06-01', '').partYear).toBe(false);
  });

  it('keeps only the dates in the year, and says when one is not', () => {
    expect(residenceNumbers({ enteredOn: '2025-04-01', leftOn: '2024-01-01' }, 2025)).toEqual({
      enteredCanadaOn: '2025-04-01',
      leftCanadaOn: '',
      nonResidentIncomeMostlyCanadian: false,
    });
    expect(residenceProblem({ enteredOn: '2024-04-01' }, 2025)).toMatch(/isn't in 2025/);
    expect(residenceProblem({ enteredOn: '2025-06-01', leftOn: '2025-02-01' }, 2025)).toMatch(/before/);
    expect(residenceProblem({ enteredOn: '2025-06-01' }, 2025)).toBeNull();
  });
});

describe('the credits of a newcomer', () => {
  // Made-up numbers: arrived on April 1, 2025, then $40,000 of employment income in Ontario
  const base = { taxYear: 2025, province: 'ON', employmentIncome: 40000, cppPaid: 2000, eiPaid: 600, age65: true };
  const full = calculateCanadianTax(base);
  const newcomer = calculateCanadianTax({ ...base, enteredCanadaOn: '2025-04-01' });
  const share = 275 / 365;

  it('claims the basic personal and age amounts for the days resident, federal and provincial', () => {
    expect(newcomer.residentShare).toBeCloseTo(share, 10);
    expect(newcomer.parts.basicPersonal).toBeCloseTo(full.parts.basicPersonal * share, 1);
    expect(newcomer.parts.ageAmount).toBeCloseTo(full.parts.ageAmount * share, 1);
    expect(newcomer.parts.provincialBasicPersonal).toBeCloseTo(full.parts.provincialBasicPersonal * share, 1);
    expect(newcomer.parts.provincialAgeAmount).toBeCloseTo(full.parts.provincialAgeAmount * share, 1);
    // CPP, EI and the Canada employment amount stay whole
    expect(newcomer.parts.cppCredit).toBe(full.parts.cppCredit);
    expect(newcomer.parts.employmentAmount).toBe(full.parts.employmentAmount);
    expect(newcomer.totalTax).toBeGreaterThan(full.totalTax);
  });

  it('claims them in full with 90% or more of the non-resident income Canadian', () => {
    const mostly = calculateCanadianTax({ ...base, enteredCanadaOn: '2025-04-01', nonResidentIncomeMostlyCanadian: true });
    expect(mostly.parts.basicPersonal).toBe(full.parts.basicPersonal);
    expect(mostly.federalTax).toBe(full.federalTax);
  });

  it('gets no Canada workers benefit, which is for residents throughout the year', () => {
    const low = { taxYear: 2025, province: 'ON', employmentIncome: 15000 };
    expect(calculateCanadianTax(low).canadaWorkersBenefit).toBeGreaterThan(0);
    expect(calculateCanadianTax({ ...low, leftCanadaOn: '2025-09-30' }).canadaWorkersBenefit).toBe(0);
  });

  it('puts the date of entry on page 1 of the T1', () => {
    const values = { ...base, enteredCanadaOn: '2025-04-01' };
    const t1 = buildT1({ taxYear: 2025, province: 'ON', values, result: newcomer, personal: {} });
    expect(t1.identification.find((item) => /date of entry/.test(item.label)).value).toBe('04/01');
    const fields = t1FormFields({ t1, taxYear: 2025, province: 'ON', values, result: newcomer, personal: {} });
    expect(fields.find((entry) => entry.field.includes('Date_Entry')).value).toBe('0401');
  });

  const dir = process.env.CRA_PDF_DIR;
  it.skipIf(!dir)('has the date fields in CRA’s T1 (CRA_PDF_DIR)', async () => {
    const values = { ...base, enteredCanadaOn: '2025-04-01', leftCanadaOn: '2025-12-20' };
    const result = calculateCanadianTax(values);
    const t1 = buildT1({ taxYear: 2025, province: 'ON', values, result, personal: {} });
    const fields = t1FormFields({ t1, taxYear: 2025, province: 'ON', values, result, personal: {} });
    const { missing } = await fillCraPdf(fs.readFileSync(path.join(dir, '5006-r-fill-25e.pdf')), fields);
    expect(missing.map((entry) => entry.field)).toEqual([]);
  });
});

describe('the dates on the Tax page', () => {
  beforeEach(() => window.localStorage.clear());
  const year = new Date().getFullYear();

  it('asks for them in Income, and says how many days count', () => {
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[]}
        initialSavedDrafts={{ [String(year)]: { province: 'ON', employmentIncome: '40000', updatedAt: 1 } }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.change(screen.getByLabelText('Date of entry into Canada'), { target: { value: `${year}-07-01` } });
    const days = residenceDays(year, `${year}-07-01`, '').days;
    expect(screen.getByText(new RegExp(`Resident ${days} of`))).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /90% or more of my net world income/ })).toBeInTheDocument();
  });
});
