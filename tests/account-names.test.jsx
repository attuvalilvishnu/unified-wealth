import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => '/positions',
  useSearchParams: () => new URLSearchParams(),
}));

import { AllocationDonutChart } from '@/components/charts/AllocationDonutChart';
import { HoldingsView } from '@/components/holdings/HoldingsView';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { buildAccountOptions, formatAccountBrokerLabel } from '@/lib/portfolio/accountLabel';
import { buildDividendAnalytics } from '@/lib/portfolio/dividends';
import { analyzeTaxLocation } from '@/lib/portfolio/taxLocation';
import { mapAccountRow, mapHoldingRow, mapTransactionRow } from '@/lib/portfolio/snapshots';

const row = (id, overrides = {}) => ({
  id,
  brokerage_name: 'Wealthsimple',
  account_name: 'Wealthsimple Trade TFSA',
  account_type: 'TFSA',
  masked_account_number: `****${id}`,
  ...overrides,
});

describe('Account names', () => {
  it.each([
    [{}, 'TFSA'],
    [{ account_name: 'Individual FHSA', account_type: 'FHSA' }, 'FHSA'],
    [{ account_name: 'Wealthsimple Trade PERSONAL', account_type: 'PERSONAL' }, 'Personal'],
    [{ account_name: 'Wealthsimple Trade MSB', account_type: 'MSB' }, 'Cash & Save'],
    [{ account_type: 'RRSP', nickname: 'Spousal RRSP' }, 'Spousal RRSP'],
  ])('uses one name for the account, its holdings and its transactions %#', (overrides, name) => {
    const account = mapAccountRow(row('A001', overrides));
    const map = new Map([[account.id, account]]);
    expect(account.accountName).toBe(name);
    expect(mapHoldingRow({ account_id: 'A001', ticker: 'XEQT' }, map).accountName).toBe(name);
    expect(mapTransactionRow({ account_id: 'A001' }, map).accountName).toBe(name);
  });

  it('shows the readable type next to the brokerage', () => {
    expect(formatAccountBrokerLabel(mapAccountRow(row('A001', { account_type: 'MSB' })))).toBe(
      'Wealthsimple - Cash & Save'
    );
  });

  it('keeps plain names for repeated accounts and never numbers them', () => {
    const accounts = [
      mapAccountRow(row('A001')),
      mapAccountRow(row('A002')),
      mapAccountRow(row('A003', { nickname: 'Holiday fund' })),
    ];
    expect(buildAccountOptions(accounts)).toEqual([
      { value: 'A001', label: 'TFSA · Wealthsimple' },
      { value: 'A002', label: 'TFSA · Wealthsimple' },
      { value: 'A003', label: 'Holiday fund · Wealthsimple' },
    ]);
  });

  it('keeps dividends from same-named accounts separate', () => {
    const map = new Map(['A001', 'A002'].map((id) => [id, mapAccountRow(row(id))]));
    const transactions = ['A001', 'A002'].map((id) =>
      mapTransactionRow(
        {
          id: `t-${id}`,
          account_id: id,
          ticker: 'XEQT.TO',
          transaction_type: 'DIVIDEND',
          total_amount: 10,
          transaction_date: '2026-06-01',
        },
        map
      )
    );
    expect(buildDividendAnalytics({ transactions, displayCurrency: 'CAD' }).byAccount).toHaveLength(2);
  });

  it('filters holdings to one of two accounts that share a name', () => {
    const accounts = ['A001', 'A002'].map((id) => mapAccountRow(row(id)));
    const map = new Map(accounts.map((a) => [a.id, a]));
    const holding = (id, accountId, ticker) =>
      mapHoldingRow(
        { id, account_id: accountId, ticker, quantity: 1, current_price: 10, currency: 'CAD' },
        map
      );
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <HoldingsView
          initialHoldings={[holding('h1', 'A001', 'XEQT.TO'), holding('h2', 'A002', 'VFV.TO')]}
          accounts={accounts}
        />
      </PreferencesProvider>
    );
    expect(screen.getAllByText('VFV').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    fireEvent.click(screen.getByRole('button', { name: 'Filter by account' }));
    fireEvent.click(screen.getAllByText('TFSA · Wealthsimple')[0]);
    expect(screen.getAllByText('XEQT').length).toBeGreaterThan(0);
    expect(screen.queryByText('VFV')).not.toBeInTheDocument();
  });
});

describe('Allocation chart in a dialog', () => {
  const data = [{ label: 'XEQT', value: 100 }];

  it('does not repeat the dialog title', () => {
    const { container } = render(
      <AllocationDonutChart byAssetClass={data} assetLabel="By Holding" embedded />
    );
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    expect(within(container).getByText('By Holding')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Allocation donut chart' })).toBeInTheDocument();
  });

  it('keeps its own title on a page', () => {
    render(<AllocationDonutChart byAssetClass={data} />);
    expect(screen.getByRole('heading', { name: 'Asset allocation' })).toBeInTheDocument();
  });
});

describe('A name of your own', () => {
  it('does not change how US tax on dividends is worked out', () => {
    const account = mapAccountRow(row('A009', { nickname: 'Holiday fund' }));
    const holding = mapHoldingRow(
      { id: 'h', account_id: account.id, ticker: 'VOO', quantity: 1, current_price: 100, currency: 'USD' },
      new Map([[account.id, account]])
    );
    const [flagged] = analyzeTaxLocation({ holdings: [holding], fxRate: { rate: 1.4 } }).flaggedPositions;
    expect(flagged).toMatchObject({ accountType: 'TFSA', accountName: 'Holiday fund' });
  });
});
