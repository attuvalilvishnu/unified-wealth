/**
 * TFSA over-contribution: the tax of 1% a month on the highest excess TFSA amount in each month,
 * reported on Form RC243 (TFSA Return) and due by June 30 of the next year.
 *
 * Rules (CRA, "If you over-contribute to a TFSA": "any excess amount in your TFSA is taxable at
 * 1% per month for as long as it remains in your account", and a TFSA Return must be filed):
 * https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/tax-free-savings-account/contributing/overcontribute.html
 * - A contribution over the room left is an excess TFSA amount; the tax is on the highest excess
 *   in each month (Form RC243).
 * - A withdrawal takes the excess down first; the room it frees comes back only on January 1 of
 *   the next year.
 * - A transfer between your own TFSAs is not a contribution (the caller leaves transfers out).
 */

const MONTHLY_RATE = 0.01;

/**
 * @param {object} options
 * @param {number} options.year
 * @param {number} options.roomAtJan1 the room CRA states for January 1 of the year
 * @param {Array<{ transactionDate: string, amount: number, kind: string }>} options.transactions
 *   the year's TFSA contributions and withdrawals, in CAD
 * @param {Date} [options.today] months after it are left out
 * @returns {{ months: Array<{ month: string, excess: number }>, highest: number, tax: number, excessNow: number }}
 */
export function tfsaExcess({ year, roomAtJan1, transactions = [], today = new Date() }) {
  const room = Math.max(0, Number(roomAtJan1) || 0);
  const inYear = transactions
    .filter((tx) => String(tx.transactionDate || '').startsWith(`${year}-`))
    .filter((tx) => tx.kind === 'contribution' || tx.kind === 'withdrawal')
    .sort((a, b) => String(a.transactionDate).localeCompare(String(b.transactionDate)));

  const todayKey = today.toISOString().slice(0, 7);
  let roomLeft = room;
  let excess = 0;
  let next = 0;
  const months = [];
  for (let m = 1; m <= 12; m += 1) {
    const month = `${year}-${String(m).padStart(2, '0')}`;
    if (month > todayKey) break;
    // The highest excess in the month: what was carried in, and after each change in the month.
    let highest = excess;
    while (next < inYear.length && inYear[next].transactionDate.slice(0, 7) === month) {
      const tx = inYear[next];
      const value = Math.max(0, Number(tx.amount) || 0);
      if (tx.kind === 'contribution') {
        const fits = Math.min(roomLeft, value);
        roomLeft -= fits;
        excess += value - fits;
      } else {
        excess -= Math.min(excess, value);
      }
      highest = Math.max(highest, excess);
      next += 1;
    }
    months.push({ month, excess: highest });
  }
  const highest = months.reduce((max, row) => Math.max(max, row.excess), 0);
  const tax = months.reduce((sum, row) => sum + row.excess * MONTHLY_RATE, 0);
  return { months, highest, tax: Number(tax.toFixed(2)), excessNow: excess };
}
