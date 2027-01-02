import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { WatchButton } from '@/components/watchlist/WatchButton';
import { WatchlistClient } from '@/components/watchlist/WatchlistClient';

const push = vi.hoisted(() => vi.fn());
const ensurePush = vi.hoisted(() => vi.fn());
vi.mock('@/lib/push/client', () => ({ ensurePush }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

const held = { ticker: 'XEQT.TO', securityName: 'iShares All-Equity', assetType: 'ETF', currency: 'CAD', currentPrice: 41 };
const below = { id: 'a', symbol: 'XEQT.TO', currency: 'CAD', when: 'below', price: 38, pct: -5 };
const above = { ...below, id: 'b', when: 'above', price: 42.6, pct: 6.5 };
const quote = (price, dayChangePct, currency, name) => ({
  price, dayChangePct, currency, name, marketTime: new Date().toISOString(),
});

let save;
beforeEach(() => {
  // These open on Newest; My list (the first tab) has its own tests below
  window.localStorage.setItem('uw_watchlist_group_v1', 'none');
  save = vi.fn();
  push.mockClear();
  const quotes = {
    'XEQT.TO': quote(40, -0.5, 'CAD'),
    AAPL: quote(200, 1.25, 'USD', 'Apple Inc.'),
    MSFT: quote(400, 3, 'USD', 'Microsoft'),
  };
  const profiles = {
    'XEQT.TO': { type: 'ETF', category: 'Global Equity', sector: 'Broad market' },
    AAPL: { type: 'Stock', category: null, sector: 'Information Technology' },
    MSFT: { type: 'Stock', category: null, sector: 'Information Technology' },
    QQQ: { type: 'ETF', category: 'Large Growth', sector: 'Information Technology', merPct: 0.2 },
    QQQM: { type: 'ETF', category: 'Large Growth', sector: 'Information Technology', merPct: 0.15 },
  };
  vi.stubGlobal('fetch', async (url, options) => {
    if (url === '/api/portfolio') return Response.json({ holdings: [held] });
    if (url.startsWith('/api/instruments/quotes')) return Response.json({ quotes });
    if (url.startsWith('/api/instruments/profiles')) return Response.json({ profiles });
    return Response.json(save(url, options.method, JSON.parse(options.body)));
  });
});
afterEach(() => vi.unstubAllGlobals());

const show = (user) =>
  render(
    <PreferencesProvider initialUser={{ id: 'u', ...user }}>
      <WatchlistClient holdings={[held]} />
    </PreferencesProvider>
  );
const rows = () =>
  within(screen.getByRole('list', { name: 'Watchlist' })).getAllByRole('listitem');
const symbols = () =>
  rows().map((row) => within(row).getByRole('link').getAttribute('href').split('/').at(-1));

// A tab by its name; its count follows it
const tab = (name) => screen.getAllByRole('button', { name: new RegExp(`^${name}`) })[0];
const SEARCH = 'Search your list, or add a stock or ETF';
// One choice in the Filter menu, which stays open; All is in each of its sections
const filterPick = (section, label) => {
  if (!screen.queryByRole('listbox', { name: 'Filter' })) fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
  const options = screen.getAllByRole('option', { name: new RegExp(`^${label}`) });
  fireEvent.click(options.length > 1 ? options[{ Alerts: 0, Type: 1, Portfolio: 2 }[section]] : options[0]);
};

it('shows the last added first, with their prices and alerts', async () => {
  show({ watchlist: ['MSFT', 'AAPL', 'XEQT.TO'], priceAlerts: [above, below, { ...below, id: 'c', symbol: 'MSFT', currency: 'USD', price: 396 }] });
  expect(await screen.findByText('Apple Inc.')).toBeInTheDocument();
  expect(symbols()).toEqual(['XEQT.TO', 'AAPL', 'MSFT']);
  const xeqt = rows()[0];
  expect(xeqt).toHaveTextContent('$40.00 CAD');
  expect(xeqt).toHaveTextContent('-0.50% today');
  expect(xeqt).toHaveTextContent('-5%$38.00+6.5%$42.605.0% away');
  expect(within(xeqt).getByRole('button', { name: /^Remove XEQT below/ }).className).toMatch(/savedDown/);
  expect(within(xeqt).getByRole('button', { name: /^Remove XEQT above/ }).className).toMatch(/savedUp/);
});

it('adds a stock that is not owned, and removes it', async () => {
  show({});
  expect(screen.getByText('Nothing here yet')).toBeInTheDocument();
  // Typed in the one search box; the search is not reachable here, so the typed symbol is offered
  const add = async (value) => {
    fireEvent.change(screen.getByRole('searchbox', { name: SEARCH }), { target: { value } });
    fireEvent.click(await screen.findByRole('button', { name: `Add ${value.toUpperCase()}` }));
  };
  await add('nope');
  expect(await screen.findByRole('alert')).toHaveTextContent('No live price found for NOPE');
  expect(save).not.toHaveBeenCalled();
  save.mockReturnValue({ watchlist: ['AAPL'], priceAlerts: [] });
  await add('aapl');
  expect(await screen.findByText('AAPL added.')).toBeInTheDocument();
  expect(save).toHaveBeenLastCalledWith('/api/profile', 'PATCH', { watch: { symbol: 'AAPL', on: true } });
  // One on the list is found in it, not offered again
  fireEvent.change(screen.getByRole('searchbox', { name: SEARCH }), { target: { value: 'aapl' } });
  await waitFor(() => expect(symbols()).toEqual(['AAPL']));
  expect(screen.queryByRole('button', { name: 'Add AAPL' })).toBeNull();
  fireEvent.change(screen.getByRole('searchbox', { name: SEARCH }), { target: { value: '' } });
  expect(push).not.toHaveBeenCalled();
  save.mockReturnValue({ watchlist: [], priceAlerts: [] });
  fireEvent.click(screen.getByRole('button', { name: 'Remove AAPL from your watchlist' }));
  expect(await screen.findByText('Nothing here yet')).toBeInTheDocument();
});

it('asks before removing one with alerts, then removes both', async () => {
  show({ watchlist: ['XEQT.TO'], priceAlerts: [below, above] });
  const removeButton = () => screen.getByRole('button', { name: 'Remove XEQT from your watchlist' });
  fireEvent.click(removeButton());
  expect(screen.getByText('This also removes its 2 price alerts.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(removeButton());
  save.mockReturnValue({ watchlist: [], priceAlerts: [] });
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
  expect(await screen.findByText('Nothing here yet')).toBeInTheDocument();
  expect(save.mock.calls.map((call) => call[2])).toEqual([{ watch: { symbol: 'XEQT.TO', on: false } }]);
});

it('has a star outside the list that adds a stock, and asks before removing its alerts', async () => {
  save.mockReturnValue({ watchlist: ['XEQT.TO'], priceAlerts: [below] });
  render(
    <PreferencesProvider initialUser={{ id: 'u' }}>
      <WatchButton symbol="XEQT.TO" />
    </PreferencesProvider>
  );
  const star = screen.getByRole('button', { name: 'XEQT on your watchlist' });
  fireEvent.click(star);
  await waitFor(() => expect(star).toHaveAttribute('aria-pressed', 'true'));
  expect(save).toHaveBeenCalledWith('/api/profile', 'PATCH', { watch: { symbol: 'XEQT.TO', on: true } });
  fireEvent.click(star);
  expect(screen.getByText('This also removes its price alert.')).toBeInTheDocument();
  save.mockReturnValue({ watchlist: [], priceAlerts: [] });
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
  await waitFor(() => expect(star).toHaveAttribute('aria-pressed', 'false'));
});

it('removes all alerts of a stock at once in its window and keeps the stock', async () => {
  const other = { ...below, id: 'c', symbol: 'AAPL' };
  show({ watchlist: ['AAPL', 'XEQT.TO'], priceAlerts: [below, above, other] });
  await screen.findByText('$40.00');
  // The bell sits beside the symbol, with how many are set
  const bell = screen.getByRole('button', { name: 'XEQT: Price alerts (2)' });
  expect(bell).toHaveTextContent('2');
  // And beside it, one tap removes them all
  expect(screen.queryByRole('button', { name: 'Remove VFV alerts' })).toBeNull();
  save.mockReturnValueOnce({ watchlist: ['AAPL', 'XEQT.TO'], priceAlerts: [below, above] });
  fireEvent.click(screen.getByRole('button', { name: 'Remove AAPL alerts' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove AAPL alerts' })).toBeNull());
  expect(save).toHaveBeenLastCalledWith('/api/price-alerts', 'DELETE', { symbol: 'AAPL' });
  expect(screen.getByRole('button', { name: 'Remove XEQT alerts' })).toBeInTheDocument();
  // In the window too
  fireEvent.click(bell);
  const dialog = within(screen.getByRole('dialog', { name: 'XEQT price alert' }));
  save.mockReturnValue({ watchlist: ['AAPL', 'XEQT.TO'], priceAlerts: [] });
  fireEvent.click(dialog.getByRole('button', { name: 'Remove all 2 alerts' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Remove XEQT (above|below)/ })).toBeNull());
  expect(save).toHaveBeenCalledWith('/api/price-alerts', 'DELETE', { symbol: 'XEQT.TO' });
  expect(dialog.queryByRole('button', { name: /^Remove all/ })).toBeNull();
  expect(symbols()).toEqual(['XEQT.TO', 'AAPL']);
});

it('saves an alert on a tap, removes it on the next, and adds a typed price', async () => {
  ensurePush.mockResolvedValue({ here: false, anywhere: true });
  show({ watchlist: ['XEQT.TO'] });
  await screen.findByText('$40.00');
  fireEvent.click(screen.getByRole('button', { name: 'XEQT: Set a price alert' }));
  const dialog = within(screen.getByRole('dialog', { name: 'XEQT price alert' }));
  // No Save button: a tap saves at once
  expect(dialog.queryByRole('button', { name: 'Save alerts' })).toBeNull();
  save.mockReturnValueOnce({ watchlist: ['XEQT.TO'], priceAlerts: [below] });
  fireEvent.click(dialog.getByRole('button', { name: 'Add -5% at $38.00' }));
  // A browser that refuses notifications does not stop the alert.
  expect(await dialog.findByText(/your other device does/)).toBeInTheDocument();
  expect(dialog.getByText('Saved')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'XEQT: Price alerts (1)' })).toHaveTextContent('1');
  expect(save.mock.calls[0]).toEqual(['/api/price-alerts', 'POST', { symbol: 'XEQT.TO', currency: 'CAD', alerts: [{ price: 38, pct: -5 }] }]);
  // Own %: the changes beside it save on a tap too
  fireEvent.change(dialog.getByLabelText('Your own %'), { target: { value: '6.5' } });
  save.mockReturnValueOnce({ watchlist: ['XEQT.TO'], priceAlerts: [below, above] });
  fireEvent.click(dialog.getByRole('button', { name: 'Add +6.5% at $42.60' }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(save.mock.calls[1][2].alerts).toEqual([{ price: 42.6, pct: 6.5 }]);
  // What is set is highlighted in its place among the changes.
  const changes = within(dialog.getByRole('group', { name: 'Changes to be told about' }));
  await waitFor(() =>
    expect(changes.getAllByRole('button').map((b) => b.textContent.split('$')[0])).toEqual(['-10%', '-5%', '+5%', '+6.5%', '+10%'])
  );
  // A tap on one that is set removes it
  save.mockReturnValueOnce({ watchlist: ['XEQT.TO'], priceAlerts: [above] });
  fireEvent.click(changes.getByRole('button', { name: 'Remove XEQT below $38.00 (-5%)' }));
  await waitFor(() => expect(changes.getByRole('button', { name: 'Add -5% at $38.00' })).toBeInTheDocument());
  expect(save).toHaveBeenLastCalledWith('/api/price-alerts', 'DELETE', { id: 'a' });
  // A price typed in is saved with Add
  const add = dialog.getByRole('button', { name: 'Add' });
  expect(add).toBeDisabled();
  fireEvent.change(dialog.getByLabelText('Or a price in CAD'), { target: { value: '36' } });
  expect(dialog.getByText('A drop of 10.0% from now.')).toBeInTheDocument();
  save.mockReturnValueOnce({ watchlist: ['XEQT.TO'], priceAlerts: [above, { ...below, id: 'd', price: 36, pct: null }] });
  fireEvent.click(add);
  await waitFor(() => expect(dialog.getByLabelText('Or a price in CAD')).toHaveValue(null));
  expect(save).toHaveBeenLastCalledWith('/api/price-alerts', 'POST', { symbol: 'XEQT.TO', currency: 'CAD', alerts: [{ price: 36 }] });
  fireEvent.click(dialog.getByRole('button', { name: 'Close modal' }));
  save.mockReturnValue({ watchlist: ['XEQT.TO'], priceAlerts: [] });
  fireEvent.click(screen.getByRole('button', { name: 'Remove XEQT above $42.60 (+6.5%)' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Remove XEQT above/ })).toBeNull());
  // Without its alerts it is still on the list.
  expect(symbols()).toEqual(['XEQT.TO']);
});

it('keeps the alert window open under Alerts when its last alert is removed', async () => {
  window.localStorage.setItem('uw_watchlist_view_v1', 'alerts');
  show({ watchlist: ['AAPL', 'XEQT.TO'], priceAlerts: [below] });
  await screen.findByText('$40.00');
  expect(symbols()).toEqual(['XEQT.TO']);
  fireEvent.click(screen.getByRole('button', { name: 'XEQT: Price alerts (1)' }));
  const dialog = within(screen.getByRole('dialog', { name: 'XEQT price alert' }));
  save.mockReturnValue({ watchlist: ['AAPL', 'XEQT.TO'], priceAlerts: [] });
  fireEvent.click(dialog.getByRole('button', { name: 'Remove XEQT below $38.00 (-5%)' }));
  await waitFor(() => expect(dialog.getByRole('button', { name: 'Add -5% at $38.00' })).toBeInTheDocument());
  expect(screen.getByRole('dialog', { name: 'XEQT price alert' })).toBeInTheDocument();
  // Closed, it leaves the Alerts list
  fireEvent.click(dialog.getByRole('button', { name: 'Close modal' }));
  await waitFor(() => expect(screen.queryByRole('list', { name: 'Watchlist' })).toBeNull());
  window.localStorage.removeItem('uw_watchlist_view_v1');
});

it('shows only ETFs or stocks, and groups stocks and ETFs by sector, the last added first', async () => {
  window.localStorage.setItem('uw_watchlist_group_v1', 'none');
  window.localStorage.removeItem('uw_watchlist_kind_v1');
  show({ watchlist: ['MSFT', 'XEQT.TO', 'AAPL'], priceAlerts: [] });
  expect(await screen.findByText('Apple Inc.')).toBeInTheDocument();
  const groupSymbols = (name) =>
    within(screen.getByRole('list', { name: `Watchlist: ${name}` }))
      .getAllByRole('link')
      .map((link) => link.getAttribute('href').split('/').at(-1));
  expect(screen.queryByRole('button', { name: 'Type' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Category' })).toBeNull();
  // An ETF says its category under its name
  expect(rows()[1]).toHaveTextContent('ETF · Global Equity');
  expect(rows()[0]).not.toHaveTextContent('ETF ·');
  // All by default
  expect(screen.getByRole('button', { name: 'Filter' })).toHaveTextContent(/^Filter$/);
  const pickKind = (label) => filterPick('Type', label);
  fireEvent.click(tab('Sector'));
  await waitFor(() => expect(groupSymbols('Information Technology')).toEqual(['AAPL', 'MSFT']));
  expect(groupSymbols('Broad market')).toEqual(['XEQT.TO']);
  // Kept for the next visit
  expect(window.localStorage.getItem('uw_watchlist_group_v1')).toBe('sector');
  // The filter holds whatever the grouping
  pickKind('Stocks');
  expect(groupSymbols('Information Technology')).toEqual(['AAPL', 'MSFT']);
  expect(screen.queryByRole('list', { name: 'Watchlist: Broad market' })).toBeNull();
  fireEvent.click(tab('Newest'));
  expect(symbols()).toEqual(['AAPL', 'MSFT']);
  pickKind('ETFs');
  expect(symbols()).toEqual(['XEQT.TO']);
  pickKind('All');
  expect(symbols()).toEqual(['AAPL', 'XEQT.TO', 'MSFT']);
});

it('puts the one closest to an alert first, those without alerts last', async () => {
  window.localStorage.setItem('uw_watchlist_group_v1', 'none');
  window.localStorage.removeItem('uw_watchlist_view_v1');
  // XEQT at $40 is 5% from $38; MSFT at $400 is 1% from $396
  show({ watchlist: ['MSFT', 'AAPL', 'XEQT.TO'], priceAlerts: [below, { ...below, id: 'c', symbol: 'MSFT', currency: 'USD', price: 396 }] });
  expect(await screen.findByText('Apple Inc.')).toBeInTheDocument();
  fireEvent.click(tab('Closest to alert'));
  await waitFor(() => expect(symbols()).toEqual(['MSFT', 'XEQT.TO', 'AAPL']));
  window.localStorage.setItem('uw_watchlist_group_v1', 'none');
});

it('finds one on the list by its symbol or name', async () => {
  window.localStorage.setItem('uw_watchlist_group_v1', 'none');
  window.localStorage.removeItem('uw_watchlist_kind_v1');
  window.localStorage.removeItem('uw_watchlist_owned_v1');
  window.localStorage.removeItem('uw_watchlist_view_v1');
  show({ watchlist: ['MSFT', 'AAPL', 'XEQT.TO'], priceAlerts: [] });
  expect(await screen.findByText('Apple Inc.')).toBeInTheDocument();
  const find = screen.getByRole('searchbox', { name: SEARCH });
  fireEvent.change(find, { target: { value: 'apple' } });
  expect(symbols()).toEqual(['AAPL']);
  fireEvent.change(find, { target: { value: 'xeqt' } });
  expect(symbols()).toEqual(['XEQT.TO']);
  fireEvent.change(find, { target: { value: 'zzz' } });
  expect(screen.getByText('Nothing on your list matches “zzz”.')).toBeInTheDocument();
  fireEvent.change(find, { target: { value: '' } });
  expect(symbols()).toEqual(['XEQT.TO', 'AAPL', 'MSFT']);
});

it('says which are in your portfolio, and shows only those or only the others', async () => {
  window.localStorage.setItem('uw_watchlist_group_v1', 'none');
  window.localStorage.removeItem('uw_watchlist_kind_v1');
  window.localStorage.removeItem('uw_watchlist_owned_v1');
  show({ watchlist: ['AAPL', 'XEQT.TO'], priceAlerts: [] });
  expect(await screen.findByText('Apple Inc.')).toBeInTheDocument();
  const [xeqt, aapl] = rows();
  // A briefcase on the logo, without words
  expect(within(xeqt).getByRole('img', { name: 'In your portfolio' })).toBeInTheDocument();
  expect(xeqt).not.toHaveTextContent('In your portfolio');
  expect(within(aapl).queryByRole('img', { name: 'In your portfolio' })).toBeNull();
  const pick = (label, section = 'Portfolio') => filterPick(section, label);
  pick('In your portfolio');
  expect(symbols()).toEqual(['XEQT.TO']);
  pick('Not in your portfolio');
  expect(symbols()).toEqual(['AAPL']);
  // With the other filter: not held and an ETF is nothing here
  pick('ETFs', 'Type');
  expect(screen.getByText('Nothing on your list matches these filters.')).toBeInTheDocument();
  pick('All', 'Type');
  pick('All');
});

it('points out a fund that does the same job for less', async () => {
  window.localStorage.setItem('uw_watchlist_group_v1', 'none');
  window.localStorage.removeItem('uw_watchlist_kind_v1');
  window.localStorage.removeItem('uw_watchlist_owned_v1');
  show({ watchlist: ['AAPL', 'QQQ'], priceAlerts: [] });
  const note = await screen.findByText(/Cheaper twin:/);
  expect(note.closest('p')).toHaveTextContent(
    'Cheaper twin: QQQM follows the same Nasdaq-100, in USD for 0.15% a year, not 0.20% for QQQ.'
  );
  // The twin's name opens its page
  expect(screen.getByRole('link', { name: 'QQQM' })).toHaveAttribute('href', '/positions/QQQM');
  // Not owned: nothing about selling to switch
  expect(note.closest('p')).not.toHaveTextContent('Selling');
  expect(rows()[1]).not.toHaveTextContent('Cheaper twin');
});

it('picks from the list to compare', async () => {
  show({ watchlist: ['MSFT', 'AAPL', 'XEQT.TO'] });
  expect(await screen.findByText('Apple Inc.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
  const picks = within(screen.getByRole('list', { name: 'Watchlist' })).getAllByRole('checkbox');
  fireEvent.click(picks[0]);
  fireEvent.click(picks[1]);
  const bar = screen.getByRole('region', { name: 'Compare' });
  fireEvent.click(within(bar).getByRole('button', { name: 'Compare (2)' }));
  const panel = screen.getByRole('dialog', { name: 'Compare' });
  expect(within(panel).getByRole('link', { name: 'See full comparison' })).toHaveAttribute(
    'href',
    '/plan?tab=securities&compare=XEQT.TO,AAPL'
  );
  expect(push).not.toHaveBeenCalled();
});

it('shows only the stocks that have price alerts, picked in Filter', async () => {
  window.localStorage.setItem('uw_watchlist_group_v1', 'none');
  window.localStorage.removeItem('uw_watchlist_kind_v1');
  window.localStorage.removeItem('uw_watchlist_owned_v1');
  window.localStorage.removeItem('uw_watchlist_view_v1');
  show({ watchlist: ['MSFT', 'AAPL', 'XEQT.TO'], priceAlerts: [below, { ...below, id: 'c', symbol: 'MSFT', currency: 'USD', price: 396 }] });
  expect(await screen.findByText('Apple Inc.')).toBeInTheDocument();
  filterPick('Alerts', 'With price alerts');
  expect(symbols()).toEqual(['XEQT.TO', 'MSFT']);
  expect(screen.getByRole('button', { name: 'Filter' })).toHaveTextContent('Filter · 1');
  // Kept for the next visit
  expect(window.localStorage.getItem('uw_watchlist_view_v1')).toBe('alerts');
  filterPick('Alerts', 'All');
  expect(symbols()).toEqual(['XEQT.TO', 'AAPL', 'MSFT']);
  window.localStorage.removeItem('uw_watchlist_view_v1');
});

it('shows CAD prices in US dollars with the page in USD, and keeps a typed alert in CAD', async () => {
  save.mockReturnValue({ watchlist: ['XEQT.TO'], priceAlerts: [{ ...below, id: 'e', price: 37.5, pct: null }] });
  render(
    <PreferencesProvider initialUser={{ id: 'u', watchlist: ['XEQT.TO'], priceAlerts: [] }} initialCurrency="USD">
      <WatchlistClient holdings={[held]} fxRate={{ rate: 1.25 }} />
    </PreferencesProvider>
  );
  // $40.00 CAD is $32.00 US
  expect(await screen.findByText('$32.00')).toBeInTheDocument();
  expect(rows()[0]).not.toHaveTextContent('CAD');
  fireEvent.click(screen.getByRole('button', { name: 'XEQT: Set a price alert' }));
  const dialog = within(screen.getByRole('dialog', { name: 'XEQT price alert' }));
  expect(dialog.getByText('Now $32.00 USD')).toBeInTheDocument();
  expect(screen.getByRole('dialog')).not.toHaveTextContent('CAD');
  // $30 US is $37.50 CAD, the currency the alert is checked in
  fireEvent.change(dialog.getByLabelText('Or a price in USD'), { target: { value: '30' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Add' }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(save.mock.calls[0]).toEqual(['/api/price-alerts', 'POST', { symbol: 'XEQT.TO', currency: 'CAD', alerts: [{ price: 37.5 }] }]);
});

it('My list: adds from a row, keeps its own order, and takes one off without unwatching it', async () => {
  save.mockImplementation((url, method, body) => body);
  show({ watchlist: ['MSFT', 'AAPL', 'XEQT.TO'], myList: { order: ['MSFT'] } });
  expect(await screen.findByText('Apple Inc.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Add AAPL to My list' }));
  await waitFor(() => expect(save).toHaveBeenCalledWith('/api/profile', 'PATCH', { myList: { order: ['AAPL', 'MSFT'] } }));
  fireEvent.click(tab('My list'));
  await waitFor(() => expect(symbols()).toEqual(['AAPL', 'MSFT']));
  // Down one by the handle's arrow key
  fireEvent.keyDown(screen.getByRole('button', { name: /Move AAPL/ }), { key: 'ArrowDown' });
  await waitFor(() => expect(symbols()).toEqual(['MSFT', 'AAPL']));
  expect(save).toHaveBeenLastCalledWith('/api/profile', 'PATCH', { myList: { order: ['MSFT', 'AAPL'] } });
  fireEvent.click(screen.getByRole('button', { name: 'Take MSFT off My list' }));
  await waitFor(() => expect(symbols()).toEqual(['AAPL']));
  // Still watched: under Newest
  fireEvent.click(tab('Newest'));
  expect(symbols()).toEqual(['XEQT.TO', 'AAPL', 'MSFT']);
  window.localStorage.setItem('uw_watchlist_group_v1', 'none');
});
