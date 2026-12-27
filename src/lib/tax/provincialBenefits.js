/**
 * British Columbia's and Alberta's child benefits from the return, by base year (the year-Y
 * return sets the payments from July Y+1 to June Y+2), as CRA's pages give them:
 * https://www.canada.ca/en/revenue-agency/services/child-family-benefits/provincial-territorial-programs/province-british-columbia.html
 * https://www.canada.ca/en/revenue-agency/services/child-family-benefits/provincial-territorial-programs/province-alberta.html
 * (base year 2025: the page of May 2026; 2024 and 2023: its copies of September 2025 and
 * October 2024 on web.archive.org). Later years use the last table until CRA publishes theirs.
 */

// BC family benefit: monthly amounts for the first, second and each further child, the single
// parent's extra for the first, the amounts it doesn't go below between the two thresholds, and
// 4% of adjusted family net income over each threshold. 2023 includes that year's bonus.
export const BC_FAMILY_BENEFIT = {
  2023: { max: [182.33, 114.58, 93.75], single: 41.66, min: [80.75, 78.08, 75.5], from: 35902, upper: 114887 },
  2024: { max: [145.83, 91.66, 75], single: 41.66, min: [64.58, 62.5, 60.41], from: 29526, upper: 94483 },
  2025: { max: [145.83, 91.66, 75], single: 41.66, min: [64.58, 62.5, 60.41], from: 30176, upper: 96562 },
};
const BC_RATE = 0.04;

// Alberta child and family benefit: yearly maximums for the first to the fourth child (no more
// after the fourth), the base component paid in full up to `from` and partly up to `upper`, and
// the working component on family working income over $2,760, reduced over `upper`.
export const ALBERTA_CHILD_FAMILY_BENEFIT = {
  2023: { base: [1469, 735, 735, 735], working: [752, 685, 410, 135], from: 27024, upper: 45285 },
  2024: { base: [1499, 749, 749, 749], working: [767, 698, 418, 138], from: 27565, upper: 46191 },
  2025: { base: [1529, 764, 764, 764], working: [782, 712, 426, 141], from: 28116, upper: 47115 },
};
// https://www.alberta.ca/alberta-child-and-family-benefit: "growing at a rate of 15% for every
// additional dollar of income earned over this threshold".
const AB_WORKING_FROM = 2760;
const AB_PHASE_IN = 0.15;

const round = (value) => Math.round(value * 100) / 100;
const tableOf = (tables, baseYear) => {
  const years = Object.keys(tables).map(Number);
  const estimate = !tables[baseYear];
  const tableYear = estimate ? Math.max(...years) : Number(baseYear);
  return { t: tables[tableYear], estimate, tableYear };
};

/** The BC family benefit for a year's return: yearly and monthly, for children under 18. */
export function bcFamilyBenefit({ baseYear, afni, children, singleParent = false }) {
  const { t, estimate, tableYear } = tableOf(BC_FAMILY_BENEFIT, baseYear);
  const n = Math.max(0, Math.floor(Number(children) || 0));
  if (n === 0) return { yearly: 0, monthly: 0, estimate, tableYear };
  const per = (list, i) => list[Math.min(i, 2)];
  let max = 0;
  let min = 0;
  for (let i = 0; i < n; i += 1) {
    max += per(t.max, i);
    min += per(t.min, i);
  }
  if (singleParent) max += t.single;
  // The monthly amounts as a year's, as the 4% is of the year's income
  const income = Math.max(0, Number(afni) || 0);
  const middle = (value) => Math.max(min * 12, max * 12 - BC_RATE * Math.max(0, value - t.from));
  const yearly = income < t.upper ? middle(income) : Math.max(0, middle(t.upper) - BC_RATE * (income - t.upper));
  return { yearly: round(yearly), monthly: round(yearly / 12), estimate, tableYear };
}

/**
 * The Alberta child and family benefit for a year's return: the base component, reduced in a
 * straight line from `from` to nothing at `upper` (CRA: "between ... you may receive a partial
 * benefit"), and the working component, 15% of family working income over $2,760 up to its
 * maximum. Over `upper` the working component is reduced at a rate neither page gives: left out
 * then (`workingReduced`). Paid in August, November, February and May.
 */
export function albertaChildFamilyBenefit({ baseYear, afni, children, workingIncome = 0 }) {
  const { t, estimate, tableYear } = tableOf(ALBERTA_CHILD_FAMILY_BENEFIT, baseYear);
  const n = Math.min(4, Math.max(0, Math.floor(Number(children) || 0)));
  const none = { yearly: 0, quarterly: 0, base: 0, working: 0, workingReduced: false, estimate, tableYear };
  if (n === 0) return none;
  const sum = (list) => list.slice(0, n).reduce((a, b) => a + b, 0);
  const income = Math.max(0, Number(afni) || 0);
  const baseMax = sum(t.base);
  const base = income <= t.from ? baseMax : Math.max(0, baseMax * (1 - (income - t.from) / (t.upper - t.from)));
  const workingReduced = income > t.upper;
  const working = workingReduced
    ? 0
    : Math.min(sum(t.working), AB_PHASE_IN * Math.max(0, (Number(workingIncome) || 0) - AB_WORKING_FROM));
  const yearly = base + working;
  return { yearly: round(yearly), quarterly: round(yearly / 4), base: round(base), working: round(working), workingReduced, estimate, tableYear };
}
