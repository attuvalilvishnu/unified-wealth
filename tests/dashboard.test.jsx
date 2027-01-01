import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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

  it('shows net worth with its other-currency total', () => {
    renderDashboard();
    const hero = screen.getByRole('region', { name: 'Net worth summary' });
    expect(hero).toHaveTextContent('$153,875.35');
    expect(hero).toHaveTextContent('$107,454.86 USD · 1 USD = 1.4320 CAD');
  });

  it('values net worth at the live prices', async () => {
    window.localStorage.clear();
    const fetchMock = vi.fn(async (url) =>
      String(url).startsWith('/api/instruments/quotes')
        ? Response.json({
            quotes: { 'XEQT.TO': { price: 35.25, currency: 'CAD', dayChangePct: 1, marketTime: new Date().toISOString() } },
          })
        : Response.json({})
    );
    vi.stubGlobal('fetch', fetchMock);
    try {
      renderDashboard({ isSample: false });
      const hero = screen.getByRole('region', { name: 'Net worth summary' });
      // 740 XEQT up $1.00 each: $740 more
      await waitFor(() => expect(hero).toHaveTextContent('$154,615.35'));
      // One request for all the holdings
      expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/instruments/quotes'))).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('leaves out the all-time return under net worth when the total return is unavailable', () => {
    renderDashboard();
    expect(screen.getByText('Total return unavailable')).toBeInTheDocument();
    const hero = screen.getByRole('region', { name: 'Net worth summary' });
    expect(hero).not.toHaveTextContent('all time');
  });

  it('shows each metric once, its title linked to its page', () => {
    renderDashboard();
    const metrics = screen.getByRole('region', { name: 'Portfolio metrics' });
    const tile = (name) => within(metrics).getByRole('link', { name });
    const card = (name) =>
      within(metrics).getByRole('button', { name: `Quick look: ${name}` }).parentElement;
    expect(card('Investments')).toHaveTextContent('$144,779.32');
    expect(tile(/^Investments/)).toHaveAttribute('href', '/portfolio');
    expect(card('Cash')).toHaveTextContent('$9,096.03');
    expect(card('Cash')).toHaveTextContent('$5,100.75 CAD · $2,790.00 USD');
    expect(tile(/^Cash/)).toHaveAttribute('href', '/accounts/cash');
    // Opens on next year's expected dividends
    expect(tile(/^Dividends expected/)).toHaveAttribute('href', '/dividends?period=expected');
    fireEvent.click(within(metrics).getByRole('button', { name: 'Dividend period' }));
    fireEvent.click(screen.getByRole('option', { name: 'All time' }));
    expect(tile(/^Dividends earned/)).toHaveAttribute('href', '/dividends');
  });

  it('opens a quick look of a figure without leaving the page', () => {
    renderDashboard();
    const metrics = screen.getByRole('region', { name: 'Portfolio metrics' });
    fireEvent.click(within(metrics).getByRole('button', { name: 'Quick look: Investments' }));
    let drawer = screen.getByRole('dialog', { name: 'Investments' });
    expect(within(drawer).getByRole('link', { name: /Open Portfolio/ })).toHaveAttribute(
      'href',
      '/portfolio'
    );
    expect(within(drawer).getByRole('region', { name: /^Top holdings/ })).toBeInTheDocument();
    // One brokerage's holdings only
    fireEvent.click(within(drawer).getByRole('button', { name: 'Broker' }));
    fireEvent.click(screen.getByRole('option', { name: 'Questrade' }));
    expect(drawer).toHaveTextContent('Invested at Questrade');
    expect(drawer).not.toHaveTextContent('total return');
    fireEvent.click(within(drawer).getByRole('button', { name: 'Close modal' }));

    fireEvent.click(within(metrics).getByRole('button', { name: 'Quick look: Cash' }));
    drawer = screen.getByRole('dialog', { name: 'Cash' });
    expect(within(drawer).getByRole('region', { name: /^By account/ })).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Broker' }));
    fireEvent.click(screen.getByRole('option', { name: 'Questrade' }));
    expect(drawer).toHaveTextContent('Cash at Questrade');
    fireEvent.click(within(drawer).getByRole('button', { name: 'Close modal' }));

    fireEvent.click(within(metrics).getByRole('button', { name: 'Quick look: Dividends' }));
    drawer = screen.getByRole('dialog', { name: 'Dividends' });
    expect(within(drawer).getByRole('region', { name: 'By year' })).toBeInTheDocument();
  });

  it('links to the transfer review when money moved between brokerages is unmarked', () => {
    renderDashboard({
      transactions: [
        ...SAMPLE_TRANSACTIONS,
        {
          id: 'moved', accountId: SAMPLE_ACCOUNTS[0].id, transactionType: 'TRANSFER',
          totalAmount: 0, currency: 'CAD', transactionDate: '2026-08-12',
        },
      ],
    });
    expect(screen.getByText('Total return unavailable')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /^Mark the transfer between your accounts/ });
    expect(link).toHaveAttribute('href', '/accounts?tab=history');
  });

  it('shows the sync box only when a connection needs attention', () => {
    const conn = { id: 'c', brokerageName: 'Questrade', accountCount: 1, lastSyncedAt: '2026-12-20T05:00:00Z' };
    const { unmount } = renderDashboard({ connections: [{ ...conn, connectionStatus: 'connected' }] });
    expect(screen.queryByText('Accounts & sync status')).not.toBeInTheDocument();
    expect(screen.getByText(/^Questrade synced/)).toBeInTheDocument();
    unmount();
    renderDashboard({ connections: [{ ...conn, connectionStatus: 'needs_reauth' }] });
    expect(screen.getByText('Accounts & sync status')).toBeInTheDocument();
    expect(screen.getByText('Re-auth')).toBeInTheDocument();
  });

  it('lists what a sync could not update', () => {
    renderDashboard({
      syncMessage: 'Synced 18 accounts and 36 holdings.',
      syncWarnings: ['Could not update the transactions of TFSA.'],
    });
    expect(screen.getByRole('status')).toHaveTextContent('1 thing could not be updated');
    expect(screen.getByText('Could not update the transactions of TFSA.')).toBeInTheDocument();
  });

  describe('portfolio value chart', () => {
    // An earlier test hides balances, and the choice is kept
    beforeEach(() => localStorage.clear());
    const day = (snapshotDate, totalValueCad, snapshotSource = 'snaptrade_sync') => ({
      snapshotDate, totalValueCad, totalValueUsd: totalValueCad / 1.4, fxRateUsed: 1.4, snapshotSource,
    });
    const flow = (transactionType, totalAmount, transactionDate) => ({
      id: `${transactionType}${totalAmount}`, accountId: 'a', transactionType, totalAmount,
      currency: 'CAD', transactionDate,
    });
    const card = () => screen.getByRole('heading', { name: 'Portfolio value' }).closest('section');

    // Without price history for the holdings (none here), market and dividends is the change less deposits
    it('uses only recorded days and separates deposits from market gains', async () => {
      renderDashboard({
        isSample: false,
        snapshots: [
          day('2026-11-01', 100, 'tx_backfill'),
          day('2026-12-08', 900, 'tx_backfill'),
          day('2026-12-14', 10000),
          day('2026-12-17', 10100),
          day('2026-12-20', 11800),
        ],
        transactions: [
          flow('CONTRIBUTION', 5000, '2026-12-01'),
          flow('CONTRIBUTION', 700, '2026-12-16'),
          flow('INTERNAL_CASH_TRANSFER_IN', 900, '2026-12-18'),
          flow('INTERNAL_CASH_TRANSFER_OUT', -100, '2026-12-18'),
        ],
      });
      expect(card()).toHaveTextContent('Recorded since Dec 14, 2026');
      expect(card()).toHaveTextContent('Change since Dec 14, 2026+$1,800.00');
      expect(card()).toHaveTextContent('Net deposits+$1,500.00');
      await waitFor(() => expect(card()).toHaveTextContent('Market and dividends+$300.00'));
      // No range or benchmark controls for a few days; only the amount, which opens what moved it.
      expect(within(card()).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
        '+$300.00 (+2.90%), see what moved it',
      ]);
    });

    it('draws the line in red only when market and dividends are negative', async () => {
      const chartOf = async (endValue) => {
        const { unmount } = renderDashboard({
          isSample: false,
          snapshots: [day('2026-12-14', 10000), day('2026-12-20', endValue)],
          transactions: [flow('CONTRIBUTION', 700, '2026-12-16')],
        });
        await waitFor(() => expect(card()).toHaveTextContent(/Market and dividends[+-]\$/));
        const isRed = within(card())
          .getByRole('img', { name: /^Portfolio value from/ })
          .parentElement.className.includes('chartLoss');
        const text = card().textContent;
        unmount();
        return { isRed, text };
      };
      // The value went up, but only because of the deposit.
      const loss = await chartOf(10500);
      expect(loss.text).toContain('Market and dividends-$200.00');
      expect(loss.isRed).toBe(true);
      expect((await chartOf(10900)).isRed).toBe(false);
    });

    it('offers ranges and a benchmark once there is enough history', () => {
      renderDashboard();
      expect(within(card()).getByRole('button', { name: 'Compare with benchmark' })).toBeInTheDocument();
      const ranges = within(card()).getByRole('group', { name: 'Chart range' });
      fireEvent.click(within(ranges).getByRole('button', { name: '3M' }));
      expect(card()).toHaveTextContent('Change since Sep 15, 2026');
    });

    it('starts at the first brokerage record when past values were rebuilt', async () => {
      const rebuilt = (date, value, netDepositsCad) => ({ ...day(date, value, 'rebuilt'), netDepositsCad });
      renderDashboard({
        isSample: false,
        snapshots: [
          day('2025-01-01', 50, 'tx_backfill'),
          rebuilt('2025-02-05', 3000, 3000),
          rebuilt('2026-12-08', 9000, 8000),
          day('2026-12-14', 10000),
        ],
        transactions: [
          flow('CONTRIBUTION', 4000, '2026-01-01'),
          flow('CONTRIBUTION', 700, '2026-12-10'),
        ],
      });
      expect(card()).toHaveTextContent('Since Feb 5, 2025, from your brokerage records');
      fireEvent.click(within(card()).getByRole('button', { name: 'ALL' }));
      // Nothing before the first record: it starts from $0, with the first deposit in net deposits
      expect(card()).toHaveTextContent('Change since your first deposit (Feb 5, 2025)+$10,000.00');
      expect(card()).toHaveTextContent('Net deposits+$8,700.00');
      await waitFor(() => expect(card()).toHaveTextContent('Market and dividends+$1,300.00'));
    });

    it('labels past values from SnapTrade as estimates', () => {
      renderDashboard({
        isSample: false,
        snapshots: [
          day('2026-01-10', 800, 'tx_backfill'),
          day('2026-01-15', 8000, 'snaptrade_history'),
          day('2026-12-14', 10000),
        ],
      });
      expect(card()).toHaveTextContent(
        'SnapTrade estimates until Dec 14, 2026, recorded daily since'
      );
      expect(card()).toHaveTextContent('Change since Jan 15, 2026+$2,000.00');
    });

    it('waits for a second recorded day', () => {
      renderDashboard({ snapshots: [day('2026-12-08', 900, 'tx_backfill'), day('2026-12-14', 1000)] });
      expect(card()).toHaveTextContent('recorded on two days');
    });
  });

  it('counts accounts holding cash and links top holdings', () => {
    renderDashboard();
    const withCash = SAMPLE_ACCOUNTS.filter((a) => a.cashBalance > 0).length;
    expect(screen.getByText(`${withCash} accounts with cash`)).toBeInTheDocument();
    expect(
      screen.getAllByRole('link').some((l) => l.getAttribute('href') === '/positions/XEQT.TO')
    ).toBe(true);
  });

  it('always shows metrics and allocation on phones, even if they were hidden before', () => {
    const originalMatchMedia = window.matchMedia;
    window.localStorage.setItem('uw_dashboard_metrics_hidden', 'true');
    window.matchMedia = () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    try {
      renderDashboard();
      expect(screen.getByRole('region', { name: 'Portfolio metrics' })).toBeInTheDocument();
      expect(screen.getAllByText('Asset allocation')).toHaveLength(1);
      expect(screen.queryByRole('button', { name: /portfolio metrics/i })).not.toBeInTheDocument();
    } finally {
      window.matchMedia = originalMatchMedia;
      window.localStorage.clear();
    }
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
