import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/dashboard',
  useSearchParams: () => new URLSearchParams(),
}));

import { DashboardClient } from '@/components/dashboard/DashboardClient';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';

const holding = (id, ticker, marketPrice, averageCost) => ({
  id, accountId: 'a', ticker, securityName: ticker, assetType: 'ETF', quantity: 10, currency: 'CAD',
  currentPrice: marketPrice, marketValue: marketPrice * 10, averageCost, costBasisReliable: true,
  brokerageName: 'Questrade', accountName: 'TFSA',
});
const buy = (h) => ({
  id: `buy-${h.id}`, accountId: 'a', ticker: h.ticker, transactionType: 'BUY', quantity: 10,
  price: h.averageCost, totalAmount: -h.averageCost * 10, currency: 'CAD', transactionDate: '2026-01-05',
});
const HOLDINGS = [holding('x', 'XEQT.TO', 120, 100), holding('v', 'VFV.TO', 90, 100)];

const renderDashboard = () =>
  render(
    <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
      <DashboardClient
        accounts={[{
          id: 'a', brokerageName: 'Questrade', accountName: 'TFSA', accountType: 'TFSA',
          currency: 'CAD', cashBalance: 0, totalBalance: 2100,
        }]}
        holdings={HOLDINGS}
        transactions={HOLDINGS.map(buy)}
        snapshots={[]}
        connections={[]}
        fxRate={{ rate: 1.4 }}
      />
    </PreferencesProvider>
  );
const rowOf = (symbol) => screen.getByRole('link', { name: symbol, description: `${symbol}.TO` }).closest('tr');

describe('Top holdings returns', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      Response.json({
        quotes: {
          'XEQT.TO': { price: 120, currency: 'CAD', dayChangePct: -0.8, marketTime: new Date().toISOString() },
          'VFV.TO': { price: 90, currency: 'CAD', dayChangePct: 1.2, marketTime: '2026-01-06T20:00:00Z' },
        },
      })
    ));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows the return today and for all time, and the last market day of one not priced today, named', async () => {
    renderDashboard();
    expect(await screen.findByRole('columnheader', { name: 'Today' })).toBeInTheDocument();
    const cells = (symbol) => within(rowOf(symbol)).getAllByRole('cell').map((c) => c.textContent);
    expect(cells('XEQT')).toEqual(['-$9.68-0.8%', '+$200.00+20.0%', '$1,200.00']);
    expect(cells('VFV')[0]).toMatch(/^\+\$10\.67\+1\.2%.*Jan.*6$/);
    expect(cells('VFV').slice(1)).toEqual(['-$100.00-10.0%', '$900.00']);
  });

  it('leaves the day out when there are no prices', async () => {
    fetch.mockImplementation(async () => Response.json({ quotes: {} }));
    renderDashboard();
    expect(await screen.findByRole('columnheader', { name: 'All time' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Today' })).not.toBeInTheDocument();
  });

  it('picks holdings to compare, as on Holdings, and opens the summary', async () => {
    renderDashboard();
    await screen.findByRole('columnheader', { name: 'Today' });
    const card = rowOf('XEQT').closest('table').parentElement.parentElement;
    fireEvent.click(within(card).getByRole('button', { name: 'Compare' }));
    // While picking, a row's click picks it instead of opening the holding
    fireEvent.click(screen.getByRole('checkbox', { name: 'XEQT' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'VFV' }));
    expect(screen.getByRole('checkbox', { name: 'XEQT' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Compare (2)' }));
    expect(screen.getByRole('dialog', { name: 'Compare' })).toBeInTheDocument();
  });

  it('opens the holdings list on the Portfolio page from View all', () => {
    renderDashboard();
    const links = screen.getAllByRole('link', { name: 'View all' }).map((a) => a.getAttribute('href'));
    expect(links).toContain('/portfolio#holdings');
  });
});
