import { renderToString } from 'react-dom/server';
import React from 'react';
import { act, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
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
import { resetPortfolioView, showPortfolioView } from './helpers/portfolioView';
import {
  SAMPLE_ACCOUNTS,
  SAMPLE_CONNECTIONS,
  SAMPLE_FX_RATE,
  SAMPLE_HOLDINGS,
  SAMPLE_SNAPSHOTS,
  SAMPLE_TRANSACTIONS,
} from '@/lib/sample/portfolioSample';

describe('Responsive UI & financial component rendering', () => {
  it('renders DashboardClient with CAD/USD toggle, total-return KPI, and charts', async () => {
    // Each holding's sectors come from live sources (made up here): every symbol asked for is a
    // technology holding
    const originalFetch = global.fetch;
    global.fetch = vi.fn(async (url) => {
      const symbols = new URL(String(url), 'http://local').searchParams.get('symbols') || '';
      const profiles = Object.fromEntries(
        symbols.split(',').filter(Boolean).map((s) => [s, { type: 'ETF', sectorAllocation: [{ name: 'Information Technology', weightPct: 100 }] }])
      );
      return { ok: true, json: async () => ({ profiles }) };
    });
    const dashboardSnapshots = [
      { ...SAMPLE_SNAPSHOTS[0], snapshotDate: '2024-01-01' },
      ...SAMPLE_SNAPSHOTS,
    ].sort((a, b) => a.snapshotDate.localeCompare(b.snapshotDate));

    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <DashboardClient
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          transactions={SAMPLE_TRANSACTIONS}
          snapshots={dashboardSnapshots}
          connections={SAMPLE_CONNECTIONS}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );

    expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    const editFavoritesButton = screen.getByRole('button', { name: 'Edit favorites' });
    expect(editFavoritesButton.querySelector('svg')).not.toBeNull();
    expect(screen.queryByText('Edit favorites')).not.toBeInTheDocument();
    expect(screen.getByText('Net worth')).toBeInTheDocument();
    expect(screen.getByText('Total return unavailable')).toBeInTheDocument();
    expect(screen.getByText('Questrade - TFSA')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /All accounts/ })).toHaveAttribute(
      'href',
      '/accounts?tab=accounts'
    );
    expect(screen.queryByText('Unrealized Gains')).not.toBeInTheDocument();
    expect(screen.getByText(/1 USD = 1\.4320 CAD/)).toBeInTheDocument();
    expect(screen.queryByText(/All-time return:/)).not.toBeInTheDocument();
    expect(screen.getByText('Some older deposits are missing')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /^Portfolio value from/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'USD' }));
    expect(screen.getByText(/Total \(USD\)/)).toBeInTheDocument();

    const timeframeGroup = screen.getByRole('group', { name: 'Chart range' });
    fireEvent.click(within(timeframeGroup).getByRole('button', { name: 'ALL' }));

    const allocBtn = screen.getByRole('button', { name: 'Allocation breakdown dimension' });
    fireEvent.click(allocBtn);
    const sectorOpt = screen.getByRole('option', { name: 'By sector' });
    expect(sectorOpt).toBeInTheDocument();
    fireEvent.click(sectorOpt);
    expect(await screen.findByText('Information Technology')).toBeInTheDocument();
    global.fetch = originalFetch;
  });

  it('uses the same transaction-based return for portfolio, account, and holding dashboard metrics', () => {
    const account = {
      ...SAMPLE_ACCOUNTS[0],
      id: 'dashboard-return-account',
      accountType: 'TFSA',
      currency: 'CAD',
      cashBalance: 0,
      totalBalance: 110,
    };
    const holdings = [
      {
        id: 'dashboard-return-holding',
        accountId: account.id,
        ticker: 'ABC',
        securityName: 'ABC',
        assetType: 'Equity',
        quantity: 1,
        averageCost: 100,
        costBasisReliable: true,
        currentPrice: 110,
        marketValue: 110,
        currency: 'CAD',
      },
    ];
    const transactions = [
      {
        accountId: account.id,
        ticker: 'CAD',
        transactionType: 'DEPOSIT',
        totalAmount: 100,
        currency: 'CAD',
      },
      {
        accountId: account.id,
        ticker: 'ABC',
        transactionType: 'BUY',
        totalAmount: -100,
        currency: 'CAD',
      },
    ];

    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <DashboardClient
          accounts={[account]}
          holdings={holdings}
          transactions={transactions}
          snapshots={[]}
          connections={[]}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );

    const metrics = screen.getByRole('region', { name: 'Portfolio metrics' });
    // The card: its quick-look button sits beside the figures
    const card = within(metrics).getByRole('button', { name: 'Quick look: Investments' })
      .parentElement;
    expect(card).toHaveTextContent('+$10.00 (+10.00%) total return');
    // Only the total return is shown, not a second percentage for current holdings.
    expect(metrics.textContent.match(/%/g)).toHaveLength(1);
    expect(screen.getByText('+ 10.00% all time')).toBeInTheDocument();
    expect(screen.getByText('Best and worst')).toBeInTheDocument();
    // The same return in Top Holdings and in Best and worst.
    expect(screen.getAllByText('+10.0%')).toHaveLength(2);
  });

  it('opens the Accounts tab when requested in the accounts page URL', () => {
    const account = {
      ...SAMPLE_ACCOUNTS[0],
      brokerageName: 'Wealthsimple',
      accountName: 'Wealthsimple Trade TFSA',
    };
    const accountTransactions = [
      ...SAMPLE_TRANSACTIONS,
      {
        id: 'account-return-deposit',
        accountId: account.id,
        transactionType: 'DEPOSIT',
        totalAmount: 40000,
        currency: account.currency,
      },
    ];

    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <AccountsView
          connections={SAMPLE_CONNECTIONS}
          accounts={[account]}
          holdings={SAMPLE_HOLDINGS}
          transactions={accountTransactions}
          fxRate={SAMPLE_FX_RATE}
          initialTab="accounts"
          isSample
        />
      </PreferencesProvider>
    );

    expect(
      screen.getAllByRole('link', { name: 'TFSA' }).map((link) => link.getAttribute('href'))
    ).toEqual(['/accounts/TFSA', `/accounts/${account.id}`]);
    expect(screen.getByRole('heading', { name: 'TFSA' })).toBeInTheDocument();
    expect(screen.getByText('Wealthsimple - TFSA')).toBeInTheDocument();
    expect(screen.getByText(/[+-] \d+\.\d{2}% all time/)).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Accounts \(/ })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByText('Investment accounts')).toBeInTheDocument();
  });

  it('shows only the masked account number in account details', () => {
    const account = {
      ...SAMPLE_ACCOUNTS[0],
      maskedAccountNumber: '****TLMA',
    };
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <AccountsView
          accounts={[account]}
          transactions={SAMPLE_TRANSACTIONS}
          initialTab="accounts"
          isSample
        />
      </PreferencesProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Account details for TFSA' }));
    const accountDetails = screen.getByRole('dialog', { name: 'Account details' });
    expect(within(accountDetails).getByText('****TLMA')).toBeInTheDocument();
    expect(
      within(accountDetails).queryByRole('button', { name: /account number/i })
    ).not.toBeInTheDocument();
  });

  it('filters HoldingsView by search and currency and toggles mobile drawer in TopNav', () => {
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <TopNav />
        <HoldingsView
          initialHoldings={SAMPLE_HOLDINGS}
          accounts={SAMPLE_ACCOUNTS}
          fxRate={SAMPLE_FX_RATE}
        />
      </PreferencesProvider>
    );

    // Summary
    expect(screen.getByLabelText('Positions summary')).toHaveTextContent('8 positions across 3');

    // Search for XEQT.TO
    const searchInput = screen.getByRole('searchbox', { name: 'Search positions' });
    fireEvent.change(searchInput, { target: { value: 'XEQT' } });
    expect(screen.getByText(/1 of 8 positions/)).toBeInTheDocument();

    // Open mobile navigation drawer
    fireEvent.click(screen.getByLabelText('Open navigation menu'));
    // Portfolio is one tap away on a phone; Positions stays in the side menu.
    const links = (name) =>
      within(screen.getByRole(name === 'Mobile navigation' ? 'complementary' : 'navigation', { name }))
        .getAllByRole('link')
        .map((link) => link.getAttribute('href'));
    expect(links('Mobile quick navigation')).toEqual([
      '/accounts',
      '/portfolio',
      '/watchlist',
      '/plan',
      '/dividends',
    ]);
    expect(links('Mobile navigation')).toContain('/positions');
    // Settings is in the profile menu, not the side menu
    expect(links('Mobile navigation')).not.toContain('/settings');
  });

  it('has a message button whose count follows what was read', () => {
    render(
      <PreferencesProvider initialUser={{ id: 'u', displayName: 'Sam Lee' }}>
        <TopNav unreadMessageCount={3} />
      </PreferencesProvider>
    );
    expect(screen.getByRole('link', { name: 'Messages, 3 unread' })).toHaveAttribute('href', '/community');
    act(() => window.dispatchEvent(new CustomEvent('uw:unread-messages', { detail: 0 })));
    expect(screen.getByRole('link', { name: 'Messages' })).toBeInTheDocument();
  });

  it('shows the Wealthsimple plan in the profile menu once it is set', () => {
    const renderNav = (wealthsimplePlan) =>
      render(
        <PreferencesProvider initialCurrency="CAD" initialUser={{ id: 'u', displayName: 'Sam Lee', wealthsimplePlan }}>
          <TopNav />
        </PreferencesProvider>
      );
    const { unmount } = renderNav({ plan: 'premium', setOn: '2026-12-01T00:00:00Z' });
    fireEvent.click(screen.getByRole('button', { name: /Sam Lee.*CAD View · Premium/ }));
    expect(screen.getByRole('menuitem', { name: /Wealthsimple plan\s*Premium/ })).toHaveAttribute(
      'href',
      '/settings#wealthsimple-plan'
    );
    unmount();

    renderNav(null);
    fireEvent.click(screen.getByRole('button', { name: /Sam Lee/ }));
    expect(screen.queryByRole('menuitem', { name: /Wealthsimple plan/ })).not.toBeInTheDocument();
  });

  it('closes the profile menu on an outside tap and opens a brokerage connection from it', async () => {
    const realFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url, options) => {
      calls.push([String(url), options?.method]);
      if (String(url) === '/api/snaptrade/connect') return Response.json({ error: 'Not now' }, { status: 500 });
      return Response.json({});
    };
    try {
      render(
        <PreferencesProvider initialCurrency="CAD" initialUser={{ id: 'u', displayName: 'Sam Lee' }}>
          <TopNav />
        </PreferencesProvider>
      );
      fireEvent.click(screen.getByRole('button', { name: /Sam Lee/ }));
      expect(screen.getByRole('menu')).toBeInTheDocument();
      fireEvent.pointerDown(screen.getByRole('menu'));
      expect(screen.getByRole('menu')).toBeInTheDocument();
      fireEvent.pointerDown(document.body);
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Sam Lee/ }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Connect a brokerage' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Not now');
      expect(calls).toContainEqual(['/api/snaptrade/connect', 'POST']);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('keeps notifications read on a new device, and shares what this browser had read', async () => {
    const items = ['old', 'new'].map((id, i) => ({
      id,
      category: 'trade',
      title: `Bought ${id}`,
      timestamp: `2026-12-1${8 + i}T12:00:00Z`,
      priority: 'normal',
    }));
    const saved = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, options) => {
      if (String(url) !== '/api/notifications') return Response.json({});
      if (options?.method === 'PATCH') {
        saved.push(JSON.parse(options.body));
        return Response.json({});
      }
      return Response.json({ items, read: { seenAt: Date.parse('2026-12-18T13:00:00Z'), ids: [] } });
    };
    const open = async () => {
      const view = render(
        <PreferencesProvider initialUser={{ id: 'u', displayName: 'Sam Lee' }}>
          <TopNav />
        </PreferencesProvider>
      );
      fireEvent.click(view.container.querySelector('[class*=notifBtn], [aria-label*="otification"]'));
      return view;
    };
    window.localStorage.clear();
    try {
      const { unmount } = await open();
      expect(await screen.findByText('Bought new')).toBeInTheDocument();
      expect(screen.queryByText('Bought old')).not.toBeInTheDocument();
      expect(saved).toEqual([]);
      fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
      expect(saved).toHaveLength(1);
      // Nothing is left to see, so the list closes.
      expect(screen.queryByText('Bought new')).not.toBeInTheDocument();
      expect(screen.queryByText(/All caught up/)).not.toBeInTheDocument();
      unmount();

      // The login did not get it (offline), so the next visit sends it again.
      await open();
      expect(await screen.findByText('All caught up — no unread updates.')).toBeInTheDocument();
      expect(saved.length).toBeGreaterThan(1);
    } finally {
      globalThis.fetch = realFetch;
      window.localStorage.clear();
    }
  });

  it('shows no number on the bell once its unread messages were cleared there', async () => {
    const realFetch = globalThis.fetch;
    const message = (id) => ({
      id, category: 'message', title: `Message ${id}`, timestamp: '2026-12-18T12:00:00Z', priority: 'high',
    });
    let items = [message('a'), message('b')];
    globalThis.fetch = async () => Response.json({ items, read: { seenAt: 0, ids: ['a', 'b'] } });
    const app = (
      <PreferencesProvider initialUser={{ id: 'u', displayName: 'Sam Lee' }}>
        <TopNav unreadMessageCount={2} />
      </PreferencesProvider>
    );
    const container = document.createElement('div');
    document.body.append(container);
    const bell = () => within(container).getByRole('button', { name: /^Notifications/ });
    window.localStorage.clear();
    try {
      // The page arrives from the server first, then loads the list.
      container.innerHTML = renderToString(app);
      expect(bell()).toHaveTextContent(/^$/);
      const view = render(app, { container, hydrate: true });
      fireEvent.click(bell());
      expect(await screen.findByText('All caught up — no unread updates.')).toBeInTheDocument();
      expect(bell()).toHaveTextContent(/^$/);
      view.unmount();

      items = [...items, message('c')];
      render(app);
      await waitFor(() =>
        expect(screen.getByRole('button', { name: /^Notifications/ })).toHaveTextContent(/^1$/)
      );
    } finally {
      globalThis.fetch = realFetch;
      window.localStorage.clear();
      container.remove();
    }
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

    expect(screen.getByRole('heading', { name: 'Accounts', level: 1 })).toBeInTheDocument();
    const tfsaSummary = screen.getByLabelText('TFSA contribution summary');
    expect(within(tfsaSummary).getByText('Total contributed')).toBeInTheDocument();
    expect(within(tfsaSummary).getByText(/^\d{4} room$/)).toBeInTheDocument();
    expect(within(tfsaSummary).getByText(/^Available room \(estimate\)$/)).toBeInTheDocument();
    expect(screen.getByTitle('View all TFSA accounts')).toHaveAttribute(
      'href',
      '/accounts/TFSA'
    );

    // Account settings show details and allow editing the display name.
    const accountsTabs = within(screen.getByRole('tablist', { name: 'Accounts views' }))
      .getAllByRole('tab')
      .map((tab) => tab.textContent.trim());
    expect(accountsTabs[0]).toMatch(/^Accounts \(/);
    if (accountsTabs.some((tab) => tab.startsWith('Contribution history'))) {
      expect(accountsTabs[1]).toMatch(/^Contribution history/);
    }

    fireEvent.click(screen.getByRole('tab', { name: /^Accounts \(/ }));
    const firstAccountSettings = screen.getAllByRole('button', {
      name: /^Account details for /,
    })[0];
    fireEvent.click(firstAccountSettings);
    const accountDetails = screen.getByRole('dialog', { name: 'Account details' });
    expect(within(accountDetails).getByText('Account number')).toBeInTheDocument();
    expect(within(accountDetails).getByText('Available to trade')).toBeInTheDocument();
    const renameInput = within(accountDetails).getByRole('textbox', { name: 'Display name' });
    fireEvent.change(renameInput, { target: { value: 'Core Retirement' } });
    fireEvent.click(within(accountDetails).getByRole('button', { name: 'Save' }));
    expect(screen.getAllByText('Core Retirement').length).toBeGreaterThanOrEqual(1);
    fireEvent.click(within(accountDetails).getByRole('button', { name: 'Close modal' }));

    expect(screen.getByText('Transactions')).toBeInTheDocument();
    expect(screen.getByText('Settings')).toBeInTheDocument();
    expect(screen.getByText(/Older ones may be missing/)).toBeInTheDocument();
  });

  it('groups crypto and cash accounts separately from accounts holding investments', () => {
    const account = (id, accountType) => ({
      id,
      accountType,
      nickname: id,
      accountName: id,
      brokerageName: 'Questrade',
      currency: 'CAD',
      totalBalance: 100,
      cashBalance: 100,
    });
    const holding = (accountId, assetType) => ({
      id: `${accountId}-${assetType}`,
      accountId,
      assetType,
      ticker: 'TEST',
      quantity: 1,
      marketValue: 100,
      currency: 'CAD',
    });
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <AccountsView
          accounts={[
            account('coins', 'CRYPTO'),
            account('savings', 'MSB'),
            account('idle-personal', 'PERSONAL'),
            account('cash-position-only', 'PERSONAL'),
            account('stock-trading', 'Cash'),
          ]}
          holdings={[
            holding('coins', 'Crypto'),
            holding('cash-position-only', 'Cash'),
            holding('stock-trading', 'Equity'),
          ]}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );

    const labelsIn = (category) => {
      const section = screen
        .getByRole('button', { name: `Collapse ${category} accounts` })
        .closest('section');
      return within(section)
        .getAllByRole('button', { name: /^Account details for / })
        .map((btn) => btn.getAttribute('aria-label').replace('Account details for ', ''))
        .sort();
    };
    expect(labelsIn('Crypto')).toEqual(['coins']);
    expect(labelsIn('Cash')).toEqual(['cash-position-only', 'idle-personal', 'savings']);
    expect(labelsIn('Others')).toEqual(['stock-trading']);
  });

  it('filters the Transactions page to the selected account from account activity', () => {
    const accounts = [
      {
        id: 'account-one',
        accountName: 'FHSA',
        accountType: 'FHSA',
        brokerageName: 'Wealthsimple',
      },
      {
        id: 'account-two',
        accountName: 'TFSA',
        accountType: 'TFSA',
        brokerageName: 'Questrade',
      },
    ];
    const transactions = [
      {
        id: 'account-one-activity',
        accountId: 'account-one',
        accountName: 'FHSA',
        brokerageName: 'Wealthsimple',
        ticker: 'VFV.TO',
        transactionType: 'BUY',
        transactionDate: '2026-12-18',
        quantity: 1,
        price: 100,
        totalAmount: -100,
        currency: 'CAD',
      },
      {
        id: 'account-two-activity',
        accountId: 'account-two',
        accountName: 'TFSA',
        brokerageName: 'Questrade',
        ticker: 'XEQT.TO',
        transactionType: 'BUY',
        transactionDate: '2026-12-17',
        quantity: 1,
        price: 50,
        totalAmount: -50,
        currency: 'CAD',
      },
      {
        id: 'account-one-older-activity',
        accountId: 'account-one',
        accountName: 'FHSA',
        brokerageName: 'Wealthsimple',
        transactionType: 'DEPOSIT',
        transactionDate: '2026-12-17',
        totalAmount: 50,
        currency: 'CAD',
      },
    ];

    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <TransactionsView
          transactions={transactions}
          accounts={accounts}
          initialAccountId="account-one"
        />
      </PreferencesProvider>
    );

    expect(screen.getByRole('tab', { name: 'All transactions (2)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Filter by account' })).toHaveTextContent(
      'FHSA · Wealthsimple'
    );
    expect(screen.getByRole('button', { name: 'Filter by account type' })).toHaveTextContent(
      'FHSA'
    );
    expect(screen.getByRole('button', { name: 'Filter by activity type' })).toHaveTextContent(
      'Activity:All'
    );
    const activityRow = screen.getByRole('button', { name: /Buy VFV/ });
    expect(activityRow).toHaveTextContent('FHSA · Wealthsimple');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByText('TFSA')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('From date'), {
      target: { value: '2026-12-18' },
    });
    fireEvent.change(screen.getByLabelText('To date'), {
      target: { value: '2026-12-18' },
    });

    expect(screen.getByText('1 transaction. Older ones may be missing if your brokerage does not share them.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Buy VFV/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Deposit/ })).not.toBeInTheDocument();
  });

  it('uses the activity-row design for recurring purchases and FX conversions', () => {
    const today = new Date().toISOString().slice(0, 10);
    const dateDaysAgo = (days) =>
      new Date(Date.parse(`${today}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
    const account = {
      id: 'activity-account',
      accountName: 'Wealthsimple Trade FHSA',
      nickname: 'My FHSA',
      accountType: 'FHSA',
      brokerageName: 'Wealthsimple',
      currency: 'CAD',
      cashBalance: 1000,
    };
    const otherAccount = {
      id: 'other-activity-account',
      accountName: 'TFSA',
      accountType: 'TFSA',
      brokerageName: 'Questrade',
      currency: 'CAD',
      cashBalance: 1000,
    };
    const transactions = [
      ...[14, 7, 0].map((daysAgo, index) => ({
        id: `buy-${index}`,
        accountId: account.id,
        accountName: account.accountName,
        brokerageName: account.brokerageName,
        ticker: 'VFV.TO',
        transactionType: 'BUY',
        transactionDate: dateDaysAgo(daysAgo),
        totalAmount: -100,
        currency: 'CAD',
      })),
      ...[14, 7, 0].map((daysAgo, index) => ({
        id: `other-buy-${index}`,
        accountId: otherAccount.id,
        accountName: otherAccount.accountName,
        brokerageName: otherAccount.brokerageName,
        ticker: 'XEQT.TO',
        transactionType: 'BUY',
        transactionDate: dateDaysAgo(daysAgo),
        totalAmount: -75,
        currency: 'CAD',
      })),
      {
        id: 'fx-cad',
        accountId: account.id,
        accountName: account.accountName,
        brokerageName: account.brokerageName,
        transactionType: 'FXT',
        transactionDate: today,
        description: 'CONVERSION - CAD/USD',
        totalAmount: -140,
        currency: 'CAD',
      },
      {
        id: 'fx-usd',
        accountId: account.id,
        accountName: account.accountName,
        brokerageName: account.brokerageName,
        transactionType: 'FXT',
        transactionDate: today,
        description: 'CONVERSION - CAD/USD',
        totalAmount: 90,
        currency: 'USD',
      },
    ];

    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <TransactionsView transactions={transactions} accounts={[account, otherAccount]} />
      </PreferencesProvider>
    );

    fireEvent.click(screen.getByRole('tab', { name: /Recurring purchases/ }));
    expect(screen.getByRole('link', { name: /VFV/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /XEQT/ })).toBeInTheDocument();
    expect(screen.getByText('~$433.00/mo')).toBeInTheDocument();
    expect(screen.queryByText(/Total Est\. Monthly/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Filter recurring purchases by account' })).toHaveTextContent(
      'Account:All'
    );
    expect(screen.getByRole('button', { name: 'Filter recurring purchases by account type' })).toHaveTextContent(
      'Account type:All'
    );
    expect(screen.queryByRole('button', { name: 'Include paused' })).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Filter recurring purchases by account' }));
    fireEvent.click(screen.getByRole('option', { name: 'My FHSA · Wealthsimple' }));
    expect(screen.queryByRole('link', { name: /XEQT/ })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Recurring purchases (1)' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'My FHSA' })).toBeInTheDocument();
    expect(screen.queryByText('Wealthsimple Trade FHSA')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Filter recurring purchases by account type' })).toHaveTextContent(
      'FHSA'
    );

    fireEvent.click(screen.getByRole('tab', { name: /FX conversions/ }));
    expect(screen.getByRole('heading', { name: 'Currency conversion history' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /CAD → USD/ })).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('renders PortfolioBreakdownView with brokerage tabs, account-type dropdown, Bento KPIs, and holdings table', () => {
    resetPortfolioView();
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

    expect(screen.getByText('Portfolio value')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'All' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Wealthsimple' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Questrade' })).toBeInTheDocument();

    const periodBtn = screen.getByRole('button', { name: 'Return timeframe' });
    expect(periodBtn).toHaveTextContent("Today's return");
    fireEvent.click(periodBtn);
    fireEvent.click(screen.getByRole('option', { name: '1M Return' }));
    expect(periodBtn).toHaveTextContent('1M Return');

    // The card under Overview, the list's heading under Holdings
    expect(screen.getAllByText('All-time return')).toHaveLength(1);
    showPortfolioView('Holdings');
    expect(screen.getAllByText('All-time return')).toHaveLength(1);
    expect(screen.getByText('% of portfolio')).toBeInTheDocument();
    expect(screen.getByText('Position')).toBeInTheDocument();
    expect(screen.getAllByText("Today's return").length).toBeGreaterThanOrEqual(1);

    // Open Showing: account type dropdown and select TFSA
    const filterBtn = screen.getByRole('button', { name: 'Filter by account type' });
    expect(filterBtn).toHaveTextContent('Showing:All accounts');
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
