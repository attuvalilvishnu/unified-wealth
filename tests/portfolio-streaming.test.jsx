import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/currency/fx', () => ({
  getLatestUsdToCadRate: async () => ({ rate: 1.4, stale: false }),
}));

import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { DashboardLiveClient } from '@/components/dashboard/DashboardLiveClient';
import { loadPortalPortfolioData, startPortalPortfolioLoad } from '@/lib/portfolio/repository';
import {
  SAMPLE_ACCOUNTS,
  SAMPLE_CONNECTIONS,
  SAMPLE_FX_RATE,
  SAMPLE_HOLDINGS,
  SAMPLE_SNAPSHOTS,
  SAMPLE_TRANSACTIONS,
} from '@/lib/sample/portfolioSample';

const transactionRow = (i) => ({
  id: `t${i}`,
  account_id: 'a1',
  transaction_type: 'BUY',
  transaction_date: '2025-01-02',
});

/** A Supabase stand-in that records every query and answers with `total` transactions. */
function fakeSupabase({ total }) {
  const queries = [];
  let open = 0;
  let mostOpen = 0;
  const from = (table) => {
    const query = { table, columns: null, range: null };
    queries.push(query);
    const chain = {
      select: (columns) => ((query.columns = columns), chain),
      eq: () => chain,
      order: () => chain,
      limit: () => chain,
      range: (start, end) => ((query.range = [start, end]), chain),
      then: (resolve, reject) => {
        open += 1;
        mostOpen = Math.max(mostOpen, open);
        let data = [];
        if (table === 'investment_accounts') data = [{ id: 'a1', brokerage_name: 'Questrade' }];
        if (table === 'transactions') {
          const [start, end] = query.range;
          data = Array.from({ length: Math.max(0, Math.min(end + 1, total) - start) }, (_, k) =>
            transactionRow(start + k),
          );
        }
        return new Promise((done) => setTimeout(done, 5))
          .then(() => {
            open -= 1;
            return { data, error: null };
          })
          .then(resolve, reject);
      },
    };
    return chain;
  };
  return { supabase: { from }, queries, mostOpen: () => mostOpen };
}

const ctxWith = (supabase) => ({ configured: true, supabase, user: { id: 'u1' } });

describe('Portfolio loading', () => {
  it('asks for a long history a few pages at a time, with only the columns it uses', async () => {
    const fake = fakeSupabase({ total: 2400 });
    const data = await loadPortalPortfolioData(ctxWith(fake.supabase));

    expect(data.transactions).toHaveLength(2400);
    expect(new Set(data.transactions.map((t) => t.id)).size).toBe(2400);
    expect(data.transactions[0].brokerageName).toBe('Questrade');
    const pages = fake.queries.filter((q) => q.table === 'transactions');
    expect(pages).toHaveLength(3);
    expect(pages[0].columns).not.toBe('*');
    expect(pages[0].columns).toContain('is_transfer_excluded');
    // All three pages and the other tables were asked for together.
    expect(fake.mostOpen()).toBeGreaterThanOrEqual(3);
  });

  it('leaves out the tables a page does not use', async () => {
    const fake = fakeSupabase({ total: 10 });
    const data = await loadPortalPortfolioData(ctxWith(fake.supabase), {
      transactions: false,
      snapshots: false,
      contributionEntries: false,
    });

    const tables = fake.queries.map((q) => q.table);
    expect(tables).not.toContain('transactions');
    expect(tables).not.toContain('portfolio_snapshots');
    expect(tables).not.toContain('contribution_entries');
    expect(tables).not.toContain('csv_imports');
    expect(data.transactions).toEqual([]);
    expect(data.snapshots).toEqual([]);
  });

  it('has balances ready before the transaction history', async () => {
    const fake = fakeSupabase({ total: 1500 });
    const { core, transactions } = startPortalPortfolioLoad(ctxWith(fake.supabase));
    let transactionsIn = false;
    transactions.then(() => (transactionsIn = true));

    const data = await core;
    expect(data.accounts).toHaveLength(1);
    expect(data).not.toHaveProperty('transactions');
    expect(await transactions).toHaveLength(1500);
    expect(transactionsIn).toBe(true);
  });
});

describe('Dashboard while transactions load', () => {
  it('shows balances first and fills in what needs the history when it arrives', async () => {
    let arrive;
    const transactionsPromise = new Promise((resolve) => (arrive = resolve));

    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <DashboardLiveClient
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          transactionsPromise={transactionsPromise}
          snapshots={SAMPLE_SNAPSHOTS}
          connections={SAMPLE_CONNECTIONS}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>,
    );

    expect(screen.getByText('Net worth')).toBeInTheDocument();
    expect(screen.getByText('Recent transactions')).toBeInTheDocument();
    // No figure that needs the history is shown yet, and nothing claims there is none.
    expect(screen.queryByText('No transactions yet')).not.toBeInTheDocument();
    expect(screen.queryByText('Total return unavailable')).not.toBeInTheDocument();

    await act(async () => arrive(SAMPLE_TRANSACTIONS));

    expect(screen.getByText('Total return unavailable')).toBeInTheDocument();
  });
});

describe('Pages while their data loads', () => {
  it('shows the page title and a loading line, never grey boxes', async () => {
    const { PageSkeleton } = await import('@/components/common/PageSkeleton');
    const { container } = render(<PageSkeleton title="Positions" />);
    expect(screen.getByRole('heading', { name: 'Positions' })).toBeInTheDocument();
    expect(screen.getByLabelText('Loading Positions')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(container.querySelector('[class*="shimmer"], [class*="Card"]')).toBeNull();
  });

  it('Portfolio shows holdings first and dividends once the history is in', async () => {
    const { PortfolioBreakdownView } =
      await import('@/components/portfolio/PortfolioBreakdownView');
    let arrive;
    const transactionsPromise = new Promise((resolve) => (arrive = resolve));
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <PortfolioBreakdownView
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          snapshots={SAMPLE_SNAPSHOTS}
          transactionsPromise={transactionsPromise}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>,
    );

    expect(screen.getByRole('heading', { name: 'Portfolio' })).toBeInTheDocument();
    const dividends = screen.getByRole('region', { name: 'Dividends' });
    expect(dividends.textContent).not.toMatch(/expected in/);

    await act(async () => arrive(SAMPLE_TRANSACTIONS));
    expect(screen.getByRole('region', { name: 'Dividends' }).textContent).toMatch(/expected in/);
  });

  it('Accounts shows balances first and returns once the history is in', async () => {
    const { AccountsLiveClient } = await import('@/components/accounts/AccountsLiveClient');
    let arrive;
    const transactionsPromise = new Promise((resolve) => (arrive = resolve));
    const { container } = render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <AccountsLiveClient
          connections={SAMPLE_CONNECTIONS}
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          transactionsPromise={transactionsPromise}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>,
    );

    expect(screen.getByRole('heading', { name: 'Accounts' })).toBeInTheDocument();
    const shimmering = () => container.querySelectorAll('[class*="skeleton"]').length;
    expect(shimmering()).toBeGreaterThan(0);

    await act(async () => arrive(SAMPLE_TRANSACTIONS));
    expect(shimmering()).toBe(0);
  });
});

describe('Transactions page with a long history', () => {
  it('draws the first rows and adds more on request', async () => {
    const { TransactionsView } = await import('@/components/transactions/TransactionsView');
    // 150: enough for the first 100 and a 'Show more' for the rest, without drawing more rows
    // than the test needs (it ran past its 5 seconds when the whole suite shared the machine)
    const many = Array.from({ length: 150 }, (_, i) => ({
      ...SAMPLE_TRANSACTIONS[0],
      id: `tx-${i}`,
      transactionType: 'BUY',
      transactionDate: '2025-03-01',
    }));
    const { container } = render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <TransactionsView transactions={many} accounts={SAMPLE_ACCOUNTS} fxRate={SAMPLE_FX_RATE} />
      </PreferencesProvider>,
    );
    expect(container.querySelectorAll('tbody tr')).toHaveLength(100);
    const more = screen.getByRole('button', { name: 'Show more (50 left)' });
    await act(async () => more.click());
    expect(container.querySelectorAll('tbody tr')).toHaveLength(150);
    expect(screen.queryByRole('button', { name: /Show more/ })).toBeNull();
  });
});
