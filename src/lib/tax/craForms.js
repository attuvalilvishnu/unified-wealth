import { FEDERAL, FEDERAL_CREDITS, CAPITAL_GAINS_INCLUSION, PROVINCIAL } from './rates';
import { FORM_428_RECIPES } from './form428Recipes';
import { hasPartner, MARITAL_STATUSES } from './t1Personal';

/**
 * CRA's own fillable T1 and Schedule 3, filled in with the year's numbers. The PDFs come from
 * canada.ca (it allows cross-origin reads) and are filled in the browser with pdf.js, so the
 * numbers never leave it. CRA's PDFs are encrypted to allow filling only; pdf.js saves the filled
 * fields as an incremental update and keeps CRA's form as it is.
 *
 * Field names below are from the 2025 forms (5000-R and its provincial versions, 5000-S3, and
 * each province's Form 428, 5001-C to 5014-C). Each
 * year's forms must be checked when CRA publishes them; fields a year no longer has are reported
 * as `missing`, never silently dropped.
 */

const BASE = 'https://www.canada.ca/content/dam/cra-arc/formspubs/pbg';

// The T1 package for each province (2025): one for most provinces, its own for the others.
// https://www.canada.ca/en/revenue-agency/services/forms-publications/tax-packages-years/general-income-tax-benefit-package.html
const T1_PACKAGE = { NL: '5001', ON: '5006', AB: '5009', BC: '5010', YT: '5011', NT: '5012', NU: '5014' };

/** The years whose fillable forms have been checked against the field names here. */
export const CRA_FORM_YEARS = [2025];

// Each province's Form 428 (2025): Ontario's is mapped by hand, the others by recipes
// (form428Recipes.js). Quebec files its own return with Revenu Québec.
const FORM_428 = {
  NL: '5001-c',
  PE: '5002-c',
  NS: '5003-c',
  NB: '5004-c',
  ON: '5006-c',
  MB: '5007-c',
  SK: '5008-c',
  AB: '5009-c',
  BC: '5010-c',
  YT: '5011-c',
  NT: '5012-c',
  NU: '5014-c',
};

/** Whether the province's Form 428 can be filled. */
export const hasForm428 = (province) => Boolean(FORM_428[province]);

/**
 * The URL of a CRA fillable form: `t1` for the province's T1, `s3` for Schedule 3, `428` for its
 * Form 428, `428a` for Ontario's Schedule ON428-A (LIFT credit).
 */
export function craFormUrl(form, year, province) {
  const yy = String(year).slice(-2);
  const number =
    form === 's3'
      ? '5000-s3'
      : form === '428'
        ? FORM_428[province]
        : form === '428a'
          ? '5006-a'
          : `${T1_PACKAGE[province] || '5000'}-r`;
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
  return bracketColumn(FEDERAL[year].brackets, taxable, engineTax);
}

/** The column of a tax-on-income chart for `taxable`, from the brackets (see federalColumn). */
function bracketColumn(brackets, taxable, engineTax) {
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
    values.enteredCanadaOn &&
      text('Residence_Info[0].Date_Entry[0].DateMMDD_Comb_BordersAll_Std[0].DateMMDD_Comb[0]', values.enteredCanadaOn.slice(5).replace('-', '')),
    values.leftCanadaOn &&
      text('Residence_Info[0].Date_Departure[0].DateMMDD_Comb_BordersAll_Std[0].DateMMDD_Comb[0]', values.leftCanadaOn.slice(5).replace('-', '')),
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
export function schedule3FormFields({ result = {}, values = {} }) {
  const net = cents(result.netCapitalGain);
  if (net === 0) return [];
  const taxable = cents(net * CAPITAL_GAINS_INCLUSION);
  return [
    ...schedule3SaleFields(values.sales),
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
 * Line 4's row (publicly traded shares and fund units, line 13199 for the proceeds): the sale
 * itself when there is one, else the totals with "See attached list", as CRA asks when there is
 * more than the form has room for (the list: schedule3ListPdf).
 */
function schedule3SaleFields(sales = []) {
  if (!Array.isArray(sales) || sales.length === 0) return [];
  const row = 'Line4[0].Table[0]';
  const total = (key) => cents(sales.reduce((sum, sale) => sum + (Number(sale[key]) || 0), 0));
  const one = sales.length === 1 ? sales[0] : null;
  return [
    one && one.quantity ? text(`${row}.S3_Number[0]`, String(one.quantity)) : null,
    text(`${row}.S3_NameOfFund[0]`, one ? one.ticker : `See attached list (${sales.length} sales)`),
    money(`${row}.S3_ProceedsOfDisposition[0]`, total('proceeds')),
    money(`${row}.S3_CostBase[0]`, total('acb')),
    money(`${row}.S3_GainOrLoss[0]`, total('gain')),
    money('Line4[0].Line13199[0].S3_Line13199Amount[0]', total('proceeds'), '13199'),
  ].filter(Boolean);
}

/**
 * The list of sales Schedule 3 refers to ("See attached list"), as a PDF made in the browser:
 * each sale's date, security, quantity, proceeds, adjusted cost base and gain or loss, with totals.
 */
export async function schedule3ListPdf({ sales = [], taxYear, personal = {} }) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'letter' });
  const margin = 40;
  const plain = (value) => cents(value).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const amount = (value) => (Number(value) < 0 ? `(${plain(-value)})` : plain(value));
  const total = (key) => sales.reduce((sum, sale) => sum + (Number(sale[key]) || 0), 0);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(`Schedule 3, line 13199: list of dispositions, ${taxYear}`, margin, margin + 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const who = [personal.firstName, personal.lastName].filter(Boolean).join(' ');
  doc.text(
    `${who ? `${who}. ` : ''}Publicly traded shares and fund units, in Canadian dollars. Amounts in brackets are losses.`,
    margin,
    margin + 20
  );
  autoTable(doc, {
    startY: margin + 32,
    margin: { left: margin, right: margin },
    head: [['Date', 'Security', 'Quantity', 'Proceeds', 'Adjusted cost base', 'Gain (loss)']],
    body: sales.map((sale) => [sale.date, sale.ticker, String(sale.quantity), amount(sale.proceeds), amount(sale.acb), amount(sale.gain)]),
    foot: [['', 'Total', '', amount(total('proceeds')), amount(total('acb')), amount(total('gain'))]],
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 4, textColor: 30, lineColor: 210, lineWidth: 0.5 },
    headStyles: { fillColor: [235, 238, 241], textColor: 20, fontStyle: 'bold' },
    footStyles: { fillColor: [235, 238, 241], textColor: 20, fontStyle: 'bold' },
    didParseCell: (data) => {
      if (data.column.index >= 2) data.cell.styles.halign = 'right';
    },
  });
  return new Uint8Array(doc.output('arraybuffer'));
}

/**
 * Ontario's Form ON428 (2025) from the year's return: Part A's column for line 26000, Part B's
 * credits and Part C's tax, line by line as the form works it out, so that line 90 is the
 * engine's Ontario tax (line 42800). Amounts the engine doesn't have (caregiver, adoption, tax on
 * split income, minimum tax carryover, the LIFT credit) are left blank.
 */
export function on428FormFields({ t1, taxYear, values = {}, result = {} }) {
  const lines = linesOf(t1);
  const p = result.parts || {};
  const prov = PROVINCIAL[taxYear].ON;
  const L = (n) => cents(lines[n]);
  const pos = (value) => positive(value);
  const out = [];
  const put = (field, value, line) => {
    const entry = money(field, value, line);
    if (entry) out.push(entry);
  };

  // Part A
  const taxable = positive(result.taxableIncome);
  put('Line1[0].Amount[0]', taxable);
  const col = bracketColumn(prov.brackets, taxable, p.provincialTaxOnIncome);
  if (col) {
    const c = `Chart[0].Column${col.column}[0]`;
    put(`${c}.Line2[0].Amount[0]`, taxable);
    put(`${c}.Line4[0].Amount[0]`, col.over);
    put(`${c}.Line6[0].Amount[0]`, col.onOver);
    put(`${c}.Line8[0].Amount[0]`, col.tax);
  }

  // Part B
  const bpa = pos(p.provincialBasicPersonal);
  const age = pos(p.provincialAgeAmount);
  const spouse = values.claimSpouse ? pos(p.provincialSpouseAmount) : 0;
  const dependant = pos(p.provincialDependantAmount);
  put('Part_B[0].Line9[0].Amount[0]', bpa, '58040');
  put('Part_B[0].Line10[0].Amount[0]', age, '58080');
  if (values.claimSpouse) {
    put('Part_B[0].Spouse-Amount[0].Line12[0].Amount[0]', values.spouseNetIncome);
    put('Part_B[0].Spouse-Amount[0].Line13[0].Amount1[0]', spouse);
    put('Part_B[0].Spouse-Amount[0].Line13[0].Amount2[0]', spouse, '58120');
  }
  if (dependant > 0) {
    put('Part_B[0].Eligible-Dependant[0].Line15[0].Amount[0]', values.dependantNetIncome);
    put('Part_B[0].Eligible-Dependant[0].Line16[0].Amount1[0]', dependant);
    put('Part_B[0].Eligible-Dependant[0].Line16[0].Amount2[0]', dependant, '58160');
  }
  const line18 = cents(bpa + age + spouse + dependant);
  put('Part_B[0].Line18[0].Amount[0]', line18);
  const payroll = [L('30800'), L('31000'), L('31200'), L('31217')].map(pos);
  put('Part_B[0].CPP-QPP[0].Line19[0].Amount[0]', payroll[0], '58240');
  put('Part_B[0].CPP-QPP[0].Line20[0].Amount[0]', payroll[1], '58280');
  put('Part_B[0].Employment-Insurance[0].Line21[0].Amount[0]', payroll[2], '58300');
  put('Part_B[0].Employment-Insurance[0].Line22[0].Amount[0]', payroll[3], '58305');
  const line24 = cents(payroll.reduce((a, b) => a + b, 0));
  put('Part_B[0].Line24[0].Amount1[0]', line24);
  put('Part_B[0].Line24[0].Amount2[0]', line24);
  const line25 = cents(line18 + line24);
  put('Part_B[0].Line25[0].Amount[0]', line25);
  put('Line26[0].Amount[0]', line25);
  const pension = pos(p.provincialPensionAmount);
  put('Line27[0].Amount[0]', pension, '58360');
  const line28 = cents(line25 + pension);
  put('Line28[0].Amount[0]', line28);
  const disabilitySelf = pos(p.provincialDisabilitySelf);
  const disabilityTransfer = pos(p.provincialDisabilityTransfer);
  put('Line29[0].Amount[0]', disabilitySelf, '58440');
  put('Line30[0].Amount[0]', disabilityTransfer, '58480');
  const line31 = cents(line28 + disabilitySelf + disabilityTransfer);
  put('Line31[0].Amount[0]', line31);
  const loan = pos(p.studentLoanInterest);
  put('Line32[0].Amount[0]', loan, '58520');
  const line35 = cents(line31 + loan);
  put('Line35[0].Amount[0]', line35);
  // Medical expenses: what is over 3% of net income, or the year's threshold if less
  const medical = pos(lines['33099']);
  let line43 = 0;
  if (medical > 0) {
    const net = pos(lines['23600']);
    const threePct = cents(net * 0.03);
    const less = cents(Math.min(threePct, pos(p.provincialMedicalThreshold)));
    line43 = positive(medical - less);
    put('Medical-Expenses[0].Line36[0].Amount[0]', medical, '58689');
    put('Medical-Expenses[0].Line37[0].Amount[0]', net);
    put('Medical-Expenses[0].Line39[0].Amount[0]', threePct);
    put('Medical-Expenses[0].Line40[0].Amount[0]', less);
    put('Medical-Expenses[0].Line41[0].Amount[0]', line43);
    put('Line43[0].Amount1[0]', line43);
    put('Line43[0].Amount2[0]', line43, '58769');
  }
  // Line 44 is the engine's credits base, so line 46 matches it
  const line44 = cents(p.provincialCreditsBase ?? line35 + line43);
  put('Line44[0].Amount[0]', line44, '58800');
  const rate = Number(p.provincialCreditRate) || prov.brackets[0][1];
  const line46 = cents(line44 * rate);
  put('Line46[0].Amount[0]', line46, '58840');
  // Donations: the first $200 (Schedule 9, line 13) and the rest (line 14)
  const donations = pos(values.donations);
  let line49 = 0;
  if (donations > 0) {
    const first = Math.min(donations, 200);
    const rest = cents(donations - first);
    const onFirst = cents(first * rate);
    const onRest = cents(rest * (prov.donationHigh ?? prov.brackets[prov.brackets.length - 1][1]));
    line49 = cents(onFirst + onRest);
    put('Donations[0].Line47[0].Amount1[0]', first);
    put('Donations[0].Line47[0].Amount2[0]', onFirst);
    put('Donations[0].Line48[0].Amount1[0]', rest);
    put('Donations[0].Line48[0].Amount2[0]', onRest);
    put('Donations[0].Line49[0].Amount1[0]', line49);
    put('Donations[0].Line49[0].Amount2[0]', line49, '58969');
  }
  const line50 = cents(line46 + line49);
  put('Line50[0].Amount[0]', line50, '61500');

  // Part C
  const line51 = cents(col ? col.tax : p.provincialTaxOnIncome);
  put('Line51[0].Amount[0]', line51);
  put('Line52[0].Amount[0]', line50);
  const line53 = positive(line51 - line50);
  put('Line53[0].Amount[0]', line53);
  put('Line55[0].Amount[0]', line53);
  put('Line61[0].Amount[0]', line53);
  put('Line62[0].Amount[0]', line53);
  // Ontario surtax
  put('ON-Surtax[0].Line63[0].Amount[0]', line53);
  put('ON-Surtax[0].Line65[0].Amount[0]', line53);
  const [[t1Threshold, r1], [t2Threshold, r2]] = prov.surtax;
  const s1 = line53 > t1Threshold ? cents((line53 - t1Threshold) * r1) : 0;
  const s2 = line53 > t2Threshold ? cents((line53 - t2Threshold) * r2) : 0;
  if (s1 > 0) {
    put('Line66[0].Amount1[0]', line53);
    put('Line66[0].Amount2[0]', s1);
  }
  if (s2 > 0) {
    put('Line67[0].Amount1[0]', line53);
    put('Line67[0].Amount2[0]', s2);
  }
  const line68 = cents(s1 + s2);
  put('Line68[0].Amount1[0]', line68);
  put('Line68[0].Amount2[0]', line68);
  const line69 = cents(line53 + line68);
  put('Line69[0].Amount2[0]', line69);
  const dividendCredit = pos(p.provincialDividendCredit);
  put('Line70[0].Amount[0]', dividendCredit);
  const line71 = positive(line69 - dividendCredit);
  put('Line71[0].Amount[0]', line71);
  put('Line73[0].Amount[0]', line71);
  // Ontario tax reduction
  const kids = Math.max(0, Number(p.provincialReductionDependants) || 0);
  let line80 = 0;
  if (line71 > 0) {
    if (kids > 0) {
      out.push(text('Line75[0].Line_60969[0].Number-Child[0]', String(kids), '60969'));
      put('Line75[0].Amount[0]', kids * (prov.reduction.perDependant || 0));
    }
    const line77 = cents(p.provincialReductionAmount ?? prov.reduction.basic);
    put('Line77[0].Amount[0]', line77);
    put('Line78[0].Amount1[0]', line77);
    put('Line78[0].Amount2[0]', line77 * 2);
    put('Line79[0].Amount[0]', line71);
    line80 = positive(line77 * 2 - line71);
    put('Line80[0].Amount1[0]', line80);
    put('Line80[0].Amount2[0]', line80);
  }
  const line81 = positive(line71 - line80);
  put('Line81[0].Amount[0]', line81);
  const foreign = pos(p.provincialForeignTaxCredit);
  put('Line82[0].Amount[0]', foreign);
  const line83 = positive(line81 - foreign);
  put('Line83[0].Amount[0]', line83);
  put('Line84[0].Amount[0]', line83);
  // LIFT credit (Schedule ON428-A)
  const lift = Math.min(line83, pos(p.provincialLift));
  put('Line85[0].Amount[0]', lift, '62140');
  const line86 = positive(line83 - lift);
  put('Line86[0].Amount[0]', line86);
  put('Line88[0].Amount[0]', line86);
  // Ontario health premium, with its chart
  const premium = pos(result.healthPremium);
  put('Line89[0].Amount[0]', premium);
  put('Line90[0].Amount[0]', cents(line86 + premium), '42800');
  const hp = 'ON_Health_Prenium-worksheet[0]';
  put(`${hp}.ON_Health_Prenium_Sub[0].Line1[0].Amount[0]`, taxable);
  const rows = [
    ['Taxable_Line2', 20000, 25000, 0.06, 0],
    ['Taxable_Line4', 36000, 38500, 0.06, 300],
    ['Taxable_Line6', 48000, 48600, 0.25, 450],
    ['Taxable_Line8', 72000, 72600, 0.25, 600],
    ['Taxable_Line10', 200000, 200600, 0.25, 750],
  ];
  const row = rows.find(([, from, to]) => taxable > from && taxable <= to);
  if (row) {
    const [name, from, , rowRate, base] = row;
    const f = `${hp}.Chart_ON_Health_Prenium[0].${name}[0]`;
    const over = cents(taxable - from);
    put(`${f}.Amount1[0]`, taxable);
    put(`${f}.Amount2[0]`, over);
    put(`${f}.Amount3[0]`, cents(over * rowRate));
    if (base) put(`${f}.Amount4[0]`, cents(over * rowRate + base));
  }
  return out;
}

/**
 * Ontario's Schedule ON428-A (2025, form 5006-A), the LIFT credit: the maximum from employment
 * income, adjusted net income, and Part A (single) or Part B (with a spouse or common-law partner),
 * ending with the engine's credit (before it is limited to the tax on ON428 line 84).
 */
export function on428aFormFields({ t1, taxYear, values = {}, result = {} }) {
  const lift = PROVINCIAL[taxYear]?.ON?.lift;
  if (!lift) return [];
  const t1Lines = linesOf(t1);
  const p = result.parts || {};
  const out = [];
  const put = (field, value) => {
    const entry = money(field, value);
    if (entry) out.push(entry);
  };
  const A = 'Adjusted_net_income[0]';
  const employment = positive(t1Lines['10100']);
  const other = positive(t1Lines['10400']);
  put(`${A}.Line1[0].Amount[0]`, employment);
  put(`${A}.Line2[0].Amount[0]`, other);
  put(`${A}.Line3[0].Amount[0]`, cents(employment + other));
  const max = cents(p.provincialLiftMax ?? Math.min(lift.max, (employment + other) * lift.rate));
  put(`${A}.Line5[0].Amount[0]`, max);
  const net = positive(t1Lines['23600']);
  put(`${A}.Line6[0].Numeric_Negative_Parenthesis_Separator[0].NumWithoutCurrency[0]`, net);
  put(`${A}.Line9[0].Amount1[0]`, net);
  put(`${A}.Line9[0].Amount2[0]`, net);
  put(`${A}.Line13[0].Amount[0]`, net);
  const ownOver = positive(net - lift.single);
  const partnered = values.hasSpouse ?? values.claimSpouse;
  if (!partnered) {
    put('PartA[0].Line14[0].Amount[0]', max);
    put('PartA[0].Line15[0].Amount[0]', net);
    put('PartA[0].Line17[0].Amount[0]', ownOver);
    const cut = cents(ownOver * lift.phaseOut);
    put('PartA[0].Line19[0].Amount1[0]', cut);
    put('PartA[0].Line19[0].Amount2[0]', cut);
    put('PartA[0].Line20[0].Amount[0]', positive(max - cut));
    return out;
  }
  const B = 'PartB[0]';
  const spouse = positive(values.spouseNetIncome);
  put(`${B}.Line21[0].Numeric_Negative_Parenthesis_Separator[0].NumWithoutCurrency[0]`, spouse);
  put(`${B}.Line24[0].Amount1[0]`, spouse);
  put(`${B}.Line24[0].Amount2[0]`, spouse);
  put(`${B}.Line28[0].Amount[0]`, spouse);
  put(`${B}.Line29[0].Amount[0]`, max);
  put(`${B}.Line30[0].Amount[0]`, net);
  put(`${B}.Line32[0].Amount[0]`, ownOver);
  put(`${B}.Line33[0].Amount[0]`, net);
  put(`${B}.Line34[0].Amount[0]`, spouse);
  const familyNet = cents(net + spouse);
  put(`${B}.Line35[0].Amount[0]`, familyNet);
  const familyOver = positive(familyNet - lift.family);
  put(`${B}.Line37[0].Amount[0]`, familyOver);
  const over = Math.max(ownOver, familyOver);
  put(`${B}.Line38[0].Amount[0]`, over);
  const cut = cents(over * lift.phaseOut);
  put(`${B}.Line40[0].Amount1[0]`, cut);
  put(`${B}.Line40[0].Amount2[0]`, cut);
  put(`${B}.Line41[0].Amount[0]`, positive(max - cut));
  return out;
}

// The low-income tax reduction sections of NL, PE, NS and NB's Forms 428 (2025), by field: their
// labels don't say enough for the recipes. `own`/`partner` are the chart's columns 1 and 2 (net
// income, then the lines that carry it), `family` the adjusted family income where it appears,
// `claims` the claim lines and their total, then the line over the base amount, the share of it,
// and the reduction.
const LOW_REDUCTION_FIELDS = {
  NL: {
    own: ['Chart[0].Line88[0].Amount1[0].Numeric_Negative_Parenthesis_Separator[0].NumWithoutCurrency[0]', 'Chart[0].Line90[0].Amount1[0].Amount[0]', 'Chart[0].Line92[0].Amount1[0].Amount[0]'],
    partner: ['Chart[0].Line88[0].Amount2[0].Numeric_Negative_Parenthesis_Separator[0].NumWithoutCurrency[0]', 'Chart[0].Line90[0].Amount2[0].Amount[0]', 'Chart[0].Line92[0].Amount2[0].Amount[0]'],
    family: [['Chart[0].Line93[0].Amount[0]', 93], ['Line99[0].Amount[0]', 99]],
    basic: ['Line95[0].Amount[0]', 95],
    spouse: ['Line96[0].Amount[0]', 96],
    dependant: ['Line97[0].Amount[0]', 97],
    total: ['Line98[0].Amount[0]', 98],
    base: ['Line100[0].Amount[0]', 100],
    over: ['Line101[0].Amount[0]', 101],
    cut: [['Line103[0].Amount1[0]', 103], ['Line103[0].Amount2[0]', 103]],
    reduction: [['Line104[0].Amount1[0]', 104], ['Line104[0].Amount2[0]', 104]],
  },
  PE: {
    own: [`Family_Income_Sub[0].Line68[0].You[0].Amount1[0].Numeric_Negative_Parenthesis_Separator[0].NumWithoutCurrency[0]`, 'Family_Income_Sub[0].Line70[0].You[0].Amount[0]', 'Family_Income_Sub[0].Line72[0].You[0].Amount[0]'],
    partner: [`Family_Income_Sub[0].Line68[0].You[0].Amount2[0].Numeric_Negative_Parenthesis_Separator[0].NumWithoutCurrency[0]`, 'Family_Income_Sub[0].Line70[0].Your_Spouse[0].Amount[0]', 'Family_Income_Sub[0].Line72[0].Your_Spouse[0].Amount[0]'],
    family: [['Family_Income_Sub[0].Line73[0].Amount[0]', 73], ['Line82[0].Amount[0]', 82]],
    basic: ['Line75[0].Amount[0]', 75],
    age: ['Line76[0].Amount[0]', 76],
    spouse: ['Line77[0].Amount[0]', 77],
    dependant: ['Line79[0].Amount[0]', 79],
    childCount: 'Line80[0].Line60999[0].Pg3_Line67_Amount_1[0]',
    children: ['Line80[0].Amount[0]', 80],
    total: ['Line81[0].Amount[0]', 81],
    over: ['Line84[0].Amount[0]', 84],
    cut: [['Line86[0].Amount1[0]', 86], ['Line86[0].Amount2[0]', 86]],
    reduction: [['Line87[0].Amount1[0]', 87], ['Line87[0].Amount2[0]', 87]],
  },
  NS: {
    own: ['Chart[0].Line65[0].NumWithoutCurrency[0]', 'Chart[0].Line67[0].Amount[0]', 'Chart[0].Line69[0].Amount[0]'],
    partner: ['Chart[0].Line65[0].NumWithoutCurrency2[0]', 'Chart[0].Line67[0].Amount2[0]', 'Chart[0].Line69[0].Amount2[0]'],
    family: [['Chart[0].Line70[0].Amount[0]', 70], ['Line79[0].Amount[0]', 79]],
    basic: ['Line71[0].Amount[0]', 71],
    spouse: ['Line72[0].Amount[0]', 72],
    dependant: ['Line73[0].Amount[0]', 73],
    capped: ['Line74[0].Amount[0]', 74],
    childCount: 'Line75[0].Line60999[0].Amount[0]',
    children: ['Line75[0].Amount[0]', 75],
    total: ['Line76[0].Amount[0]', 76],
    totalAgain: ['Line78[0].Amount[0]', 78],
    over: ['Line81[0].Amount[0]', 81],
    cut: [['Line83[0].Amount1[0]', 83], ['Line83[0].Amount2[0]', 83]],
    reduction: [['Line84[0].Amount1[0]', 84], ['Line84[0].Amount2[0]', 84]],
    ageCredit: ['Line98[0].Amount[0]', 98],
  },
  NB: {
    own: ['Chart[0].Line70[0].NumWithoutCurrency[0]', 'Chart[0].Line72[0].Amount[0]', 'Chart[0].Line74[0].Amount[0]'],
    partner: ['Chart[0].Line70[0].NumWithoutCurrency2[0]', 'Chart[0].Line72[0].Amount2[0]', 'Chart[0].Line74[0].Amount2[0]'],
    family: [['Chart[0].Line75[0].Amount[0]', 75], ['PartC[0].Line81[0].Amount[0]', 81]],
    basic: ['PartC[0].Line77[0].Amount[0]', 77],
    spouse: ['PartC[0].Line78[0].Amount[0]', 78],
    dependant: ['PartC[0].Line79[0].Amount[0]', 79],
    total: ['PartC[0].Line80[0].Amount[0]', 80],
    over: ['PartC[0].Line83[0].Amount[0]', 83],
    cut: [['PartC[0].Line85[0].Amount1[0]', 85], ['PartC[0].Line85[0].Amount2[0]', 85]],
    reduction: [['PartC[0].Line86[0].Amount1[0]', 86], ['PartC[0].Line86[0].Amount2[0]', 86]],
  },
};

/**
 * The low-income reduction section's fields ([field, line, value]) from the engine's figures, when
 * the member claims it (with a spouse, the higher net income does). Empty otherwise.
 */
function lowReductionEntries({ province, prov, p, t1Lines, values }) {
  const map = LOW_REDUCTION_FIELDS[province];
  const r = prov.reduction;
  if (!map || r?.kind !== 'LOW' || !(Number(p.provincialReductionClaims) > 0)) return [];
  const partnered = values.hasSpouse ?? values.claimSpouse;
  const own = positive(t1Lines['23600']);
  const partner = partnered ? positive(values.spouseNetIncome) : 0;
  const family = cents(own + partner);
  const dependant = !partnered && Boolean(values.claimDependant);
  const children = Math.max(0, Math.floor(Number(values.ontarioChildren) || 0) - (dependant ? 1 : 0));
  const base = r.fromFamily && (partnered || dependant) ? r.fromFamily : r.from;
  const over = positive(family - base);
  const cut = cents(over * r.rate);
  const total = cents(p.provincialReductionClaims);
  const reduction = positive(total - cut);
  const out = [];
  const add = (entry, value) => entry && out.push([entry[0], entry[1], value]);
  for (const field of map.own) out.push([field, null, own]);
  if (partnered) for (const field of map.partner) out.push([field, null, partner]);
  for (const entry of map.family) add(entry, family);
  add(map.basic, r.basic);
  if (partnered) add(map.spouse, r.spouse);
  if (dependant) add(map.dependant, r.dependant);
  if (map.age && r.age && values.age65) add(map.age, r.age);
  if (map.capped) add(map.capped, Math.min(r.basic + (partnered ? r.spouse : 0) + (dependant ? r.dependant : 0), r.max || Infinity));
  if (map.children && children > 0) {
    out.push([map.childCount, null, String(children)]);
    add(map.children, children * r.perChild);
  }
  add(map.total, total);
  add(map.totalAgain, total);
  add(map.base, base);
  add(map.over, over);
  for (const entry of map.cut) add(entry, cut);
  for (const entry of map.reduction) add(entry, reduction);
  return out;
}

/**
 * A province's Form 428 (2025, not Ontario's: see on428FormFields) from its recipe: inputs from the
 * engine and the T1, subtotals by the form's own arithmetic, Part A in the column for line 26000.
 * Returns the fields and the form's lines by number (to check it against the engine).
 */
export function form428FormFields({ t1, taxYear, province, values = {}, result = {} }) {
  const recipe = FORM_428_RECIPES[province];
  if (!recipe) return { fields: [], lines: {} };
  const t1Lines = linesOf(t1);
  const p = result.parts || {};
  const prov = PROVINCIAL[taxYear][province];
  const taxable = positive(result.taxableIncome);
  const col = bracketColumn(prov.brackets, taxable, p.provincialTaxOnIncome);
  const donations = positive(values.donations);
  const firstDonation = Math.min(donations, 200);
  const highRate = prov.donationHigh ?? prov.brackets[prov.brackets.length - 1][1];
  const creditRate = Number(p.provincialCreditRate) || prov.brackets[0][1];
  const inputs = {
    taxableIncome: taxable,
    spouseNetIncome: values.claimSpouse ? positive(values.spouseNetIncome) : 0,
    provincialSpouseAmount: values.claimSpouse ? positive(p.provincialSpouseAmount) : 0,
    dependantNetIncome: positive(p.provincialDependantAmount) > 0 ? positive(values.dependantNetIncome) : 0,
    employmentAmount: prov.cea ? positive(p.employmentAmount) : 0,
    provincialTax: cents(result.provincialTax),
  };
  // British Columbia's tax reduction (lines 73 to 79), as the engine has it
  const bcReduction = {};
  if (prov.reduction?.kind === 'BC') {
    const { basic, from, rate } = prov.reduction;
    const net = positive(t1Lines['23600']);
    const over = positive(net - from);
    const onOver = cents(over * rate);
    // At or above the cut-off the form says to enter 0 on line 79 and skip the calculation
    if (onOver < basic) Object.assign(bcReduction, { 73: basic, 74: net, 76: over, 78: onOver, 79: cents(basic - onOver) });
  }
  const lines = {};
  // The partner's and dependant's net incomes sit in a side column: "Add lines 9 to 18" leaves them out
  const sideLines = new Set(
    recipe.filter(([, , op]) => op[0] === 'in' && /NetIncome$/.test(op[1])).map(([, line]) => line),
  );
  const columnFields = recipe.filter(([, , op]) => op[0] === 'col' && op[1] === col?.column).sort((a, b) => a[1] - b[1]);
  const columnValues = col ? [taxable, col.over, col.onOver, col.tax] : [];
  const valueOf = (op) => {
    const L = (n) => Number(lines[n]) || 0;
    switch (op[0]) {
      case 'in':
        return op[1] in inputs ? inputs[op[1]] : positive(p[op[1]]);
      case 't1':
        return positive(t1Lines[op[1]]);
      case 'sum':
        return cents(op[1].reduce((total, n) => total + (sideLines.has(n) ? 0 : L(n)), 0));
      case 'sub':
        return positive(L(op[1]) - L(op[2]));
      case 'mul':
        return cents(L(op[1]) * (op[2] === 'credit' ? creditRate : Number(op[2])));
      case 'min':
        return cents(Math.min(L(op[1]), op[2]));
      case 'copy':
        return L(op[1]);
      case 'bc':
        return bcReduction[op[1]] ?? 0;
      case 'don': {
        const base = op[1] === 'first' ? firstDonation : cents(donations - firstDonation);
        return op[2] === 'base' ? base : cents(base * (op[1] === 'first' ? creditRate : highRate));
      }
      default:
        return 0;
    }
  };
  // The low-income reduction, by hand (see LOW_REDUCTION_FIELDS): its lines are known before the
  // recipe reaches the lines that use them
  const low = lowReductionEntries({ province, prov, p, t1Lines, values });
  const ageEntry = LOW_REDUCTION_FIELDS[province]?.ageCredit;
  if (ageEntry && positive(p.provincialAgeCredit) > 0) low.push([ageEntry[0], ageEntry[1], cents(p.provincialAgeCredit)]);
  const lowByField = new Map(low.map(([field, , value]) => [field, value]));
  for (const [, line, value] of low) if (line !== null && typeof value === 'number' && lines[line] === undefined) lines[line] = value;
  const fields = [];
  const done = new Set();
  for (const [field, line, op] of recipe) {
    let value;
    if (lowByField.has(field)) {
      value = lowByField.get(field);
      done.add(field);
    } else if (op[0] === 'col') {
      const at = columnFields.findIndex(([name]) => name === field);
      if (at < 0) continue;
      value = columnValues[at];
      if (at === columnValues.length - 1) lines.taxOnIncome = value;
    } else {
      value = valueOf(op);
      // A line's own value: a donation line's amount column is its base, not the line
      if (line !== null && lines[line] === undefined && !(op[0] === 'don' && op[2] === 'base')) lines[line] = value;
    }
    const entry = money(field, value);
    if (entry) fields.push(entry);
  }
  // The section's fields the recipe leaves out: counts as text, amounts as money
  for (const [field, , value] of low) {
    if (done.has(field)) continue;
    done.add(field);
    const entry = typeof value === 'string' ? text(field, value) : money(field, value);
    if (entry) fields.push(entry);
  }
  return { fields, lines };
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
 * Downloads CRA's T1 (and Schedule 3 when there are capital gains or losses, and the province's
 * Form 428) for the year and province, and fills them. Returns `[{ form, title, fileName, bytes, missing }]`.
 */
export async function buildCraForms({ t1, taxYear, province, values, result, personal }, fetcher = fetch) {
  if (!CRA_FORM_YEARS.includes(taxYear)) {
    throw new Error(`CRA's fillable forms for ${taxYear} aren't supported yet.`);
  }
  const forms = [
    { form: 't1', title: `T1 ${taxYear}`, fields: t1FormFields({ t1, taxYear, province, values, result, personal }) },
  ];
  const s3 = schedule3FormFields({ result, values });
  if (s3.length) forms.push({ form: 's3', title: `Schedule 3 ${taxYear}`, fields: s3 });
  if (province === 'ON') {
    forms.push({ form: '428', title: `ON428 ${taxYear}`, fields: on428FormFields({ t1, taxYear, values, result }) });
    // Schedule ON428-A goes with the return when the LIFT credit is claimed
    if (positive(result.parts?.provincialLift) > 0) {
      forms.push({ form: '428a', title: `ON428-A ${taxYear}`, fields: on428aFormFields({ t1, taxYear, values, result }) });
    }
  }
  else if (FORM_428_RECIPES[province]) {
    forms.push({ form: '428', title: `${province}428 ${taxYear}`, fields: form428FormFields({ t1, taxYear, province, values, result }).fields });
  }
  const out = [];
  for (const item of forms) {
    const response = await fetcher(craFormUrl(item.form, taxYear, province));
    if (!response.ok) throw new Error(`canada.ca answered ${response.status} for the ${item.title} form.`);
    const { bytes, missing } = await fillCraPdf(await response.arrayBuffer(), item.fields);
    out.push({
      form: item.form,
      title: item.title,
      fileName: `${{ t1: 'T1', s3: 'Schedule-3', '428a': 'ON428-A' }[item.form] || `${province}428`}-${taxYear}-CRA.pdf`,
      bytes,
      missing,
    });
  }
  // More sales than Schedule 3 has room for: the list it refers to
  if (s3.length && Array.isArray(values?.sales) && values.sales.length > 1) {
    out.push({
      form: 's3list',
      title: `Schedule 3 list ${taxYear}`,
      fileName: `Schedule-3-list-${taxYear}.pdf`,
      bytes: await schedule3ListPdf({ sales: values.sales, taxYear, personal }),
      missing: [],
    });
  }
  return out;
}
