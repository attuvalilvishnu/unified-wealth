import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => '/accounts',
  useSearchParams: () => new URLSearchParams(),
}));

import { AccountDetailClient } from '@/components/accounts/AccountDetailClient';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import {
  SAMPLE_ACCOUNTS,
  SAMPLE_FX_RATE,
  SAMPLE_HOLDINGS,
  SAMPLE_TRANSACTIONS,
} from '@/lib/sample/portfolioSample';

const renderAccountPage = (accountId) =>
  render(
    <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
      <AccountDetailClient
        accountId={accountId}
        accounts={SAMPLE_ACCOUNTS}
        holdings={SAMPLE_HOLDINGS}
        transactions={SAMPLE_TRANSACTIONS}
        fxRate={SAMPLE_FX_RATE}
        isSample
      />
    </PreferencesProvider>
  );

describe('Account detail page', () => {
  it.each(['TFSA', 'RRSP', 'FHSA', 'RESP'])('renders the combined %s page', (type) => {
    renderAccountPage(type);
    expect(screen.getByRole('heading', { name: `${type} accounts` })).toBeInTheDocument();
    expect(screen.getByText('Available to trade')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Recent activity' })).toHaveAttribute(
      'href',
      `/transactions?accountType=${type}`
    );
    expect(screen.queryByRole('tablist', { name: 'Account sections' })).not.toBeInTheDocument();
  });

  it('totals cash and lists every account on a combined page', () => {
    renderAccountPage('TFSA');
    const list = screen.getByRole('region', { name: 'TFSA accounts' });
    const tfsaIds = SAMPLE_ACCOUNTS.filter((a) => a.accountType === 'TFSA').map((a) => a.id);
    expect(tfsaIds.length).toBeGreaterThan(1);
    expect(
      within(list).getAllByRole('link').map((link) => link.getAttribute('href'))
    ).toEqual(tfsaIds.map((id) => `/accounts/${id}`));
    expect(screen.getByText('$5,100.75')).toBeInTheDocument();
  });

  it('shows contributions for each year and the total so far', () => {
    const deposit = (id, transactionDate, totalAmount) => ({
      id, accountId: 'acct-a', brokerageName: 'Wealthsimple', transactionType: 'CONTRIBUTION',
      totalAmount, currency: 'CAD', transactionDate, description: 'Contribution',
    });
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <AccountDetailClient
          accountId="TFSA"
          accounts={[{
            id: 'acct-a', brokerageName: 'Wealthsimple', accountName: 'TFSA', accountType: 'TFSA',
            currency: 'CAD', cashBalance: 0, totalBalance: 0,
          }]}
          holdings={[]}
          transactions={[deposit('d1', '2024-05-01', 1000), deposit('d2', '2025-05-01', 2500)]}
          contributionEntries={[{ id: 'm1', accountType: 'TFSA', taxYear: 2023, amount: 400, currency: 'CAD' }]}
          fxRate={SAMPLE_FX_RATE}
        />
      </PreferencesProvider>
    );
    const card = screen.getByRole('region', { name: 'TFSA contributions' });
    expect(within(card).getByText('Total contributed so far').parentElement).toHaveTextContent('$3,900.00');
    const toggle = within(card).getByRole('button', { name: 'Contributions by year' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const years = within(card).getByRole('list', { name: 'Contributions by year' });
    expect(within(years).getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      '2025$2,500.00', '2024$1,000.00', '2023$400.00',
    ]);
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(card).queryByRole('list')).not.toBeInTheDocument();
  });

  it.each(['TFSA', 'acct-qt-tfsa'])('puts contributions above the holdings on %s', (accountId) => {
    renderAccountPage(accountId);
    const isBefore = (a, b) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    const cards = screen.getAllByRole('region', { name: 'TFSA contributions' });
    expect(cards).toHaveLength(1);
    expect(isBefore(screen.getByText('Available to trade'), cards[0])).toBe(true);
    expect(isBefore(cards[0], screen.getByRole('heading', { name: 'Holdings' }))).toBe(true);
  });

  it('keeps the empty holdings box out of the edge-to-edge list', () => {
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <AccountDetailClient
          accountId="acct-qt-tfsa"
          accounts={SAMPLE_ACCOUNTS}
          holdings={[]}
          transactions={[]}
          fxRate={SAMPLE_FX_RATE}
        />
      </PreferencesProvider>
    );
    const box = screen.getByText('No holdings in this account');
    expect(box.closest('[class*="holdingsCardList"]')).toBeNull();
  });

  it('keeps returns separate when two accounts hold the same stock', () => {
    const account = (id, brokerageName) => ({
      id, brokerageName, accountName: id, accountType: 'TFSA',
      currency: 'CAD', cashBalance: 0, totalBalance: 150,
    });
    const holding = (accountId, brokerageName) => ({
      id: `h-${accountId}`, accountId, brokerageName, ticker: 'XEQT.TO', assetType: 'ETF',
      quantity: 1, currentPrice: 150, marketValue: 150, currency: 'CAD',
      averageCost: null, costBasisReliable: false,
    });
    const transferIn = (accountId, totalAmount) => ({
      id: `t-${accountId}`, accountId, ticker: 'XEQT.TO', transactionType: 'TRANSFER_IN',
      totalAmount, currency: 'CAD', transactionDate: '2026-01-05',
    });
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <AccountDetailClient
          accountId="TFSA"
          accounts={[account('a', 'Questrade'), account('b', 'Wealthsimple')]}
          holdings={[holding('a', 'Questrade'), holding('b', 'Wealthsimple')]}
          transactions={[transferIn('a', 100), transferIn('b', 120)]}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );
    const rows = within(screen.getByRole('region', { name: 'Holdings' })).getAllByRole('link');
    const row = (broker) => rows.find((el) => el.textContent.includes(broker));
    expect(row('Questrade')).toHaveTextContent('+$50.00 (+50.00%)');
    expect(row('Wealthsimple')).toHaveTextContent('+$30.00 (+25.00%)');
  });

  it("labels today's and all-time returns and adds them up", () => {
    const holding = (id, ticker, values) => ({
      id, accountId: 'a', brokerageName: 'Questrade', ticker, assetType: 'ETF',
      currency: 'CAD', quantity: 10, ...values,
    });
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <AccountDetailClient
          accountId="a"
          accounts={[{
            id: 'a', brokerageName: 'Questrade', accountName: 'TFSA', accountType: 'TFSA',
            currency: 'CAD', cashBalance: 0, totalBalance: 2110,
          }]}
          holdings={[
            holding('h1', 'XEQT.TO', {
              currentPrice: 110, averageCost: 100, costBasisReliable: true, dayChangePct: 10,
            }),
            holding('h2', 'VFV.TO', {
              currentPrice: 101, averageCost: null, costBasisReliable: false, dayChangePct: 1,
            }),
          ]}
          transactions={[{
            id: 'd1', accountId: 'a', transactionType: 'CONTRIBUTION', totalAmount: 2000,
            currency: 'CAD', transactionDate: '2026-01-05',
          }]}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );
    expect(screen.getByText('all time').parentElement).toHaveTextContent(
      '+$110.00 (+5.50%) all time'
    );
    const section = screen.getByRole('region', { name: 'Holdings' });
    const xeqt = within(section).getAllByRole('link').find((el) => /XEQT/.test(el.textContent));
    expect(xeqt).toHaveTextContent('Today +$100.00 (+10.00%)');
    expect(xeqt).toHaveTextContent('All time +$100.00 (+10.00%)');

    const totals = within(section).getByRole('group', { name: 'Holdings returns' });
    expect(totals).toHaveTextContent('Today +$110.00 (+5.50%)');
    expect(totals).toHaveTextContent('All time +$100.00 (+10.00%) on 1 of 2');
  });

  it('shows dividends earned on combined and single account pages', () => {
    const year = new Date().getUTCFullYear();
    const account = (id, accountType) => ({
      id, brokerageName: 'Questrade', accountName: accountType, accountType,
      currency: 'CAD', cashBalance: 0, totalBalance: 100,
    });
    const dividend = (id, accountId, totalAmount, date) => ({
      id, accountId, ticker: 'XEQT.TO', transactionType: 'DIVIDEND', totalAmount,
      currency: 'CAD', transactionDate: date,
    });
    const page = (accountId) => (
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <AccountDetailClient
          key={accountId}
          accountId={accountId}
          accounts={[account('a', 'FHSA'), account('b', 'FHSA'), account('c', 'Personal')]}
          holdings={[]}
          transactions={[
            dividend('1', 'a', 30, `${year - 1}-01-05`),
            dividend('2', 'a', 12, `${year}-01-05`),
            dividend('3', 'b', 5, `${year}-01-05`),
            dividend('4', 'c', 99, `${year}-01-05`),
            // A reinvested dividend must not be counted a second time.
            { ...dividend('5', 'a', -12, `${year}-01-05`), transactionType: 'REI' },
          ]}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );
    const card = () => screen.getByRole('region', { name: 'Dividends earned for all time' });

    const { rerender } = render(page('FHSA'));
    expect(card()).toHaveTextContent('$47.00 CAD');
    expect(card()).toHaveTextContent(`$17.00 earned in ${year}`);
    const list = screen.getByRole('region', { name: 'FHSA accounts' });
    expect(within(list).getByText(/Dividends so far: \$42\.00/)).toBeInTheDocument();
    expect(within(list).getByText(/Dividends so far: \$5\.00/)).toBeInTheDocument();

    rerender(page('a'));
    expect(card()).toHaveTextContent('$42.00 CAD');
    rerender(page('c'));
    expect(card()).toHaveTextContent('$99.00 CAD');
  });

  it('lists the five biggest dividend payers and groups the rest', () => {
    const payouts = { YNVD: 101.63, XEQT: 52.38, VFV: 41.09, VDY: 9.02, ENB: 7.93, XEI: 4.88, XIC: 3.41 };
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <AccountDetailClient
          accountId="a"
          accounts={[{
            id: 'a', brokerageName: 'Wealthsimple', accountName: 'FHSA', accountType: 'FHSA',
            currency: 'CAD', cashBalance: 0, totalBalance: 100,
          }]}
          holdings={[]}
          transactions={Object.entries(payouts).map(([ticker, totalAmount]) => ({
            id: ticker, accountId: 'a', ticker: `${ticker}.TO`, transactionType: 'DIVIDEND',
            totalAmount, currency: 'CAD', transactionDate: '2026-01-05',
          }))}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );
    const card = screen.getByRole('region', { name: 'Dividends earned for all time' });
    expect(card).toHaveTextContent('$220.34 CAD');
    expect(within(card).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'YNVD$101.63', 'XEQT$52.38', 'VFV$41.09', 'VDY$9.02', 'ENB$7.93', 'Other$8.29',
    ]);
  });

  it('renders the combined cash page', () => {
    renderAccountPage('cash');
    expect(screen.getByText('Cash balance')).toBeInTheDocument();
  });

  it.each(SAMPLE_ACCOUNTS.map((account) => account.id))(
    'links account %s to its own recent activity',
    (accountId) => {
      renderAccountPage(accountId);
      expect(screen.getByRole('link', { name: 'Recent activity' })).toHaveAttribute(
        'href',
        `/transactions?accountId=${encodeURIComponent(accountId)}`
      );
    }
  );

  it('shows a not-found message for an unknown account', () => {
    renderAccountPage('missing-account');
    expect(screen.getByText('Account not found')).toBeInTheDocument();
  });
});
