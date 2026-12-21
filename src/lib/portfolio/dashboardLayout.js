/** The parts of the Dashboard below the chart, in the default order. Two halves share a row. */
export const DASHBOARD_SECTIONS = [
  { id: 'kpis', label: 'Returns, dividends and cash' },
  { id: 'watchlist', label: 'Watchlist' },
  { id: 'holdings', label: 'Top holdings', isHalf: true },
  { id: 'allocation', label: 'Asset allocation', isHalf: true },
  { id: 'accounts', label: 'Accounts' },
  { id: 'comingUp', label: 'Coming up' },
  { id: 'transactions', label: 'Recent transactions', isHalf: true },
  { id: 'movers', label: 'Best and worst', isHalf: true },
];
const IDS = DASHBOARD_SECTIONS.map(({ id }) => id);
const HALVES = new Set(DASHBOARD_SECTIONS.filter(({ isHalf }) => isHalf).map(({ id }) => id));

export const DEFAULT_LAYOUT = { isMine: false, order: IDS, hidden: [] };

/**
 * The layout a user saved: `isMine` is false while the default one is used, which keeps theirs.
 * Unknown parts are dropped, and one added to the app later goes
 * where the default has it: after the same part.
 */
export function readDashboardLayout(saved) {
  const known = (list) => [...new Set(Array.isArray(list) ? list : [])].filter((id) => IDS.includes(id));
  const order = known(saved?.order);
  IDS.forEach((id, i) => {
    if (order.includes(id)) return;
    const before = order.indexOf(IDS[i - 1]);
    order.splice(before < 0 ? order.length : before + 1, 0, id);
  });
  return {
    isMine: saved?.isMine === true,
    order,
    hidden: known(saved?.hidden),
  };
}

/** The parts to show, in order. */
export function visibleSections({ isMine, order, hidden }) {
  return isMine ? order.filter((id) => !hidden.includes(id)) : IDS;
}

/** Puts halves that follow each other side by side: [['kpis'], ['holdings', 'allocation'], …]. */
export function toRows(ids) {
  const rows = [];
  for (const id of ids) {
    const last = rows.at(-1);
    if (HALVES.has(id) && last?.length === 1 && HALVES.has(last[0])) last.push(id);
    else rows.push([id]);
  }
  return rows;
}
