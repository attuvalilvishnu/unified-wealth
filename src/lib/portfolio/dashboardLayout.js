/**
 * The parts of the Dashboard, in the default order, with the widths each can take and its
 * default. Cards in a row share its width; on a phone each takes the whole width.
 */
export const CARD_SIZES = [
  { id: 'full', label: 'Full', span: 12 },
  { id: 'twoThirds', label: '2/3', span: 8 },
  { id: 'half', label: '1/2', span: 6 },
  { id: 'third', label: '1/3', span: 4 },
];
const ALL_SIZES = CARD_SIZES.map(({ id }) => id);
const WIDE_SIZES = ['full', 'twoThirds', 'half'];

const choice = (key, label, choices, fallback) => ({ key, label, type: 'choice', choices, fallback });

export const DASHBOARD_SECTIONS = [
  {
    id: 'netWorth',
    label: 'Net worth',
    sizes: ALL_SIZES,
    size: 'full',
    options: [
      choice('dayChange', 'Change today', [[true, 'Show'], [false, 'Hide']], true),
      choice('otherCurrency', 'Other currency and rate', [[true, 'Show'], [false, 'Hide']], true),
    ],
  },
  {
    id: 'chart',
    label: 'Portfolio value chart',
    sizes: WIDE_SIZES,
    size: 'full',
    options: [
      choice(
        'range',
        'Period first shown',
        ['1M', '3M', '6M', '1Y', 'ALL'].map((value) => [value, value === 'ALL' ? 'All' : value]),
        'ALL'
      ),
    ],
  },
  {
    id: 'kpis',
    label: 'Returns, dividends and cash',
    sizes: ['full', 'twoThirds'],
    size: 'full',
    options: [
      {
        key: 'stats',
        label: 'Figures',
        type: 'multi',
        choices: [
          ['investments', 'Investments'],
          ['dividends', 'Dividends'],
          ['cash', 'Cash'],
        ],
        fallback: ['investments', 'dividends', 'cash'],
      },
    ],
  },
  { id: 'watchlist', label: 'Watchlist', sizes: ALL_SIZES, size: 'full', options: [] },
  {
    id: 'holdings',
    label: 'Top holdings',
    sizes: WIDE_SIZES,
    size: 'half',
    options: [
      choice('count', 'How many', [[5, '5'], [10, '10'], [20, '20']], 5),
      choice('sort', 'Order', [['value', 'Value'], ['return', 'All time'], ['today', 'Today']], 'value'),
    ],
  },
  {
    id: 'allocation',
    label: 'Asset allocation',
    sizes: ALL_SIZES,
    size: 'half',
    options: [
      choice(
        'view',
        'Shown first',
        [['asset', 'Asset'], ['sector', 'Sector'], ['brokerage', 'Brokerage'], ['currency', 'Currency']],
        'asset'
      ),
    ],
  },
  { id: 'accounts', label: 'Accounts', sizes: WIDE_SIZES, size: 'full', options: [] },
  { id: 'comingUp', label: 'Coming up', sizes: ALL_SIZES, size: 'full', options: [] },
  {
    id: 'transactions',
    label: 'Recent transactions',
    sizes: WIDE_SIZES,
    size: 'twoThirds',
    options: [
      choice('count', 'How many', [[5, '5'], [10, '10'], [20, '20']], 5),
      choice(
        'type',
        'Which',
        [['all', 'All'], ['trades', 'Trades'], ['dividends', 'Dividends'], ['money', 'Money in/out']],
        'all'
      ),
    ],
  },
  {
    id: 'movers',
    label: 'Best and worst',
    sizes: ALL_SIZES,
    size: 'third',
    options: [
      choice('count', 'How many', [[3, '3'], [5, '5']], 3),
      choice('period', 'Period first shown', [['today', 'Today'], ['all', 'All time']], 'today'),
    ],
  },
];
const IDS = DASHBOARD_SECTIONS.map(({ id }) => id);
const BY_ID = Object.fromEntries(DASHBOARD_SECTIONS.map((section) => [section.id, section]));
const SPANS = Object.fromEntries(CARD_SIZES.map(({ id, span }) => [id, span]));
const TOP = ['netWorth', 'chart'];
const REST = IDS.filter((id) => !TOP.includes(id));

export const DEFAULT_LAYOUT = { isMine: false, order: IDS, hidden: [], sizes: {}, options: {} };

/** One card's settings as saved, with anything unknown dropped. */
function readOptions(section, saved) {
  const out = {};
  for (const option of section.options) {
    const value = saved?.[option.key];
    const allowed = option.choices.map(([v]) => v);
    if (option.type === 'multi') {
      const picked = allowed.filter((v) => Array.isArray(value) && value.includes(v));
      if (picked.length > 0) out[option.key] = picked;
    } else if (allowed.includes(value)) {
      out[option.key] = value;
    }
  }
  return out;
}

/**
 * The layout a user saved: `isMine` is false while the default one is used, which keeps theirs.
 * Unknown parts, sizes and settings are dropped, and a part added to the app later goes
 * where the default has it: after the same part.
 */
export function readDashboardLayout(saved) {
  const known = (list) => [...new Set(Array.isArray(list) ? list : [])].filter((id) => IDS.includes(id));
  const order = known(saved?.order);
  REST.forEach((id, i) => {
    if (order.includes(id)) return;
    const before = order.indexOf(REST[i - 1]);
    order.splice(before < 0 ? order.length : before + 1, 0, id);
  });
  // The net worth and chart were always at the top before they could be moved: they start there.
  TOP.forEach((id, i) => {
    if (!order.includes(id)) order.splice(i === 0 ? 0 : order.indexOf(TOP[i - 1]) + 1, 0, id);
  });
  const sizes = {};
  const options = {};
  for (const id of IDS) {
    const size = saved?.sizes?.[id];
    if (BY_ID[id].sizes.includes(size) && size !== BY_ID[id].size) sizes[id] = size;
    const picked = readOptions(BY_ID[id], saved?.options?.[id]);
    if (Object.keys(picked).length > 0) options[id] = picked;
  }
  return {
    isMine: saved?.isMine === true,
    order,
    hidden: known(saved?.hidden),
    sizes,
    options,
  };
}

/** The parts to show, in order. */
export function visibleSections({ isMine, order, hidden }) {
  return isMine ? order.filter((id) => !hidden.includes(id)) : IDS;
}

/** How wide a card is: its own size in the user's layout, else the default. */
export function sizeOf(layout, id) {
  return (layout.isMine && layout.sizes?.[id]) || BY_ID[id]?.size || 'full';
}

/** A card's settings, each the user's choice in their layout or else the default. */
export function optionsOf(layout, id) {
  const saved = layout.isMine ? layout.options?.[id] || {} : {};
  return Object.fromEntries(
    (BY_ID[id]?.options || []).map(({ key, fallback }) => [key, saved[key] ?? fallback])
  );
}

/** Cards in rows of up to 12 columns: [{ ids, spans }]. A card that does not fit starts a new row. */
export function toRows(ids, layout = DEFAULT_LAYOUT) {
  const rows = [];
  for (const id of ids) {
    const span = SPANS[sizeOf(layout, id)];
    const last = rows.at(-1);
    const used = last ? last.spans.reduce((sum, s) => sum + s, 0) : 12;
    if (last && used + span <= 12) {
      last.ids.push(id);
      last.spans.push(span);
    } else {
      rows.push({ ids: [id], spans: [span] });
    }
  }
  return rows;
}

/**
 * The CSS columns of a row. In the user's layout each card keeps the width picked for it, and what
 * is left of a row that is not full stays empty. The default one has no gaps: there the cards of a
 * row that is not full, such as a card whose neighbour has nothing to show, share it.
 */
export function rowColumns(spans, isMine = true) {
  const left = isMine ? 12 - spans.reduce((sum, span) => sum + span, 0) : 0;
  return [...spans, ...(left > 0 ? [left] : [])].map((span) => `minmax(0, ${span}fr)`).join(' ');
}
