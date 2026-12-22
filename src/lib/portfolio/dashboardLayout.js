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

/** The order, hidden parts, widths and settings of one layout, with anything unknown dropped. */
function readLayoutParts(saved) {
  const known = (list) => [...new Set(Array.isArray(list) ? list : [])].filter((id) => IDS.includes(id));
  const order = known(saved?.order);
  // A part added to the app later goes where the default has it: after the same part.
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
  return { order, hidden: known(saved?.hidden), sizes, options };
}

/** One layout as the Dashboard uses it: `isMine` is false for the default one. */
export function readDashboardLayout(saved) {
  return { isMine: saved?.isMine === true, ...readLayoutParts(saved) };
}

export const MAX_LAYOUTS = 5;
export const MAX_LAYOUT_NAME = 30;
/** What a device without its own choice uses, and the choice of the default layout. */
export const DEFAULT_CHOICE = 'default';
const LAYOUT_ID = /^[a-z0-9-]{1,24}$/;

const cleanName = (name) =>
  String(name ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_LAYOUT_NAME);

/**
 * The user's layouts as saved: { layouts: [{ id, name, order, hidden, sizes, options }], fallback }.
 * `fallback` is what a device uses until it picks one. A layout saved before there could be
 * several becomes "My layout", used where it was.
 */
export function readDashboards(saved) {
  if (Array.isArray(saved?.layouts)) {
    const layouts = [];
    for (const [i, layout] of saved.layouts.entries()) {
      if (layouts.length >= MAX_LAYOUTS || !layout || typeof layout !== 'object') continue;
      let id = LAYOUT_ID.test(layout.id) ? layout.id : `layout-${i + 1}`;
      if (id === DEFAULT_CHOICE || layouts.some((other) => other.id === id)) id = `layout-${i + 1}-${layouts.length}`;
      layouts.push({ id, name: cleanName(layout.name) || `Layout ${layouts.length + 1}`, ...readLayoutParts(layout) });
    }
    const fallback = layouts.some((layout) => layout.id === saved.fallback) ? saved.fallback : DEFAULT_CHOICE;
    return { layouts, fallback };
  }
  if (saved && typeof saved === 'object' && (Array.isArray(saved.order) || 'isMine' in saved)) {
    return {
      layouts: [{ id: 'mine', name: 'My layout', ...readLayoutParts(saved) }],
      fallback: saved.isMine === true ? 'mine' : DEFAULT_CHOICE,
    };
  }
  return { layouts: [], fallback: DEFAULT_CHOICE };
}

/** The layout a device shows: the one it picked, else the fallback, else the default. */
export function layoutInUse(dashboards, choice) {
  const id = choice ?? dashboards.fallback;
  const layout = dashboards.layouts.find((item) => item.id === id);
  return layout ? { isMine: true, ...layout } : DEFAULT_LAYOUT;
}

/**
 * A new layout: like the default one, named "Layout 2" and so on, or a copy of `from`, one of the
 * user's, named "Phone copy".
 */
export function newLayout(dashboards, from = null) {
  const taken = new Set(dashboards.layouts.map((layout) => layout.name));
  let name;
  if (from) {
    const base = `${from.name.slice(0, MAX_LAYOUT_NAME - 7)} copy`;
    name = base;
    for (let n = 2; taken.has(name); n += 1) name = `${base} ${n}`;
  } else {
    let n = dashboards.layouts.length + 1;
    while (taken.has(`Layout ${n}`)) n += 1;
    name = `Layout ${n}`;
  }
  const id = `l${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return { id, name, ...readLayoutParts(from) };
}

/** Each device keeps its own choice in this cookie, so the page is drawn with it right away. */
export const LAYOUT_COOKIE = 'uw_dashboard_layout';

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
