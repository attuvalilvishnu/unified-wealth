import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
}));

import { CashView } from '@/components/accounts/CashView';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { TransactionsView } from '@/components/transactions/TransactionsView';

const account = (id, brokerageName, currency, cashBalance) => ({
  id, brokerageName, currency, cashBalance, accountType: 'TFSA', accountName: 'TFSA', totalBalance: cashBalance,
});
const ACCOUNTS = [
  account('cad', 'Wealthsimple', 'CAD', 1200),
  account('usd', 'Questrade', 'USD', 1000),
  account('empty', 'Questrade', 'CAD', 0),
];
const tx = (id, brokerageName, transactionType) => ({
  id, brokerageName, transactionType, accountId: 'cad', totalAmount: 10, currency: 'CAD',
  transactionDate: '2026-05-01',
});
const TRANSACTIONS = [
  tx('1', 'Wealthsimple', 'CONTRIBUTION'),
  tx('2', 'Questrade', 'DIVIDEND'),
  tx('3', 'Wealthsimple', 'BUY'),
];

const renderCash = ({ user = null, ...props } = {}) =>
  render(
    <PreferencesProvider initialCurrency="CAD" initialTheme="dark" initialUser={user}>
      <CashView accounts={ACCOUNTS} transactions={TRANSACTIONS} fxRate={{ rate: 1.4 }} {...props} />
    </PreferencesProvider>
  );
const cardLinks = () =>
  within(screen.getByRole('region', { name: 'Cash by account' }))
    .queryAllByRole('link')
    .map((link) => link.getAttribute('href'));

describe('Cash page', () => {
  it('totals cash in one currency and lists accounts by converted value', () => {
    renderCash();
    expect(screen.getByRole('region', { name: 'Cash summary' })).toHaveTextContent('$2,600.00');
    expect(cardLinks()).toEqual(['/accounts/usd', '/accounts/cad']);
    const details = screen.getByRole('region', { name: 'Cash details' });
    expect(details).toHaveTextContent('Canadian dollars$1,200.001 account');
    expect(details).toHaveTextContent('100.0%');
  });

  it('shows the four latest cash movements and links to the full list', () => {
    const dated = [1, 2, 3, 4, 5, 6].map((day) => ({
      ...tx(`d${day}`, 'Wealthsimple', 'DIVIDEND'),
      ticker: `T${day}`,
      transactionDate: `2026-05-0${day}`,
    }));
    renderCash({ transactions: [...dated, { ...TRANSACTIONS[2], transactionDate: '2026-05-09' }] });
    expect(screen.getAllByText(/^Dividend · T/).map((el) => el.textContent)).toEqual([
      'Dividend · T6', 'Dividend · T5', 'Dividend · T4', 'Dividend · T3',
    ]);
    expect(screen.getByRole('link', { name: 'Recent cash activity' })).toHaveAttribute(
      'href',
      '/transactions?activity=cash'
    );
    expect(screen.queryByText('Portfolio Performance')).not.toBeInTheDocument();
  });

  it('filters everything by brokerage', () => {
    renderCash();
    fireEvent.click(screen.getByRole('button', { name: 'Filter cash by brokerage' }));
    fireEvent.click(screen.getByRole('option', { name: /Wealthsimple/ }));
    expect(screen.getByRole('region', { name: 'Cash summary' })).toHaveTextContent('$1,200.00');
    expect(cardLinks()).toEqual(['/accounts/cad']);
    expect(screen.getByRole('link', { name: 'Recent cash activity' })).toHaveAttribute(
      'href',
      '/transactions?activity=cash&brokerage=Wealthsimple'
    );
  });

  it('filters by investment and cash-only accounts', () => {
    const holding = (accountId, assetType) => ({
      id: `${accountId}-${assetType}`, accountId, assetType, ticker: 'XEQT.TO', quantity: 1,
      currentPrice: 10, marketValue: 10, currency: 'CAD',
    });
    renderCash({ holdings: [holding('usd', 'ETF'), holding('cad', 'Cash')] });
    fireEvent.click(screen.getByRole('button', { name: 'Investment (1)' }));
    expect(cardLinks()).toEqual(['/accounts/usd']);
    expect(screen.getByText('No recent activity')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cash only (1)' }));
    expect(cardLinks()).toEqual(['/accounts/cad']);
    expect(screen.getByRole('region', { name: 'Cash summary' })).toHaveTextContent('$1,200.00');
  });

  it('adds up the expected interest of cash accounts at the plan rate', () => {
    renderCash({ user: { wealthsimplePlan: { plan: 'premium', setOn: '2026-12-20' } } });
    const details = screen.getByRole('region', { name: 'Cash details' });
    expect(details).toHaveTextContent('Expected interest$30.00a year on cash accounts');
    expect(screen.getByText('Wealthsimple · 2.5% interest')).toBeInTheDocument();
  });

  it('leaves interest out when no rate is known', () => {
    renderCash();
    expect(screen.queryByText('Expected interest')).not.toBeInTheDocument();
  });

  it('opens the Activity page on cash movements for the chosen brokerage', () => {
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <TransactionsView
          accounts={ACCOUNTS}
          transactions={TRANSACTIONS.map((t) => ({ ...t, ticker: `T${t.id}` }))}
          initialActivity="cash"
          initialBrokerage="Wealthsimple"
        />
      </PreferencesProvider>
    );
    expect(screen.getByRole('button', { name: 'Filter by activity type' })).toHaveTextContent('Cash activity');
    expect(screen.getByRole('button', { name: 'Filter by brokerage' })).toHaveTextContent('Wealthsimple');
    expect(screen.getAllByText('T1').length).toBeGreaterThan(0);
    expect(screen.queryByText('T2')).not.toBeInTheDocument();
    expect(screen.queryByText('T3')).not.toBeInTheDocument();
  });

  it('does not guess a total when the exchange rate is missing', () => {
    renderCash({ fxRate: null });
    expect(screen.getByRole('region', { name: 'Cash summary' })).toHaveTextContent('Unavailable');
  });

  it('handles having no cash', () => {
    renderCash({ accounts: [ACCOUNTS[2]], transactions: [] });
    expect(screen.getByText('No cash balances')).toBeInTheDocument();
    expect(screen.getByText('No recent activity')).toBeInTheDocument();
  });
});
