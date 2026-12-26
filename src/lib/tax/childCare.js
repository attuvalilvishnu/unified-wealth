/**
 * Child care expenses (line 21400), as Form T778 works them out.
 * https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/t778/t778-fill-25e.pdf
 *
 * Part B: the basic limit is $8,000 for each eligible child born in the last 7 years (2019 or later
 * for 2025), $11,000 for each one the disability amount can be claimed for, and $5,000 for each one
 * born 7 to 16 years before (2009 to 2018 for 2025); the claim is the least of that limit, the
 * expenses and 2/3 of earned income. When two people lived with the child, the one with the lower
 * net income (line 23600 without lines 21400 and 23500) claims. Part C: the one with the higher net
 * income claims only for the weeks (or months, for part-time school) the other one was at school,
 * unable to care for children, in prison or living apart: 2.5% of the basic limit a week or month.
 * The amounts have not changed since 2015 (the 2024 and 2025 forms show the same).
 */

export const CHILD_CARE_LIMITS = { young: 8000, disability: 11000, older: 5000, weeklyShare: 0.025 };

const amount = (value) => Math.max(0, Number(value) || 0);

/**
 * The eligible children for the year, by T778 line: `young` (born in the last 7 years),
 * `disability` (the disability amount can be claimed for them, any age) and `older` (born 7 to
 * 16 years before). Children with no birth month, or born after the year, are left out.
 * @param {{ birth: string, disability?: boolean }[]} children birth as 'YYYY-MM'
 */
export function eligibleChildren(children = [], year) {
  const out = { young: 0, disability: 0, older: 0 };
  for (const child of children) {
    const born = Number(String(child?.birth || '').slice(0, 4));
    if (!born || born > year) continue;
    if (child.disability) out.disability += 1;
    else if (born >= year - 6) out.young += 1;
    else if (born >= year - 16) out.older += 1;
  }
  return out;
}

/** T778 line 4: the basic limit for the children. */
export function basicLimit(counts) {
  return (
    counts.young * CHILD_CARE_LIMITS.young +
    counts.disability * CHILD_CARE_LIMITS.disability +
    counts.older * CHILD_CARE_LIMITS.older
  );
}

/**
 * The child care deduction the return can take.
 * @param {object} p
 * @param {number} p.year
 * @param {number} p.expenses what was paid (only what documents back, see proofs.js)
 * @param {{ birth: string, disability?: boolean }[]} p.children
 * @param {number} p.earnedIncome employment income, net self-employment income (not a loss),
 *   taxable scholarships and the like (T778 page 2)
 * @param {number} p.netIncome this person's line 23600 without lines 21400 and 23500
 * @param {number|null} p.otherNetIncome the other person's, or null when no one else lived with the child
 * @param {number} [p.otherWeeks] Part C: weeks the other person was at school full time, unable to
 *   care for children, in prison or living apart
 * @param {number} [p.otherMonths] Part C: months the other person was at school part time
 * @returns {{ allowed: number, limit: number, earnedLimit: number, basic: number, role: string,
 *   reason: string|null, counts: object, partC: number|null }}
 */
export function childCareDeduction({
  year,
  expenses = 0,
  children = [],
  earnedIncome = 0,
  netIncome = 0,
  otherNetIncome = null,
  otherWeeks = 0,
  otherMonths = 0,
}) {
  const counts = eligibleChildren(children, year);
  const limit = basicLimit(counts);
  const earnedLimit = (amount(earnedIncome) * 2) / 3;
  const basic = Math.min(limit, amount(expenses), earnedLimit);
  const result = { counts, limit, earnedLimit, basic, partC: null };
  if (amount(expenses) === 0) return { ...result, allowed: 0, role: 'none', reason: null };
  if (limit === 0) {
    return { ...result, allowed: 0, role: 'none', reason: 'No eligible child for the year: add your children (under 16, or with a disability) under Family.' };
  }
  if (otherNetIncome === null || otherNetIncome === undefined) {
    return { ...result, allowed: basic, role: 'only', reason: null };
  }
  const mine = amount(netIncome);
  const theirs = amount(otherNetIncome);
  if (mine <= theirs) {
    return {
      ...result,
      allowed: basic,
      role: mine === theirs ? 'equal' : 'lower',
      reason: mine === theirs ? 'Your net incomes are equal: agree on which of you claims it.' : null,
    };
  }
  // Part C: the higher net income
  const weekly = limit * CHILD_CARE_LIMITS.weeklyShare;
  const partC = weekly * Math.min(52, amount(otherWeeks)) + weekly * Math.min(12, amount(otherMonths));
  const allowed = Math.min(basic, partC);
  return {
    ...result,
    partC,
    allowed,
    role: 'higher',
    reason:
      partC > 0
        ? null
        : 'Your net income is higher than your spouse’s, so your spouse claims child care, unless they were at school, unable to care for the children, in prison or living apart (enter the weeks).',
  };
}
