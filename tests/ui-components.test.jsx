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
    expect(screen.getByText('Questrade - TFSA')).toBeInTheDocument();
    expect(screen.getByText(/7\/8 holdings w\/ cost basis/)).toBeInTheDocument();
    expect(screen.getByText(/1 USD = 1\.4320 CAD/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'USD' }));
    expect(screen.getByText(/Total \(USD\)/)).toBeInTheDocument();

    const allocBtn = screen.getByRole('button', { name: 'Allocation breakdown dimension' });
    fireEvent.click(allocBtn);
    const sectorOpt = screen.getByRole('option', { name: 'By Sector' });
    expect(sectorOpt).toBeInTheDocument();
    fireEvent.click(sectorOpt);
    expect(screen.getByText('Information Technology')).toBeInTheDocument();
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

    // KPI strip & By Symbol view toggle
    expect(screen.getByLabelText('Filtered holdings summary')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'By Symbol' }));
    expect(screen.getByText(/8 of 8 positions \(/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'All Positions' }));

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
        <AccountsView
          connections={SAMPLE_CONNECTIONS}
          accounts={SAMPLE_ACCOUNTS}
          transactions={SAMPLE_TRANSACTIONS}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
        <TransactionsView transactions={SAMPLE_TRANSACTIONS} />
        <SettingsView connections={SAMPLE_CONNECTIONS} csvHistory={[]} />
      </PreferencesProvider>
    );

    expect(screen.getByText('Accounts & Brokerages')).toBeInTheDocument();
    expect(screen.getByText(/Registered Contributions & \d{4} Room/i)).toBeInTheDocument();
    expect(screen.getAllByText('Total Contributed').length).toBeGreaterThanOrEqual(1);

    // Inline account nickname editing works without leaving the page (inside Accounts tab)
    fireEvent.click(screen.getByRole('tab', { name: /^Accounts \(/ }));
    const firstRenameBtn = screen.getAllByRole('button', { name: /^Rename / })[0];
    fireEvent.click(firstRenameBtn);
    const renameInput = screen.getByRole('textbox', { name: /^Nickname for / });
    fireEvent.change(renameInput, { target: { value: 'Core Retirement' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getAllByText('Core Retirement').length).toBeGreaterThanOrEqual(1);

    expect(screen.getByText('Transactions')).toBeInTheDocument();
    expect(screen.getByText('Settings')).toBeInTheDocument();
    expect(screen.getByText(/Missing historical transactions are never estimated/i)).toBeInTheDocument();
  });

  it('renders PortfolioBreakdownView with brokerage tabs, account-type dropdown, Bento KPIs, and holdings table', () => {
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

    expect(screen.getByText('Portfolio Value')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'All' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Wealthsimple' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Questrade' })).toBeInTheDocument();

    const periodBtn = screen.getByRole('button', { name: 'Return timeframe' });
    expect(periodBtn).toHaveTextContent("Today's Return");
    fireEvent.click(periodBtn);
    fireEvent.click(screen.getByRole('option', { name: '1M Return' }));
    expect(periodBtn).toHaveTextContent('1M Return');

    expect(screen.getAllByText('All-Time Return').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('% of portfolio')).toBeInTheDocument();
    expect(screen.getByText('Position')).toBeInTheDocument();
    expect(screen.getAllByText("Today's Return").length).toBeGreaterThanOrEqual(1);

    // Open Showing: account type dropdown and select TFSA
    const filterBtn = screen.getByRole('button', { name: 'Filter by account type' });
    expect(filterBtn).toHaveTextContent('Showing:All Accounts');
    fireEvent.click(filterBtn);

    const listbox = screen.getByRole('listbox', { name: 'Account type options' });
    expect(listbox).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /RRSP/i })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /RESP/i })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /FHSA/i })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Others/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('option', { name: /TFSA/i }));
    expect(screen.getByRole('button', { name: 'Filter by account type' })).toHaveTextContent(
      'Showing:TFSA'
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Wealthsimple' }));
    expect(screen.getByRole('tab', { name: 'Wealthsimple' })).toHaveAttribute('aria-selected', 'true');
  });
});
