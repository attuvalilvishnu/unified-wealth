import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DashboardClient } from '@/components/dashboard/DashboardClient';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { DashboardLayoutCard } from '@/components/settings/DashboardLayoutCard';
import {
  DEFAULT_LAYOUT,
  isAddedCard,
  kindOf,
  optionsOf,
  readDashboardLayout,
  readDashboards,
  rowColumns,
  sizeOf,
  toRows,
  visibleSections,
} from '@/lib/portfolio/dashboardLayout';

const context = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/server', () => ({ getAuthenticatedContext: context }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push() {}, refresh() {} }),
  usePathname: () => '/dashboard',
}));
const { PATCH } = await import('@/app/api/profile/route');

let save;
beforeEach(() => {
  save = vi.fn(() => Response.json({}));
  vi.stubGlobal('fetch', async (url, options) =>
    url === '/api/profile' ? save(JSON.parse(options.body)) : Response.json({})
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.cookie = 'uw_dashboard_layout=; max-age=0; path=/';
});
const savedLayouts = () => save.mock.calls.at(-1)[0].dashboard;

// The switch beside the Dashboard title (the window keeps its own).
const bar = () => within(screen.getAllByRole('group', { name: 'Dashboard layout' })[0]);

const show = (dashboard, dashboardChoice = null) =>
  render(
    <PreferencesProvider initialUser={{ id: 'u', dashboard, dashboardChoice }}>
      <DashboardClient fxRate={{ rate: 1.4 }} />
      <DashboardLayoutCard />
    </PreferencesProvider>
  );
const titles = () =>
  screen
    .getAllByRole('heading', { level: 2 })
    .map((h) => h.textContent)
    .filter((t) => ['Top holdings', 'Asset allocation', 'Recent transactions'].includes(t));

it('reads what was saved, whatever is in it', () => {
  expect(readDashboardLayout(undefined)).toEqual(DEFAULT_LAYOUT);
  const mine = readDashboardLayout({ isMine: true, order: ['movers', 'x', 'kpis', 'movers'], hidden: ['holdings', 5] });
  expect(mine.order).toEqual(['netWorth', 'chart', 'movers', 'kpis', 'watchlist', 'holdings', 'allocation', 'accounts', 'comingUp', 'transactions']);
  expect(visibleSections(mine)).toEqual(['netWorth', 'chart', 'movers', 'kpis', 'watchlist', 'allocation', 'accounts', 'comingUp', 'transactions']);
  expect(visibleSections({ ...mine, isMine: false })).toEqual(DEFAULT_LAYOUT.order);
  // A part that is new since the layout was saved comes after the same one as by default.
  const old = ['movers', 'accounts', 'kpis', 'holdings', 'allocation', 'comingUp', 'transactions'];
  expect(readDashboardLayout({ isMine: true, order: old }).order.slice(4, 7)).toEqual(['kpis', 'watchlist', 'holdings']);
  // Saved before they could be moved: the net worth and chart start at the top.
  expect(readDashboardLayout({ isMine: true, order: old }).order.slice(0, 2)).toEqual(['netWorth', 'chart']);
  // Once moved, they stay where they were put.
  const moved = readDashboardLayout({ isMine: true, order: ['kpis', 'chart', 'netWorth'] }).order;
  expect([moved[0], ...moved.slice(-2)]).toEqual(['kpis', 'chart', 'netWorth']);
  expect(toRows(['holdings', 'kpis', 'movers', 'allocation', 'transactions']).map((row) => row.ids)).toEqual([
    ['holdings'], ['kpis'], ['movers', 'allocation'], ['transactions'],
  ]);
});

it('shows the Watchlist with prices, only when something is on it', async () => {
  const quotes = { AAPL: { price: 200, currency: 'USD', dayChangePct: -1.25, marketTime: new Date().toISOString() } };
  vi.stubGlobal('fetch', async () => Response.json({ quotes }));
  const page = (watchlist) => (
    <PreferencesProvider initialUser={{ id: 'u', watchlist }}>
      <DashboardClient fxRate={{ rate: 1.4 }} />
    </PreferencesProvider>
  );
  const { unmount } = render(page([]));
  expect(screen.queryByRole('heading', { name: 'Watchlist' })).toBeNull();
  unmount();
  // The last added comes first
  render(page([...'BCDEFG', 'AAPL']));
  const list = within(screen.getByRole('list', { name: 'Watchlist' }));
  expect(await list.findByText('-1.25%')).toBeInTheDocument();
  expect(list.getAllByRole('link')).toHaveLength(6);
  expect(list.getAllByRole('link')[0]).toHaveAttribute('href', '/positions/AAPL');
  expect(screen.getByRole('link', { name: 'View all (7)' })).toHaveAttribute('href', '/watchlist');
});

it('drags a section to another place', () => {
  show({ isMine: true });
  fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
  const dialog = within(screen.getByRole('dialog', { name: 'Layouts' }));
  const rows = () => dialog.getAllByRole('listitem');
  const names = () => rows().map((row) => row.firstChild.firstChild.textContent);
  // Each is 50 pixels high.
  rows().forEach((row) => {
    row.getBoundingClientRect = () => ({ top: rows().indexOf(row) * 50, height: 50 });
  });
  const at = (type, target, clientY, more) => fireEvent[type](target, { clientY, button: 0, ...more });
  const drag = (index, y, end = 'pointerUp', from = 'button:last-child') => {
    const row = rows()[index];
    at('pointerDown', from ? row.querySelector(from) : row, 25, { pointerType: 'touch' });
    at('pointerMove', row, 25 + y);
    at(end, row, 25 + y);
  };
  drag(2, 110);
  expect(names().slice(2, 5)).toEqual(['Watchlist', 'Top holdings', 'Returns, dividends and cash']);
  drag(4, -60);
  expect(names()[3]).toBe('Returns, dividends and cash');
  // Neither a drag that is broken off, nor a finger outside the handle.
  const before = names();
  drag(2, 110, 'pointerCancel');
  drag(2, 110, 'pointerUp', null);
  drag(2, 110, 'pointerUp', 'button');
  expect(names()).toEqual(before);
});

it('moves and hides the net worth and the chart like the rest', () => {
  show({ isMine: true, order: ['kpis', 'netWorth'], hidden: ['chart'] });
  const summary = screen.getByRole('region', { name: 'Net worth summary' });
  const returns = screen.getByText(/Returns|Total return/i, { selector: 'h2, h3, span' });
  // The net worth now comes after the returns, and the chart is hidden.
  expect(returns.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByRole('heading', { name: /Portfolio value/i })).toBeNull();
});

it('keeps only sizes and settings each card can take', () => {
  const layout = readDashboardLayout({
    isMine: true,
    sizes: { chart: 'third', holdings: 'full', movers: 'third', nope: 'half' },
    options: {
      holdings: { count: 10, sort: 'loud', columns: ['value', 'x', 'today', 'value'] },
      kpis: { stats: ['cash', 'x'] },
      transactions: { type: 'dividends', count: 7 },
      chart: { range: 'ALL' },
    },
  });
  // The chart cannot be a third, and a third is the default of Best and worst.
  expect(layout.sizes).toEqual({ holdings: 'full' });
  expect(layout.options).toEqual({
    holdings: { count: 10, columns: ['value', 'today'] },
    kpis: { stats: ['cash'] },
    transactions: { type: 'dividends' },
    chart: { range: 'ALL' },
  });
  expect(optionsOf(layout, 'holdings')).toEqual({ account: 'all', count: 10, mutualFunds: true, sort: 'value', columns: ['value', 'today'] });
  expect(sizeOf(layout, 'holdings')).toBe('full');
  // The default layout uses the default of each.
  expect(optionsOf({ ...layout, isMine: false }, 'holdings')).toEqual({ account: 'all', count: 5, mutualFunds: true, sort: 'value', columns: ['today', 'return', 'value'] });
  expect(sizeOf({ ...layout, isMine: false }, 'holdings')).toBe('half');
});

it('puts cards in rows by their width, each keeping it', () => {
  const layout = readDashboardLayout({
    isMine: true,
    sizes: { netWorth: 'third', watchlist: 'third', comingUp: 'third', allocation: 'twoThirds' },
  });
  const rows = toRows(['netWorth', 'watchlist', 'comingUp', 'allocation', 'transactions', 'kpis'], layout);
  expect(rows).toEqual([
    { ids: ['netWorth', 'watchlist', 'comingUp'], spans: [4, 4, 4] },
    { ids: ['allocation'], spans: [8] },
    { ids: ['transactions'], spans: [8] },
    { ids: ['kpis'], spans: [12] },
  ]);
  // A row that is not full leaves the rest empty.
  expect(rowColumns([8])).toBe('minmax(0, 8fr) minmax(0, 4fr)');
  expect(rowColumns([6, 6])).toBe('minmax(0, 6fr) minmax(0, 6fr)');
  // The default layout fills it.
  expect(rowColumns([8], false)).toBe('minmax(0, 8fr)');
  // By default: two halves, then the transactions beside Best and worst.
  expect(toRows(DEFAULT_LAYOUT.order).map((row) => row.ids)).toEqual([
    ['netWorth'], ['chart'], ['kpis'], ['watchlist'], ['holdings', 'allocation'], ['accounts'],
    ['comingUp'], ['transactions', 'movers'],
  ]);
});

it('shows what each card is set to show', () => {
  const tx = (id, transactionType, totalAmount) => ({
    id, accountId: 'a', ticker: 'XEQT', transactionType, totalAmount, currency: 'CAD',
    transactionDate: `2026-12-${String(20 - id).padStart(2, '0')}`,
  });
  render(
    <PreferencesProvider
      initialUser={{
        id: 'u',
        dashboard: {
          isMine: true,
          options: {
            kpis: { stats: ['cash'] },
            netWorth: { otherCurrency: false },
            transactions: { type: 'dividends' },
          },
        },
      }}
    >
      <DashboardClient
        fxRate={{ rate: 1.4 }}
        accounts={[{ id: 'a', accountName: 'TFSA', currency: 'CAD', totalBalance: 100, cashBalance: 10 }]}
        transactions={[tx(1, 'BUY', -50), tx(2, 'DIVIDEND', 3), tx(3, 'DEPOSIT', 100)]}
      />
    </PreferencesProvider>
  );
  const figures = within(screen.getByRole('region', { name: 'Portfolio metrics' }));
  expect(figures.getByText('Cash')).toBeInTheDocument();
  expect(figures.queryByText('Investments')).toBeNull();
  expect(screen.queryByText(/1 USD = /)).toBeNull();
  // Only dividends in the recent transactions.
  expect(screen.getByText('Dividend · XEQT')).toBeInTheDocument();
  expect(screen.queryByText('Buy XEQT')).toBeNull();
});


it('makes a first layout, moves and hides sections, saves them, and switches back', async () => {
  show();
  expect(titles()).toEqual(['Top holdings', 'Asset allocation', 'Recent transactions']);
  fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
  const dialog = within(screen.getByRole('dialog', { name: 'Layouts' }));
  fireEvent.click(dialog.getByRole('button', { name: '+ New layout' }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(savedLayouts().layouts.map((l) => l.name)).toEqual(['My layout']);
  const grip = () => dialog.getByRole('button', { name: /^Move Asset allocation/ });
  fireEvent.keyDown(grip(), { key: 'ArrowUp' });
  expect(grip()).toHaveAccessibleName('Move Asset allocation, 5 of 10');
  fireEvent.click(dialog.getByRole('button', { name: 'Show Recent transactions' }));
  save.mockReturnValueOnce(Response.json({ error: 'No connection.' }, { status: 500 }));
  fireEvent.click(dialog.getByRole('button', { name: 'Save layout' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent('No connection.');
  expect(titles()).toEqual(['Top holdings', 'Asset allocation', 'Recent transactions']);
  fireEvent.click(dialog.getByRole('button', { name: 'Save layout' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(titles()).toEqual(['Asset allocation', 'Top holdings']);
  const [mine] = savedLayouts().layouts;
  expect(mine).toMatchObject({ id: 'mine', hidden: ['transactions'] });
  expect(mine.order.slice(2, 6)).toEqual(['kpis', 'watchlist', 'allocation', 'holdings']);

  // Switching is kept on this device only: nothing is saved.
  const calls = save.mock.calls.length;
  fireEvent.click(bar().getByRole('button', { name: 'Default' }));
  expect(titles()).toEqual(['Top holdings', 'Asset allocation', 'Recent transactions']);
  expect(document.cookie).toContain('uw_dashboard_layout=default');
  fireEvent.click(bar().getByRole('button', { name: 'My layout' }));
  expect(titles()).toEqual(['Asset allocation', 'Top holdings']);
  expect(document.cookie).toContain('uw_dashboard_layout=mine');
  expect(save).toHaveBeenCalledTimes(calls);
});

it('keeps a layout saved before there could be several, and switches in the window', () => {
  show({ isMine: true, order: ['allocation'], hidden: ['movers'] });
  expect(titles()[0]).toBe('Asset allocation');
  fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
  const dialog = within(screen.getByRole('dialog', { name: 'Layouts' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Default' }));
  expect(titles()[0]).toBe('Top holdings');
  expect(dialog.getByRole('button', { name: 'Save layout' })).toBeDisabled();
  expect(dialog.getByRole('list').className).toMatch(/readOnly/);
  fireEvent.click(dialog.getByRole('button', { name: 'My layout' }));
  expect(titles()[0]).toBe('Asset allocation');
  expect(dialog.getByRole('button', { name: 'Move Asset allocation, 3 of 10' })).toBeInTheDocument();
  expect(save).not.toHaveBeenCalled();
});

it('switches layout from the Dashboard itself, without opening the window', () => {
  show({ isMine: true, order: ['allocation'] });
  const [beside] = screen.getAllByRole('group', { name: 'Dashboard layout' });
  expect(beside.closest('[role="dialog"]')).toBeNull();
  fireEvent.click(within(beside).getByRole('button', { name: 'Default' }));
  expect(titles()[0]).toBe('Top holdings');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('is saved with the login, cleaned up, and reads the old kind', async () => {
  const updateUser = vi.fn(async () => ({}));
  // A database without the settings table yet, as PostgREST reports it
  const noTable = () => ({
    upsert: async () => ({ error: { code: 'PGRST205', message: "Could not find the table 'public.user_settings'" } }),
  });
  context.mockResolvedValue({ configured: true, user: { id: 'u' }, supabase: { auth: { updateUser }, from: noTable } });
  const body = JSON.stringify({
    dashboard: {
      layouts: [
        { id: 'phone', name: '  Phone  ', order: ['movers', '<b>'], hidden: ['kpis'], phoneHalf: ['movers', '<b>'], more: 'x' },
        { id: 'BAD ID', name: '' },
        'nope',
      ],
      fallback: 'phone',
    },
  });
  const response = await PATCH(new Request('http://localhost/api/profile', { method: 'PATCH', body }));
  expect(response.status).toBe(200);
  const { dashboard } = updateUser.mock.calls[0][0].data;
  expect(dashboard).toEqual({
    layouts: [
      { id: 'phone', name: 'Phone', order: ['netWorth', 'chart', 'movers', ...DEFAULT_LAYOUT.order.slice(2, -1)], hidden: ['kpis'], sizes: {}, options: {}, phoneHalf: ['movers'] },
      { id: 'layout-2', name: 'Layout 2', order: DEFAULT_LAYOUT.order, hidden: [], sizes: {}, options: {}, phoneHalf: [] },
    ],
    fallback: 'phone',
  });
  expect(readDashboards({ isMine: false, order: ['movers'] })).toMatchObject({
    layouts: [{ id: 'mine', name: 'My layout' }],
    fallback: 'default',
  });
  expect(readDashboards({ layouts: Array(8).fill({}) }).layouts).toHaveLength(5);
  expect(readDashboards(null)).toEqual({ layouts: [], fallback: 'default' });
});

it('keeps several named layouts, each device showing its own', async () => {
  show(
    {
      layouts: [
        { id: 'laptop', name: 'Laptop', order: ['allocation'] },
        { id: 'phone', name: 'Phone', hidden: ['holdings'] },
      ],
      fallback: 'laptop',
    },
    'phone'
  );
  // This device picked the phone one.
  expect(titles()).toEqual(['Asset allocation', 'Recent transactions']);
  const picker = screen.getByRole('button', { name: 'Dashboard layout: Phone' });
  fireEvent.click(picker);
  const menu = within(screen.getByRole('menu', { name: 'Dashboard layout' }));
  expect(menu.getAllByRole('menuitemradio').map((o) => o.textContent)).toEqual([
    'DefaultThe app’s own layout',
    'Laptop',
    'Phone',
  ]);
  expect(menu.getByRole('menuitemradio', { name: 'Phone' })).toHaveAttribute('aria-checked', 'true');
  fireEvent.click(menu.getByRole('menuitemradio', { name: 'Laptop' }));
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.getByRole('button', { name: 'Dashboard layout: Laptop' })).toBeInTheDocument();
  expect(titles()[0]).toBe('Asset allocation');
  expect(titles()).toHaveLength(3);

  fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
  const dialog = within(screen.getByRole('dialog', { name: 'Layouts' }));
  fireEvent.click(dialog.getByRole('button', { name: 'New layout' }));
  const from = within(screen.getByRole('menu', { name: 'Start the new layout from' }));
  expect(from.getAllByRole('menuitemradio').map((o) => o.textContent)).toEqual([
    'DefaultStart fresh',
    'Laptop',
    'Phone',
  ]);
  fireEvent.click(from.getByRole('menuitemradio', { name: /^Default/ }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  const added = savedLayouts().layouts[2];
  expect(added).toMatchObject({ name: 'Layout 3', order: DEFAULT_LAYOUT.order });
  expect(dialog.getByRole('button', { name: 'Layout 3' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.change(dialog.getByRole('textbox', { name: 'Layout name' }), { target: { value: 'iPad' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Save layout' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(savedLayouts().layouts.map((l) => l.name)).toEqual(['Laptop', 'Phone', 'iPad']);

  fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
  const again = within(screen.getByRole('dialog', { name: 'Layouts' }));
  fireEvent.click(again.getByRole('button', { name: 'Delete iPad' }));
  // Asks first; Cancel keeps it.
  let ask = within(again.getByRole('alertdialog', { name: 'Are you sure?' }));
  expect(ask.getByText('Delete iPad? Devices showing it go back to Default.')).toBeInTheDocument();
  fireEvent.click(ask.getByRole('button', { name: 'Cancel' }));
  expect(again.queryByRole('alertdialog')).toBeNull();
  expect(save).toHaveBeenCalledTimes(2);
  fireEvent.click(again.getByRole('button', { name: 'Delete iPad' }));
  ask = within(again.getByRole('alertdialog', { name: 'Are you sure?' }));
  fireEvent.click(ask.getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(3));
  expect(savedLayouts().layouts.map((l) => l.name)).toEqual(['Laptop', 'Phone']);
  expect(again.getByRole('button', { name: 'Default' })).toHaveAttribute('aria-pressed', 'true');
});

it('starts a new layout as a copy of another one', async () => {
  show(
    { layouts: [{ id: 'laptop', name: 'Laptop', order: ['movers'], hidden: ['kpis'], sizes: { holdings: 'full' } }] },
    'laptop'
  );
  fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
  const dialog = within(screen.getByRole('dialog', { name: 'Layouts' }));
  for (const expected of [1, 2]) {
    fireEvent.click(dialog.getByRole('button', { name: 'New layout' }));
    const from = within(screen.getByRole('menu', { name: 'Start the new layout from' }));
    fireEvent.click(from.getByRole('menuitemradio', { name: 'Laptop' }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(expected));
  }
  const [laptop, copy, second] = savedLayouts().layouts;
  expect(copy).toMatchObject({ name: 'Laptop copy', hidden: ['kpis'], sizes: { holdings: 'full' } });
  expect(copy.order).toEqual(readDashboards({ layouts: [laptop] }).layouts[0].order);
  expect(copy.id).not.toBe('laptop');
  expect(second.name).toBe('Laptop copy 2');
});

it('stops at five layouts', () => {
  show({ layouts: [1, 2, 3, 4, 5].map((n) => ({ id: `l${n}`, name: `L${n}` })) }, 'l1');
  fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
  const dialog = within(screen.getByRole('dialog', { name: 'Layouts' }));
  expect(dialog.getByRole('button', { name: 'New layout' })).toBeDisabled();
  expect(dialog.getByRole('button', { name: 'New layout' })).toHaveAttribute('title', 'Up to 5 layouts');
});

it('sets the width and settings of a card in the window', async () => {
  show({ isMine: true });
  fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
  const dialog = within(screen.getByRole('dialog', { name: 'Layouts' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Settings for Top holdings' }));
  const width = within(dialog.getByRole('group', { name: 'Width of Top holdings' }));
  // Too narrow for its table.
  expect(width.queryByRole('button', { name: '1/3' })).toBeNull();
  fireEvent.click(width.getByRole('button', { name: 'Full' }));
  fireEvent.click(
    within(dialog.getByRole('group', { name: 'How many in Top holdings' })).getByRole('button', { name: '10' })
  );
  // The columns in the order they are tapped: Today, taken away and tapped again, goes last.
  const columns = within(dialog.getByRole('group', { name: 'Columns in Top holdings' }));
  fireEvent.click(columns.getByRole('button', { name: /Today/ }));
  fireEvent.click(columns.getByRole('button', { name: /Today/ }));
  expect(columns.getByRole('button', { name: /Today/ })).toHaveAccessibleName('3. Today');
  fireEvent.click(dialog.getByRole('button', { name: 'Settings for Returns, dividends and cash' }));
  const figures = within(dialog.getByRole('group', { name: 'Figures in Returns, dividends and cash' }));
  fireEvent.click(figures.getByRole('button', { name: /Investments/ }));
  fireEvent.click(figures.getByRole('button', { name: /Dividends/ }));
  // The last one stays.
  expect(figures.getByRole('button', { name: /Cash/ })).toBeDisabled();
  expect(figures.getByRole('button', { name: /Cash/ })).toHaveAccessibleName('1. Cash');
  fireEvent.click(dialog.getByRole('button', { name: 'Save layout' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(savedLayouts().layouts[0]).toMatchObject({
    sizes: { holdings: 'full' },
    options: { holdings: { count: 10, columns: ['return', 'value', 'today'] }, kpis: { stats: ['cash'] } },
  });
});

it('resets a layout to the default once asked, saving it', async () => {
  show({ isMine: true, order: ['movers'], hidden: ['kpis'], sizes: { holdings: 'full' }, options: { holdings: { count: 10 } }, phoneHalf: ['movers'] });
  fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
  const dialog = within(screen.getByRole('dialog', { name: 'Layouts' }));
  const reset = dialog.getByRole('button', { name: 'Reset to default' });
  fireEvent.click(reset);
  const ask = within(dialog.getByRole('alertdialog', { name: 'Are you sure?' }));
  expect(ask.getByText('Reset My layout to the default order, widths and settings?')).toBeInTheDocument();
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(ask.getByRole('button', { name: 'Reset' }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(reset).toBeDisabled();
  expect(dialog.queryByRole('alertdialog')).toBeNull();
  expect(dialog.getAllByRole('listitem')[2]).toHaveTextContent('Returns, dividends and cash');
  expect(savedLayouts().layouts[0]).toEqual({
    id: 'mine', name: 'My layout', order: DEFAULT_LAYOUT.order, hidden: [], sizes: {}, options: {}, phoneHalf: [],
  });
});

it('puts the layouts that do not fit under More, keeping the one shown as a tab', () => {
  // Each tab 100 pixels wide in a window of 330: Default, the one shown, and More.
  const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function () {
    return this.getAttribute('aria-hidden') === 'true' ? 6 * 100 + 8 : 100;
  });
  const room = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(330);
  try {
    show({ layouts: [1, 2, 3, 4].map((n) => ({ id: `l${n}`, name: `L${n}` })) }, 'l3');
    fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
    const tabs = () =>
      within(within(screen.getByRole('dialog')).getByRole('group', { name: 'Dashboard layout' }));
    expect(tabs().getAllByRole('button').map((b) => b.textContent)).toEqual(['Default', 'L3', 'More']);
    fireEvent.click(tabs().getByRole('button', { name: 'More layouts (3)' }));
    const more = within(screen.getByRole('menu', { name: 'More layouts' }));
    expect(more.getAllByRole('menuitemradio').map((b) => b.textContent)).toEqual(['L1', 'L2', 'L4']);
    fireEvent.click(more.getByRole('menuitemradio', { name: 'L4' }));
    expect(tabs().getByRole('button', { name: 'L4' })).toHaveAttribute('aria-pressed', 'true');
  } finally {
    width.mockRestore();
    room.mockRestore();
  }
});

const ACCOUNTS = [
  { id: 'a', accountType: 'TFSA', accountName: 'TFSA', brokerageName: 'Wealthsimple', currency: 'CAD', totalBalance: 1100, cashBalance: 100 },
  { id: 'b', accountType: 'RRSP', accountName: 'RRSP', brokerageName: 'Questrade', currency: 'CAD', totalBalance: 550, cashBalance: 50 },
];
const holding = (id, accountId, ticker, value) => ({
  id, accountId, ticker, securityName: ticker, assetType: 'ETF', quantity: 10, averageCost: value / 10,
  currentPrice: value / 10, marketValue: value, currency: 'CAD',
});
const HOLDINGS = [holding('h1', 'a', 'XEQT', 1000), holding('h2', 'b', 'VFV', 500)];

it('keeps cards added to a layout, with settings of their own', () => {
  const layout = readDashboardLayout({
    isMine: true,
    order: ['holdings~ab1', 'price~x9', 'bad~zz', 'netWorth~a1', 'holdings', 'Price~!!'],
    hidden: ['price~x9', 'kpis'],
    sizes: { 'price~x9': 'half', 'holdings~ab1': 'third' },
    options: { 'price~x9': { symbol: 'vfv.to' }, 'holdings~ab1': { account: 'a', count: 10 } },
  });
  expect(isAddedCard('holdings~ab1')).toBe(true);
  // Only small cards and some of the others can be added.
  expect(isAddedCard('netWorth~a1')).toBe(false);
  expect(kindOf('price~x9')).toBe('price');
  // The net worth and chart still start at the top.
  expect(layout.order.slice(0, 5)).toEqual(['netWorth', 'chart', 'holdings~ab1', 'price~x9', 'holdings']);
  expect(layout.order).toHaveLength(12);
  // An added card is removed, not hidden; Top holdings cannot be a third.
  expect(layout.hidden).toEqual(['kpis']);
  expect(layout.sizes).toEqual({ 'price~x9': 'half' });
  expect(optionsOf(layout, 'price~x9')).toEqual({ symbol: 'VFV.TO', change: 'today' });
  expect(optionsOf(layout, 'holdings~ab1')).toMatchObject({ account: 'a', count: 10 });
  expect(sizeOf(layout, 'price~x9')).toBe('half');
  expect(sizeOf(layout, 'holdings~ab1')).toBe('half');
  // At most twelve added.
  const many = Array.from({ length: 20 }, (_, i) => `cash~c${i}`);
  expect(readDashboardLayout({ isMine: true, order: many }).order.filter(isAddedCard)).toHaveLength(12);
});

const showWith = (dashboard, extra = {}) =>
  render(
    <PreferencesProvider initialUser={{ id: 'u', dashboard, dashboardChoice: 'mine', ...extra }}>
      <DashboardClient fxRate={{ rate: 1.4 }} accounts={ACCOUNTS} holdings={HOLDINGS} isSample />
    </PreferencesProvider>
  );

it('adds cards in the window, sets them up, removes one, and saves', async () => {
  showWith({ layouts: [{ id: 'mine', name: 'Mine' }] });
  fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
  const dialog = within(screen.getByRole('dialog', { name: 'Layouts' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Add a card' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Add Stock price' }));
  // Its settings open at once.
  fireEvent.change(dialog.getByRole('combobox', { name: 'Stock or ETF in Stock price' }), {
    target: { value: 'VFV' },
  });
  expect(dialog.getByRole('button', { name: 'Remove Stock price · VFV' })).toBeInTheDocument();

  fireEvent.click(dialog.getByRole('button', { name: 'Add a card' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Add another Top holdings' }));
  const account = dialog.getByRole('combobox', { name: 'Account in Top holdings' });
  expect([...account.options].map((o) => o.textContent)).toEqual([
    'All accounts',
    'TFSA · Wealthsimple',
    'RRSP · Questrade',
  ]);
  fireEvent.change(account, { target: { value: 'b' } });
  expect(dialog.getByText('Top holdings · RRSP')).toBeInTheDocument();

  fireEvent.click(dialog.getByRole('button', { name: 'Add a card' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Add Cash' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Remove Cash' }));
  expect(dialog.queryByText('Cash')).toBeNull();

  fireEvent.click(dialog.getByRole('button', { name: 'Save layout' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const [mine] = savedLayouts().layouts;
  const added = mine.order.filter(isAddedCard);
  expect(added.map(kindOf)).toEqual(['price', 'holdings']);
  expect(mine.options[added[0]]).toEqual({ symbol: 'VFV' });
  expect(mine.options[added[1]]).toEqual({ account: 'b' });
  // Both are on the Dashboard: the RRSP copy shows only what is in it.
  expect(screen.getByRole('heading', { name: 'VFV' })).toBeInTheDocument();
  const rrsp = screen.getByRole('heading', { name: 'Top holdings · RRSP' }).closest('section');
  expect(within(rrsp).getByRole('link', { name: 'VFV' })).toBeInTheDocument();
  expect(within(rrsp).queryByRole('link', { name: 'XEQT' })).toBeNull();
  expect(within(rrsp).getByText('100.0%')).toBeInTheDocument();
});

it('shows the small cards on the Dashboard', () => {
  showWith(
    {
      layouts: [
        {
          id: 'mine',
          name: 'Mine',
          order: ['cash~a1', 'cash~b2', 'target~c3', 'dividend~d4', 'allocation~e5', 'transactions~f6'],
          hidden: ['netWorth', 'chart', 'kpis', 'watchlist', 'holdings', 'allocation', 'accounts', 'comingUp', 'transactions', 'movers'],
          options: { 'cash~b2': { account: 'b' }, 'allocation~e5': { account: 'a' }, 'transactions~f6': { account: 'b' } },
        },
      ],
    },
    { targetMix: [{ symbol: 'XEQT', pct: 50 }, { symbol: 'VFV', pct: 50 }] }
  );
  const card = (name) => within(screen.getByRole('heading', { name }).closest('section'));
  // All the cash, and one account's.
  expect(card('Cash').getByText('$150.00')).toBeInTheDocument();
  expect(card('Cash').getByText('In 2 accounts')).toBeInTheDocument();
  expect(card('Cash').getByText('Questrade')).toBeInTheDocument();
  expect(card('Cash · RRSP').getByText('$50.00')).toBeInTheDocument();
  // Two thirds in XEQT against a half.
  expect(card('Target mix').getByRole('img', { name: 'XEQT: 66.7% now, target 50%' })).toBeInTheDocument();
  expect(card('Target mix').getByText('83% on target')).toBeInTheDocument();
  expect(card('Next dividend').getByText('No payouts expected in the next two months.')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Asset allocation · TFSA' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Recent transactions · RRSP' })).toBeInTheDocument();
  // The parts that were hidden stay hidden.
  expect(screen.queryByRole('heading', { name: 'Top holdings' })).toBeNull();
});

it('asks for a target mix when there is none', () => {
  showWith({ layouts: [{ id: 'mine', name: 'Mine', order: ['target~a1'] }] });
  const card = within(screen.getByRole('heading', { name: 'Target mix' }).closest('section'));
  expect(card.getByText('No target mix yet. Set one on the Portfolio page.')).toBeInTheDocument();
  expect(card.getByRole('link', { name: 'Set one' })).toHaveAttribute('href', '/portfolio');
});

it('arranges the cards on the page itself, making a layout of its own from the default', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Arrange' }));
  const arrange = within(screen.getByRole('region', { name: 'Arrange the dashboard' }));
  expect(arrange.getByText(/makes a layout of your own/)).toBeInTheDocument();
  const save = () => arrange.getByRole('button', { name: 'Save' });
  expect(save()).toBeDisabled();
  // Cancel keeps nothing.
  fireEvent.keyDown(arrange.getByRole('button', { name: /^Move Asset allocation/ }), { key: 'ArrowUp' });
  fireEvent.click(arrange.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('region', { name: 'Arrange the dashboard' })).toBeNull();
  expect(titles()).toEqual(['Top holdings', 'Asset allocation', 'Recent transactions']);

  fireEvent.click(screen.getByRole('button', { name: 'Arrange' }));
  const again = within(screen.getByRole('region', { name: 'Arrange the dashboard' }));
  const rows = () => [...screen.getByRole('region', { name: 'Arrange the dashboard' }).querySelectorAll('ol > li[data-drag-id]')];
  // One under the other, each 50 pixels high and 300 wide.
  rows().forEach((row) => {
    row.getBoundingClientRect = () => {
      const top = rows().indexOf(row) * 50;
      return { top, bottom: top + 50, left: 0, right: 300, height: 50, width: 300 };
    };
  });
  // A finger drags at once by the handle: Asset allocation takes the place of Top holdings.
  const at = (name) => rows().find((row) => row.dataset.dragId === name);
  const from = at('allocation');
  const y = (id) => rows().indexOf(at(id)) * 50 + 25;
  fireEvent.pointerDown(from.querySelector('[data-drag-handle]'), { clientX: 20, clientY: y('allocation'), button: 0, pointerType: 'touch' });
  fireEvent.pointerMove(from, { clientX: 20, clientY: y('holdings') });
  fireEvent.pointerUp(from, { clientX: 20, clientY: y('holdings') });
  expect(rows().indexOf(at('allocation'))).toBeLessThan(rows().indexOf(at('holdings')));
  fireEvent.click(again.getByRole('button', { name: 'Show Recent transactions' }));
  fireEvent.click(again.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Arrange the dashboard' })).toBeNull());
  expect(titles()).toEqual(['Asset allocation', 'Top holdings']);
  const [mine] = savedLayouts().layouts;
  expect(mine).toMatchObject({ name: 'Layout 1', hidden: ['transactions'] });
  expect(document.cookie).toContain(`uw_dashboard_layout=${mine.id}`);

  // Half a phone's width: the card shares a line there with the next half card.
  fireEvent.click(screen.getByRole('button', { name: 'Arrange' }));
  const third = within(screen.getByRole('region', { name: 'Arrange the dashboard' }));
  const width = third.getByRole('button', { name: 'Half width for Asset allocation on a phone' });
  expect(width).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(width);
  expect(width).toHaveAttribute('aria-pressed', 'true');
  // Shown at once as on a phone: half the width.
  expect(width.closest('li').className).toContain('half');
  fireEvent.click(third.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Arrange the dashboard' })).toBeNull());
  expect(savedLayouts().layouts[0].phoneHalf).toEqual(['allocation']);
  const allocation = screen.getByRole('heading', { name: 'Asset allocation' });
  expect(allocation.closest('[class*="cell"]').className).toContain('phoneHalf');
});

it('shows the figures and the holdings columns in the order picked', () => {
  show({ isMine: true, options: { kpis: { stats: ['cash', 'investments'] }, holdings: { columns: ['value', 'return'] } } });
  const metrics = screen.getByRole('region', { name: 'Portfolio metrics' });
  const text = metrics.textContent;
  expect(text.indexOf('Cash')).toBeLessThan(text.indexOf('Investments'));
  expect(text).not.toContain('Dividends earned');
});

it('ranks the Watchlist and shows only the columns picked, in their order', async () => {
  const time = new Date().toISOString();
  const quotes = {
    AAA: { price: 10, currency: 'USD', dayChangePct: -2, marketTime: time },
    BBB: { price: 20, currency: 'USD', dayChangePct: 3, marketTime: time },
  };
  vi.stubGlobal('fetch', async () => Response.json({ quotes }));
  const dashboard = {
    isMine: true,
    options: { watchlist: { sort: 'today', columns: ['today'] } },
  };
  render(
    <PreferencesProvider initialUser={{ id: 'u', watchlist: ['AAA', 'BBB'], dashboard }}>
      <DashboardClient fxRate={{ rate: 1.4 }} />
    </PreferencesProvider>
  );
  const list = within(screen.getByRole('list', { name: 'Watchlist' }));
  expect(await list.findByText('+3.00%')).toBeInTheDocument();
  // Today's biggest gain first, and no price.
  expect(list.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
    '/positions/BBB',
    '/positions/AAA',
  ]);
  expect(list.queryByText(/\$20/)).toBeNull();
});

it('always shows the column a list is ranked by, locked in the settings', async () => {
  show({ isMine: true, options: { holdings: { sort: 'return', columns: ['today'] } } });
  fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
  const dialog = within(screen.getByRole('dialog', { name: 'Layouts' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Settings for Top holdings' }));
  const columns = within(dialog.getByRole('group', { name: 'Columns in Top holdings' }));
  // All time is not picked but shows, last, and cannot be turned off.
  expect(columns.getByRole('button', { name: /All time/ })).toHaveAccessibleName('2. All time, ranked by this');
  expect(columns.getByRole('button', { name: /Value/ })).toHaveAttribute('aria-pressed', 'false');
  // Tapping it moves it last: here, after Value.
  fireEvent.click(columns.getByRole('button', { name: /Value/ }));
  fireEvent.click(columns.getByRole('button', { name: /All time/ }));
  expect(columns.getByRole('button', { name: /All time/ })).toHaveAccessibleName('3. All time, ranked by this');
  // Ranked by value instead: All time stays, as it is now picked; Value is the locked one.
  fireEvent.click(within(dialog.getByRole('group', { name: 'Rank by in Top holdings' })).getByRole('button', { name: 'Value' }));
  expect(columns.getByRole('button', { name: /Value/ })).toHaveAccessibleName('2. Value, ranked by this');
  expect(columns.getByRole('button', { name: /All time/ })).toHaveAccessibleName('3. All time');
  fireEvent.click(dialog.getByRole('button', { name: 'Save layout' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(savedLayouts().layouts[0].options.holdings).toMatchObject({ columns: ['today', 'value', 'return'] });
});
