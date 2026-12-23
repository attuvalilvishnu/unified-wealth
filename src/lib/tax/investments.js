/**
 * The year's investment income and capital gains, as entered from the T5, T3 and T5008 slips and
 * the broker's realized gains report. Kept as one object in the year's draft.
 */

/** [key, label, where it comes from] in the order the page shows them. */
export const INVESTMENT_FIELDS = [
  ['interestIncome', 'Interest', 'T5 box 13'],
  ['eligibleDividends', 'Eligible dividends', 'T5 box 24'],
  ['otherDividends', 'Other dividends', 'T5 box 10'],
  ['capitalGains', 'Capital gains', 'Schedule 3'],
  ['capitalLosses', 'Capital losses', 'Schedule 3'],
  ['netCapitalLossesCarryforward', 'Losses of earlier years', 'Line 25300'],
  ['carryingCharges', 'Carrying charges', 'Line 22100'],
  ['foreignIncome', 'Foreign income', 'T5 box 15'],
  ['foreignTaxPaid', 'Foreign tax paid', 'T5 box 16'],
];

/** The fields in small groups, for the page: [title, keys]. */
export const INVESTMENT_GROUPS = [
  ['Interest & dividends', ['interestIncome', 'eligibleDividends', 'otherDividends']],
  ['Capital gains', ['capitalGains', 'capitalLosses', 'netCapitalLossesCarryforward']],
  ['Expenses & foreign tax', ['carryingCharges', 'foreignIncome', 'foreignTaxPaid']],
];

/** A short line under a field, where its label needs one. */
export const INVESTMENT_HINTS = {
  eligibleDividends: 'The actual amount, not the taxable one in box 25.',
  otherDividends: 'The actual amount, not box 11.',
  capitalGains: 'On what you sold, plus T3 box 21 and T5 box 18.',
  capitalLosses: 'Not losses inside a TFSA, RRSP or FHSA.',
  netCapitalLossesCarryforward: 'Unused, as on your notice of assessment.',
  carryingCharges: 'Interest on money borrowed to invest, advisory fees.',
  foreignIncome: 'The part of the above from outside Canada.',
};

/** The saved object, with every field as text ('0' when not there). */
export function readInvestments(saved) {
  const source = saved && typeof saved === 'object' ? saved : {};
  return Object.fromEntries(
    INVESTMENT_FIELDS.map(([key]) => [key, source[key] === undefined || source[key] === null ? '0' : String(source[key])])
  );
}

/** The fields as numbers, for calculateCanadianTax. */
export function investmentNumbers(investments) {
  const source = investments || {};
  return Object.fromEntries(INVESTMENT_FIELDS.map(([key]) => [key, Math.max(0, Number(source[key]) || 0)]));
}

/** Whether anything is entered. */
export const hasInvestments = (investments) =>
  Object.values(investmentNumbers(investments)).some((value) => value > 0);
