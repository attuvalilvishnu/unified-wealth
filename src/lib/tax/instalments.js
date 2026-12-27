/**
 * Tax instalments for individuals, as CRA has them:
 * - Who has to pay: https://www.canada.ca/en/revenue-agency/services/payments/payments-cra/individual-payments/income-tax-instalments/who-pays-instalments.html
 *   net tax owing over $3,000 ($1,800 in Quebec, by the province of residence on December 31)
 *   in the year, and also in either of the 2 years before.
 * - The calculation chart for instalment payments for 2026 (Instalment-chart-fill-26e.pdf): net
 *   tax owing is line 21 (lines 42000, 42200, 42800 and 43200 less 43700 and the refundable
 *   credits), and the amount due, line 24, adds CPP and EI on self-employment (42100, 42120);
 *   paid in 4 equal parts on March 15, June 15, September 15 and December 15.
 * - Options: https://www.canada.ca/en/revenue-agency/services/payments/payments-cra/individual-payments/income-tax-instalments/options-calculate.html
 *   the prior-year option uses the return of the year before.
 */
export const INSTALMENT_THRESHOLD = { QC: 1800, other: 3000 };
export const INSTALMENT_DATES = ['March 15', 'June 15', 'September 15', 'December 15'];

/**
 * `owingByYear`: the net tax owing of each year that has a return (null or missing: not known).
 * `amountDue`: the year's line 24. What the year's return says about instalments:
 * - `thisYear`: the year's own instalments were due (over the threshold in it and in one of the
 *   2 years before), so interest may be charged if CRA sent reminders and they weren't paid;
 *   `thisYearUnknown` when the earlier years aren't known.
 * - `nextYear`: over the threshold this year, so CRA may ask for instalments the next year: the
 *   prior-year option's 4 payments, which are only owed if the next year is over it too.
 */
export function instalmentPlan({ year, province, owingByYear = {}, amountDue = 0 }) {
  const threshold = province === 'QC' ? INSTALMENT_THRESHOLD.QC : INSTALMENT_THRESHOLD.other;
  const owing = (y) => {
    const value = owingByYear[y] ?? owingByYear[String(y)];
    return value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value);
  };
  const over = (y) => (owing(y) === null ? null : owing(y) > threshold);
  if (!over(year)) return { threshold, thisYear: false, thisYearUnknown: false, nextYear: null };
  const before = [over(year - 1), over(year - 2)];
  const thisYear = before.includes(true);
  const payment = Math.round((Math.max(0, Number(amountDue) || 0) / 4) * 100) / 100;
  return {
    threshold,
    thisYear,
    thisYearUnknown: !thisYear && before.includes(null),
    nextYear: { year: year + 1, payment, total: Math.round(payment * 400) / 100, dates: INSTALMENT_DATES },
  };
}
