import { FEDERAL, FEDERAL_CREDITS, CAPITAL_GAINS_INCLUSION } from './rates';
import { hasPartner, MARITAL_STATUSES } from './t1Personal';

/**
 * CRA's own fillable T1 and Schedule 3, filled in with the year's numbers. The PDFs come from
 * canada.ca (it allows cross-origin reads) and are filled in the browser with pdf.js, so the
 * numbers never leave it. CRA's PDFs are encrypted to allow filling only; pdf.js saves the filled
 * fields as an incremental update and keeps CRA's form as it is.
 *
 * Field names below are from the 2025 forms (5000-R and its provincial versions, 5000-S3). Each
 * year's forms must be checked when CRA publishes them; fields a year no longer has are reported
 * as `missing`, never silently dropped.
 */

const BASE = 'https://www.canada.ca/content/dam/cra-arc/formspubs/pbg';

// The T1 package for each province (2025): one for most provinces, its own for the others.
// https://www.canada.ca/en/revenue-agency/services/forms-publications/tax-packages-years/general-income-tax-benefit-package.html
const T1_PACKAGE = { NL: '5001', ON: '5006', AB: '5009', BC: '5010', YT: '5011', NT: '5012', NU: '5014' };

/** The years whose fillable forms have been checked against the field names here. */
export const CRA_FORM_YEARS = [2025];

/** The URL of a CRA fillable form: `t1` for the province's T1, `s3` for Schedule 3. */
export function craFormUrl(form, year, province) {
  const yy = String(year).slice(-2);
  const number = form === 's3' ? '5000-s3' : `${T1_PACKAGE[province] || '5000'}-r`;
  return `${BASE}/${number}/${number}-fill-${yy}e.pdf`;
}

const cents = (value) => Math.round((Number(value) || 0) * 100) / 100;
const positive = (value) => Math.max(0, cents(value));

/**
 * An amount the way it sits in CRA's boxes: dollars with commas, the point at the box's cents
 * divider, then the cents. CRA's boxes are one field with a line drawn before the cents, and
 * viewers drop trailing spaces, so the spaces before the cents push the dollars left of it.
 * A loss is in brackets, as CRA asks.
 */
export function amountText(value) {
  const amount = cents(value);
  const [dollars, change] = Math.abs(amount).toFixed(2).split('.');
  const text = `${Number(dollars).toLocaleString('en-CA')}.   ${change}`;
  return amount < 0 ? `(${text})` : text;
}

const text = (field, value, line) => ({ field, value, line, kind: 'text' });
/** Another name the same field has in some provinces' T1. */
const alt = (entry, ...names) => (entry ? { ...entry, alt: names } : null);
const money = (field, value, line) =>
  value === null || value === undefined || cents(value) === 0 ? null : text(field, amountText(value), line);

/** The year's amounts from the T1 worksheet by CRA line number (the first one with an amount). */
function linesOf(t1) {
  const out = {};
  for (const step of t1.steps) {
    if (step.id === 'schedule3') continue;
    for (const row of step.lines) {
      if (row.line && row.amount !== null && row.amount !== undefined && out[row.line] === undefined) out[row.line] = row.amount;
    }
  }
  return out;
}

const sum = (lines, numbers) => numbers.reduce((total, n) => total + (Number(lines[n]) || 0), 0);

/**
 * Part A: the column for line 26000, from the year's federal brackets. `tax` (line 76) is the
 * engine's, so it matches line 40400; line 74 is it less the printed line 75, which keeps the
 * column adding up when CRA's rounding of line 74 would be a cent off.
 */
function federalColumn(year, taxable, engineTax) {
  const brackets = FEDERAL[year].brackets;
  let floor = 0;
  let base = 0;
  for (let i = 0; i < brackets.length; i += 1) {
    const [limit, rate] = brackets[i];
    if (taxable <= limit || i === brackets.length - 1) {
      const over = cents(Math.max(0, taxable - floor));
      const tax = engineTax === undefined || engineTax === null ? cents(cents(over * rate) + cents(base)) : cents(engineTax);
      return { column: i + 1, floor, rate, over, onOver: cents(tax - cents(base)), base: cents(base), tax };
    }
    base += (limit - floor) * rate;
    floor = limit;
  }
  return null;
}

/**
 * Step 1, as fields of CRA's T1: identification, marital status, residence, and the spouse.
 * @param {object} personal what the member entered (see t1Personal)
 */
function step1Fields({ personal = {}, province, values = {} }) {
  const out = [
    personal.firstName && text('Identification[0].ID_FirstNameInitial[0]', personal.firstName),
    personal.lastName && text('Identification[0].ID_LastName[0]', personal.lastName),
    personal.street && text('Identification[0].ID_MailingAddress[0]', personal.street),
    personal.city && text('Identification[0].ID_City[0]', personal.city),
    personal.provinceCode && { field: 'Identification[0].Prov_DropDown[0]', value: personal.provinceCode, kind: 'choice' },
    personal.postalCode &&
      text('Identification[0].PostalCode_Comb_BordersAll[0].PostalCode[0]', personal.postalCode.replace(/\s/g, '')),
    personal.sin &&
      text('Identification[0].NumericField_Comb9_CaptionTop[0].NumericField_Comb9_CaptionTop_Field[0]', personal.sin),
    personal.birthDate && text('Identification[0].DateBirth_Comb_BordersAll[0].DateBirth_Comb[0]', personal.birthDate.replaceAll('-', '')),
    { field: 'Residence_Info[0].Prov_DropDown-Residence[0]', value: province, kind: 'choice' },
  ];
  const box = MARITAL_STATUSES.indexOf(personal.maritalStatus);
  if (box >= 0) out.push({ field: `Identification[0].MaritalStatus_Checkbox[0].MaritalStatus[${box}]`, value: true, kind: 'check' });
  if (hasPartner(personal.maritalStatus) || values.claimSpouse) {
    out.push(
      personal.spouseFirstName && text('Info_Spouse_CLP[0].Spouse_First_Name[0]', personal.spouseFirstName),
      personal.spouseSin &&
        text('Info_Spouse_CLP[0].NumericField_Comb9_CaptionTop[0].NumericField_Comb9_CaptionTop_Field[0]', personal.spouseSin),
      personal.spouseSelfEmployed && { field: 'Info_Spouse_CLP[0].Self-employment[0].Checkbox[0]', value: true, kind: 'check' },
      money('Info_Spouse_CLP[0].Line23600[0].Amount[0]', values.spouseNetIncome)
    );
  }
  return out.filter(Boolean);
}

// Lines that are only a CRA line number on the form: [line, field].
const LINE_FIELDS = [
  ['10100', 'Line1[0].Line_10100_Amount[0]'],
  ...[
    '10400', '11300', '11400', '11500', '11600', '11700', '11900', '12000', '12010', '12100', '12200', '12500', '12700',
    '12900', '12905', '12906', '13000', '13010', '14400', '14500', '14600', '15000',
  ].map((n) => [n, `Line${n}[0].Line_${n}_Amount[0]`]),
  ['12599', 'Line12600[0].Line12599[0].Line_12599_Amount[0]'],
  ['12600', 'Line12600[0].Line_12600_Amount[0]'],
  ['12799', 'Line12800[0].Line_12799[0].Line_12799_Amount[0]'],
  ['12800', 'Line12800[0].Line_12800_Amount[0]'],
  ...['13500', '13700', '13900', '14100', '14300'].flatMap((n) => [
    [String(Number(n) - 1), `Line${n}[0].Line${Number(n) - 1}[0].Line_${Number(n) - 1}_Amount[0]`],
    [n, `Line${n}[0].Line_${n}_Amount[0]`],
  ]),
  ...[
    '20600', '20700', '20800', '20805', '20810', '21000', '21200', '21300', '21400', '21500', '21900', '22100', '22200',
    '22215', '22400', '22900', '23100', '23200', '23500', '23600',
  ].map((n) => [n, `Line${n}[0].Line_${n}_Amount[0]`]),
  ['21699', 'Line45[0].Line21699[0].Line_21699_Amount[0]'],
  // CRA's field for line 21700 is named after line 21900.
  ['21700', 'Line45[0].Line_21900_Amount[0]'],
  ['21999', 'Line22000[0].Line21999[0].Line_21999_Amount[0]'],
  ['22000', 'Line22000[0].Line_22000_Amount[0]'],
  ['23400', 'Line23400[0].Line19Amount[0]'],
  ...['24400', '24900', '25000', '25100', '25200', '25300', '25400', '25500', '25600', '26000'].map((n) => [
    n,
    `Step4[0].Line${n}[0].Line_${n}_Amount[0]`,
  ]),
  ['25395', 'Step4[0].Line25395[0].Line_Amount[0]'],
  ...[
    '30000', '30100', '30300', '30400', '30425', '30450', '30500', '30800', '31000', '31200', '31217', '31220', '31240',
    '31260', '31270', '31285', '31300', '31400', '31600', '31800', '31900', '32300', '32400', '32600', '33099', '33199',
    '33500', '33800', '34900', '34990', '35000',
  ].map((n) => [n, `PartB[0].Line${n}[0].Line_${n}_Amount[0]`]),
  ...[
    '40424', '40400', '40425', '40427', '42900', '40500', '40600', '41000', '41200', '41400', '41700', '41500', '41800',
    '42000',
  ].map((n) => [n, `PartC[0].Line${n}[0].Line_${n}_Amount[0]`]),
  ...['42100', '42120', '42200', '42800', '43500'].map((n) => [n, `Step6[0].Line${n}[0].Line_${n}_Amount[0]`]),
  ...[
    '43700', '44000', '44800', '45000', '45200', '45300', '45400', '45600', '45700', '46900', '47555', '47556', '47600',
    '47900',
  ].map((n) => [n, `Step6-Cont[0].Line${n}[0].Line_${n}_Amount[0]`]),
  ['48400', 'Refund_or_Balance-owing[0].Line48400[0].Line_48400_Amount[0]'],
  ['48500', 'Refund_or_Balance-owing[0].Line48500[0].Line_48500_Amount[0]'],
];

// Lines that may be negative on the form: rental and business income, and line 23400.
const SIGNED = new Set(['12600', '13500', '13700', '13900', '14100', '14300', '23400']);

/**
 * Every field of CRA's T1 the year's numbers fill: Step 1, each CRA line, and the form's own
 * numbered lines in between (subtotals, Part A's column, the medical expense lines), worked out
 * the way the form says.
 * @returns {{ field: string, value: string|boolean, kind: 'text'|'check'|'choice', line?: string }[]}
 */
export function t1FormFields({ t1, taxYear, province, values = {}, result = {}, personal = {} }) {
  const lines = linesOf(t1);
  const v = values;
  const p = result.parts || {};

  // Medical expenses: line 33099 is the expenses; the form works out what is over the threshold.
  const medical = positive(lines['33099']);
  const allowedMedical = positive(p.medicalExpenses);

  const amounts = LINE_FIELDS.map(([line, field]) => {
    const value = lines[line];
    if (value === undefined || value === null) return null;
    return money(field, SIGNED.has(line) ? value : positive(value), line);
  });

  const L = (n) => Number(lines[n]) || 0;
  const line21 = sum(lines, [
    '10100', '10400', '11300', '11400', '11500', '11600', '11700', '11900', '12000', '12100', '12200', '12500', '12600',
    '12700', '12800', '12900', '12905', '12906', '13000', '13010',
  ]);
  const line27 = sum(lines, ['13500', '13700', '13900', '14100', '14300']);
  const line32 = sum(lines, ['14400', '14500', '14600']);
  const line53 = L('23300');
  const line68 = sum(lines, ['24400', '24900', '25000', '25100', '25200', '25300', '25395', '25400', '25500', '25600']);
  const partA = federalColumn(taxYear, L('26000'), p.federalTaxOnIncome);
  const line84 = sum(lines, ['30000', '30100', '30300', '30400', '30425', '30450', '30500']);
  const line96 = sum(lines, ['30800', '31000', '31200', '31217', '31220', '31240', '31260', '31270', '31285', '31300']);
  const line98 = line84 + line96 + L('31400');
  const line101 = line98 + L('31600') + L('31800');
  const line106 = line101 + L('31900') + L('32300') + L('32400') + L('32600');
  const threePct = cents(L('23600') * 0.03);
  const medicalFloor = Math.min(FEDERAL_CREDITS[taxYear]?.medicalThreshold ?? Infinity, threePct);
  const line125 = L('35000') + L('40425') + L('40427');
  const line138 = L('41000') + L('41200') + L('41400');
  const line167 = L('43500') - L('48200');

  const worked = [
    money('Line23[0].Amount[0]', line21),
    money('Line29[0].Amount1[0]', line27),
    money('Line29[0].Amount2[0]', line27),
    money('Line30[0].Amount[0]', line21 + line27),
    money('Line14700[0].Line_14700_Amount1[0]', line32, '14700'),
    money('Line14700[0].Line_14700_Amount2[0]', line32, '14700'),
    // Step 3
    money('Line36[0].Amount[0]', L('15000')),
    money('Line23300[0].Line_23300_Amount1[0]', line53, '23300'),
    money('Line23300[0].Line_23300_Amount2[0]', line53, '23300'),
    // Step 4
    money('Step4[0].Line59[0].Amount[0]', L('23600')),
    money('Step4[0].Line25700[0].Line_25700_Amount1[0]', line68, '25700'),
    money('Step4[0].Line25700[0].Line_25700_Amount2[0]', line68, '25700'),
    // Part A: lines 70, 72, 74 and 76 of the column for line 26000 (71, 73 and 75 are printed).
    ...(partA && L('26000') > 0
      ? [
          money(`PartA[0].Column${partA.column}[0].Line36Amount${partA.column}[0]`, L('26000')),
          text(`PartA[0].Column${partA.column}[0].Line38Amount${partA.column}[0]`, amountText(partA.over)),
          text(`PartA[0].Column${partA.column}[0].Line40Amount${partA.column}[0]`, amountText(partA.onOver)),
          money(`PartA[0].Column${partA.column}[0].Line42Amount${partA.column}[0]`, partA.tax),
        ]
      : []),
    // Part B
    money('PartB[0].Line89[0].Amount[0]', line84),
    money('PartB[0].Line90[0].Amount[0]', line84),
    money('PartB[0].Line102[0].Amount1[0]', line96),
    money('PartB[0].Line102[0].Amount2[0]', line96),
    money('PartB[0].Line104[0].Amount[0]', line98),
    money('PartB[0].Line107[0].Amount[0]', line101),
    money('PartB[0].Line112[0].Amount[0]', line106),
    ...(medical > 0
      ? [
          money('PartB[0].Line114[0].Amount1[0]', L('23600')),
          money('PartB[0].Line114[0].Amount2[0]', threePct),
          money('PartB[0].Line115[0].Amount[0]', medicalFloor),
          money('PartB[0].Line116[0].Amount[0]', allowedMedical),
          money('PartB[0].Line33200[0].Line_33200_Amount1[0]', allowedMedical, '33200'),
          money('PartB[0].Line33200[0].Line_33200_Amount2[0]', allowedMedical, '33200'),
        ]
      : []),
    // Part C
    money('PartC[0].Line124[0].Amount[0]', partA?.tax),
    money('PartC[0].Line127[0].Amount[0]', L('35000')),
    money('PartC[0].Line130[0].Amount1[0]', line125),
    money('PartC[0].Line130[0].Amount2[0]', line125),
    money('PartC[0].Line133[0].Amount[0]', L('42900')),
    money('PartC[0].Line135[0].Amount[0]', L('42900') - L('40500')),
    money('PartC[0].Line137[0].Amount[0]', L('42900') - L('40500')),
    money('PartC[0].Line40600[0].Line_40600_Amount[0]', positive(L('42900') - L('40500')), '40600'),
    money('PartC[0].Line41600[0].Line_41600_Amount1[0]', line138, '41600'),
    money('PartC[0].Line41600[0].Line_41600_Amount2[0]', line138, '41600'),
    money('PartC[0].Line41700[0].Line_41700_Amount[0]', positive(L('42900') - L('40500') - line138), '41700'),
    // Step 6
    money('Step6[0].Line148[0].Amount[0]', L('42000')),
    // Yukon's T1 has one line more in Step 6, so these two are numbered one or two higher there.
    alt(money('Step6-Cont[0].Line154[0].Amount[0]', L('43500')), 'Step6-Cont[0].Line155[0].Amount[0]'),
    money('Step6-Cont[0].Line48200[0].Line_48200_Amount1[0]', L('48200'), '48200'),
    money('Step6-Cont[0].Line48200[0].Line_48200_Amount2[0]', L('48200'), '48200'),
    alt(money('Step6-Cont[0].Line172[0].Amount[0]', line167), 'Step6-Cont[0].Line174[0].Amount[0]'),
  ];

  // A line worked out above replaces the same field from the worksheet.
  const out = new Map();
  for (const entry of [...step1Fields({ personal, province, values: v }), ...amounts, ...worked]) {
    if (entry) out.set(entry.field, entry);
  }
  return [...out.values()];
}

/**
 * Schedule 3 from the year's totals: the net gain or loss on what was sold (with T3 and T5
 * distributions) on line 13200, then Parts 4 and 5. Each sale on its own line is still to come.
 */
export function schedule3FormFields({ result = {} }) {
  const net = cents(result.netCapitalGain);
  if (net === 0) return [];
  const taxable = cents(net * CAPITAL_GAINS_INCLUSION);
  return [
    money('Line4[0].Line4[0].S3_Line13200Amount[0]', net, '13200'),
    money('Line11[0].Line10Amount[0]', net),
    money('Part4[0].Line12[0].Amount2[0]', net),
    money('Part4[0].Line14[0].Amount2[0]', net),
    money('Part4[0].Line17[0].Amount2[0]', net),
    money('Part4[0].Line19[0].Amount[0]', net, '19100'),
    money('Part4[0].Line21[0].Amount[0]', net, '19700'),
    money('Part5[0].Line22[0].Amount[0]', net),
    money('Part5[0].Line24[0].Amount2[0]', taxable),
    money('Part5[0].Line26[0].Amount[0]', taxable, '19900'),
  ].filter(Boolean);
}

/**
 * A field's name without CRA's `form1[0].PageN[0].` prefix, as the maps above have it. Ontario's
 * T1 calls Step 6's second page `Step6-Continued`, the others `Step6-Cont`.
 */
export const shortFieldName = (name) =>
  String(name)
    .replace(/^form1\[0\]\.(?:#pageSet\[0\]\.)?Page\d+\[0\]\./, '')
    .replace(/^Step6-Continued\[0\]\./, 'Step6-Cont[0].');

/**
 * Fills a CRA fillable PDF (its bytes) with `fields`; returns the filled PDF's bytes and the fields
 * the PDF does not have (`missing`). Read-only fields (CRA's printed figures) are left alone.
 */
export async function fillCraPdf(bytes, fields) {
  const { getDocumentProxy } = await import('unpdf');
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const byName = new Map();
  for (let number = 1; number <= doc.numPages; number += 1) {
    const page = await doc.getPage(number);
    for (const annotation of await page.getAnnotations()) {
      if (annotation.fieldName && !byName.has(shortFieldName(annotation.fieldName))) {
        byName.set(shortFieldName(annotation.fieldName), annotation);
      }
    }
  }
  const missing = [];
  for (const entry of fields) {
    const annotation = [entry.field, ...(entry.alt || [])].map((name) => byName.get(name)).find(Boolean);
    if (!annotation) {
      missing.push(entry);
      continue;
    }
    if (annotation.readOnly) continue;
    doc.annotationStorage.setValue(annotation.id, { value: entry.value });
  }
  const filled = await doc.saveDocument();
  await doc.loadingTask?.destroy?.();
  return { bytes: filled, missing };
}

/**
 * Downloads CRA's T1 (and Schedule 3 when there are capital gains or losses) for the year and
 * province, and fills them. Returns `[{ form, title, fileName, bytes, missing }]`.
 */
export async function buildCraForms({ t1, taxYear, province, values, result, personal }, fetcher = fetch) {
  if (!CRA_FORM_YEARS.includes(taxYear)) {
    throw new Error(`CRA's fillable forms for ${taxYear} aren't supported yet.`);
  }
  const forms = [
    { form: 't1', title: `T1 ${taxYear}`, fields: t1FormFields({ t1, taxYear, province, values, result, personal }) },
  ];
  const s3 = schedule3FormFields({ result });
  if (s3.length) forms.push({ form: 's3', title: `Schedule 3 ${taxYear}`, fields: s3 });
  const out = [];
  for (const item of forms) {
    const response = await fetcher(craFormUrl(item.form, taxYear, province));
    if (!response.ok) throw new Error(`canada.ca answered ${response.status} for the ${item.title} form.`);
    const { bytes, missing } = await fillCraPdf(await response.arrayBuffer(), item.fields);
    out.push({
      form: item.form,
      title: item.title,
      fileName: `${item.form === 't1' ? 'T1' : 'Schedule-3'}-${taxYear}-CRA.pdf`,
      bytes,
      missing,
    });
  }
  return out;
}
