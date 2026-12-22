import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DashboardClient } from '@/components/dashboard/DashboardClient';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { DashboardLayoutCard } from '@/components/settings/DashboardLayoutCard';
import { DEFAULT_LAYOUT, optionsOf, readDashboardLayout, rowColumns, sizeOf, toRows, visibleSections } from '@/lib/portfolio/dashboardLayout';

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
afterEach(() => vi.unstubAllGlobals());

// The switch beside the Dashboard title (the window keeps its own).
const bar = () => within(screen.getAllByRole('group', { name: 'Dashboard layout' })[0]);

const show = (dashboard) =>
  render(
    <PreferencesProvider initialUser={{ id: 'u', dashboard }}>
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

it('moves and hides sections, saves them, and switches back to the default', async () => {
  show();
  expect(titles()).toEqual(['Top holdings', 'Asset allocation', 'Recent transactions']);
  fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
  const dialog = within(screen.getByRole('dialog', { name: 'Dashboard layout' }));
  fireEvent.click(dialog.getByRole('button', { name: 'My layout' }));
  const grip = () => dialog.getByRole('button', { name: /^Move Asset allocation/ });
  fireEvent.keyDown(grip(), { key: 'ArrowUp' });
  expect(grip()).toHaveAccessibleName('Move Asset allocation, 5 of 10');
  expect(grip()).toHaveFocus();
  fireEvent.click(dialog.getByRole('button', { name: 'Show Recent transactions' }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  save.mockReturnValueOnce(Response.json({ error: 'No connection.' }, { status: 500 }));
  fireEvent.click(dialog.getByRole('button', { name: 'Save layout' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent('No connection.');
  expect(titles()).toEqual(['Top holdings', 'Asset allocation', 'Recent transactions']);
  fireEvent.click(dialog.getByRole('button', { name: 'Save layout' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  // The Dashboard itself says which layout it uses, and switches without the window.
  expect(bar().getByRole('button', { name: 'My layout' })).toHaveAttribute('aria-pressed', 'true');
  expect(titles()).toEqual(['Asset allocation', 'Top holdings']);
  const { dashboard } = save.mock.calls.at(-1)[0];
  expect(dashboard).toMatchObject({ isMine: true, hidden: ['transactions'] });
  expect(dashboard.order.slice(2, 6)).toEqual(['kpis', 'watchlist', 'allocation', 'holdings']);

  fireEvent.click(bar().getByRole('button', { name: 'Default' }));
  await waitFor(() => expect(titles()).toEqual(['Top holdings', 'Asset allocation', 'Recent transactions']));
  await waitFor(() => expect(bar().getByRole('button', { name: 'My layout' })).toBeEnabled());
  fireEvent.click(bar().getByRole('button', { name: 'My layout' }));
  await waitFor(() => expect(titles()).toEqual(['Asset allocation', 'Top holdings']));
});

it('switches to the default in the window and keeps the own layout', async () => {
  show({ isMine: true, order: ['allocation'], hidden: ['movers'] });
  expect(titles()[0]).toBe('Asset allocation');
  fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
  const dialog = within(screen.getByRole('dialog', { name: 'Dashboard layout' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Default' }));
  // At once, before it is saved.
  expect(titles()[0]).toBe('Top holdings');
  expect(dialog.getByRole('button', { name: 'Save layout' })).toBeDisabled();
  // The window lists the default too, with nothing to change.
  expect(dialog.getAllByRole('listitem').map((li) => li.textContent)[0]).toBe('Net worthFull');
  expect(dialog.getByRole('list').className).toMatch(/readOnly/);
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(save.mock.calls[0][0].dashboard).toMatchObject({ isMine: false });
  expect(save.mock.calls[0][0].dashboard.order[2]).toBe('allocation');
  fireEvent.click(dialog.getByRole('button', { name: 'My layout' }));
  expect(titles()[0]).toBe('Asset allocation');
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  // One that is not saved goes back.
  save.mockReturnValueOnce(Response.json({ error: 'No connection.' }, { status: 500 }));
  fireEvent.click(dialog.getByRole('button', { name: 'Default' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent('No connection.');
  expect(titles()[0]).toBe('Asset allocation');
  expect(dialog.getByRole('button', { name: 'Move Asset allocation, 3 of 10' })).toBeInTheDocument();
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
  render(page(['AAPL', ...'BCDEFG']));
  const list = within(screen.getByRole('list', { name: 'Watchlist' }));
  expect(await list.findByText('-1.25%')).toBeInTheDocument();
  expect(list.getAllByRole('link')).toHaveLength(6);
  expect(list.getAllByRole('link')[0]).toHaveAttribute('href', '/positions/AAPL');
  expect(screen.getByRole('link', { name: 'View all (7)' })).toHaveAttribute('href', '/watchlist');
});

it('drags a section to another place', () => {
  show({ isMine: true });
  fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
  const dialog = within(screen.getByRole('dialog', { name: 'Dashboard layout' }));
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

it('is saved with the login, cleaned up', async () => {
  const updateUser = vi.fn(async () => ({}));
  context.mockResolvedValue({ configured: true, user: { id: 'u' }, supabase: { auth: { updateUser } } });
  const body = JSON.stringify({ dashboard: { isMine: true, order: ['movers', '<b>'], hidden: ['kpis'], more: 'x' } });
  const response = await PATCH(new Request('http://localhost/api/profile', { method: 'PATCH', body }));
  expect(response.status).toBe(200);
  const { dashboard } = updateUser.mock.calls[0][0].data;
  expect(dashboard).toEqual({ isMine: true, order: ['netWorth', 'chart', 'movers', ...DEFAULT_LAYOUT.order.slice(2, -1)], hidden: ['kpis'], sizes: {}, options: {} });
});

it('switches layout from the Dashboard itself, without opening the window', async () => {
  show({ isMine: true, order: ['allocation'] });
  expect(titles()[0]).toBe('Asset allocation');
  const [beside] = screen.getAllByRole('group', { name: 'Dashboard layout' });
  expect(beside.closest('[role="dialog"]')).toBeNull();
  fireEvent.click(within(beside).getByRole('button', { name: 'Default' }));
  expect(titles()[0]).toBe('Top holdings');
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(save.mock.calls[0][0].dashboard).toMatchObject({ isMine: false });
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
      holdings: { count: 10, sort: 'loud' },
      kpis: { stats: ['cash', 'x'] },
      transactions: { type: 'dividends', count: 7 },
      chart: { range: 'ALL' },
    },
  });
  // The chart cannot be a third, and a third is the default of Best and worst.
  expect(layout.sizes).toEqual({ holdings: 'full' });
  expect(layout.options).toEqual({
    holdings: { count: 10 },
    kpis: { stats: ['cash'] },
    transactions: { type: 'dividends' },
    chart: { range: 'ALL' },
  });
  expect(optionsOf(layout, 'holdings')).toEqual({ count: 10, sort: 'value' });
  expect(sizeOf(layout, 'holdings')).toBe('full');
  // The default layout uses the default of each.
  expect(optionsOf({ ...layout, isMine: false }, 'holdings')).toEqual({ count: 5, sort: 'value' });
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

it('sets the width and settings of a card in the window', async () => {
  show({ isMine: true });
  fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
  const dialog = within(screen.getByRole('dialog', { name: 'Dashboard layout' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Settings for Top holdings' }));
  const width = within(dialog.getByRole('group', { name: 'Width of Top holdings' }));
  // Too narrow for its table.
  expect(width.queryByRole('button', { name: '1/3' })).toBeNull();
  fireEvent.click(width.getByRole('button', { name: 'Full' }));
  fireEvent.click(
    within(dialog.getByRole('group', { name: 'How many in Top holdings' })).getByRole('button', { name: '10' })
  );
  fireEvent.click(dialog.getByRole('button', { name: 'Settings for Returns, dividends and cash' }));
  const figures = within(dialog.getByRole('group', { name: 'Figures in Returns, dividends and cash' }));
  fireEvent.click(figures.getByRole('button', { name: 'Investments' }));
  fireEvent.click(figures.getByRole('button', { name: 'Dividends' }));
  // The last one stays.
  expect(figures.getByRole('button', { name: 'Cash' })).toBeDisabled();
  fireEvent.click(dialog.getByRole('button', { name: 'Save layout' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(save.mock.calls.at(-1)[0].dashboard).toMatchObject({
    sizes: { holdings: 'full' },
    options: { holdings: { count: 10 }, kpis: { stats: ['cash'] } },
  });
});

it('resets the own layout to the default, kept once saved', async () => {
  show({ isMine: true, order: ['movers'], hidden: ['kpis'], sizes: { holdings: 'full' }, options: { holdings: { count: 10 } } });
  fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
  const dialog = within(screen.getByRole('dialog', { name: 'Dashboard layout' }));
  const reset = dialog.getByRole('button', { name: 'Reset to default' });
  fireEvent.click(reset);
  expect(reset).toBeDisabled();
  expect(dialog.getAllByRole('listitem')[2]).toHaveTextContent('Returns, dividends and cash');
  expect(dialog.getByRole('button', { name: 'Show Returns, dividends and cash' })).toHaveAttribute('aria-pressed', 'true');
  // Nothing is saved until Save.
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: 'Save layout' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(save.mock.calls.at(-1)[0].dashboard).toEqual({
    isMine: true, order: DEFAULT_LAYOUT.order, hidden: [], sizes: {}, options: {},
  });
});
