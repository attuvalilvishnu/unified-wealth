/**
 * Home office expenses of an employee, by the CRA's detailed method (form T777, with a T2200 from
 * the employer): the only one from 2023 on. The home's costs count by the share of it used for
 * work, for the months worked from home; office supplies paid for count in full. Mortgage
 * interest, property tax and home insurance are not for salaried employees.
 */

export const WFH_COSTS = [
  ['rent', 'Rent'],
  ['electricity', 'Electricity'],
  ['heat', 'Heat'],
  ['water', 'Water'],
  ['internet', 'Home internet'],
  ['maintenance', 'Maintenance & minor repairs'],
];

export const EMPTY_WFH = {
  homeArea: '',
  workArea: '',
  onlyForWork: true,
  hoursPerWeek: '40',
  months: '12',
  rent: '',
  electricity: '',
  heat: '',
  water: '',
  internet: '',
  maintenance: '',
  supplies: '',
};

const num = (v) => Math.max(0, Number(v) || 0);
const HOURS_IN_WEEK = 168;

/** { areaShare, timeShare, share, homeCosts, homeClaimed, supplies, total } from the inputs. */
export function calculateWorkFromHome(input = {}) {
  const w = { ...EMPTY_WFH, ...input };
  const homeArea = num(w.homeArea);
  const areaShare = homeArea > 0 ? Math.min(1, num(w.workArea) / homeArea) : 0;
  // A space used for other things too counts for the hours of the week it is used for work
  const timeShare = w.onlyForWork ? 1 : Math.min(1, num(w.hoursPerWeek) / HOURS_IN_WEEK);
  const share = areaShare * timeShare;
  const months = Math.min(12, num(w.months));
  const yearly = WFH_COSTS.reduce((sum, [key]) => sum + num(w[key]), 0);
  const homeCosts = (yearly * months) / 12;
  const homeClaimed = homeCosts * share;
  const supplies = num(w.supplies);
  const money = (v) => Math.round(v * 100) / 100;
  return {
    areaShare,
    timeShare,
    share,
    homeCosts: money(homeCosts),
    homeClaimed: money(homeClaimed),
    supplies: money(supplies),
    total: money(homeClaimed + supplies),
  };
}

/** Saved inputs, cleaned: only the known fields, as strings and a flag. */
export function readWorkFromHome(saved) {
  if (!saved || typeof saved !== 'object') return { ...EMPTY_WFH };
  const out = { ...EMPTY_WFH };
  for (const key of Object.keys(EMPTY_WFH)) {
    if (key === 'onlyForWork') out.onlyForWork = saved.onlyForWork !== false;
    else if (saved[key] !== undefined && saved[key] !== null) out[key] = String(saved[key]).slice(0, 12);
  }
  return out;
}
