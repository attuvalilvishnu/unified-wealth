import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => '/accounts',
  useSearchParams: () => new URLSearchParams(),
}));

import { AccountDetailClient } from '@/components/accounts/AccountDetailClient';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { SettingsView } from '@/components/settings/SettingsView';
import {
  accountInterestRate,
  ratesFromPayments,
  summarizeInterest,
} from '@/lib/portfolio/interest';
import { planRateFor } from '@/lib/portfolio/wealthsimplePlan';

const year = new Date().getUTCFullYear();
const interest = (id, totalAmount, transactionDate, currency = 'CAD') => ({
  id, accountId: 'save', transactionType: 'INTEREST', totalAmount, currency, transactionDate,
});
const SAVINGS = {
  id: 'save', brokerageName: 'Wealthsimple', accountName: 'TFSA', nickname: 'TFSA savings',
  accountType: 'TFSA', currency: 'CAD', cashBalance: 4000, totalBalance: 4000,
};
const renderAccount = ({ transactions = [], holdings = [], user = null, account = SAVINGS } = {}) =>
  render(
    <PreferencesProvider initialCurrency="CAD" initialTheme="dark" initialUser={user}>
      <AccountDetailClient
        accountId="save"
        accounts={[account]}
        holdings={holdings}
        transactions={transactions}
        fxRate={{ rate: 1.4 }}
      />
    </PreferencesProvider>
  );
const card = () => screen.getByRole('region', { name: 'Interest' });

describe('Account interest', () => {
  it('adds up interest in one currency, and for this year', () => {
    const result = summarizeInterest({
      transactions: [
        interest('1', 5, `${year - 1}-12-01`),
        interest('2', 10, `${year}-01-05`, 'USD'),
        { ...interest('3', 99, `${year}-01-05`), transactionType: 'DIVIDEND' },
      ],
      usdToCadRate: 1.4,
    });
    expect(result).toEqual({ total: 19, thisYear: 14, count: 2 });
    expect(summarizeInterest({ transactions: [interest('2', 10, '2026-01-05', 'USD')] }).total).toBeNull();
  });

  const move = (id, totalAmount, transactionDate) => ({
    ...interest(id, totalAmount, transactionDate),
    transactionType: 'INTERNAL_CASH_TRANSFER_IN',
  });
  // 4000 for all of January (31 days) and February (28 days).
  const history = (january, february) => [
    move('m', 4000 - january - february, '2025-12-19'),
    interest('jan', january, '2026-02-01'),
    interest('feb', february, '2026-03-01'),
  ];

  it('works the rate out from daily balances, including a part month', () => {
    expect(ratesFromPayments({
      balance: 1, transactions: [
        move('a', 1030.05, '2026-11-24'), move('b', -30, '2026-11-25'), move('c', -200, '2026-11-28'),
        interest('i', 0.44, '2026-12-01'), move('d', -799.49, '2026-12-02'),
      ],
    })).toEqual([{ rate: 2.5, month: '2026-11-01', paidOn: '2026-12-01' }]);
    expect(ratesFromPayments({ balance: 4000, transactions: history(8.48, 4.6) }).map((r) => r.rate)).toEqual([2.5, 1.5]);
  });

  it('gives no rate from missing transactions or payments of a cent', () => {
    expect(ratesFromPayments({ balance: 4100, transactions: history(8.48, 4.6) })).toEqual([]);
    expect(ratesFromPayments({
      balance: 5.01, transactions: [move('a', 5, '2026-01-01'), interest('i', 0.01, '2026-03-01')],
    })).toEqual([]);
  });

  it('replaces the plan rate only after a full later month is paid', () => {
    const at = (setOn) =>
      accountInterestRate({
        account: SAVINGS, transactions: history(8.48, 4.6), plan: { plan: 'premium', setOn },
      });
    expect(at('2026-01-20T10:00:00Z')).toMatchObject({ rate: 1.5, paidOn: '2026-03-01', previous: 2.5 });
    expect(at('2026-02-10T10:00:00Z')).toMatchObject({ rate: 2.5, plan: 'Premium', paidOn: null, previous: null });
  });

  it('gives each Wealthsimple account the rate of the plan', () => {
    const rate = (plan, account) =>
      planRateFor({ brokerageName: 'Wealthsimple', currency: 'CAD', ...account }, { plan })?.rate ?? null;
    expect(rate('premium', { accountType: 'TFSA' })).toBe(2.5);
    expect(rate('core', { accountType: 'RRSP' })).toBe(1.5);
    expect(rate('premium', { accountType: 'MSB' })).toBe(1.25);
    expect(rate('premium', { accountType: 'PERSONAL', nickname: 'Savings' })).toBe(3);
    expect(rate('premium', { accountType: 'PERSONAL', nickname: 'Trading' })).toBeNull();
    expect(rate('premium', { accountType: 'MSB', currency: 'USD' })).toBeNull();
    expect(rate('premium', { accountType: 'TFSA', brokerageName: 'Questrade' })).toBeNull();
    expect(rate('toString', { accountType: 'TFSA' })).toBeNull();
  });

  it('lowers the expected interest and says so when the rate drops', () => {
    renderAccount({
      transactions: history(8.48, 4.6),
      user: { wealthsimplePlan: { plan: 'premium', setOn: '2025-12-20T00:00:00Z' } },
    });
    expect(card()).toHaveTextContent('$60.00About $5.00 a month');
    expect(card()).toHaveTextContent('From your Mar 1, 2026 payment');
    expect(screen.getByRole('status')).toHaveTextContent('Your last payment worked out to 1.5%, not the 2.5% of the Premium plan.');
  });

  it('uses the rate of the plan', () => {
    renderAccount({ user: { wealthsimplePlan: { plan: 'premium', setOn: '2026-01-05T00:00:00Z' } } });
    expect(card()).toHaveTextContent('2.5%Your Wealthsimple Premium plan');
    expect(card()).toHaveTextContent('$100.00About $8.33 a month');
  });

  it('shows only the interest earned when the rate is not known', () => {
    renderAccount();
    expect(card()).toHaveTextContent('No interest paid yet');
    expect(card()).not.toHaveTextContent(/rate|expected|not set/i);
    expect(within(card()).queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows contributions and recent activity on a registered savings account', () => {
    renderAccount({
      transactions: [{ ...move('c', 4000, `${year}-01-05`), transactionType: 'CONTRIBUTION' }],
    });
    const contributions = screen.getByRole('region', { name: 'TFSA contributions' });
    expect(within(contributions).getByText('Total contributed so far').parentElement).toHaveTextContent('$4,000.00');
    expect(screen.getByRole('link', { name: 'Recent activity' })).toBeInTheDocument();
  });

  it.each(['FHSA', 'MSB'])('leaves contributions out on a %s savings account', (accountType) => {
    renderAccount({ account: { ...SAVINGS, accountType, accountName: accountType, nickname: 'Savings' } });
    expect(screen.queryByText('Total contributed so far')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Recent activity' })).toBeInTheDocument();
  });

  it('changes the plan in Settings', async () => {
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <SettingsView />
      </PreferencesProvider>
    );
    expect(screen.getByText('Not set yet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Premium' }));
    expect(await screen.findByText(/Registered savings 2.5% · Savings 3% · Chequing 1.25%/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Premium' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('is not shown on accounts with investments', () => {
    renderAccount({
      holdings: [{
        id: 'h', accountId: 'save', ticker: 'XEQT.TO', assetType: 'ETF', quantity: 1,
        currentPrice: 10, marketValue: 10, currency: 'CAD',
      }],
    });
    expect(screen.queryByRole('region', { name: 'Interest' })).not.toBeInTheDocument();
  });
});
