import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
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
