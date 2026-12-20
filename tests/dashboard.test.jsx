import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => '/dashboard',
  useSearchParams: () => new URLSearchParams(),
}));

import { TopNav } from '@/components/layout/TopNav';
import { DashboardClient } from '@/components/dashboard/DashboardClient';
import { PreferencesProvider, usePreferences } from '@/components/layout/PreferencesContext';
import {
  SAMPLE_ACCOUNTS,
  SAMPLE_FX_RATE,
  SAMPLE_HOLDINGS,
  SAMPLE_SNAPSHOTS,
  SAMPLE_TRANSACTIONS,
} from '@/lib/sample/portfolioSample';
import { computeEstimatedAccountReturns } from '@/lib/portfolio/calculator';

function HideButton() {
  const { toggleHideBalances } = usePreferences();
  return <button onClick={toggleHideBalances}>toggle hidden</button>;
}

const renderDashboard = (props = {}) =>
  render(
    <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
      <HideButton />
      <main>
        <DashboardClient
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          transactions={SAMPLE_TRANSACTIONS}
          snapshots={SAMPLE_SNAPSHOTS}
          fxRate={SAMPLE_FX_RATE}
          isSample
          {...props}
        />
      </main>
    </PreferencesProvider>
  );

describe('Profile button', () => {
  it('shows no placeholder initials while the profile loads, then the real ones', () => {
    const { unmount } = render(
      <PreferencesProvider userLoading>
        <TopNav />
      </PreferencesProvider>
    );
    expect(screen.getByRole('button', { name: 'Loading profile' }).textContent.trim()).toBe('');
    unmount();
    render(
      <PreferencesProvider initialUser={{ id: 'u', displayName: 'Vera' }}>
        <TopNav />
      </PreferencesProvider>
    );
    expect(screen.getByRole('button', { name: /Vera/ })).toHaveTextContent(/^V/);
  });
});

describe('Dashboard', () => {
  it('hides every money amount when balances are hidden', () => {
    renderDashboard();
    const main = screen.getByRole('main');
    expect(main.textContent).toMatch(/\$\d/);
    fireEvent.click(screen.getByText('toggle hidden'));
    expect(main.textContent).not.toMatch(/\$\d/);
    expect(main.textContent).not.toMatch(/\d @/);
  });

  it('formats the other-currency total', () => {
    renderDashboard();
    const card = screen.getByText('Total Portfolio Value').closest('article');
    expect(card.textContent).toMatch(/\$107,454\.86 USD/);
    expect(card.textContent).not.toMatch(/\d\.\d{3,}/);
  });

  it('draws no chart when there is no recorded history', () => {
    renderDashboard({
      snapshots: SAMPLE_SNAPSHOTS.map((s) => ({ ...s, totalCashCad: null })),
    });
    const tiles = screen.getByRole('region', { name: 'Cash and investment overview' });
    expect(within(tiles).getAllByText('Chart appears once there is enough history')).toHaveLength(2);
    expect(tiles.querySelector('svg')).toBeNull();
  });

  it('counts accounts holding cash and links top holdings', () => {
    renderDashboard();
    const withCash = SAMPLE_ACCOUNTS.filter((a) => a.cashBalance > 0).length;
    expect(screen.getByText(`${withCash} accounts with cash`)).toBeInTheDocument();
    expect(
      screen.getAllByRole('link').some((l) => l.getAttribute('href') === '/holdings/XEQT.TO')
    ).toBe(true);
  });

  it('says when only some accounts are listed', () => {
    const accounts = Array.from({ length: 10 }, (_, i) => ({
      ...SAMPLE_ACCOUNTS[0],
      id: `a-${i}`,
    }));
    renderDashboard({ accounts, holdings: [] });
    const section = screen.getByRole('region', { name: 'Largest accounts' });
    expect(within(section).getByText('8 of 10')).toBeInTheDocument();
  });

  it('gives an account return only when its deposits are covered', () => {
    const account = { id: 'a', currency: 'CAD', cashBalance: 1000, totalBalance: 1000 };
    const returnFor = (totalAmount) =>
      computeEstimatedAccountReturns({
        accounts: [account],
        transactions: [{ accountId: 'a', transactionType: 'DEPOSIT', totalAmount, currency: 'CAD' }],
      })[0].returnPct;
    expect(returnFor(800)).toBeCloseTo(25);
    expect(returnFor(50)).toBeNull();
  });

  it('hides the all-time return when a sizeable account has no deposits on record', () => {
    const accounts = ['a', 'b'].map((id) => ({
      id, brokerageName: 'Questrade', accountName: id, accountType: 'TFSA',
      currency: 'CAD', cashBalance: 1000, totalBalance: 1000,
    }));
    const transactions = [
      { id: 't', accountId: 'a', transactionType: 'DEPOSIT', totalAmount: 1500, currency: 'CAD', transactionDate: '2026-01-01' },
    ];
    renderDashboard({ accounts, holdings: [], transactions });
    expect(screen.getByText('Some older deposits are missing')).toBeInTheDocument();
  });
});
