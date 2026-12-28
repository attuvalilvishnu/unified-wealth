import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardClient } from '@/components/dashboard/DashboardClient';
import { DashboardLiveClient } from '@/components/dashboard/DashboardLiveClient';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { TopNav } from '@/components/layout/TopNav';
import { isGenericCard } from '@/lib/portfolio/dashboardLayout';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push() {}, refresh() {}, prefetch() {} }),
  usePathname: () => '/dashboard',
  useSearchParams: () => new URLSearchParams(),
}));

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.cookie = 'uw_dashboard_layout=; max-age=0; path=/';
});

const show = (user, props = {}) =>
  render(
    <PreferencesProvider initialUser={{ id: 'u', ...user }}>
      <DashboardClient fxRate={{ rate: 1.4 }} {...props} />
    </PreferencesProvider>
  );
const headings = () => screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);

describe('the Dashboard without a portfolio', () => {
  it('knows which cards work without one', () => {
    expect(isGenericCard('watchlist')).toBe(true);
    expect(isGenericCard('price~ab1')).toBe(true);
    for (const id of ['netWorth', 'chart', 'kpis', 'holdings', 'allocation', 'accounts', 'comingUp', 'transactions', 'movers']) {
      expect(isGenericCard(id)).toBe(false);
    }
  });

  it('shows a get-started card instead of the empty portfolio cards', () => {
    show({ hasPortfolio: false, brokerAccess: 'none' });
    expect(screen.getByRole('region', { name: 'Get started' })).toBeInTheDocument();
    for (const title of ['Top holdings', 'Asset allocation', 'Recent transactions', 'Coming up']) {
      expect(headings()).not.toContain(title);
    }
    expect(screen.getByRole('button', { name: 'Import a brokerage statement' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask for broker access' })).toBeInTheDocument();
  });

  it('takes back a request from the card', async () => {
    fetch.mockImplementation(async () => Response.json({ access: 'none', requests: {}, connectable: [] }));
    show({ hasPortfolio: false, brokerAccess: 'requested', brokerRequests: { td: 'requested' }, connectable: [] });
    expect(screen.getByText(/Waiting for the admin/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw request' }));
    expect(await screen.findByRole('button', { name: 'Ask for broker access' })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith('/api/broker-access', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brokerages: ['td'] }),
    });
  });

  it('opens the statement import from the card', () => {
    show({ hasPortfolio: false, brokerAccess: 'none' });
    fireEvent.click(screen.getByRole('button', { name: 'Import a brokerage statement' }));
    expect(screen.getByRole('dialog', { name: 'Import a brokerage statement' })).toBeInTheDocument();
    expect(screen.getByText('Choose statements from your brokerage or plan (.pdf, one or more)')).toBeInTheDocument();
  });

  it('keeps every card once there is a portfolio', () => {
    show({ hasPortfolio: true });
    expect(screen.queryByRole('region', { name: 'Get started' })).toBeNull();
  });

  it('shows no layout switch until a layout is made', () => {
    show({ hasPortfolio: false });
    expect(screen.queryByRole('group', { name: 'Dashboard layout' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('button', { name: '+ New layout' })).toBeInTheDocument();
    expect(dialog.queryByRole('button', { name: 'My layout' })).toBeNull();
  });

  it('offers only the general cards in the layout window', () => {
    show({ hasPortfolio: false });
    fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: '+ New layout' }));
    expect(dialog.getByText('Watchlist')).toBeInTheDocument();
    expect(dialog.queryByText('Top holdings')).toBeNull();
    expect(dialog.queryByText('Recent transactions')).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'Add a card' }));
    expect(dialog.getByRole('button', { name: 'Add Stock price' })).toBeInTheDocument();
    expect(dialog.queryByRole('button', { name: 'Add Target mix' })).toBeNull();
    expect(dialog.queryByText('Another copy of')).toBeNull();
  });

  it('lets the stock price card search for any stock, as there is no largest holding', async () => {
    fetch.mockImplementation(async (url) =>
      String(url).startsWith('/api/instruments/quotes')
        ? Response.json({ quotes: String(url).includes('NOPE') ? {} : { 'VFV.TO': { price: 10, currency: 'CAD' } } })
        : Response.json({})
    );
    show({ hasPortfolio: false, dashboard: { layouts: [{ id: 'mine', name: 'Mine' }] }, dashboardChoice: 'mine' });
    fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Add a card' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Add Stock price' }));
    const picker = dialog.getByRole('combobox', { name: 'Stock or ETF in Stock price' });
    expect(within(picker).queryByRole('option', { name: 'Largest holding' })).toBeNull();
    expect(within(picker).getByRole('option', { name: 'Pick a stock or ETF' })).toBeInTheDocument();

    // A symbol with no price is turned down.
    fireEvent.change(picker, { target: { value: '__search' } });
    fireEvent.change(dialog.getByRole('textbox', { name: 'Search symbol' }), { target: { value: 'NOPE' } });
    fireEvent.submit(dialog.getByRole('textbox', { name: 'Search symbol' }).closest('form'));
    expect(await dialog.findByText(/No live price found for NOPE/)).toHaveAttribute('role', 'alert');
    expect(picker).toHaveValue('');

    fireEvent.change(picker, { target: { value: '__search' } });
    fireEvent.change(dialog.getByRole('textbox', { name: 'Search symbol' }), { target: { value: 'vfv.to' } });
    fireEvent.submit(dialog.getByRole('textbox', { name: 'Search symbol' }).closest('form'));
    await vi.waitFor(() => expect(picker).toHaveValue('VFV.TO'));
    expect(dialog.queryByRole('textbox', { name: 'Search symbol' })).toBeNull();
  });
});

describe('the stock price card without a stock picked', () => {
  it('opens the layout window from the card, and leaves out the portfolio line', async () => {
    fetch.mockImplementation(async (url) =>
      String(url).startsWith('/api/instruments/quotes')
        ? Response.json({ quotes: { 'VFV.TO': { price: 10, currency: 'CAD' } } })
        : Response.json({})
    );
    const layouts = [
      { id: 'mine', name: 'Mine', order: ['price~ab1', 'price~ab2'], options: { 'price~ab2': { symbol: 'VFV.TO' } } },
    ];
    show({ hasPortfolio: false, dashboard: { layouts }, dashboardChoice: 'mine' });
    expect(screen.getByText('No stock or ETF picked for this card yet.')).toBeInTheDocument();
    expect(await screen.findByText('VFV')).toBeInTheDocument();
    expect(screen.queryByText('Not in your portfolio')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Pick one' }));
    expect(screen.getByRole('dialog', { name: 'Layouts' })).toBeInTheDocument();
  });
});

describe('Save in the layout window', () => {
  it('lights up only once something changed', () => {
    show({ hasPortfolio: true, dashboard: { layouts: [{ id: 'mine', name: 'Mine' }] }, dashboardChoice: 'mine' });
    fireEvent.click(screen.getByRole('button', { name: /Customize$/ }));
    const dialog = within(screen.getByRole('dialog'));
    const save = dialog.getByRole('button', { name: 'Save layout' });
    expect(save).toBeDisabled();
    fireEvent.click(dialog.getByRole('button', { name: 'Show Watchlist' }));
    expect(save).toBeEnabled();
    // Back as it was, nothing to save again.
    fireEvent.click(dialog.getByRole('button', { name: 'Show Watchlist' }));
    expect(save).toBeDisabled();
  });
});

describe('Sync and the statement import in the menus', () => {
  it('has no Sync button without a linked brokerage', () => {
    const page = (connections) => (
      <PreferencesProvider initialUser={{ id: 'u', hasPortfolio: true }}>
        <DashboardLiveClient accounts={[]} holdings={[]} transactions={[]} snapshots={[]} connections={connections} fxRate={{ rate: 1.4 }} />
      </PreferencesProvider>
    );
    const { unmount } = render(page([{ id: 'c', provider: 'csv', connectionStatus: 'manual' }]));
    expect(screen.queryByRole('button', { name: 'Sync' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add position' })).toBeInTheDocument();
    unmount();
    render(page([{ id: 's', provider: 'snaptrade', connectionStatus: 'connected' }]));
    expect(screen.getByRole('button', { name: 'Sync' })).toBeInTheDocument();
  });

  it('puts the statement import in the profile menu of a member without a portfolio', () => {
    render(
      <PreferencesProvider initialUser={{ id: 'u', displayName: 'Sam', hasPortfolio: false, brokerAccess: 'none' }}>
        <TopNav />
      </PreferencesProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: /Sam/ }));
    expect(screen.getByRole('menuitem', { name: 'Import a brokerage statement' })).toHaveAttribute(
      'href',
      '/accounts?action=csv'
    );
  });
});
