// A saved Calculator plan: only what the person chooses. What comes from the portfolio
// (today's value and the dividend yield) is never saved, so it always stays current.

const NUMBER_FIELDS = {
  monthly: [0, 1_000_000],
  yearly: [0, 12_000_000],
  returnPct: [-20, 40],
  years: [1, 50],
  goal: [0, 1_000_000_000],
  raisePct: [0, 20],
  inflationPct: [0, 20],
  fhsaYearly: [0, 1_000_000],
  rrspYearly: [0, 1_000_000],
  respYearly: [0, 1_000_000],
  tfsaReturnPct: [-20, 40],
  rrspReturnPct: [-20, 40],
  fhsaReturnPct: [-20, 40],
  respReturnPct: [-20, 40],
};
const BOOLEAN_FIELDS = ['reinvestDividends', 'todaysDollars', 'splitByAccount', 'exactAmounts'];
const ADD_EVERY = ['month', 'year'];
// The saved mix a return was taken from (its id), for the whole plan and for each account
export const MIX_FIELDS = ['returnMix', 'tfsaReturnMix', 'rrspReturnMix', 'fhsaReturnMix', 'respReturnMix'];

export const SAVED_PLAN_FIELDS = [
  ...Object.keys(NUMBER_FIELDS),
  ...BOOLEAN_FIELDS,
  'addEvery',
  ...MIX_FIELDS,
];
export const MAX_SAVED_PLANS = 40;

// The amounts in a plan: saved in CAD, one plan for both currencies, and shown in USD when the
// page is in USD
export const PLAN_MONEY_FIELDS = ['monthly', 'yearly', 'goal', 'fhsaYearly', 'rrspYearly', 'respYearly'];

/**
 * A plan's amounts from CAD into the currency shown (`usdToCad`: CAD for one USD, or 1 in CAD),
 * to whole dollars; an empty goal stays empty. `toCad` goes the other way, for saving.
 */
export function planInCurrency(plan, usdToCad, { toCad = false } = {}) {
  if (!plan) return plan;
  const rate = Number(usdToCad) > 0 ? Number(usdToCad) : 1;
  if (rate === 1) return plan;
  const next = { ...plan };
  for (const field of PLAN_MONEY_FIELDS) {
    const value = next[field];
    if (value === undefined || value === null || value === '' || !Number.isFinite(Number(value))) continue;
    const converted = toCad ? Number(value) * rate : Number(value) / rate;
    next[field] = toCad ? Math.round(converted * 100) / 100 : Math.round(converted);
  }
  return next;
}

/** Keeps only fields that can be saved, with sensible values; null when nothing is left. */
export function cleanCalculatorPlan(plan) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return null;
  const clean = {};
  for (const [field, [min, max]] of Object.entries(NUMBER_FIELDS)) {
    if (plan[field] === '' || plan[field] === null || plan[field] === undefined) continue;
    const value = Number(plan[field]);
    if (Number.isFinite(value) && value >= min && value <= max) clean[field] = value;
  }
  for (const field of BOOLEAN_FIELDS) {
    if (typeof plan[field] === 'boolean') clean[field] = plan[field];
  }
  if (ADD_EVERY.includes(plan.addEvery)) clean.addEvery = plan.addEvery;
  for (const field of MIX_FIELDS) {
    if (typeof plan[field] === 'string' && /^[a-z0-9-]{1,40}$/i.test(plan[field])) clean[field] = plan[field];
  }
  return Object.keys(clean).length > 0 ? clean : null;
}

/** The saved plans after setting (or, with no plan, removing) the one for `key`. */
export function withCalculatorPlan(plans, key, plan) {
  const next = {};
  for (const [k, p] of Object.entries(plans && typeof plans === 'object' ? plans : {})) {
    const clean = cleanCalculatorPlan(p);
    if (clean && k !== key) next[k] = clean;
  }
  const clean = cleanCalculatorPlan(plan);
  if (clean) next[key] = clean;
  // Keep the newest ones when there are too many
  return Object.fromEntries(Object.entries(next).slice(-MAX_SAVED_PLANS));
}

export function isPlanKey(key) {
  return typeof key === 'string' && key.length > 0 && key.length <= 120;
}
