/**
 * The Canada Groceries and Essentials Benefit (CGEB): the GST/HST credit under its new name from
 * July 2026, worked out the same way. A year's return sets the payments from July of the next
 * year to June of the one after: the 2025 return sets July 2026 to June 2027. Tax-free, not on
 * the return.
 *
 * Amounts by base year: canada.ca, "Canada Groceries and Essentials Benefit payment amounts"
 * https://www.canada.ca/en/revenue-agency/services/child-family-benefits/canada-groceries-essentials-benefit/how-much/payment-amounts.html
 * How they add up (Income Tax Act s. 122.5(3)): the individual's amount; the spouse's, or with no
 * spouse the first child's at the spouse rate; the child amount for each other child under 19;
 * for someone single, the additional amount (in full with a child, else 2% of their net income
 * over the phase-in threshold, up to it); then less 5% of adjusted family net income over the
 * phase-out threshold.
 */

// [individual, spouse, child, first child of a single parent, single additional, phase-in, phase-out]
export const CGEB_TABLES = {
  2022: [325, 325, 171, 325, 171, 10544, 42335],
  2023: [340, 340, 179, 340, 179, 11039, 44324],
  2024: [349, 349, 184, 349, 184, 11337, 45521],
  2025: [445, 445, 234, 445, 234, 11564, 46432],
};

/**
 * The yearly benefit, and whether the table was borrowed from the latest published year.
 * @param {object} options
 * @param {number} options.baseYear the tax year whose income counts
 * @param {number} options.afni adjusted family net income: line 23600 of both spouses
 * @param {number} [options.ownNetIncome] the member's own net income, for the single additional amount
 * @param {boolean} options.partner
 * @param {number} options.children children under 19
 */
export function groceriesBenefit({ baseYear, afni, ownNetIncome = afni, partner, children = 0 }) {
  const years = Object.keys(CGEB_TABLES).map(Number);
  const estimate = !CGEB_TABLES[baseYear];
  const year = estimate ? Math.max(...years) : baseYear;
  const [individual, spouse, child, firstChild, additional, phaseIn, phaseOut] = CGEB_TABLES[year];
  let total = individual;
  if (partner) {
    total += spouse + child * children;
  } else {
    total += children > 0 ? firstChild + child * (children - 1) : 0;
    total += children > 0 ? additional : Math.min(additional, 0.02 * Math.max(0, ownNetIncome - phaseIn));
  }
  const amount = Math.max(0, total - 0.05 * Math.max(0, afni - phaseOut));
  return { amount: Math.round(amount * 100) / 100, quarterly: Math.round((amount / 4) * 100) / 100, estimate, tableYear: year };
}

/** Children under 19 in July of the year after the base year, from birth months like '2015-04'. */
export function childrenUnder19(children = [], baseYear) {
  const july = (Number(baseYear) + 1) * 12 + 6;
  return children.filter((c) => {
    const m = /^(\d{4})-(\d{2})$/.exec(String(c.birth || ''));
    if (!m) return false;
    const born = Number(m[1]) * 12 + Number(m[2]) - 1;
    return july - born < 19 * 12 && july >= born;
  }).length;
}
