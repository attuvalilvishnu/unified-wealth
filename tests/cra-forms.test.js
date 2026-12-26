// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { calculateCanadianTax } from '@/lib/tax/canadianTax';
import { buildT1 } from '@/lib/tax/t1Return';
import {
  amountText,
  buildCraForms,
  craFormUrl,
  fillCraPdf,
  schedule3FormFields,
  shortFieldName,
  t1FormFields,
} from '@/lib/tax/craForms';

const values = {
  employmentIncome: 85000,
  taxDeducted: 16000,
  medicalExpenses: 4000,
  capitalGains: 6000,
  capitalLosses: 1000,
  claimSpouse: true,
  spouseNetIncome: 12000,
};
const personal = {
  firstName: 'Sam',
  lastName: 'Sample',
  street: '1 Main St',
  city: 'Ottawa',
  provinceCode: 'ON',
  postalCode: 'K1A 0B1',
  sin: '046454286',
  birthDate: '1985-04-09',
  maritalStatus: 'Married',
  spouseFirstName: 'Alex',
  spouseSin: '046454286',
};
const result = calculateCanadianTax({ taxYear: 2025, province: 'ON', ...values });
const t1 = buildT1({ taxYear: 2025, province: 'ON', values, result, personal });
const fields = t1FormFields({ t1, taxYear: 2025, province: 'ON', values, result, personal });
const valueOf = (field) => fields.find((entry) => entry.field === field)?.value;

describe('CRA form amounts', () => {
  it('puts the point at the cents divider, and losses in brackets', () => {
    expect(amountText(52345.67)).toBe('52,345.   67');
    expect(amountText(5)).toBe('5.   00');
    expect(amountText(-1234.5)).toBe('(1,234.   50)');
  });

  it('takes each province’s T1 package from canada.ca', () => {
    expect(craFormUrl('t1', 2025, 'ON')).toBe(
      'https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/5006-r/5006-r-fill-25e.pdf'
    );
    expect(craFormUrl('t1', 2025, 'MB')).toContain('/5000-r/5000-r-fill-25e.pdf');
    expect(craFormUrl('t1', 2025, 'NL')).toContain('/5001-r/');
    expect(craFormUrl('s3', 2025, 'BC')).toContain('/5000-s3/5000-s3-fill-25e.pdf');
  });

  it('drops CRA’s page prefix from field names', () => {
    expect(shortFieldName('form1[0].Page3[0].Line1[0].Line_10100_Amount[0]')).toBe('Line1[0].Line_10100_Amount[0]');
  });
});

describe('the T1’s fields', () => {
  it('fills Step 1 from the details', () => {
    expect(valueOf('Identification[0].ID_LastName[0]')).toBe('Sample');
    expect(valueOf('Identification[0].PostalCode_Comb_BordersAll[0].PostalCode[0]')).toBe('K1A0B1');
    expect(valueOf('Identification[0].DateBirth_Comb_BordersAll[0].DateBirth_Comb[0]')).toBe('19850409');
    expect(valueOf('Identification[0].MaritalStatus_Checkbox[0].MaritalStatus[0]')).toBe(true);
    expect(valueOf('Residence_Info[0].Prov_DropDown-Residence[0]')).toBe('ON');
    expect(valueOf('Info_Spouse_CLP[0].Line23600[0].Amount[0]')).toBe('12,000.   00');
  });

  it('fills each line and the form’s subtotals', () => {
    expect(valueOf('Line1[0].Line_10100_Amount[0]')).toBe('85,000.   00');
    expect(valueOf('Line23[0].Amount[0]')).toBe(amountText(85000 + result.taxableCapitalGains));
    expect(valueOf('Step4[0].Line26000[0].Line_26000_Amount[0]')).toBe(amountText(result.taxableIncome));
  });

  it('works out Part A in the column for line 26000, matching the engine', () => {
    // 2025: line 26000 between 57,375 and 114,750 is column 2.
    expect(result.taxableIncome).toBeGreaterThan(57375);
    const over = result.taxableIncome - 57375;
    expect(valueOf('PartA[0].Column2[0].Line38Amount2[0]')).toBe(amountText(over));
    expect(valueOf('PartA[0].Column2[0].Line42Amount2[0]')).toBe(amountText(result.parts.federalTaxOnIncome));
    // Line 74 plus the printed 8,319.38 is line 76.
    expect(valueOf('PartA[0].Column2[0].Line40Amount2[0]')).toBe(amountText(result.parts.federalTaxOnIncome - 8319.38));
    expect(valueOf('PartC[0].Line124[0].Amount[0]')).toBe(amountText(result.parts.federalTaxOnIncome));
    expect(fields.some((entry) => entry.field.startsWith('PartA[0].Column1'))).toBe(false);
  });

  it('puts the medical expenses on line 33099 and what is over the threshold on 33200', () => {
    expect(valueOf('PartB[0].Line33099[0].Line_33099_Amount[0]')).toBe('4,000.   00');
    // 3% of net income is below the 2,834 threshold, so it is what comes off.
    const floor = Math.round(result.netIncome * 3) / 100;
    expect(floor).toBeLessThan(2834);
    expect(valueOf('PartB[0].Line115[0].Amount[0]')).toBe(amountText(floor));
    expect(valueOf('PartB[0].Line33200[0].Line_33200_Amount2[0]')).toBe(amountText(result.parts.medicalExpenses));
  });

  it('ends with the refund or balance owing, as the worksheet has it', () => {
    const refund = t1.steps.at(-1).lines.at(-1);
    const field = refund.line === '48400' ? 'Line48400' : 'Line48500';
    expect(valueOf(`Refund_or_Balance-owing[0].${field}[0].Line_${refund.line}_Amount[0]`)).toBe(amountText(refund.amount));
  });

  it('fills Schedule 3 from the net gain', () => {
    const s3 = schedule3FormFields({ result });
    expect(s3.find((entry) => entry.line === '19700').value).toBe('5,000.   00');
    expect(s3.find((entry) => entry.line === '19900').value).toBe('2,500.   00');
    expect(schedule3FormFields({ result: { netCapitalGain: 0 } })).toEqual([]);
  });
});

describe('making the forms', () => {
  it('refuses a year whose forms have not been checked', async () => {
    await expect(buildCraForms({ t1, taxYear: 2026, province: 'ON', values, result, personal })).rejects.toThrow(
      /2026/
    );
  });

  it('says when canada.ca does not have the form', async () => {
    const fetcher = async () => ({ ok: false, status: 404 });
    await expect(
      buildCraForms({ t1, taxYear: 2025, province: 'ON', values, result, personal }, fetcher)
    ).rejects.toThrow(/404/);
  });
});

// With the CRA PDFs downloaded to a folder (CRA_PDF_DIR=/path npx vitest run tests/cra-forms.test.js),
// checks every field above exists in each province's T1 and in Schedule 3.
const dir = process.env.CRA_PDF_DIR;
describe.skipIf(!dir)('CRA’s own PDFs (CRA_PDF_DIR)', () => {
  const files = dir ? fs.readdirSync(dir).filter((name) => /^50\d\d-(r|s3)-fill-25e\.pdf$/.test(name)) : [];
  it.each(files)('%s has every field', async (name) => {
    const bytes = fs.readFileSync(path.join(dir, name));
    const wanted = name.includes('-s3-') ? schedule3FormFields({ result }) : fields;
    const { missing, bytes: filled } = await fillCraPdf(bytes, wanted);
    expect(missing.map((entry) => entry.field)).toEqual([]);
    expect(filled.length).toBeGreaterThan(bytes.length);
  });
});
