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
    fetch.mockImplementation(async () => Response.json({ access: 'none' }));
    show({ hasPortfolio: false, brokerAccess: 'requested' });
    expect(screen.getByText(/Waiting for the admin/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw request' }));
    expect(await screen.findByRole('button', { name: 'Ask for broker access' })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith('/api/broker-access', { method: 'DELETE' });
  });

  it('opens the statement import from the card', () => {
    show({ hasPortfolio: false, brokerAccess: 'none' });
    fireEvent.click(screen.getByRole('button', { name: 'Import a brokerage statement' }));
    expect(screen.getByRole('dialog', { name: 'Import a brokerage statement' })).toBeInTheDocument();
    expect(screen.getByText('Choose a statement from your brokerage (.pdf)')).toBeInTheDocument();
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
