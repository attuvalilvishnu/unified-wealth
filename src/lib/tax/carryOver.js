import { stableJson } from './stableJson';
import { calculateWorkFromHome, readWorkFromHome } from './workFromHome';

/**
 * Amounts that tend to repeat year to year, offered for copying from an earlier year's saved
 * numbers. T4 amounts, RRSP and FHSA (from the slips and synced accounts) and tuition are left
 * alone.
 */
const AMOUNTS = [
  ['childCareExpenses', 'Child care expenses'],
  ['donations', 'Donations'],
  ['otherDeductions', 'Other deductions'],
];

const filled = (v) => Number(v) > 0;

/**
 * What an earlier year has to copy: [{ id, label, amount, detail, values }], where `values` are
 * the fields set when it is copied.
 */
export function carryOverItems(draft) {
  if (!draft || typeof draft !== 'object') return [];
  const items = [];

  const wfhCalc = readWorkFromHome(draft.wfhCalc);
  const worked = calculateWorkFromHome(wfhCalc).total;
  if (draft.wfhMode === 'calculate' && worked > 0) {
    items.push({
      id: 'wfh',
      label: 'Work from home',
      amount: worked,
      detail: 'Calculator inputs',
      values: { wfhMode: 'calculate', wfhCalc },
    });
  } else if (filled(draft.wfhExpenses)) {
    items.push({
      id: 'wfh',
      label: 'Work from home',
      amount: Number(draft.wfhExpenses),
      values: { wfhMode: 'amount', wfhExpenses: String(draft.wfhExpenses) },
    });
  }
  for (const [key, label] of AMOUNTS) {
    if (filled(draft[key])) {
      items.push({ id: key, label, amount: Number(draft[key]), values: { [key]: String(draft[key]) } });
    }
  }
  if (draft.claimSpouse) {
    items.push({
      id: 'spouse',
      label: 'I claim the spouse or common-law partner amount',
      name: 'spouse amount',
      amount: Number(draft.spouseNetIncome) || 0,
      detail: "Spouse's net income",
      // Left for the member to tick: it depends on this year's situation
      offOnStart: true,
      values: { claimSpouse: true, spouseNetIncome: String(draft.spouseNetIncome ?? '0') },
    });
  }
  return items;
}

const same = (a, b) =>
  (a !== null && typeof a === 'object' ? stableJson(a) : String(a ?? '')) ===
  (b !== null && typeof b === 'object' ? stableJson(b) : String(b ?? ''));

/** The items whose amounts are not already in `current` (this year's numbers). */
export function itemsStillToCopy(items, current = {}) {
  return items.filter((item) =>
    Object.entries(item.values).some(([key, value]) => {
      // Plain amounts compare as numbers: 1500 and 1500.00 are the same
      if (typeof value === 'string' && key !== 'wfhMode') return Number(value) !== Number(current[key] || 0);
      return !same(value, current[key]);
    })
  );
}

/** The latest year before `year` whose saved numbers have something to copy, or null. */
export function carryOverYear(drafts, year) {
  const years = Object.keys(drafts || {})
    .map(Number)
    .filter((y) => y < year && carryOverItems(drafts[String(y)]).length > 0)
    .sort((a, b) => b - a);
  return years[0] ?? null;
}
