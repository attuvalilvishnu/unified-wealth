import { PROVINCES } from './canadianTax';
import { formatSin, hasPartner, MARITAL_STATUSES } from './t1Personal';
import { BUSINESS_KINDS } from './businessIncome';

/**
 * The year's return laid out like the CRA's T1 Income Tax and Benefit Return: Step 1 to Step 6,
 * each line with its CRA number, plus Schedule 1's federal credits. Lines the app has nothing for
 * stay on, blank, as on the form. A worksheet to check numbers and copy them across: not the CRA
 * form, and it can't be filed.
 */

const amountOf = (value) => Math.max(0, Number(value) || 0);
const cents = (value) => Math.round(amountOf(value) * 100) / 100;

/**
 * A line: `amount` null for a blank line. `total` marks a line that adds up the ones above.
 * `signed` keeps a loss negative (rental and business income).
 */
const line = (number, label, amount = null, extra = {}) => ({
  line: number,
  label,
  amount:
    amount === null || amount === undefined
      ? null
      : extra.signed
        ? Math.round((Number(amount) || 0) * 100) / 100
        : cents(amount),
  ...extra,
});
/** A net income or loss: blank when there is none. */
const netOrBlank = (value) => (Number(value) ? Number(value) : null);

/** Only shows the amount when there is one; 0 stays blank, as on the paper form. */
const some = (value) => (amountOf(value) > 0 ? value : null);

/** What line 13000 is made of, when it is more than one thing. */
function otherIncomeNote(v) {
  const parts = [
    amountOf(v.otherIncome) > 0 && 'other income entered as one amount (move it to the line for its kind if it has one)',
    amountOf(v.t4aOtherIncome) > 0 && 'T4A boxes 018 and 028',
    amountOf(v.rrifIncome) > 0 && !v.age65 && 'RRIF payments (T4RIF box 16): under 65',
  ].filter(Boolean);
  if (parts.length === 0) return undefined;
  const text = parts.join('; ');
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}

/** Lines 13499 to 13900: gross and net for the kind of self-employment, else the blank net line. */
function businessLines(r, v) {
  const [, , grossLine, netLine] = BUSINESS_KINDS.find(([kind]) => kind === v.selfEmploymentKind) || BUSINESS_KINDS[0];
  if (!Number(r.selfEmploymentIncome) && !amountOf(r.selfEmploymentGross)) return [line('13500', 'Net business income')];
  const name = { 13500: 'business', 13700: 'professional', 13900: 'commission' }[netLine];
  return [
    line(grossLine, `Gross ${name} income (Form T2125)`, some(r.selfEmploymentGross)),
    line(netLine, `Net ${name} income (Form T2125)`, netOrBlank(r.selfEmploymentIncome), { signed: true }),
  ];
}

export const T1_NOTICE =
  'A worksheet in the layout of the CRA T1 return, made by UnifiedWealth from your numbers. It is not the CRA form and cannot be filed or mailed: file with NETFILE-certified software.';

/**
 * The T1, as `{ form, taxYear, province, notice, identification, steps }`; each step is
 * `{ id, step, title, lines }`.
 * @param {object} options
 * @param {number} options.taxYear
 * @param {string} options.province code, e.g. 'ON'
 * @param {object} options.values the amounts entered (the same ones the Lines window uses)
 * @param {object} options.result what calculateCanadianTax gave
 * @param {object} [options.personal] Step 1 details the member entered (see t1Personal)
 */
export function buildT1({ taxYear, province, values, result, personal = {} }) {
  const v = values || {};
  const r = result || {};
  const p = r.parts || {};
  const provinceName = PROVINCES.find((item) => item.code === province)?.name || province;
  const quebec = province === 'QC';

  const income = [
    line('10100', 'Employment income (box 14 of all T4 slips)', some(v.employmentIncome)),
    line('10400', 'Other employment income'),
    line('11300', 'Old age security pension (box 18 of the T4A(OAS) slip)', some(r.oasPension)),
    line('11400', 'CPP or QPP benefits (box 20 of the T4A(P) slip)', some(r.cppBenefits)),
    line('11500', 'Other pensions and superannuation', some(r.pensionIncome), {
      note: amountOf(v.rrifIncome) > 0 && v.age65 ? 'Includes RRIF payments (T4RIF box 16): you are 65 or older.' : undefined,
    }),
    line('11600', 'Elected split-pension amount (Form T1032)', some(r.pensionSplitIn)),
    line('11900', 'Employment insurance and other benefits (box 14 of the T4E slip)', some(r.eiBenefits)),
    line(
      '12000',
      'Taxable amount of dividends from taxable Canadian corporations',
      some(amountOf(r.taxableEligibleDividends) + amountOf(r.taxableOtherDividends))
    ),
    line('12010', 'Taxable amount of other than eligible dividends (included in line 12000)', some(r.taxableOtherDividends)),
    line('12100', 'Interest and other investment income', some(r.interestIncome)),
    line('12599', 'Gross rental income (Form T776)', some(r.rentalGross)),
    line('12600', 'Net rental income (Form T776)', netOrBlank(r.rentalIncome), { signed: true }),
    line('12700', 'Taxable capital gains (Schedule 3)', some(r.taxableCapitalGains)),
    line('12900', 'RRSP income (from all T4RSP slips)', some(r.rrspIncome), {
      note:
        [
          amountOf(r.repaymentShortfall) > 0 &&
            `Includes ${cents(r.repaymentShortfall).toFixed(2)} of Home Buyers’ Plan or Lifelong Learning Plan repayment not made (Schedule 7).`,
          amountOf(r.spousalRrspAttributedAway) > 0 &&
            `Leaves out ${cents(r.spousalRrspAttributedAway).toFixed(2)} of spousal RRSP withdrawals taxed to your spouse (Form T2205); the tax deducted on the slip stays yours.`,
          amountOf(r.spousalRrspAttributedIn) > 0 &&
            `Includes ${cents(r.spousalRrspAttributedIn).toFixed(2)} your spouse took out of a spousal RRSP you paid into within 3 years (Form T2205).`,
        ]
          .filter(Boolean)
          .join(' ') || undefined,
    }),
    line('13000', 'Other income', some(r.otherIncome ?? v.otherIncome), {
      note: otherIncomeNote(v),
    }),
    line('13010', 'Taxable scholarships, fellowships, bursaries, and artists’ project grants', some(r.scholarships)),
    ...businessLines(r, v),
    line('15000', 'Total income', r.grossIncome, { total: true }),
  ];

  const deductionLines = [
    line('20700', 'Registered pension plan (RPP) deduction (box 20 of T4 slips)', some(v.rppContributions)),
    line('20800', 'RRSP deduction (Schedule 7)', some(r.rrspDeduction ?? v.rrspContribution), {
      note:
        amountOf(r.planRepayments) > 0
          ? `Your contributions less ${cents(r.planRepayments).toFixed(2)} marked as Home Buyers’ Plan or Lifelong Learning Plan repayments (lines 24600 and 24620), which are not deducted.`
          : undefined,
    }),
    line('20805', 'FHSA deduction (Schedule 15)', some(v.fhsaContribution)),
    line('21000', 'Deduction for elected split-pension amount (Form T1032)', some(r.pensionSplitOut)),
    line('21200', 'Annual union, professional, or like dues (box 44 of T4 slips)', some(v.unionDues)),
    line('21400', 'Child care expenses (Form T778)', some(v.childCareExpenses)),
    line('21900', 'Moving expenses (Form T1-M)', some(r.movingExpenses)),
    line('22000', 'Support payments allowed', some(r.supportPaid)),
    line('22100', 'Carrying charges, interest expenses, and other expenses', some(r.carryingCharges)),
    line('22200', 'Deduction for CPP or QPP contributions on self-employment and other earnings (Schedule 8)', some(r.selfEmployedCppDeduction)),
    line('22215', 'Deduction for CPP or QPP enhanced contributions on employment income', some(r.cppDeduction)),
    line('22900', 'Other employment expenses (Form T777S or T777)', some(v.wfhClaim), {
      note:
        amountOf(v.wfhClaim) > 0
          ? 'Work from home. Needs your employer’s signed T2200S or T2200: keep it, don’t send it.'
          : undefined,
    }),
    line('23200', 'Other deductions', some(v.otherDeductions)),
  ];
  const totalDeductions = deductionLines.reduce((sum, row) => sum + (row.amount || 0), 0);
  const netIncome = r.netIncome ?? Math.max(0, amountOf(r.grossIncome) - totalDeductions);
  const netBefore = r.netIncomeBeforeAdjustments ?? netIncome;
  const repayment = amountOf(r.socialBenefitsRepayment);
  const repaymentNote = [
    amountOf(r.eiRepayment) > 0 && `EI benefits repayment ${cents(r.eiRepayment).toFixed(2)}`,
    amountOf(r.oasRecovery) > 0 && `OAS recovery tax ${cents(r.oasRecovery).toFixed(2)}`,
  ]
    .filter(Boolean)
    .join('; ');
  const net = [
    line('15000', 'Total income (from line 15000)', r.grossIncome),
    ...deductionLines,
    line('23300', 'Total deductions', totalDeductions, { total: true }),
    line('23400', 'Net income before adjustments', netBefore),
    line('23500', 'Social benefits repayment', some(repayment), { note: repaymentNote ? `${repaymentNote}.` : undefined }),
    line('23600', 'Net income', netIncome, { total: true }),
  ];

  const taxable = [
    line('23600', 'Net income (from line 23600)', netIncome),
    line('24400', 'Canadian Armed Forces personnel and police deduction'),
    line('24900', 'Security options deductions'),
    line('25000', 'Other payments deduction'),
    line('25200', 'Non-capital losses of other years'),
    line('25300', 'Net capital losses of other years', some(r.netCapitalLossesUsed)),
    line('25400', 'Capital gains deduction'),
    line('25500', 'Northern residents deductions (Form T2222)'),
    line('25600', 'Additional deductions'),
    line('25700', 'Total of lines 24400 to 25600', some(r.netCapitalLossesUsed)),
    line('26000', 'Taxable income', r.taxableIncome, { total: true }),
  ];

  // Schedule 3 in short: gains and losses of the year, half of the net gain taxed.
  const gains = amountOf(v.capitalGains);
  const losses = amountOf(v.capitalLosses);
  const schedule3 =
    gains > 0 || losses > 0
      ? [
          line('', 'Capital gains on what was sold, and distributions (T3 box 21, T5 box 18)', some(gains)),
          line('', 'Capital losses on what was sold', some(losses)),
          line('19700', 'Total capital gains (or losses)', r.netCapitalGain, {
            signed: true,
            note: amountOf(-r.netCapitalGain) > 0 ? `A net loss of ${cents(-r.netCapitalGain).toFixed(2)}.` : undefined,
          }),
          // 2025's Schedule 3: line 19900 is the taxable part, which goes on line 12700 when positive.
          line('19900', 'Total taxable capital gains (or net capital losses): line 19700 multiplied by 50%', r.netCapitalGain * 0.5, {
            signed: true,
          }),
          line('12700', 'Taxable capital gains (line 19900 when positive)', some(r.taxableCapitalGains), { total: true }),
          ...(amountOf(r.newNetCapitalLoss) > 0
            ? [line('', 'Net capital loss of the year, to carry to other years (50% of the loss)', r.newNetCapitalLoss)]
            : []),
          ...(amountOf(r.netCapitalLossesLeft) > 0
            ? [line('', 'Net capital losses left for later years', r.netCapitalLossesLeft)]
            : []),
        ]
      : null;

  const ratePct = Number(((p.creditRate || 0) * 100).toFixed(2));
  const credits = [
    line('30000', 'Basic personal amount', p.basicPersonal),
    line('30100', 'Age amount', some(p.ageAmount)),
    line('30300', 'Spouse or common-law partner amount', some(p.spouseAmount)),
    line('30400', 'Amount for an eligible dependant', some(p.dependantAmount)),
    line('30800', 'Base CPP or QPP contributions through employment', some(amountOf(p.cppCredit) - amountOf(r.selfEmployedCppCredit))),
    line('31000', 'Base CPP or QPP contributions on self-employment and other earnings (Schedule 8)', some(r.selfEmployedCppCredit)),
    line('31200', 'Employment insurance premiums through employment', some(p.eiCredit)),
    line('31260', 'Canada employment amount', some(p.employmentAmount)),
    line('31270', 'Home buyers’ amount', some(p.homeBuyersAmount)),
    line('31400', 'Pension income amount', some(p.pensionAmount)),
    line('31600', 'Disability amount for self (Form T2201)', some(p.disabilitySelfAmount)),
    line('31800', 'Disability amount transferred from a dependant', some(p.disabilityTransferAmount)),
    line('31900', 'Interest paid on your student loans', some(p.studentLoanInterest)),
    line('32300', 'Your tuition, education, and textbook amounts (Schedule 11)', some(p.tuitionUsed), {
      note:
        amountOf(r.tuitionLeft) > 0
          ? `${cents(r.tuitionLeft).toFixed(2)} of federal tuition is left to carry forward to later years.`
          : undefined,
    }),
    line('32600', 'Amounts transferred from your spouse or common-law partner', some(p.tuitionTransfer)),
    line('33099', 'Medical expenses for self, spouse or common-law partner and your dependent children under 18', some(v.medicalExpenses)),
    line('33200', 'Allowable medical expenses: line 33099 less 3% of net income or the threshold, whichever is less', some(p.medicalExpenses)),
    line('33500', 'Total of lines 30000 to 33400', p.creditsBase, { total: true }),
    line('33800', `Line 33500 multiplied by ${ratePct}%`, amountOf(p.creditsBase) * (p.creditRate || 0)),
    line('34900', 'Donations and gifts (Schedule 9)', some(p.donationCredit)),
    line('35000', 'Total federal non-refundable tax credits', r.federalCredits, { total: true }),
  ];

  const federal = [
    line('', 'Federal tax on taxable income (line 26000) from the tax rate table', p.federalTaxOnIncome),
    line('40400', 'Federal tax', p.federalTaxOnIncome),
    line('35000', 'Total federal non-refundable tax credits (from line 35000)', r.federalCredits),
    line('40425', 'Federal dividend tax credit', some(p.federalDividendCredit)),
    line('42900', 'Basic federal tax', p.basicFederalTax),
    line('40500', 'Federal foreign tax credit (Form T2209)', some(p.federalForeignTaxCredit)),
    line('42000', 'Net federal tax', p.netFederalTax ?? p.basicFederalTax, { total: true }),
  ];

  // Quebec's abatement is a credit on line 44000, so the federal tax above is before it.
  const netFederal = amountOf(p.netFederalTax ?? p.basicFederalTax);
  const provincialTax = amountOf(r.provincialTax);
  const totalPayable = netFederal + amountOf(r.selfEmployedCppPayable) + repayment + provincialTax;
  const abatement = quebec ? amountOf(p.quebecAbatement) : 0;
  const totalCredits =
    amountOf(r.taxDeducted) +
    abatement +
    amountOf(r.cppOverpayment) +
    amountOf(r.eiOverpayment) +
    amountOf(r.canadaWorkersBenefit) +
    amountOf(r.instalmentsPaid);
  const difference = totalCredits - totalPayable;
  const refund = [
    line('42000', 'Net federal tax (from line 42000)', netFederal),
    line('42100', 'CPP contributions payable on self-employment and other earnings (Schedule 8)', some(r.selfEmployedCppPayable)),
    line('42120', 'Employment insurance premiums payable on self-employment and other eligible earnings'),
    line('42200', 'Social benefits repayment (from line 23500)', some(repayment)),
    line('42800', quebec ? 'Provincial tax (Quebec: filed on the TP-1 with Revenu Québec)' : `Provincial or territorial tax (Form 428, ${provinceName})`, provincialTax, {
      note: v.otherJurisdictions
        ? `Not final: with business income earned at a permanent establishment outside ${provinceName}, Form T2203 replaces Form 428. This amount takes all of it as earned in ${provinceName}.`
        : amountOf(r.healthPremium) > 0
          ? `Includes the Ontario health premium of ${cents(r.healthPremium).toFixed(2)}.`
          : quebec
            ? 'Estimate only: Quebec tax is not on the federal T1.'
            : undefined,
    }),
    line('43500', 'Total payable', totalPayable, { total: true }),
    line('43700', 'Total income tax deducted', r.taxDeducted, {
      note: amountOf(v.slipTaxDeducted) > 0 ? `Includes ${cents(v.slipTaxDeducted).toFixed(2)} deducted on pension, benefit and RRSP slips.` : undefined,
    }),
    line('44000', 'Refundable Quebec abatement', quebec ? abatement : null),
    line('44800', 'CPP or QPP overpayment', some(r.cppOverpayment)),
    line('45000', 'Employment insurance overpayment', some(r.eiOverpayment)),
    line('45300', 'Canada workers benefit (Schedule 6)', some(r.canadaWorkersBenefit), {
      note:
        amountOf(r.canadaWorkersBenefit) > 0
          ? 'An estimate: for 19 or older, not a full-time student for more than 13 weeks. Check Schedule 6.'
          : undefined,
    }),
    line('47600', 'Tax paid by instalments', some(r.instalmentsPaid)),
    line('48200', 'Total credits', totalCredits, { total: true }),
    difference >= 0
      ? line('48400', 'Refund', difference, { total: true })
      : line('48500', 'Balance owing', -difference, { total: true }),
  ];

  return {
    form: 'T1',
    title: `T1 Income Tax and Benefit Return ${taxYear}`,
    taxYear,
    province,
    notice: T1_NOTICE,
    // Step 1 in the order and wording of CRA's 2025 T1: identification, marital status, residence,
    // then the spouse's or common-law partner's information.
    identification: [
      { label: 'First name', value: personal.firstName || null },
      { label: 'Last name', value: personal.lastName || null },
      { label: 'Mailing address (apartment – number, street)', value: personal.street || null },
      { label: 'City', value: personal.city || null },
      {
        label: 'Province/Territory',
        value: PROVINCES.find((item) => item.code === personal.provinceCode)?.name || null,
      },
      { label: 'Postal code', value: personal.postalCode || null },
      { label: 'Social insurance number (SIN)', value: formatSin(personal.sin) || null },
      { label: 'Date of birth (Year/Month/Day)', value: personal.birthDate?.replaceAll('-', '/') || null },
      {
        label: `Marital status on December 31, ${taxYear}`,
        value: maritalBox(personal.maritalStatus) || (v.claimSpouse ? '1 Married or 2 Living common-law' : null),
      },
      { label: `Your province or territory of residence on December 31, ${taxYear}`, value: provinceName },
      // Newcomers and emigrants: the month and day they became or stopped being resident
      ...(v.enteredCanadaOn ? [{ label: 'If you became a resident of Canada in the year, give the date of entry (Month/Day)', value: v.enteredCanadaOn.slice(5).replace('-', '/') }] : []),
      ...(v.leftCanadaOn ? [{ label: 'If you ceased to be a resident of Canada in the year, give the date of departure (Month/Day)', value: v.leftCanadaOn.slice(5).replace('-', '/') }] : []),
      // Whenever married or common-law, not only with the spouse amount.
      ...(v.claimSpouse || hasPartner(personal.maritalStatus) || personal.spouseFirstName
        ? [
            { label: 'Your spouse’s or common-law partner’s information: their first name', value: personal.spouseFirstName || null },
            {
              label: 'Their social insurance number (SIN)',
              value: formatSin(personal.spouseSin) || null,
            },
            {
              label: `Tick this box if they were self-employed in ${taxYear} (box 1)`,
              value: personal.spouseSelfEmployed ? 'Yes' : 'No',
            },
            {
              label: 'Net income from line 23600 of their return',
              value: cents(v.spouseNetIncome).toFixed(2),
            },
            // The UCCB ended in 2016: CRA's form still asks, and it is nil.
            { label: 'Amount of universal child care benefit (UCCB) from line 11700 of their return', value: '0.00' },
            { label: 'Amount of UCCB repayment from line 21300 of their return', value: '0.00' },
          ]
        : []),
    ],
    steps: [
      ...(schedule3 ? [{ id: 'schedule3', step: 2, title: 'Schedule 3 – Capital gains (or losses)', lines: schedule3 }] : []),
      { id: 'step2', step: 2, title: 'Step 2 – Total income', lines: income },
      { id: 'step3', step: 3, title: 'Step 3 – Net income', lines: net },
      { id: 'step4', step: 4, title: 'Step 4 – Taxable income', lines: taxable },
      { id: 'schedule1', step: 5, title: 'Step 5 – Part A: Federal non-refundable tax credits (Schedule 1)', lines: credits },
      { id: 'step5', step: 5, title: 'Step 5 – Parts B and C: Net federal tax', lines: federal },
      { id: 'step6', step: 6, title: 'Step 6 – Refund or balance owing', lines: refund },
    ],
  };
}

/** The marital status with its box number on the T1, as "1 Married". */
function maritalBox(status) {
  const box = MARITAL_STATUSES.indexOf(status);
  return box < 0 ? null : `${box + 1} ${status}`;
}

/** The T1 as JSON, for software or a spreadsheet: line numbers as text, amounts as numbers. */
export function t1Json(t1, now = new Date()) {
  return JSON.stringify(
    {
      form: t1.form,
      taxYear: t1.taxYear,
      province: t1.province,
      generatedAt: now.toISOString(),
      notice: t1.notice,
      identification: Object.fromEntries(t1.identification.map((item) => [item.label, item.value])),
      steps: t1.steps.map((step) => ({
        step: step.step,
        title: step.title,
        lines: step.lines.map((row) => ({
          line: row.line || null,
          description: row.label,
          amount: row.amount,
          ...(row.total ? { total: true } : {}),
          ...(row.note ? { note: row.note } : {}),
        })),
      })),
    },
    null,
    2
  );
}

const csvCell = (value) => {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/**
 * The T1 as CSV, one row per item: Step 1 first, then each step's lines, with the section, line
 * number, description, amount (plain, two decimals) and any note. Starts with a byte-order mark
 * so that Excel reads the dashes and apostrophes right.
 */
export function t1Csv(t1) {
  const rows = [['Section', 'Line', 'Description', 'Amount or entry', 'Note']];
  for (const item of t1.identification) {
    rows.push(['Step 1 – Identification and other information', '', item.label, item.value ?? '', '']);
  }
  for (const step of t1.steps) {
    for (const row of step.lines) {
      const amount = row.amount === null || row.amount === undefined ? '' : Number(row.amount).toFixed(2);
      rows.push([step.title, row.line || '', row.total ? `${row.label} (total)` : row.label, amount, row.note || '']);
    }
  }
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/** Saves a file the browser made, without sending it anywhere. */
export function saveFile(name, data, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
