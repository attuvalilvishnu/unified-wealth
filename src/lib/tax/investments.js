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

/**
 * The sales behind the capital gains, as the linked brokerage's trades gave them ("Use"), for
 * Schedule 3: [{ date, ticker, quantity, proceeds, acb, gain }], in dollars (CAD).
 */
export function cleanSales(sales) {
  if (!Array.isArray(sales)) return [];
  const num = (value) => Math.round((Number(value) || 0) * 100) / 100;
  return sales
    .filter((sale) => sale && typeof sale === 'object' && String(sale.ticker || '').trim())
    .slice(0, 2000)
    .map((sale) => ({
      date: /^\d{4}-\d{2}-\d{2}$/.test(String(sale.date || '')) ? sale.date : '',
      ticker: String(sale.ticker).trim().slice(0, 40),
      quantity: Math.max(0, Number(sale.quantity) || 0),
      proceeds: num(sale.proceeds),
      acb: num(sale.acb),
      gain: num(sale.gain),
    }));
}

/**
 * Whether the saved sales still add up to the gains and losses entered (they don't once either is
 * typed over): Schedule 3 lists them only then.
 */
export function salesMatch(investments) {
  const sales = cleanSales(investments?.sales);
  if (sales.length === 0) return false;
  const gains = sales.reduce((sum, s) => sum + Math.max(0, s.gain), 0);
  const losses = sales.reduce((sum, s) => sum + Math.max(0, -s.gain), 0);
  const n = investmentNumbers(investments);
  return Math.abs(gains - n.capitalGains) < 1 && Math.abs(losses - n.capitalLosses) < 1;
}

/** The saved object, with every field as text ('0' when not there), and the sales if any. */
export function readInvestments(saved) {
  const source = saved && typeof saved === 'object' ? saved : {};
  const out = Object.fromEntries(
    INVESTMENT_FIELDS.map(([key]) => [key, source[key] === undefined || source[key] === null ? '0' : String(source[key])])
  );
  const sales = cleanSales(source.sales);
  if (sales.length) out.sales = sales;
  return out;
}

/** The fields as numbers, for calculateCanadianTax. */
export function investmentNumbers(investments) {
  const source = investments || {};
  return Object.fromEntries(INVESTMENT_FIELDS.map(([key]) => [key, Math.max(0, Number(source[key]) || 0)]));
}

/** Whether anything is entered. */
export const hasInvestments = (investments) =>
  Object.values(investmentNumbers(investments)).some((value) => value > 0);
