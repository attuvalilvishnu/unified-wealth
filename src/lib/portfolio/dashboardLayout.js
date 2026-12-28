/**
 * The parts of the Dashboard, in the default order, with the widths each can take and its
 * default. Cards in a row share its width. A phone has a width of its own: each card takes the
 * whole of it unless the layout makes it half, when it shares the line with the next half card.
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
// Which list items come first: the label is the same on every card that has one.
const rankBy = (choices, fallback, hint = 'Which ones make the list, and in what order') => ({
  ...choice('sort', 'Rank by', choices, fallback),
  hint,
});
// The figures on each row, in the order tapped. `ranks` names the column each Rank by choice
// keeps showing, so the list is never ranked by a figure it does not show.
const columns = (choices, ranks = {}, key = 'columns') => ({
  key,
  ranks,
  label: 'Columns',
  hint: 'Tap in the order you want them',
  type: 'multi',
  ordered: true,
  choices,
  fallback: choices.map(([value]) => value),
});
// One of the user's accounts, or all of them; its choices come from the accounts.
const account = { key: 'account', label: 'Account', type: 'account', fallback: 'all' };
// A stock or ETF; without one the largest holding is shown.
const symbol = { key: 'symbol', label: 'Stock or ETF', type: 'symbol', fallback: null };
const ACCOUNT_ID = /^[A-Za-z0-9_.:-]{1,80}$/;
const SYMBOL = /^[A-Z0-9.:-]{1,20}$/;

export const DASHBOARD_SECTIONS = [
  {
    id: 'netWorth',
    label: 'Net worth',
    sizes: ALL_SIZES,
    size: 'full',
    options: [
      choice('dayChange', 'Change today', [[true, 'Show'], [false, 'Hide']], true),
      choice('allTimeReturn', 'All-time return', [[true, 'Show'], [false, 'Hide']], true),
      choice('otherCurrency', 'Other currency and rate', [[true, 'Show'], [false, 'Hide']], true),
      choice('liabilities', 'Loans owed', [[false, 'Leave out'], [true, 'Take off']], false),
    ],
  },
  {
    id: 'chart',
    label: 'Portfolio value chart',
    copyable: true,
    sizes: WIDE_SIZES,
    size: 'full',
    options: [
      choice(
        'range',
        'Period first shown',
        ['1M', '3M', '6M', '1Y', 'ALL'].map((value) => [value, value === 'ALL' ? 'All' : value]),
        'ALL'
      ),
      {
        key: 'figures',
        label: 'Figures',
        hint: 'Tap in the order you want them',
        type: 'multi',
        ordered: true,
        choices: [
          ['deposits', 'Net deposits'],
          ['market', 'Market and dividends'],
          ['gain', 'Gain after deposits'],
        ],
        fallback: ['deposits', 'market', 'gain'],
      },
    ],
  },
  {
    id: 'kpis',
    label: 'Returns, dividends and cash',
    copyable: true,
    sizes: ['full', 'twoThirds'],
    size: 'full',
    options: [
      {
        key: 'stats',
        label: 'Figures',
        hint: 'Tap in the order you want them',
        type: 'multi',
        ordered: true,
        choices: [
          ['investments', 'Investments'],
          ['dividends', 'Dividends'],
          ['cash', 'Cash'],
        ],
        fallback: ['investments', 'dividends', 'cash'],
      },
    ],
  },
  {
    id: 'watchlist',
    label: 'Watchlist',
    generic: true,
    sizes: ALL_SIZES,
    size: 'full',
    options: [
      rankBy([['list', 'Your order'], ['today', 'Today'], ['symbol', 'A–Z']], 'list'),
      columns(
        [
          ['price', 'Price'],
          ['today', 'Today'],
        ],
        { today: 'today' }
      ),
    ],
  },
  {
    id: 'holdings',
    label: 'Top holdings',
    copyable: true,
    sizes: WIDE_SIZES,
    size: 'half',
    options: [
      account,
      choice('count', 'How many', [[5, '5'], [10, '10'], [20, '20']], 5),
      // Group plan funds (Manulife) and other mutual funds, in the list or left out of it
      choice('mutualFunds', 'Mutual funds', [[true, 'Show'], [false, 'Hide']], true),
      rankBy([['value', 'Value'], ['return', 'All time'], ['today', 'Today']], 'value', 'Which holdings make the list'),
      columns(
        [
          ['today', 'Today'],
          ['return', 'All time'],
          ['value', 'Value'],
        ],
        { value: 'value', return: 'return', today: 'today' }
      ),
    ],
  },
  {
    id: 'allocation',
    label: 'Asset allocation',
    copyable: true,
    sizes: ALL_SIZES,
    size: 'half',
    options: [
      account,
      choice(
        'view',
        'Shown first',
        [['asset', 'Asset'], ['sector', 'Sector'], ['brokerage', 'Brokerage'], ['currency', 'Currency']],
        'asset'
      ),
    ],
  },
  {
    id: 'accounts',
    label: 'Accounts',
    sizes: WIDE_SIZES,
    size: 'full',
    options: [
      rankBy(
        [['favorites', 'Favorites'], ['balance', 'Balance'], ['return', 'All time']],
        'favorites',
        'Favorites keeps the ones you picked, in your order'
      ),
      columns(
        [
          ['balance', 'Balance'],
          ['return', 'All time'],
        ],
        { balance: 'balance', return: 'return' }
      ),
    ],
  },
  { id: 'comingUp', label: 'Coming up', sizes: ALL_SIZES, size: 'full', options: [] },
  {
    id: 'transactions',
    label: 'Recent transactions',
    copyable: true,
    sizes: WIDE_SIZES,
    size: 'twoThirds',
    options: [
      account,
      choice('count', 'How many', [[5, '5'], [10, '10'], [20, '20']], 5),
      choice(
        'type',
        'Which',
        [['all', 'All'], ['trades', 'Trades'], ['dividends', 'Dividends'], ['money', 'Money in/out']],
        'all'
      ),
      rankBy([['newest', 'Newest'], ['largest', 'Largest']], 'newest', 'Newest first, or the largest amounts'),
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
  // Small cards, only there once added.
  {
    id: 'price',
    label: 'Stock price',
    extra: true,
    generic: true,
    note: 'One stock or ETF, live',
    sizes: ALL_SIZES,
    size: 'third',
    options: [
      symbol,
      choice('change', 'Change shown', [['today', 'Today'], ['all', 'All time'], ['both', 'Both']], 'today'),
    ],
  },
  {
    id: 'target',
    label: 'Target mix',
    extra: true,
    note: 'How close you are to your target',
    sizes: ALL_SIZES,
    size: 'third',
    options: [],
  },
  {
    id: 'dividend',
    label: 'Next dividend',
    extra: true,
    note: 'The next payout expected',
    sizes: ALL_SIZES,
    size: 'third',
    options: [],
  },
  {
    id: 'cash',
    label: 'Cash',
    extra: true,
    note: 'Cash in all accounts or one',
    sizes: ALL_SIZES,
    size: 'third',
    options: [account],
  },
];
/** The parts of the default layout. */
const IDS = DASHBOARD_SECTIONS.filter((section) => !section.extra).map(({ id }) => id);
const BY_ID = Object.fromEntries(DASHBOARD_SECTIONS.map((section) => [section.id, section]));

/** What can be added to a layout: the small cards, and another copy of some of the parts. */
export const ADDABLE_CARDS = DASHBOARD_SECTIONS.filter((section) => section.extra);
export const COPYABLE_CARDS = DASHBOARD_SECTIONS.filter((section) => section.copyable);
export const MAX_ADDED_CARDS = 12;
const ADDED_ID = /^([a-zA-Z]+)~([a-z0-9]{1,8})$/;

/** The kind of a card: its own id, or for an added one, as "holdings~k3f", what it is a card of. */
export function kindOf(id) {
  const match = ADDED_ID.exec(id);
  return match ? match[1] : id;
}

/** Whether the card was added to the layout, so it is removed instead of hidden. */
export function isAddedCard(id) {
  const match = ADDED_ID.exec(id);
  return Boolean(match && (BY_ID[match[1]]?.extra || BY_ID[match[1]]?.copyable));
}

/**
 * Whether a card works without a portfolio (the watchlist, a stock's price): a member with no
 * accounts yet sees only these, on the Dashboard and in the layout window.
 */
export function isGenericCard(id) {
  return Boolean(BY_ID[kindOf(id)]?.generic);
}

/** The section a card is one of. */
export function sectionOf(id) {
  return BY_ID[kindOf(id)];
}

/** A new card of this kind, with an id of its own. */
export function addedCardId(kind) {
  return `${kind}~${Math.random().toString(36).slice(2, 7) || 'a'}`;
}
const SPANS = Object.fromEntries(CARD_SIZES.map(({ id, span }) => [id, span]));
const TOP = ['netWorth', 'chart'];
const REST = IDS.filter((id) => !TOP.includes(id));

export const DEFAULT_LAYOUT = { isMine: false, order: IDS, hidden: [], sizes: {}, options: {}, phoneHalf: [] };

/** Whether the card takes half a phone's width in this layout, else the whole of it. */
export function isPhoneHalf(layout, id) {
  return Boolean(layout.isMine && layout.phoneHalf?.includes(id));
}

/** One card's settings as saved, with anything unknown dropped. */
function readOptions(section, saved) {
  const out = {};
  for (const option of section.options) {
    const value = saved?.[option.key];
    if (option.type === 'account') {
      if (value !== option.fallback && typeof value === 'string' && ACCOUNT_ID.test(value)) out[option.key] = value;
      continue;
    }
    if (option.type === 'symbol') {
      const picked = typeof value === 'string' ? value.trim().toUpperCase() : '';
      if (SYMBOL.test(picked)) out[option.key] = picked;
      continue;
    }
    const allowed = option.choices.map(([v]) => v);
    if (option.type === 'multi') {
      const list = Array.isArray(value) ? value : [];
      // In the user's order where it counts, else in the choices' own.
      const picked = option.ordered
        ? [...new Set(list)].filter((v) => allowed.includes(v))
        : allowed.filter((v) => list.includes(v));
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
  // The parts, and the cards added to the layout where they were put.
  let added = 0;
  const order = [...new Set(Array.isArray(saved?.order) ? saved.order : [])].filter((id) => {
    if (IDS.includes(id)) return true;
    if (!isAddedCard(id) || added >= MAX_ADDED_CARDS) return false;
    added += 1;
    return true;
  });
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
  for (const id of order) {
    const section = sectionOf(id);
    const size = saved?.sizes?.[id];
    if (section.sizes.includes(size) && size !== section.size) sizes[id] = size;
    const picked = readOptions(section, saved?.options?.[id]);
    if (Object.keys(picked).length > 0) options[id] = picked;
  }
  const phoneHalf = order.filter((id) => Array.isArray(saved?.phoneHalf) && saved.phoneHalf.includes(id));
  return { order, hidden: known(saved?.hidden), sizes, options, phoneHalf };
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
 * The user's layouts as saved: { layouts: [{ id, name, order, hidden, sizes, options, phoneHalf }], fallback }.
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
  return (layout.isMine && layout.sizes?.[id]) || sectionOf(id)?.size || 'full';
}

/** A card's settings, each the user's choice in their layout or else the default. */
export function optionsOf(layout, id) {
  const saved = layout.isMine ? layout.options?.[id] || {} : {};
  return Object.fromEntries(
    (sectionOf(id)?.options || []).map(({ key, fallback }) => [key, saved[key] ?? fallback])
  );
}

/** The column a card's list is ranked by, which always shows; none for its own or A–Z order. */
export function rankedColumn(id, options) {
  const option = sectionOf(id)?.options.find((item) => item.ranks);
  return option?.ranks[options?.sort] ?? null;
}

/** The columns a card shows: those picked, in their order, then the one it is ranked by if not picked. */
export function columnsOf(id, options) {
  const picked = options?.columns || [];
  const ranked = rankedColumn(id, options);
  return ranked && !picked.includes(ranked) ? [...picked, ranked] : picked;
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
