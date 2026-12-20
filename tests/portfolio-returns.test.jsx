import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/portfolio',
  useSearchParams: () => new URLSearchParams(),
}));

import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { PortfolioBreakdownView } from '@/components/portfolio/PortfolioBreakdownView';
import { computeInvestmentReturn, fillTransferAmounts } from '@/lib/portfolio/calculator';
import { focusOf } from '@/lib/portfolio/focus';
import { computePeriodReturn } from '@/lib/portfolio/valuePoints';

const account = (id, brokerageName, accountType, totalBalance) => ({
  id, brokerageName, accountName: id, accountType, currency: 'CAD', cashBalance: 0, totalBalance,
});
const holding = (accountId, brokerageName, accountType, value) => ({
  id: `h-${accountId}`, accountId, brokerageName, accountType, ticker: 'ABC.TO', assetType: 'ETF',
  quantity: value / 10, averageCost: 11, costBasisReliable: true, currentPrice: 10, currency: 'CAD', marketValue: value,
});
const tx = (accountId, transactionType, totalAmount, transactionDate, extra = {}) => ({
  id: `${accountId}${transactionType}${transactionDate}`, accountId, transactionType, totalAmount, currency: 'CAD',
  transactionDate, ...extra,
});
const day = (snapshotDate, totalValueCad, extra = {}) => ({
  snapshotDate, totalValueCad, totalValueUsd: totalValueCad / 1.4, fxRateUsed: 1.4, snapshotSource: 'snaptrade_sync', ...extra,
});

const props = {
  accounts: [account('q', 'Questrade', 'RRSP', 1200), account('w', 'Wealthsimple', 'TFSA', 800)],
  holdings: [holding('q', 'Questrade', 'RRSP', 1200), holding('w', 'Wealthsimple', 'TFSA', 800)],
  transactions: [
    tx('w', 'CONTRIBUTION', 1700, '2026-06-01'),
    tx('w', 'TRANSFER', 0, '2026-11-25'),
    tx('q', 'CONTRIBUTION', 1000, '2026-11-28', { description: '146.16 TRANSFER' }),
    tx('q', 'INTERNAL_CASH_TRANSFER_IN', 100, '2026-12-10'),
  ],
  snapshots: [
    day('2026-01-01', 5, { snapshotSource: 'tx_backfill' }),
    day('2026-11-30', 1850),
    day('2026-12-18', 2000),
  ],
  fxRate: { rate: 1.4 },
  initialLiveQuotes: {
    'ABC.TO': { price: 10, currency: 'CAD', dayChangePct: 25, marketTime: '2026-12-18T21:00:00Z' },
  },
};

describe('Portfolio page returns', () => {
  const open = (overrides = {}) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
    const { container } = render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <PortfolioBreakdownView {...props} {...overrides} />
      </PreferencesProvider>
    );
    return () => [...container.querySelectorAll('[class*="kpiCard"]')].map((e) => e.textContent);
  };
  const choose = (button, option) => {
    fireEvent.click(screen.getByRole('button', { name: button }));
    fireEvent.click(screen.getByRole('option', { name: option }));
  };

  it('does not count money moved in as a return', () => {
    const cards = open();
    expect(cards()[1]).toBe('All-Time Return+$200.00+11.11%since Jun 1, 2026');
    expect(cards()[0]).toContain('+$400.00+25.00%Fri');
    choose('Return timeframe', '1M Return');
    expect(cards()[0]).toContain('+$50.00');
    expect(cards()[0]).toContain('since Nov 30, 2026');
  });

  it('shows dividends in total and for each holding, following the filter', () => {
    const transactions = [
      ...props.transactions,
      tx('w', 'DIVIDEND', 12, '2026-07-01', { ticker: 'ABC.TO' }),
      tx('q', 'DIVIDEND', 30, '2026-08-01', { ticker: 'ABC.TO' }),
      tx('q', 'DIVIDEND', 5, '2026-08-01', { ticker: 'SOLD.TO' }),
    ];
    open({ transactions });
    const card = () => screen.getByRole('link', { name: /^Dividends earned/ });
    const row = () => screen.getByRole('link', { name: /^ABC.*shares/ });
    expect(card()).toHaveAttribute('href', '/dividends');
    expect(card()).toHaveTextContent('$47.00');
    expect(card()).toHaveTextContent('Includes $5.00 from investments you no longer hold');
    expect(row()).toHaveTextContent('Dividends earned$42.00');
    // The same breakdown by investment as on the Dividends page.
    const payers = () => within(card()).getAllByRole('listitem').map((e) => e.textContent);
    expect(payers()).toEqual(['ABC$42.00', 'SOLD$5.00']);
    fireEvent.click(screen.getByRole('tab', { name: 'Wealthsimple' }));
    expect(card()).toHaveTextContent('$12.00');
    expect(card()).not.toHaveTextContent('no longer hold');
    expect(payers()).toEqual(['ABC$12.00']);
    expect(row()).toHaveTextContent('Dividends earned$12.00');
    expect(screen.queryByText('Edit Portfolio')).not.toBeInTheDocument();
  });

  it('sorts holdings by all-time and by today percentage', () => {
    const extra = (ticker, value, averageCost) => ({
      ...holding('q', 'Questrade', 'RRSP', value), id: ticker, ticker, averageCost,
    });
    const quote = (dayChangePct) => ({ ...props.initialLiveQuotes['ABC.TO'], dayChangePct });
    open({
      // All-time: UP +100%, MID +25%, NOQ 0%. Today: MID +3%, UP +1%, NOQ has no price.
      holdings: [extra('UP.TO', 100, 5), extra('MID.TO', 5000, 8), extra('NOQ.TO', 300, 10)],
      initialLiveQuotes: { 'UP.TO': quote(1), 'MID.TO': quote(3) },
    });
    const order = () =>
      screen.getAllByRole('link', { name: /shares/ }).map((row) => row.textContent.match(/UP|MID|NOQ/)[0]);
    expect(order()).toEqual(['MID', 'NOQ', 'UP']);
    // Holdings without dividends say so instead of leaving the line out.
    expect(screen.getAllByRole('link', { name: /shares.*Dividends earned\s*\$0\.00/ })).toHaveLength(3);
    choose('Sort holdings', 'All-time return (%)');
    expect(order()).toEqual(['UP', 'MID', 'NOQ']);
    choose('Sort holdings', "Today's return (%)");
    expect(order()).toEqual(['MID', 'UP', 'NOQ']);
  });

  it('searches holdings by symbol or name', () => {
    const named = (ticker, securityName) => ({
      ...holding('q', 'Questrade', 'RRSP', 100), id: ticker, ticker, securityName,
    });
    const cards = open({ holdings: [named('VFV.TO', 'Vanguard S&P 500'), named('SHOP.TO', 'Shopify Inc.')] });
    const totals = cards();
    const rows = () =>
      screen.queryAllByRole('link', { name: /shares/ }).map((e) => e.textContent.match(/VFV|SHOP/)[0]);
    const type = (value) =>
      fireEvent.change(screen.getByRole('searchbox', { name: 'Search holdings' }), { target: { value } });
    type(' vfv ');
    expect(rows()).toEqual(['VFV']);
    type('shopify');
    expect(rows()).toEqual(['SHOP']);
    // Searching the list leaves the totals alone.
    expect(cards()).toEqual(totals);
    type('zzz');
    expect(rows()).toEqual([]);
    expect(screen.getByText('Nothing here matches “zzz”.')).toBeInTheDocument();
    type('');
    expect(rows()).toHaveLength(2);
  });

  it('groups the portfolio by what it invests in', () => {
    const own = (ticker, assetType, value, securityName = ticker) => ({
      ...holding('q', 'Questrade', 'RRSP', value), id: ticker, ticker, assetType, securityName,
    });
    open({
      accounts: [{ ...account('q', 'Questrade', 'RRSP', 1000), cashBalance: 100 }],
      holdings: [
        own('VFV.TO', 'ETF', 300), own('VOO', 'ETF', 200), own('CASH.TO', 'ETF', 150),
        own('YNVD.NE', 'ETF', 50), own('AAPL', 'Equity', 100), own('NEW.TO', 'ETF', 100, 'Mystery Fund'),
      ],
    });
    fireEvent.click(screen.getByRole('button', { name: 'By focus' }));
    const list = screen.getByRole('img', { name: 'Portfolio by focus donut chart' }).closest('[class*=layout]');
    const text = within(list).getAllByRole('listitem').map((e) => e.textContent);
    expect(text).toHaveLength(4);
    expect(text[0]).toMatch(/^US marketVFV, VOO50\.0%\$/);
    // Savings funds count with the cash in the accounts.
    expect(text[1]).toMatch(/^Cash & savingsCASH, cash in accounts25\.0%\$/);
    expect(text[2]).toMatch(/^Single companiesAAPL, YNVD15\.0%\$/);
    expect(text[3]).toMatch(/^OtherNEW10\.0%\$/);
    fireEvent.click(screen.getByRole('button', { name: 'By investment' }));
    expect(screen.getByRole('img', { name: 'Portfolio breakdown donut chart' })).toBeInTheDocument();
  });

  it('opens the investments behind "Other" and goes back', () => {
    const symbols = ['AA', 'BB', 'CC', 'DD', 'EE', 'FF', 'GG'];
    open({
      accounts: [account('q', 'Questrade', 'RRSP', 1000), account('w', 'Wealthsimple', 'TFSA', 100)],
      holdings: [
        ...symbols.map((s, i) => ({
          ...holding('q', 'Questrade', 'RRSP', i < 4 ? 200 : 60 - (i - 4) * 10), id: s, ticker: s,
        })),
        { ...holding('w', 'Wealthsimple', 'TFSA', 50), id: 'w', ticker: 'AA' },
      ],
    });
    const others = () => screen.queryByRole('img', { name: 'Other investments donut chart' });
    const openOthers = () =>
      fireEvent.click(screen.getByRole('button', { name: /^Other 15\.0% — show these 3 investments/ }));
    openOthers();
    const rows = within(others().closest('[class*=layout]')).getAllByRole('link');
    expect(rows.map((e) => e.textContent.match(/EE|FF|GG/)[0])).toEqual(['EE', 'FF', 'GG']);
    // Same share as in the list below: of the whole portfolio, not of "Other".
    expect(rows[0]).toHaveTextContent('6.0%$60.00');
    expect(rows[0]).toHaveAttribute('href', '/positions/EE');
    fireEvent.click(screen.getByRole('button', { name: 'All investments' }));
    expect(others()).not.toBeInTheDocument();
    openOthers();
    // Nothing is grouped as "Other" here, so the normal ring comes back.
    fireEvent.click(screen.getByRole('tab', { name: 'Wealthsimple' }));
    expect(others()).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Portfolio breakdown donut chart' })).toBeInTheDocument();
  });

  it('never applies the whole portfolio return to some of the accounts', () => {
    const cards = open();
    choose('Return timeframe', '1M Return');
    fireEvent.click(screen.getByRole('tab', { name: 'Wealthsimple' }));
    expect(cards()[0]).toContain('—Only for all accounts together');
    // 1700 put in, 1000 moved to the other brokerage, 800 left.
    expect(cards()[1]).toContain('+$100.00');
    fireEvent.click(screen.getByRole('tab', { name: 'Questrade' }));
    expect(cards()[1]).toContain('+$100.00');
  });
});

describe('focusOf', () => {
  it.each([
    ['QQC.TO', 'ETF', 'Invesco NASDAQ 100 Index ETF', 'growth'],
    ['SPMO', 'ETF', 'Invesco S&P 500 Momentum ETF', 'us'],
    ['VDY.TO', 'ETF', 'Vanguard FTSE Canadian High Dividend Yield Index ETF', 'dividend'],
    ['XEQT.TO', 'ETF', 'iShares Core Equity ETF Portfolio', 'world'],
    ['BTC', 'Crypto', 'Bitcoin', 'crypto'],
    // Not in the list: told from the name.
    ['ABCD', 'ETF', 'Some S&P 500 ETF', 'us'],
    ['ABCD', 'ETF', 'Some High Interest Savings ETF', 'cash'],
    ['ABCD', 'ETF', 'Some S&P 500 Covered Call ETF', 'other'],
    // A company is never mistaken for a fund with the same symbol.
    ['CASH', 'Equity', 'Pathward Financial', 'company'],
  ])('%s %s %s', (ticker, assetType, securityName, expected) => {
    expect(focusOf({ ticker, assetType, securityName })).toBe(expected);
  });
});

describe('return helpers', () => {
  it('weighs each deposit by the time it was invested', () => {
    const result = computePeriodReturn({
      snapshots: [day('2026-12-01', 1000), day('2026-12-06', 1500), day('2026-12-11', 1575)],
      transactions: [tx('q', 'DEPOSIT', 500, '2026-12-06')],
      currency: 'CAD', usdToCadRate: 1.4, days: 30,
    });
    expect(result).toMatchObject({ gain: 75, since: '2026-12-01' });
    expect(result.pct).toBeCloseTo(6);
  });

  it('keeps the return the same when the transfer amounts are filled in', () => {
    const run = (transactions) =>
      computeInvestmentReturn({ ...props, transactions, displayCurrency: 'CAD' }).estimate.totalReturnValue;
    expect(run(fillTransferAmounts(props.transactions))).toBeCloseTo(run(props.transactions));
  });
});
