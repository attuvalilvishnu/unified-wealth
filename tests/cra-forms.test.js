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
  form428FormFields,
  on428aFormFields,
  on428FormFields,
  schedule3FormFields,
  schedule3ListPdf,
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

  it('lists one sale on line 4 of Schedule 3, or the totals and "See attached list" for several', () => {
    const sale = { date: '2025-03-01', ticker: 'XEQT', quantity: 100, proceeds: 4000, acb: 3000, gain: 1000 };
    const one = schedule3FormFields({ result, values: { sales: [sale] } });
    const at = (fields, field) => fields.find((entry) => entry.field === `Line4[0].${field}`)?.value;
    expect(at(one, 'Table[0].S3_NameOfFund[0]')).toBe('XEQT');
    expect(at(one, 'Table[0].S3_Number[0]')).toBe('100');
    expect(at(one, 'Line13199[0].S3_Line13199Amount[0]')).toBe(amountText(4000));
    const loss = { date: '2025-06-01', ticker: 'VFV', quantity: 10, proceeds: 1000, acb: 1500, gain: -500 };
    const two = schedule3FormFields({ result, values: { sales: [sale, loss] } });
    expect(at(two, 'Table[0].S3_NameOfFund[0]')).toBe('See attached list (2 sales)');
    expect(at(two, 'Table[0].S3_Number[0]')).toBeUndefined();
    expect(at(two, 'Table[0].S3_ProceedsOfDisposition[0]')).toBe(amountText(5000));
    expect(at(two, 'Table[0].S3_CostBase[0]')).toBe(amountText(4500));
    expect(at(two, 'Table[0].S3_GainOrLoss[0]')).toBe(amountText(500));
    expect(schedule3FormFields({ result, values: { sales: [] } })).toEqual(schedule3FormFields({ result }));
  });

  it('makes the list of sales Schedule 3 refers to', async () => {
    const sales = [
      { date: '2025-03-01', ticker: 'XEQT', quantity: 100, proceeds: 4000, acb: 3000, gain: 1000 },
      { date: '2025-06-01', ticker: 'VFV', quantity: 10, proceeds: 1000, acb: 1500, gain: -500 },
    ];
    const bytes = await schedule3ListPdf({ sales, taxYear: 2025, personal });
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
  });
});

describe('Ontario’s Form ON428', () => {
  const onValues = { ...values, donations: 900, ontarioChildren: 1, hasSpouse: true };
  const onResult = calculateCanadianTax({ taxYear: 2025, province: 'ON', ...onValues });
  const onT1 = buildT1({ taxYear: 2025, province: 'ON', values: onValues, result: onResult, personal });
  const on = on428FormFields({ t1: onT1, taxYear: 2025, values: onValues, result: onResult });
  const at = (field) => on.find((entry) => entry.field === field)?.value;
  const num = (value) => Number(String(value).replace(/[^\d.]/g, '').replace(/\.\s+/, '.'));

  it('takes the form from canada.ca', () => {
    expect(craFormUrl('428', 2025, 'ON')).toBe('https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/5006-c/5006-c-fill-25e.pdf');
  });

  it('adds up to the engine’s credits and Ontario tax (line 42800)', () => {
    expect(num(at('Line44[0].Amount[0]'))).toBeCloseTo(onResult.parts.provincialCreditsBase, 2);
    expect(num(at('Line50[0].Amount[0]'))).toBeCloseTo(onResult.provincialCredits, 2);
    expect(num(at('Line90[0].Amount[0]'))).toBeCloseTo(onResult.provincialTax, 2);
    expect(at('Part_B[0].Line9[0].Amount[0]')).toBe(amountText(12747));
    // The column for line 26000, and the spouse amount with their income
    expect(num(at('Chart[0].Column2[0].Line8[0].Amount[0]'))).toBeCloseTo(onResult.parts.provincialTaxOnIncome, 2);
    expect(at('Part_B[0].Spouse-Amount[0].Line12[0].Amount[0]')).toBe(amountText(12000));
    // Donations: the first $200 at 5.05%, the rest at 11.16%
    expect(at('Donations[0].Line48[0].Amount2[0]')).toBe(amountText(78.12));
    // The health premium chart's line 1
    expect(at('ON_Health_Prenium-worksheet[0].ON_Health_Prenium_Sub[0].Line1[0].Amount[0]')).toBe(amountText(onResult.taxableIncome));
  });

  it('counts dependent children in the Ontario tax reduction, for the higher income spouse only', () => {
    // Not employment income, so that the LIFT credit doesn't take all the tax
    const low = { otherIncome: 26000 };
    const without = calculateCanadianTax({ taxYear: 2025, province: 'ON', ...low });
    const withKid = calculateCanadianTax({ taxYear: 2025, province: 'ON', ...low, ontarioChildren: 1 });
    expect(withKid.parts.provincialReductionAmount).toBe(294 + 544);
    expect(withKid.provincialTax).toBeLessThan(without.provincialTax);
    // The spouse earns more: they claim the children
    const lower = calculateCanadianTax({ taxYear: 2025, province: 'ON', ...low, ontarioChildren: 1, hasSpouse: true, spouseNetIncome: 60000 });
    expect(lower.parts.provincialReductionAmount).toBe(294);
    // The form shows the count and the doubled amount
    const t = buildT1({ taxYear: 2025, province: 'ON', values: low, result: withKid, personal });
    const f = on428FormFields({ t1: t, taxYear: 2025, values: low, result: withKid });
    expect(f.find((e) => e.field === 'Line75[0].Line_60969[0].Number-Child[0]')?.value).toBe('1');
    expect(f.find((e) => e.field === 'Line78[0].Amount2[0]')?.value).toBe(amountText(1676));
    expect(num(f.find((e) => e.field === 'Line90[0].Amount[0]')?.value ?? 0)).toBeCloseTo(withKid.provincialTax, 2);
  });
});

describe('Ontario’s LIFT credit (Schedule ON428-A)', () => {
  const num = (value) => Number(String(value ?? 0).replace(/[^\d.]/g, '').replace(/\.\s+/, '.'));
  const run = (v) => {
    const r = calculateCanadianTax({ taxYear: 2025, province: 'ON', ...v });
    const t = buildT1({ taxYear: 2025, province: 'ON', values: v, result: r, personal });
    return { r, t, v };
  };

  it('takes 5.05% of employment income up to $875, less 5% of income over $32,500', () => {
    expect(run({ employmentIncome: 40000 }).r.parts.provincialLift).toBeCloseTo(875 - 0.05 * 7500, 2);
    expect(run({ employmentIncome: 10000 }).r.parts.provincialLiftMax).toBeCloseTo(505, 2);
    expect(run({ employmentIncome: 60000 }).r.parts.provincialLift).toBe(0);
    // Never more than the tax: $30,000 leaves only the health premium
    const low = run({ employmentIncome: 30000 }).r;
    expect(low.parts.provincialLift).toBeLessThan(low.parts.provincialLiftMax);
    expect(low.provincialTax).toBeCloseTo(low.healthPremium, 2);
  });

  it('uses family net income over $65,000 with a spouse, when that cuts more', () => {
    const { r } = run({ employmentIncome: 30000, hasSpouse: true, spouseNetIncome: 50000 });
    expect(r.parts.provincialLiftOver).toBe(15000);
    expect(r.parts.provincialLift).toBeCloseTo(875 - 750, 2);
  });

  it('goes on ON428 line 85 and fills Part A or Part B of the schedule', () => {
    const single = run({ employmentIncome: 40000 });
    const on = on428FormFields({ t1: single.t, taxYear: 2025, values: single.v, result: single.r });
    expect(num(on.find((e) => e.field === 'Line85[0].Amount[0]')?.value)).toBeCloseTo(500, 2);
    expect(num(on.find((e) => e.field === 'Line90[0].Amount[0]')?.value)).toBeCloseTo(single.r.provincialTax, 2);
    const a = on428aFormFields({ t1: single.t, taxYear: 2025, values: single.v, result: single.r });
    const at = (f) => num(a.find((e) => e.field === f)?.value);
    expect(at('Adjusted_net_income[0].Line5[0].Amount[0]')).toBe(875);
    expect(at('PartA[0].Line17[0].Amount[0]')).toBe(7500);
    expect(at('PartA[0].Line20[0].Amount[0]')).toBe(500);

    const pair = run({ employmentIncome: 30000, hasSpouse: true, spouseNetIncome: 50000 });
    const b = on428aFormFields({ t1: pair.t, taxYear: 2025, values: pair.v, result: pair.r });
    const bt = (f) => num(b.find((e) => e.field === f)?.value);
    expect(bt('PartB[0].Line35[0].Amount[0]')).toBe(80000);
    expect(bt('PartB[0].Line38[0].Amount[0]')).toBe(15000);
    expect(bt('PartB[0].Line41[0].Amount[0]')).toBe(125);
    expect(b.some((e) => e.field.startsWith('PartA'))).toBe(false);
  });

  it('takes the schedule from canada.ca', () => {
    expect(craFormUrl('428a', 2025, 'ON')).toBe('https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/5006-a/5006-a-fill-25e.pdf');
  });
});

describe('the other provinces’ Form 428', () => {
  // Each form's line for the non-refundable tax credits and for the tax that goes on line 42800
  const LINES = {
    NL: [62, 105],
    PE: [54, 97],
    NS: [52, 99],
    NB: [53, 97],
    MB: [57, 82],
    SK: [57, 82],
    AB: [58, 75],
    BC: [60, 91],
    YT: [49, 79],
    NT: [51, 66],
    NU: [52, 66],
  };
  const scenarios = [
    { employmentIncome: 85000, cppPaid: 4034, eiPaid: 1077, taxDeducted: 16000 },
    { employmentIncome: 42000, cppPaid: 2200, eiPaid: 690, donations: 900, medicalExpenses: 3000, claimSpouse: true, spouseNetIncome: 3000 },
    { employmentIncome: 160000, cppPaid: 4034, eiPaid: 1077, eligibleDividends: 5000, studentLoanInterest: 400, disabilitySelf: true },
    { employmentIncome: 30000, cppPaid: 1500, eiPaid: 490, pensionIncome: 8000, age65: true },
    { employmentIncome: 55000, cppPaid: 3000, eiPaid: 900, claimDependant: true, dependantNetIncome: 1500, tuition: 2000 },
    // Low incomes: the low-income reductions of NL, PE, NS and NB, and NS's age tax credit
    { employmentIncome: 26000, cppPaid: 1300, eiPaid: 420, claimSpouse: true, hasSpouse: true, spouseNetIncome: 4000, ontarioChildren: 2 },
    { employmentIncome: 24000, cppPaid: 1200, eiPaid: 390, claimDependant: true, dependantNetIncome: 0, ontarioChildren: 2 },
    { otherIncome: 23000, age65: true },
  ];
  const cases = Object.entries(LINES).flatMap(([province, [creditLine, taxLine]]) =>
    scenarios.map((scenario, index) => [province, index, creditLine, taxLine, scenario]),
  );

  it.each(cases)('%s, case %i: adds up to the engine’s credits and tax', (province, _index, creditLine, taxLine, scenario) => {
    const r = calculateCanadianTax({ taxYear: 2025, province, ...scenario });
    const t = buildT1({ taxYear: 2025, province, values: scenario, result: r, personal });
    const { lines, fields: filled } = form428FormFields({ t1: t, taxYear: 2025, province, values: scenario, result: r });
    expect(lines[creditLine]).toBeCloseTo(r.provincialCredits, 1);
    expect(lines[taxLine]).toBeCloseTo(r.provincialTax, 1);
    expect(lines[1]).toBeCloseTo(r.taxableIncome, 2);
    expect(filled.length).toBeGreaterThan(10);
  });

  it('fills the low-income tax reduction of NL, PE, NS and NB, as the engine has it', () => {
    const v = { employmentIncome: 26000, cppPaid: 1300, eiPaid: 420, claimSpouse: true, hasSpouse: true, spouseNetIncome: 4000, ontarioChildren: 2 };
    const reductionLine = { NL: 104, PE: 87, NS: 84, NB: 86 };
    for (const [province, line] of Object.entries(reductionLine)) {
      const r = calculateCanadianTax({ taxYear: 2025, province, ...v });
      const t = buildT1({ taxYear: 2025, province, values: v, result: r, personal });
      const { lines } = form428FormFields({ t1: t, taxYear: 2025, province, values: v, result: r });
      // PE's credits already take all its tax here: nothing left to reduce
      if (r.parts.provincialAfterCredits > 0) expect(r.parts.provincialReduction).toBeGreaterThan(0);
      expect(lines[line]).toBeGreaterThan(0);
      expect(lines[line]).toBeGreaterThanOrEqual(r.parts.provincialReduction - 0.01);
    }
    // New Brunswick: $802 each for the member and the spouse, less 3% of family income over $21,920
    const nb = calculateCanadianTax({ taxYear: 2025, province: 'NB', ...v });
    expect(nb.parts.provincialReductionClaims).toBe(1604);
    // Nova Scotia: $300 + $300, and $165 for each of the two children
    expect(calculateCanadianTax({ taxYear: 2025, province: 'NS', ...v }).parts.provincialReductionClaims).toBe(930);
    // With a spouse who earns more, they claim it
    expect(calculateCanadianTax({ taxYear: 2025, province: 'NB', ...v, spouseNetIncome: 60000 }).parts.provincialReduction).toBe(0);
    // Nova Scotia's age tax credit: $1,000 at 65 with taxable income under $24,000
    expect(calculateCanadianTax({ taxYear: 2025, province: 'NS', otherIncome: 23000, age65: true }).parts.provincialAgeCredit).toBeGreaterThan(0);
  });

  it('takes each form from canada.ca', () => {
    expect(craFormUrl('428', 2025, 'BC')).toBe('https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/5010-c/5010-c-fill-25e.pdf');
    expect(craFormUrl('428', 2025, 'NU')).toBe('https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/5014-c/5014-c-fill-25e.pdf');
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
const FORM_NUMBERS = { NL: '5001', PE: '5002', NS: '5003', NB: '5004', ON: '5006', MB: '5007', SK: '5008', AB: '5009', BC: '5010', YT: '5011', NT: '5012', NU: '5014' };
describe.skipIf(!dir)('CRA’s own PDFs (CRA_PDF_DIR)', () => {
  const files = dir ? fs.readdirSync(dir).filter((name) => /^50\d\d-(r|s3|c|a)-fill-25e\.pdf$/.test(name)) : [];
  it.each(files)('%s has every field', async (name) => {
    const bytes = fs.readFileSync(path.join(dir, name));
    const onValues = { ...values, donations: 900, ontarioChildren: 1 };
    const onResult = calculateCanadianTax({ taxYear: 2025, province: 'ON', ...onValues });
    const province = Object.entries(FORM_NUMBERS).find(([, number]) => name.startsWith(number))?.[0];
    const other = (() => {
      if (!name.includes('-c-') || province === 'ON') return null;
      const low = ['NL', 'PE', 'NS', 'NB'].includes(province);
      const v = low
        ? { employmentIncome: 26000, cppPaid: 1300, eiPaid: 420, donations: 900, claimSpouse: true, hasSpouse: true, spouseNetIncome: 4000, ontarioChildren: 2 }
        : { ...values, donations: 900, eiPaid: 900, cppPaid: 3000 };
      const r = calculateCanadianTax({ taxYear: 2025, province, ...v });
      return form428FormFields({ t1: buildT1({ taxYear: 2025, province, values: v, result: r, personal }), taxYear: 2025, province, values: v, result: r }).fields;
    })();
    const lift = (() => {
      if (!name.includes('-a-')) return null;
      const v = { employmentIncome: 30000, hasSpouse: true, spouseNetIncome: 50000 };
      const r = calculateCanadianTax({ taxYear: 2025, province: 'ON', ...v });
      const t = buildT1({ taxYear: 2025, province: 'ON', values: v, result: r, personal });
      const single = { employmentIncome: 40000 };
      const rs = calculateCanadianTax({ taxYear: 2025, province: 'ON', ...single });
      const ts = buildT1({ taxYear: 2025, province: 'ON', values: single, result: rs, personal });
      return [
        ...on428aFormFields({ t1: t, taxYear: 2025, values: v, result: r }),
        ...on428aFormFields({ t1: ts, taxYear: 2025, values: single, result: rs }).filter((e) => e.field.startsWith('PartA')),
      ];
    })();
    if (lift) {
      const { missing } = await fillCraPdf(bytes, lift);
      expect(missing.map((entry) => entry.field)).toEqual([]);
      return;
    }
    const wanted = name.includes('-s3-')
      ? schedule3FormFields({ result, values: { sales: [{ date: '2025-03-01', ticker: 'XEQT', quantity: 100, proceeds: 9000, acb: 4000, gain: 5000 }] } })
      : other
        ? other
        : name.includes('-c-')
          ? on428FormFields({ t1: buildT1({ taxYear: 2025, province: 'ON', values: onValues, result: onResult, personal }), taxYear: 2025, values: onValues, result: onResult })
          : fields;
    const { missing, bytes: filled } = await fillCraPdf(bytes, wanted);
    expect(missing.map((entry) => entry.field)).toEqual([]);
    expect(filled.length).toBeGreaterThan(bytes.length);
  });
});
