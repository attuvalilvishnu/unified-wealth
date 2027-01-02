import { getTfsaAnnualLimit } from '@/lib/portfolio/contributionLimits';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => '/accounts',
  useSearchParams: () => new URLSearchParams(),
}));

import { isSavingsAccount } from '@/lib/portfolio/accountLabel';
import { mapManualHoldingRow } from '@/lib/portfolio/snapshots';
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

  it('leaves savings accounts out of the cash available to trade', () => {
    const tfsa = (id, cashBalance, nickname) => ({
      id, cashBalance, nickname, totalBalance: cashBalance, currency: 'CAD', accountType: 'TFSA',
      brokerageName: 'Wealthsimple', accountName: 'Wealthsimple Trade TFSA',
    });
    const accounts = [tfsa('trade', 120, null), tfsa('save', 5000, 'TFSA- Registered savings account')];
    const open = (accountId) =>
      render(
        <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
          <AccountDetailClient accountId={accountId} accounts={accounts} fxRate={SAMPLE_FX_RATE} />
        </PreferencesProvider>
      );
    const { unmount } = open('TFSA');
    const card = screen.getByText('Available to trade').closest('section');
    expect(card).toHaveTextContent('$120.00');
    expect(card).toHaveTextContent('Does not include $5,000.00 in savings');
    unmount();

    open('save');
    expect(screen.queryByText('Available to trade')).not.toBeInTheDocument();
  });

  it('tells savings accounts from registered accounts with an official name', () => {
    const named = (accountName, extra) => ({ id: 'a', accountType: 'TFSA', accountName, ...extra });
    expect(isSavingsAccount(named('TFSA', { nickname: 'My savings' }))).toBe(true);
    expect(isSavingsAccount({ id: 'a', accountType: 'MSB' })).toBe(true);
    expect(isSavingsAccount(named('Tax-Free Savings Account'))).toBe(false);
    expect(isSavingsAccount(named('Registered Retirement Savings Plan'))).toBe(false);
    expect(isSavingsAccount(named('Savings'), new Set(['a']))).toBe(false);
    // A choice made by the user stays, whatever the name.
    expect(isSavingsAccount(named('TFSA', { accountUse: 'cash' }))).toBe(true);
    expect(isSavingsAccount(named('Savings', { accountUse: 'trading' }))).toBe(false);
    expect(isSavingsAccount(named('TFSA', { accountUse: 'cash' }), new Set(['a']))).toBe(false);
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
      '2025$2,500.00Wealthsimple · TFSA$2,500.00',
      '2024$1,000.00Wealthsimple · TFSA$1,000.00',
      '2023$400.00Added by hand$400.00',
    ]);
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(card).queryByRole('list')).not.toBeInTheDocument();
  });

  it('shows which accounts each year went into, and the difference from a CRA total', () => {
    const account = (id, brokerageName, number) => ({
      id, brokerageName, accountName: 'FHSA', accountType: 'FHSA', maskedAccountNumber: number,
      currency: 'CAD', cashBalance: 0, totalBalance: 0,
    });
    const deposit = (accountId, totalAmount) => ({
      id: `d-${accountId}`, accountId, transactionType: 'CONTRIBUTION',
      totalAmount, currency: 'CAD', transactionDate: '2025-05-01', description: 'Contribution',
    });
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <AccountDetailClient
          accountId="FHSA"
          accounts={[
            account('w1', 'Wealthsimple', '****1111'),
            account('w2', 'Wealthsimple', '****2222'),
            account('q1', 'Questrade', '****3333'),
          ]}
          holdings={[]}
          transactions={[deposit('w1', 1000), deposit('w2', 2000), deposit('q1', 5500)]}
          contributionEntries={[{
            id: 'm1', accountType: 'FHSA', taxYear: 2025, amount: 8000, currency: 'CAD',
            mode: 'override', source: 'cra_pdf',
          }]}
          fxRate={SAMPLE_FX_RATE}
        />
      </PreferencesProvider>
    );
    const sources = screen.getByRole('group', { name: 'Accounts contributed to for 2025' });
    expect(Array.from(sources.children).map((row) => row.textContent)).toEqual([
      'Questrade · FHSA$5,500.00',
      'Wealthsimple · FHSA$2,000.00',
      'Wealthsimple · FHSA$1,000.00',
      'Difference from the CRA total-$500.00',
    ]);
    expect(within(sources).getAllByRole('link')[0]).toHaveAttribute('href', '/accounts/q1');

    // The tabs at the top narrow the accounts and the contributions, but not the room.
    const tabs = within(screen.getByRole('tablist', { name: 'Brokerage' }));
    expect(tabs.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'All', 'Wealthsimple', 'Questrade',
    ]);
    fireEvent.click(tabs.getByRole('tab', { name: 'Questrade' }));
    const card = screen.getByRole('region', { name: 'FHSA contributions' });
    expect(within(card).getByText('Total contributed so far').parentElement).toHaveTextContent(
      '$5,500.00'
    );
    expect(
      Array.from(
        within(card).getByRole('group', { name: 'Accounts contributed to for 2025' }).children
      ).map((row) => row.textContent)
    ).toEqual(['Questrade · FHSA$5,500.00']);
    expect(card).toHaveTextContent('Room covers all your brokerages');
    expect(
      within(screen.getByRole('region', { name: 'FHSA accounts' })).getAllByRole('link')
    ).toHaveLength(1);
  });

  it.each([
    ['mine', 'No contributions made to this account for'],
    ['TFSA', 'No contributions made for'],
  ])('says so when nothing went in this year on %s', (accountId, message) => {
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <AccountDetailClient
          accountId={accountId}
          accounts={[{
            id: 'mine', brokerageName: 'Wealthsimple', accountName: 'TFSA', accountType: 'TFSA',
            currency: 'CAD', cashBalance: 0, totalBalance: 100,
          }]}
          holdings={[]}
          transactions={[{
            id: 'd', accountId: 'mine', transactionType: 'CONTRIBUTION', totalAmount: 900,
            currency: 'CAD', transactionDate: '2024-05-01', description: 'Contribution',
          }]}
          fxRate={SAMPLE_FX_RATE}
        />
      </PreferencesProvider>
    );
    expect(screen.getByRole('region', { name: 'TFSA contributions' })).toHaveTextContent(
      `${message} ${new Date().getFullYear()}.`
    );
  });

  it('shows only its own contributions on a single account, with the room of all of them', () => {
    const year = new Date().getFullYear();
    const account = (id) => ({
      id, brokerageName: 'Wealthsimple', accountName: id, accountType: 'TFSA',
      currency: 'CAD', cashBalance: 0, totalBalance: 100,
    });
    const deposit = (accountId, totalAmount) => ({
      id: `d-${accountId}`, accountId, transactionType: 'CONTRIBUTION',
      totalAmount, currency: 'CAD', transactionDate: `${year}-05-01`, description: 'Contribution',
    });
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <AccountDetailClient
          accountId="mine"
          accounts={[account('mine'), account('other')]}
          holdings={[]}
          transactions={[deposit('mine', 1000), deposit('other', 2500)]}
          fxRate={SAMPLE_FX_RATE}
        />
      </PreferencesProvider>
    );
    const card = screen.getByRole('region', { name: 'TFSA contributions' });
    const value = (label) => within(card).getByText(label).parentElement;
    expect(value('Contributed this year')).toHaveTextContent('$1,000.00');
    expect(value('Total contributed so far')).toHaveTextContent('$1,000.00');
    // This year's TFSA limit, less the 3,500 put in across both accounts
    const left = getTfsaAnnualLimit(year) - 3500;
    expect(value(/^Room remaining/)).toHaveTextContent(`$${left.toLocaleString('en-CA')}.00`);
    expect(within(card).getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      `${year}$1,000.00`,
    ]);
    expect(within(card).queryByRole('group')).not.toBeInTheDocument();
    expect(card).toHaveTextContent('Contributions to this account only');
    expect(card).not.toHaveTextContent('No contributions made');
    expect(screen.queryByRole('tablist', { name: 'Brokerage' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Statements & documents' })).not.toBeInTheDocument();
  });

  it('counts a saved receipt of its broker in the account it went into, own or spousal', () => {
    const year = new Date().getFullYear();
    const account = (name) => ({
      id: `manual:Example Life:${name}`, brokerageName: 'Example Life', accountName: name,
      accountType: 'RRSP', currency: 'CAD', cashBalance: 0, totalBalance: 100,
    });
    const receipt = (id, amount, description, taxYear = year) => ({
      id, accountType: 'RRSP', taxYear, amount, currency: 'CAD', mode: 'additive',
      source: 'cra_pdf', institution: 'Example Life', description,
    });
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <AccountDetailClient
          accountId="manual:Example Life:Group RRSP"
          accounts={[account('Group RRSP'), account('Spousal RRSP')]}
          holdings={[]}
          transactions={[]}
          contributionEntries={[
            receipt('a', 600, `RRSP · Mar–Dec ${year}`),
            receipt('b', 400, `RRSP · Mar–Dec ${year - 1}`, year - 1),
            receipt('c', 250, `Spousal RRSP · Mar–Dec ${year}`),
          ]}
          fxRate={SAMPLE_FX_RATE}
        />
      </PreferencesProvider>
    );
    const card = screen.getByRole('region', { name: 'RRSP contributions' });
    const value = (label) => within(card).getByText(label).parentElement;
    expect(value('Contributed this year')).toHaveTextContent('$600.00');
    expect(value('Total contributed so far')).toHaveTextContent('$1,000.00');
  });

  it('shows a group plan’s fund by its name, units, unit price and statement date', () => {
    const fund = mapManualHoldingRow({
      id: 'h1', brokerage: 'Example Life', account_name: 'Group RRSP', account_type: 'RRSP',
      ticker: 'GROUP-RRSP-1111', security_name: 'Made-up Fund (statement of Sep 30, 2026)',
      quantity: 10.12345, current_price: 20, currency: 'CAD',
    });
    const account = {
      id: fund.accountId, brokerageName: 'Example Life', accountName: 'Group RRSP',
      accountType: 'RRSP', currency: 'CAD', cashBalance: 0, totalBalance: fund.marketValue,
    };
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <AccountDetailClient
          accountId={fund.accountId}
          accounts={[account]}
          holdings={[fund]}
          transactions={[]}
          fxRate={SAMPLE_FX_RATE}
        />
      </PreferencesProvider>
    );
    const holdings = screen.getByRole('region', { name: 'Holdings' });
    expect(within(holdings).getByText('Made-up Fund')).toBeInTheDocument();
    expect(holdings).toHaveTextContent('10.12345 units × $20.00 · as of Sep 30, 2026');
    expect(holdings).not.toHaveTextContent('GROUP-RRSP');
    // A broker added by hand keeps its statements and documents on its page
    expect(screen.getByRole('button', { name: 'Statements & documents' })).toBeInTheDocument();
  });

  it('shows a pension plan’s contributions by year in the same card, without room', () => {
    const year = new Date().getFullYear();
    const account = {
      id: 'manual:Example Life:Pension (RPP)', brokerageName: 'Example Life',
      accountName: 'Pension (RPP)', accountType: 'RPP', currency: 'CAD', cashBalance: 0,
      totalBalance: 100,
    };
    const entry = (id, taxYear, amount, mode, createdAt) => ({
      id, accountType: 'RPP', taxYear, amount, mode, source: 'screenshot',
      institution: 'Example Life', currency: 'CAD', createdAt,
    });
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <AccountDetailClient
          accountId={account.id}
          accounts={[account]}
          holdings={[]}
          transactions={[]}
          contributionEntries={[
            entry('a', year, 900, 'override', '2026-01-01T00:00:00Z'),
            entry('b', year, 1200, 'override', '2026-06-01T00:00:00Z'),
            entry('c', year - 1, 1000, 'override', '2026-01-01T00:00:00Z'),
          ]}
          fxRate={SAMPLE_FX_RATE}
        />
      </PreferencesProvider>
    );
    const card = screen.getByRole('region', { name: 'RPP contributions' });
    const value = (label) => within(card).getByText(label).parentElement;
    expect(value('Contributed this year')).toHaveTextContent('$1,200.00');
    expect(value('Total contributed so far')).toHaveTextContent('$2,200.00');
    expect(card).not.toHaveTextContent('Room remaining');
    expect(within(card).getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      `${year}$1,200.00`,
      `${year - 1}$1,000.00`,
    ]);
  });

  it('comes back to Statements & documents, reloaded, when an upload opened from it closes', async () => {
    const originalFetch = global.fetch;
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ latest: [], statements: [], documents: [] }),
    }));
    const account = {
      id: 'manual:Example Life:Group RRSP', brokerageName: 'Example Life',
      accountName: 'Group RRSP', accountType: 'RRSP', currency: 'CAD', cashBalance: 0,
      totalBalance: 100,
    };
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <AccountDetailClient
          accountId={account.id}
          accounts={[account]}
          holdings={[]}
          transactions={[]}
          fxRate={SAMPLE_FX_RATE}
        />
      </PreferencesProvider>
    );
    const documents = () => screen.queryByRole('dialog', { name: 'Example Life statements & documents' });
    fireEvent.click(screen.getByRole('button', { name: 'Statements & documents' }));
    expect(documents()).toBeInTheDocument();

    for (const [button, upload] of [
      [/Upload statements/, 'Import a brokerage statement'],
      ['Upload receipts or screenshots', /./],
    ]) {
      fireEvent.click(screen.getByRole('button', { name: button }));
      expect(documents()).not.toBeInTheDocument();
      const dialog = screen.getByRole('dialog', { name: upload });
      fireEvent.click(within(dialog).getAllByRole('button', { name: /close/i })[0]);
      expect(documents()).toBeInTheDocument();
    }
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(3));
    // Put the real one back: later pages load fund profiles with it
    global.fetch = originalFetch;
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
    const year = new Date().getFullYear();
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
    const card = () => screen.getByRole('region', { name: 'Dividends' });

    const { rerender } = render(page('FHSA'));
    expect(card()).toHaveTextContent('$47.00 CAD');
    expect(card()).toHaveTextContent(`$17.00 earned in ${year}`);
    fireEvent.click(within(card()).getByRole('button', { name: 'Dividend period' }));
    fireEvent.click(screen.getByRole('option', { name: String(year - 1) }));
    expect(card()).toHaveTextContent('$30.00 CAD');
    const list = screen.getByRole('region', { name: 'FHSA accounts' });
    // The amounts of each account stay for all time.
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
    const card = screen.getByRole('region', { name: 'Dividends' });
    expect(card).toHaveTextContent('$220.34 CAD');
    expect(within(card).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'YNVD$101.63', 'XEQT$52.38', 'VFV$41.09', 'VDY$9.02', 'ENB$7.93', 'Other$8.29',
    ]);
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
