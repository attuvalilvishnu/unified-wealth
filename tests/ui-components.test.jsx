import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
  useRouter: () => ({
    push: vi.fn(),
    refresh: vi.fn(),
  }),
}));

import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { TopNav } from '@/components/layout/TopNav';
import { DashboardClient } from '@/components/dashboard/DashboardClient';
import { HoldingsView } from '@/components/holdings/HoldingsView';
import { AccountsView } from '@/components/accounts/AccountsView';
import { TransactionsView } from '@/components/transactions/TransactionsView';
import { SettingsView } from '@/components/settings/SettingsView';
import { PortfolioBreakdownView } from '@/components/portfolio/PortfolioBreakdownView';
import {
  SAMPLE_ACCOUNTS,
  SAMPLE_CONNECTIONS,
  SAMPLE_FX_RATE,
  SAMPLE_HOLDINGS,
  SAMPLE_SNAPSHOTS,
  SAMPLE_TRANSACTIONS,
} from '@/lib/sample/portfolioSample';

describe('Responsive UI & financial component rendering', () => {
  it('renders DashboardClient with CAD/USD toggle, KPIs, charts, and incomplete cost basis note', () => {
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <DashboardClient
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          transactions={SAMPLE_TRANSACTIONS}
          snapshots={SAMPLE_SNAPSHOTS}
          connections={SAMPLE_CONNECTIONS}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );

    expect(screen.getByText('Dashboard Overview')).toBeInTheDocument();
    expect(screen.getByText('Total Portfolio Value')).toBeInTheDocument();
    expect(screen.getByText(/7\/8 holdings w\/ cost basis/)).toBeInTheDocument();
    expect(screen.getByText(/1 USD = 1\.4320 CAD/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'USD' }));
    expect(screen.getByText(/Total \(USD\)/)).toBeInTheDocument();
  });

  it('filters HoldingsView by search and currency and toggles mobile drawer in TopNav', () => {
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <TopNav alertCount={1} />
        <HoldingsView
          initialHoldings={SAMPLE_HOLDINGS}
          accounts={SAMPLE_ACCOUNTS}
          fxRate={SAMPLE_FX_RATE}
        />
      </PreferencesProvider>
    );

    // Search for XEQT.TO
    const searchInput = screen.getByRole('searchbox', { name: 'Search holdings' });
    fireEvent.change(searchInput, { target: { value: 'XEQT' } });
    expect(screen.getByText(/1 of 8 positions/)).toBeInTheDocument();

    // Open mobile navigation drawer
    fireEvent.click(screen.getByLabelText('Open navigation menu'));
    expect(screen.getByLabelText('Mobile navigation')).toBeInTheDocument();
  });

  it('renders AccountsView, TransactionsView, and SettingsView cleanly', () => {
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <AccountsView connections={SAMPLE_CONNECTIONS} accounts={SAMPLE_ACCOUNTS} />
        <TransactionsView transactions={SAMPLE_TRANSACTIONS} />
        <SettingsView connections={SAMPLE_CONNECTIONS} csvHistory={[]} />
      </PreferencesProvider>
    );

    expect(screen.getByText('Accounts & Brokerages')).toBeInTheDocument();
    expect(screen.getByText('Transactions')).toBeInTheDocument();
    expect(screen.getByText('Settings')).toBeInTheDocument();
    expect(screen.getByText(/Missing historical transactions are never estimated/i)).toBeInTheDocument();
  });

  it('renders PortfolioBreakdownView with brokerage tabs, ring chart, and consolidated holdings', () => {
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <PortfolioBreakdownView
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          snapshots={SAMPLE_SNAPSHOTS}
          transactions={SAMPLE_TRANSACTIONS}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );

    expect(screen.getByText('Portfolio Breakdown')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'All' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Wealthsimple' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Questrade' })).toBeInTheDocument();

    const periodSelect = screen.getByLabelText('Return timeframe');
    expect(periodSelect).toHaveValue('ALL');
    fireEvent.change(periodSelect, { target: { value: 'TODAY' } });
    expect(periodSelect).toHaveValue('TODAY');

    fireEvent.click(screen.getByRole('tab', { name: 'Wealthsimple' }));
    expect(screen.getByRole('tab', { name: 'Wealthsimple' })).toHaveAttribute('aria-selected', 'true');
  });
});
