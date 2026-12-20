// Published at https://www.wealthsimple.com/en-ca/pricing and
// https://www.wealthsimple.com/en-ca/accounts/registered-savings, checked 2026-12-20.
// Wealthsimple can change these; a later interest payment corrects the rate of its account.
export const WEALTHSIMPLE_PLANS = {
  core: { label: 'Core', registered: 1.5, savings: 2.75, chequing: 0.75 },
  premium: { label: 'Premium', registered: 2.5, savings: 3, chequing: 1.25 },
  generation: { label: 'Generation', registered: 2.5, savings: 3, chequing: 1.25 },
};

/** Id of the bell alert asking for the plan. */
export const PLAN_ALERT_ID = 'wealthsimple-plan';

/** Reads a saved `{ plan, setOn }`, or null when it is missing or not a known plan. */
export function normalizePlan(saved) {
  if (!saved || !Object.hasOwn(WEALTHSIMPLE_PLANS, saved.plan)) return null;
  return { plan: saved.plan, setOn: typeof saved.setOn === 'string' ? saved.setOn : null };
}

function savingsKindOf(account) {
  if (account?.brokerageName !== 'Wealthsimple') return null;
  // US dollar accounts have their own rates.
  if ((account.currency || 'CAD') !== 'CAD') return null;
  const type = String(account.accountType || '').trim().toUpperCase();
  if (['TFSA', 'RRSP', 'FHSA'].includes(type)) return 'registered';
  if (type === 'MSB') return 'chequing';
  return /\bsavings?\b/i.test(`${account.nickname || ''} ${account.accountName || ''}`)
    ? 'savings'
    : null;
}

/** Whether the plan decides this account's rate. */
export function usesPlanRate(account) {
  return savingsKindOf(account) !== null;
}

/** The plan's published rate for an account that holds only cash. */
export function planRateFor(account, saved) {
  const plan = normalizePlan(saved);
  const kind = savingsKindOf(account);
  if (!plan || !kind) return null;
  const { label, [kind]: rate } = WEALTHSIMPLE_PLANS[plan.plan];
  return { rate, setOn: plan.setOn, plan: label };
}
