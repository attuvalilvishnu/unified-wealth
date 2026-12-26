/**
 * Canada Child Benefit (CCB) and Child Disability Benefit (CDB), as the CRA works them out.
 *
 * A year's returns set the payments from July of the next year to June of the one after: the
 * 2025 returns set July 2026 to June 2027. The amount goes by adjusted family net income (AFNI):
 * line 23600 of both spouses or common-law partners. Each month counts the children who are under
 * 18 that month; the under-6 rate holds up to and including the month the child turns 6.
 *
 * Source: canada.ca, "How we calculate your CCB" and "CCB payment amounts" (base years 2024 and 2025),
 * and "Child disability benefit". The CRA's own worked examples are in tests/child-benefit.test.js.
 */

// By base year (the tax year whose income counts). `upper` is [fixed amount, rate] by number of children.
export const CCB_TABLES = {
  2024: { under6: 7997, age6to17: 6748, low: 37487, high: 81222, cdb: 3411, upperFixed: [3061, 5904, 8310, 10059] },
  2025: { under6: 8157, age6to17: 6883, low: 38237, high: 82847, cdb: 3480, upperFixed: [3123, 6022, 8476, 10260] },
};
const LOW_RATES = [0.07, 0.135, 0.19, 0.23];
const HIGH_RATES = [0.032, 0.057, 0.08, 0.095];
const CDB_RATES = [0.032, 0.057];

/** The table for a base year, and whether it was borrowed from an earlier year (not yet published). */
export function ccbTable(baseYear) {
  const years = Object.keys(CCB_TABLES).map(Number);
  if (CCB_TABLES[baseYear]) return { table: CCB_TABLES[baseYear], estimate: false };
  const latest = Math.max(...years);
  const earliest = Math.min(...years);
  return { table: CCB_TABLES[baseYear > latest ? latest : earliest], estimate: true };
}

/** The yearly reduction for `count` children at this income. */
export function ccbReduction(afni, count, table) {
  if (count <= 0 || afni <= table.low) return 0;
  const i = Math.min(count, 4) - 1;
  if (afni <= table.high) return (afni - table.low) * LOW_RATES[i];
  return table.upperFixed[i] + (afni - table.high) * HIGH_RATES[i];
}

/** The yearly CCB with full custody, for children `under6` and `older` at this income. */
export function annualCcb({ afni, under6 = 0, older = 0, table }) {
  const max = under6 * table.under6 + older * table.age6to17;
  return Math.max(0, max - ccbReduction(afni, under6 + older, table));
}

/** The yearly CDB for `count` children approved for the disability tax credit. */
export function annualCdb({ afni, count = 0, table }) {
  if (count <= 0) return 0;
  const reduction = afni > table.high ? (afni - table.high) * CDB_RATES[Math.min(count, 2) - 1] : 0;
  return Math.max(0, count * table.cdb - reduction);
}

const cents = (n) => Math.round(n * 100) / 100;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 'YYYY-MM' to a month count, or null. */
function monthIndex(birth) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(birth || '').slice(0, 7));
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null;
  return Number(m[1]) * 12 + Number(m[2]) - 1;
}

/**
 * The 12 payments a base year's income sets, July to June.
 *
 * @param {object} p
 * @param {number} p.baseYear the tax year, e.g. 2025 for July 2026 to June 2027
 * @param {number} p.afni the family's net income: both line 23600s
 * @param {{ birth: string, shared?: boolean, disability?: boolean }[]} p.children birth as 'YYYY-MM'
 *
 * With shared custody each parent gets half of what full custody would pay, worked out on their
 * own family income. With some children shared and some not, a child's half is taken from its
 * part of the family's full amount.
 */
export function childBenefitPayments({ baseYear, afni, children = [] }) {
  const { table, estimate } = ccbTable(baseYear);
  const income = Math.max(0, Number(afni) || 0);
  const kids = children.map((c) => ({ ...c, born: monthIndex(c.birth) })).filter((c) => c.born !== null);
  const start = (baseYear + 1) * 12 + 6; // July of the next year

  const months = [];
  for (let k = 0; k < 12; k += 1) {
    const at = start + k;
    // Paid from the month after birth, through the month the child turns 18
    const ages = kids
      .map((c) => ({ ...c, months: at - c.born }))
      .filter((c) => c.months >= 1 && c.months <= 18 * 12);
    const young = ages.filter((c) => c.months <= 6 * 12);
    const old = ages.filter((c) => c.months > 6 * 12);
    const full = annualCcb({ afni: income, under6: young.length, older: old.length, table });
    const maxTotal = young.length * table.under6 + old.length * table.age6to17;
    // Each child's part of the full amount, halved when custody is shared
    const ccb = ages.reduce((sum, c) => {
      const max = c.months <= 6 * 12 ? table.under6 : table.age6to17;
      const part = maxTotal > 0 ? (full * max) / maxTotal : 0;
      return sum + (c.shared ? part / 2 : part);
    }, 0);
    const dtc = ages.filter((c) => c.disability);
    const cdbFull = annualCdb({ afni: income, count: dtc.length, table });
    const cdb = dtc.reduce((sum, c) => sum + (c.shared ? cdbFull / dtc.length / 2 : cdbFull / dtc.length), 0);
    const year = Math.floor(at / 12);
    months.push({
      month: `${year}-${String((at % 12) + 1).padStart(2, '0')}`,
      label: `${MONTHS[at % 12]} ${year}`,
      children: ages.length,
      ccb: cents(ccb / 12),
      cdb: cents(cdb / 12),
      total: cents(ccb / 12) + cents(cdb / 12),
    });
  }
  const total = cents(months.reduce((sum, m) => sum + m.total, 0));
  return {
    baseYear,
    from: months[0].label,
    to: months[11].label,
    afni: income,
    estimate,
    months,
    total,
    firstMonth: months[0].total,
  };
}

/** A year's family details as saved, with anything missing filled in. */
/**
 * Dependent children for Ontario's tax reduction (ON428 line 75): born in the year less 18 or
 * later (for 2025, in 2007 or later).
 */
export function ontarioReductionChildren(children = [], year) {
  return children.filter((child) => {
    const born = Number(String(child?.birth || '').slice(0, 4));
    return born > 0 && born >= Number(year) - 18 && born <= Number(year);
  }).length;
}

export function readFamily(saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  return {
    partner: Boolean(s.partner),
    recipient: s.recipient === 'spouse' ? 'spouse' : 'me',
    children: Array.isArray(s.children)
      ? s.children
          .filter((c) => c && typeof c === 'object')
          .map((c, i) => ({
            id: String(c.id || `child-${i}`),
            name: String(c.name || '').slice(0, 60),
            birth: /^\d{4}-\d{2}$/.test(String(c.birth || '')) ? c.birth : '',
            shared: Boolean(c.shared),
            disability: Boolean(c.disability),
          }))
      : [],
  };
}

/**
 * The children a linked spouse saved, seen from this member's side: from the same tax year, else the
 * nearest year before it, else the latest one (children stay the same from year to year). Who gets
 * the benefit is turned round: their "my spouse" is this member. Null when they saved no children.
 */
export function familyFromSpouse(drafts, taxYear) {
  if (!drafts || typeof drafts !== 'object') return null;
  const withChildren = Object.keys(drafts)
    .filter((year) => readFamily(drafts[year]?.family).children.some((c) => c.birth))
    .map(Number)
    .sort((a, b) => a - b);
  if (withChildren.length === 0) return null;
  const year = [...withChildren].reverse().find((y) => y <= Number(taxYear)) ?? withChildren[withChildren.length - 1];
  const theirs = readFamily(drafts[String(year)].family);
  return { ...theirs, partner: true, recipient: theirs.recipient === 'spouse' ? 'me' : 'spouse', fromYear: year };
}
