import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AccountsView } from '@/components/accounts/AccountsView';
import { CashView } from '@/components/accounts/CashView';
import { DividendsView } from '@/components/dividends/DividendsView';
import { CalculatorView } from '@/components/calculator/CalculatorView';
import { HoldingsView } from '@/components/holdings/HoldingsView';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { PortfolioBreakdownView } from '@/components/portfolio/PortfolioBreakdownView';
import { TransactionsView } from '@/components/transactions/TransactionsView';
import { isWaitingForAccounts, listBrokerages } from '@/lib/portfolio/brokerages';
import { accountTypeLabel } from '@/lib/portfolio/accountLabel';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

const account = (id, brokerageName, accountType) => ({
  id, brokerageName, accountType, accountName: accountType, currency: 'CAD',
  cashBalance: 10, totalBalance: 110,
});
const accounts = [
  account('m', 'Manual', 'RESP'),
  account('q', 'Questrade', 'RRSP'),
  account('w', 'Wealthsimple', 'TFSA'),
];
const own = (a, ticker) => ({
  accountId: a.id, brokerageName: a.brokerageName, accountName: a.accountName, ticker, currency: 'CAD',
});
const TICKERS = ['MMM', 'QQQ', 'WWW'];
const holdings = accounts.map((a, i) => ({
  ...own(a, TICKERS[i]), id: `h${i}`, securityName: 'Fund', assetType: 'ETF', quantity: 1,
  averageCost: 90, currentPrice: 100, marketValue: 100,
}));
const transactions = accounts.map((a, i) => ({
  ...own(a, TICKERS[i]), id: `t${i}`, transactionType: 'DIVIDEND', totalAmount: 5,
  transactionDate: '2026-12-01',
}));

const open = (View, props = {}) =>
  render(
    <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
      <View
        accounts={accounts}
        holdings={holdings}
        initialHoldings={holdings}
        transactions={transactions}
        fxRate={{ rate: 1.4 }}
        {...props}
      />
    </PreferencesProvider>
  );
const tabs = () => screen.getByRole('tablist', { name: 'Brokerage' });
const pick = (name) => fireEvent.click(within(tabs()).getByRole('tab', { name }));
const choose = (filter, option) => {
  fireEvent.click(screen.getByRole('button', { name: filter }));
  fireEvent.click(screen.getByRole('option', { name: option }));
};

describe('brokerage tabs', () => {
  it.each([
    ['Portfolio', PortfolioBreakdownView],
    ['Accounts', AccountsView],
    ['Cash', CashView],
    ['Positions', HoldingsView],
    ['Dividends', DividendsView],
    ['Transactions', TransactionsView],
  ])('%s lists them in the same order and shows only the chosen one', (_, View) => {
    const { container } = open(View);
    expect(within(tabs()).getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'All', 'Wealthsimple', 'Questrade', 'Manual',
    ]);
    const shown = () =>
      [...container.querySelectorAll('a[href^="/positions/"], a[href^="/accounts/"], button')]
        .map((e) => `${e.getAttribute('href')} ${e.textContent}`)
        .join('|');
    const mine = /WWW|\/accounts\/w\b/;
    const theirs = /QQQ|MMM|\/accounts\/(q|m)\b/;
    expect(shown()).toMatch(theirs);
    pick('Wealthsimple');
    expect(shown()).toMatch(mine);
    expect(shown()).not.toMatch(theirs);
    pick('All');
    expect(shown()).toMatch(theirs);
    // The filter it replaces is gone.
    expect(screen.queryByRole('button', { name: /brokerage$/i })).not.toBeInTheDocument();
  });

  it('shows the connections on one line, and opens them when one needs attention', () => {
    const conn = (brokerageName, connectionStatus = 'connected') => ({
      id: brokerageName, brokerageName, provider: 'snaptrade', connectionStatus, accountCount: 1,
    });
    const props = { onConnectBrokerage: vi.fn(), onDisconnect: vi.fn() };
    const { unmount } = open(AccountsView, {
      ...props,
      connections: [conn('Questrade'), conn('Wealthsimple')],
    });
    const details = () => screen.queryByRole('region', { name: 'Brokerage connections' });
    expect(details()).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Manage' }));
    expect(within(details()).getAllByRole('heading').map((e) => e.textContent)).toEqual([
      'Wealthsimple', 'Questrade',
    ]);
    expect(within(details()).getAllByRole('button', { name: /^Disconnect/ })).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(details()).not.toBeInTheDocument();
    pick('Questrade');
    expect(screen.getByRole('tab', { name: 'Accounts (1)' })).toBeInTheDocument();
    unmount();

    open(AccountsView, { ...props, connections: [conn('Wealthsimple'), conn('Questrade', 'needs_reauth')] });
    expect(screen.getByText('needs to reconnect')).toBeInTheDocument();
    expect(within(details()).getByRole('button', { name: 'Reconnect' })).toBeInTheDocument();
  });

  it('says a new brokerage is waiting for accounts instead of synced', () => {
    const conns = [
      { id: 'w', brokerageName: 'Wealthsimple', provider: 'snaptrade', connectionStatus: 'connected', accountCount: 3, lastSyncedAt: '2026-12-20T00:00:00Z' },
      { id: 'i', brokerageName: 'Interactive Brokers', provider: 'snaptrade', connectionStatus: 'connected', accountCount: 0, lastSyncedAt: '2026-12-20T00:00:00Z' },
    ];
    expect(conns.map(isWaitingForAccounts)).toEqual([false, true]);
    open(AccountsView, { connections: conns, onConnectBrokerage: vi.fn(), onDisconnect: vi.fn() });
    expect(screen.getByText('waiting for accounts')).toBeInTheDocument();
    expect(screen.getAllByText(/^synced/)).toHaveLength(1);
  });

  it('shows the contributions of the chosen brokerage, without transfers between them', () => {
    const tfsa = [account('qt', 'Questrade', 'TFSA'), account('ws', 'Wealthsimple', 'TFSA'), accounts[0]];
    const cash = (id, a, transactionType, totalAmount, transactionDate) => ({
      ...own(a, null), id, transactionType, totalAmount, transactionDate,
    });
    open(AccountsView, {
      accounts: tfsa,
      initialTab: 'history',
      transactions: [
        cash('1', tfsa[0], 'CONTRIBUTION', 3000, '2025-05-01'),
        cash('2', tfsa[1], 'CONTRIBUTION', 500, '2026-06-01'),
        // Moved from Questrade to Wealthsimple: not a new contribution.
        cash('3', tfsa[0], 'WITHDRAWAL', -1000, '2026-07-01'),
        cash('4', tfsa[1], 'CONTRIBUTION', 1000, '2026-07-02'),
      ],
      contributionEntries: [{ id: 'e', accountType: 'TFSA', taxYear: 2024, amount: 700, currency: 'CAD', mode: 'additive' }],
    });
    const totals = () => screen.getByRole('row', { name: /^Total registered/ }).textContent;
    expect(totals()).toBe('Total registered$500.00$3,000.00$700.00$4,200.00$4,200.00');
    pick('Wealthsimple');
    expect(totals()).toBe('Total registered$500.00$500.00$500.00');
    expect(screen.getByText(/only counted under All/)).toBeInTheDocument();
    pick('Questrade');
    expect(totals()).toMatch(/\$3,000\.00\$3,000\.00$/);
    pick('Manual');
    expect(screen.getByText('No contributions recorded for Manual.')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Contribution history/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('keeps the ways to add data of the Accounts page in one menu', () => {
    const props = { onConnectBrokerage: vi.fn(), onOpenCsvModal: vi.fn(), onSyncAll: vi.fn() };
    open(AccountsView, props);
    const menu = () => screen.queryByRole('group', { name: 'Add' });
    const pickAction = (name) => {
      fireEvent.click(screen.getByRole('button', { name: 'Add' }));
      fireEvent.click(within(menu()).getByRole('button', { name }));
      expect(menu()).not.toBeInTheDocument();
    };
    pickAction(/Import a brokerage statement/);
    expect(props.onOpenCsvModal).toHaveBeenCalledOnce();
    // A tax receipt, a screenshot and a CRA document each open the window for that kind
    pickAction(/Upload a tax receipt/);
    expect(screen.getByRole('dialog', { name: 'Upload a tax receipt' })).toBeInTheDocument();
    pickAction(/Add a contribution screenshot/);
    expect(screen.getByRole('dialog', { name: 'Add a contribution screenshot' })).toBeInTheDocument();
    pickAction(/Upload a CRA document/);
    expect(screen.getByRole('dialog', { name: 'Upload a CRA document' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(menu()).not.toBeInTheDocument();
    pickAction(/Connect a brokerage/);
    expect(props.onConnectBrokerage).toHaveBeenCalledOnce();
  });

  it('asks for a CRA document only until the room for the year has come from one', () => {
    const year = new Date().getFullYear();
    window.localStorage.setItem(
      'uw_contribution_room_overrides',
      JSON.stringify({ [year]: { TFSA: 9000 } })
    );
    try {
      open(AccountsView);
      const tfsa = within(screen.getByLabelText('TFSA contribution summary'));
      expect(tfsa.getByText(`${year} updated from CRA`)).toBeInTheDocument();
      expect(tfsa.queryByRole('button')).not.toBeInTheDocument();
      const rrsp = within(screen.getByLabelText('RRSP contribution summary'));
      expect(rrsp.getByRole('button', { name: 'Add contribution document' })).toBeInTheDocument();
    } finally {
      window.localStorage.clear();
    }
  });

  it('narrows the calculator by brokerage and by account type', () => {
    const balances = { m: 1000, q: 2000, w: 4000 };
    open(CalculatorView, {
      accounts: accounts.map((a) => ({ ...a, cashBalance: balances[a.id], totalBalance: balances[a.id] })),
      holdings: [],
      transactions: [],
    });
    const start = () => {
      fireEvent.click(screen.getByRole('button', { name: /Edit plan/ }));
      const value = Number(screen.getByLabelText('Start with').value);
      fireEvent.click(screen.getByRole('button', { name: 'Close plan' }));
      return value;
    };
    const typeOptions = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Accounts in the plan' }));
      const names = screen.getAllByRole('option').map((option) => option.textContent);
      fireEvent.click(screen.getByRole('button', { name: 'Accounts in the plan' }));
      return names.join('|');
    };
    expect(start()).toBe(7000);
    choose('Accounts in the plan', 'RRSP');
    expect(start()).toBe(2000);
    pick('Questrade');
    expect(start()).toBe(2000);
    // Wealthsimple has no RRSP here, so the account type goes back to all.
    pick('Wealthsimple');
    expect(start()).toBe(4000);
    expect(typeOptions()).toMatch(/TFSA/);
    expect(typeOptions()).not.toMatch(/RRSP/);
  });

  it('is hidden when there is only one brokerage', () => {
    open(AccountsView, { accounts: [accounts[2]] });
    expect(screen.queryByRole('tablist', { name: 'Brokerage' })).not.toBeInTheDocument();
  });

  it('drops an account filter the chosen brokerage does not have, and keeps one it has', () => {
    open(TransactionsView);
    choose('Filter by account', 'RRSP · Questrade');
    expect(screen.getByRole('tab', { name: 'All transactions (1)' })).toBeInTheDocument();
    pick('Questrade');
    expect(screen.getByRole('button', { name: 'Filter by account' })).toHaveTextContent('RRSP');
    pick('Wealthsimple');
    expect(screen.getByRole('button', { name: 'Filter by account' })).toHaveTextContent(/^Account:\s*All$/);
    expect(screen.getByRole('button', { name: 'Filter by account type' })).toHaveTextContent('Account type:All');
    expect(screen.getByRole('tab', { name: 'All transactions (1)' })).toBeInTheDocument();
  });

  it('names account types in words, and keeps cash accounts out of the recurring filters', () => {
    expect(['MSB', 'PERSONAL', 'TFSA', 'NON_REGISTERED', 'MARGIN', ''].map(accountTypeLabel)).toEqual([
      'Cash', 'Personal', 'TFSA', 'Non registered', 'Margin', 'Other',
    ]);
    const cash = account('c', 'Wealthsimple', 'MSB');
    const buys = ['2026-11-03', '2026-11-10', '2026-11-17'].map((date, i) => ({
      ...own(accounts[2], 'WWW'), id: `b${i}`, transactionType: 'BUY', totalAmount: -50, transactionDate: date,
    }));
    open(TransactionsView, {
      accounts: [...accounts, cash],
      transactions: [...transactions, ...buys, { ...own(cash, 'CAD'), id: 'd', transactionType: 'DEPOSIT', totalAmount: 20, transactionDate: '2026-12-02' }],
      initialTab: 'recurring',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Filter recurring purchases by account type' }));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['All', 'TFSA']);
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Filter recurring purchases by account' }));
    expect(screen.queryByRole('option', { name: /Cash/ })).toBeNull();
  });

  it('puts unknown brokerages last, by name', () => {
    const names = ['TD', 'Questrade', 'Fidelity', 'Wealthsimple', null];
    expect(listBrokerages(names.map((brokerageName) => ({ brokerageName })))).toEqual([
      'Wealthsimple', 'Questrade', 'Fidelity', 'TD',
    ]);
  });
});

describe('the accounts page total', () => {
  it('shows the total value of the accounts shown, and of the chosen brokerage', () => {
    open(AccountsView);
    const total = () => screen.getByText('Total value').closest('p');
    expect(total()).toHaveTextContent('Total value$330.00');
    pick('Questrade');
    expect(total()).toHaveTextContent('Total value$110.00');
  });

  it('converts US-dollar accounts to the display currency', () => {
    open(AccountsView, { accounts: [accounts[0], { ...accounts[1], currency: 'USD', totalBalance: 100 }] });
    // 110 + 100 × 1.4
    expect(screen.getByText('Total value').closest('p')).toHaveTextContent('Total value$250.00');
  });

  it('lists each brokerage’s total on All, leaves out one worth nothing, and opens its tab', () => {
    open(AccountsView, {
      accounts: [...accounts, { ...account('i', 'IB', 'TFSA'), cashBalance: 0, totalBalance: 0 }],
    });
    fireEvent.click(screen.getByRole('button', { name: /^Hide \$0\.00/ }));
    const list = within(screen.getByRole('list', { name: 'Total value by brokerage' }));
    expect(list.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Wealthsimple$110.00',
      'Questrade$110.00',
      'Manual$110.00',
    ]);
    fireEvent.click(list.getByRole('button', { name: /^Questrade/ }));
    expect(within(tabs()).getByRole('tab', { name: 'Questrade' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('list', { name: 'Total value by brokerage' })).toBeNull();
  });
});

describe('A broker named only by tax receipts', () => {
  it('gets its own tab on Accounts, with its contributions and a form to add its accounts', () => {
    open(AccountsView, {
      contributionEntries: [
        {
          id: 'e1', accountType: 'RRSP', taxYear: 2025, amount: 951.9, withdrawals: 0,
          currency: 'CAD', mode: 'additive', source: 'cra_pdf', institution: 'Example Life',
          description: 'RRSP · Mar–Dec 2025', createdAt: '2026-12-28T10:00:00Z',
        },
      ],
    });
    pick('Example Life');
    expect(screen.getByText('Add your Example Life accounts')).toBeInTheDocument();
    expect(screen.getByLabelText('Spousal RRSP balance')).toBeInTheDocument();
    expect(screen.getByText(/Contribution history \(1 yrs\)/)).toBeInTheDocument();
  });
});
