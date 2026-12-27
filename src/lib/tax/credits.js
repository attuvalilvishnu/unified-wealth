/**
 * Credits and deductions of Phase 4, kept as one object in the year's draft, as the investments
 * are: medical expenses, disability, tuition and student loan interest, the eligible dependant,
 * the home buyers' amount, and moving expenses and support payments.
 *
 * CRA pages for each line, for example
 * https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/about-your-tax-return/tax-return/completing-a-tax-return/deductions-credits-expenses/lines-33099-33199-eligible-medical-expenses-you-claim-on-your-tax-return.html
 */

/** [key, label, where it comes from] in the order the page shows them. */
export const CREDIT_FIELDS = [
  ['medicalExpenses', 'Medical expenses', 'Line 33099'],
  ['disabilityTransfer', 'Disability amount from a dependant', 'Line 31800'],
  ['tuition', 'Tuition this year', 'T2202, box 26'],
  ['tuitionCarryForward', 'Unused tuition from earlier years', 'Notice of assessment'],
  ['studentLoanInterest', 'Interest on student loans', 'Line 31900'],
  ['dependantNetIncome', 'Your dependant’s net income', 'Line 30400'],
  ['movingExpenses', 'Moving expenses', 'Line 21900, Form T1-M'],
  ['supportPaid', 'Support payments you paid', 'Line 22000'],
  ['onRent', 'Rent paid in Ontario', 'ON-BEN, line 61120'],
  ['onPropertyTax', 'Property tax paid in Ontario', 'ON-BEN, line 61140'],
  ['instalmentsPaid', 'Tax paid by instalments', 'Line 47600'],
];

/** Yes-or-no questions: [key, label]. */
export const CREDIT_FLAGS = [
  ['disabilitySelf', 'I have an approved disability tax credit certificate (Form T2201)'],
  ['homeBuyers', 'I bought my first home this year (home buyers’ amount, line 31270)'],
  ['claimDependant', 'I claim an eligible dependant (single, and supporting a relative I live with)'],
  ['onNorthern', 'I lived in Northern Ontario (Northern Ontario energy credit)'],
  ['onStudentResidence', 'I lived in a designated student residence'],
];

/** The fields in small groups, for the page: [title, keys, flags, only in this province]. */
export const CREDIT_GROUPS = [
  ['Medical & disability', ['medicalExpenses', 'disabilityTransfer'], ['disabilitySelf']],
  ['School', ['tuition', 'tuitionCarryForward', 'studentLoanInterest'], []],
  ['Family & home', ['dependantNetIncome'], ['claimDependant', 'homeBuyers']],
  ['Other deductions', ['movingExpenses', 'supportPaid'], []],
  ['Payments to CRA', ['instalmentsPaid'], []],
  ['Ontario Trillium Benefit (ON-BEN)', ['onRent', 'onPropertyTax'], ['onNorthern', 'onStudentResidence'], 'ON'],
];

/** A short line under a field, where its label needs one. */
export const CREDIT_HINTS = {
  medicalExpenses: 'For you, your spouse and your children under 18, for any 12 months ending in the year. Only what is over 3% of your net income (or the year’s threshold, if lower) counts.',
  disabilityTransfer: 'The part of a dependant’s disability amount they do not need (Form T2201 approved).',
  tuition: 'Eligible fees on your T2202 (or TL11) for the year. Only what brings your federal tax to zero is used; the rest carries forward.',
  tuitionCarryForward: 'The unused federal tuition amount on your last notice of assessment.',
  studentLoanInterest: 'Interest on a Canada or provincial student loan, not on a bank loan or line of credit.',
  dependantNetIncome: 'Usually a child or parent. Not with the spouse amount.',
  movingExpenses: 'Moving at least 40 km closer to a new job or school. Only up to what you earned at the new place.',
  supportPaid: 'Periodic spousal support under a court order or written agreement. Child support is not deductible.',
  onRent: 'For your home in Ontario during the year, with your spouse’s share. Keep the receipts: CRA can ask for them.',
  instalmentsPaid: 'What you paid CRA in instalments for the year, from your instalment statement or My Account.',
  onPropertyTax: 'For a home you owned and lived in. Not the part paid as rent or for a home office claimed as an expense.',
};

const keys = CREDIT_FIELDS.map(([key]) => key);
const flags = CREDIT_FLAGS.map(([key]) => key);

/** The saved object: amounts as text, flags as booleans. */
export function readCredits(saved) {
  const source = saved && typeof saved === 'object' ? saved : {};
  return {
    ...Object.fromEntries(keys.map((key) => [key, source[key] === undefined || source[key] === null ? '0' : String(source[key])])),
    ...Object.fromEntries(flags.map((key) => [key, source[key] === true])),
  };
}

/** What calculateCanadianTax takes. */
export function creditNumbers(credits) {
  const source = credits || {};
  return {
    ...Object.fromEntries(keys.map((key) => [key, Math.max(0, Number(source[key]) || 0)])),
    ...Object.fromEntries(flags.map((key) => [key, source[key] === true])),
  };
}

/** Whether anything is entered. */
export const hasCredits = (credits) => {
  const n = creditNumbers(credits);
  return keys.some((key) => n[key] > 0) || flags.some((key) => n[key]);
};
