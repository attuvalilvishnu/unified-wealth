import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PortfolioValueChart } from '@/components/dashboard/PortfolioValueChart';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { closeOn, periodMoves, symbolsToLoad } from '@/lib/portfolio/periodMoves';

// Made-up prices and holdings throughout.
const HISTORIES = {
  'AAA.TO': [
    { date: '2026-12-10', close: 10 },
    { date: '2026-12-16', close: 20 },
    { date: '2026-12-23', close: 25 },
  ],
  BBB: [
    { date: '2026-12-16', close: 100 },
    { date: '2026-12-23', close: 90 },
  ],
};
const HOLDINGS = [
  { ticker: 'AAA.TO', quantity: 10, currency: 'CAD', securityName: 'Fund A', currentPrice: 25 },
  { ticker: 'AAA.TO', quantity: 5, currency: 'CAD', securityName: 'Fund A', currentPrice: 25 },
  { ticker: 'BBB', quantity: 2, currency: 'USD', securityName: 'Company B', currentPrice: 90 },
  { ticker: 'CAD', quantity: 300, currency: 'CAD', assetType: 'cash', currentPrice: 1 },
];
const base = { start: '2026-12-16', end: '2026-12-23', currency: 'CAD', usdToCad: 1.5, histories: HISTORIES };

describe('what moved the portfolio over a period', () => {
  it('finds the last close on or before a day', () => {
    expect(closeOn(HISTORIES['AAA.TO'], '2026-12-15')).toBe(10);
    expect(closeOn(HISTORIES['AAA.TO'], '2026-12-16')).toBe(20);
    expect(closeOn(HISTORIES.BBB, '2026-12-01')).toBeNull();
  });

  it('looks up each stock once, and not cash', () => {
    expect(symbolsToLoad(HOLDINGS).map((s) => s.symbol)).toEqual(['AAA.TO', 'BBB']);
  });

  it('gives each holding its gain or loss, biggest first, in the display currency', () => {
    const { rows, total, dividends } = periodMoves({ ...base, holdings: HOLDINGS, transactions: [] });
    // AAA: 15 shares from 20 to 25 = +75. BBB: 2 shares from 100 to 90 USD = -20 USD = -30 CAD.
    expect(rows.map((r) => [r.key, r.gain, r.estimated])).toEqual([
      ['AAA', 75, false],
      ['BBB', -30, false],
    ]);
    expect(dividends).toBe(0);
    expect(total).toBe(45);
  });

  it('takes out what was bought in the period, and adds the dividends paid', () => {
    const transactions = [
      // 5 of the 15 AAA shares bought mid-period at 22, so only their rise from 22 counts.
      { ticker: 'AAA.TO', transactionType: 'BUY', quantity: 5, totalAmount: -110, transactionDate: '2026-12-18' },
      { ticker: 'AAA.TO', transactionType: 'DIVIDEND', totalAmount: 12, currency: 'CAD', transactionDate: '2026-12-20' },
      // Before the period: not counted.
      { ticker: 'AAA.TO', transactionType: 'DIVIDEND', totalAmount: 99, currency: 'CAD', transactionDate: '2026-12-16' },
    ];
    const { rows, dividends, total } = periodMoves({ ...base, holdings: HOLDINGS, transactions });
    const aaa = rows.find((r) => r.key === 'AAA');
    // 15 x 25 - 10 x 20 - 110 = 65
    expect(aaa.gain).toBe(65);
    expect(aaa.estimated).toBe(true);
    expect(dividends).toBe(12);
    expect(total).toBe(65 - 30 + 12);
  });

  it('leaves out a holding with no price for the start', () => {
    const { rows, unknown } = periodMoves({ ...base, start: '2026-12-12', holdings: HOLDINGS, transactions: [] });
    expect(rows.map((r) => r.key)).toEqual(['AAA']);
    expect(unknown).toEqual(['BBB']);
  });
});

describe('the window from the chart', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const symbol = decodeURIComponent(String(url).split('/api/instruments/')[1] || '');
        return Response.json({ history: HISTORIES[symbol] || [] });
      })
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('opens from Market and dividends and lists each holding', async () => {
    const snapshots = [
      { snapshotDate: '2026-12-16', snapshotSource: 'daily', totalValueCad: 1000, netDepositsCad: 900 },
      { snapshotDate: '2026-12-23', snapshotSource: 'daily', totalValueCad: 1100, netDepositsCad: 950 },
    ];
    const transactions = [
      { transactionType: 'DEPOSIT', totalAmount: 50, currency: 'CAD', transactionDate: '2026-12-20' },
    ];
    render(
      <PreferencesProvider>
        <PortfolioValueChart snapshots={snapshots} transactions={transactions} holdings={HOLDINGS} fxRate={{ rate: 1.5 }} />
      </PreferencesProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: /see what moved it/ }));
    const dialog = within(screen.getByRole('dialog', { name: /What moved it/ }));
    const list = within(await dialog.findByRole('list', { name: 'By holding' }));
    expect(list.getByText('AAA')).toBeInTheDocument();
    expect(list.getByText('+$75.00')).toBeInTheDocument();
    expect(list.getByText('-$30.00')).toBeInTheDocument();
    expect(list.getByText('Together')).toBeInTheDocument();

    // Gains and losses both there, so either can be shown alone.
    fireEvent.click(dialog.getByRole('button', { name: 'Losses' }));
    expect(list.queryByText('AAA')).toBeNull();
    expect(list.getByText('Losses together')).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Gains' }));
    expect(list.queryByText('BBB')).toBeNull();
    expect(list.getByText('Gains together')).toBeInTheDocument();
  });

  it('offers no filter when everything went one way', async () => {
    render(
      <PreferencesProvider>
        <PortfolioValueChart
          snapshots={[
            { snapshotDate: '2026-12-16', snapshotSource: 'daily', totalValueCad: 1000, netDepositsCad: 900 },
            { snapshotDate: '2026-12-23', snapshotSource: 'daily', totalValueCad: 1100, netDepositsCad: 950 },
          ]}
          transactions={[{ transactionType: 'DEPOSIT', totalAmount: 50, currency: 'CAD', transactionDate: '2026-12-20' }]}
          holdings={HOLDINGS.filter((h) => h.ticker !== 'BBB')}
        />
      </PreferencesProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: /see what moved it/ }));
    const dialog = within(screen.getByRole('dialog', { name: /What moved it/ }));
    await dialog.findByRole('list', { name: 'By holding' });
    expect(dialog.queryByRole('group', { name: 'Show' })).toBeNull();
  });

  it('is not a button for the sample', () => {
    const snapshots = [
      { snapshotDate: '2026-12-16', snapshotSource: 'daily', totalValueCad: 1000, netDepositsCad: 900 },
      { snapshotDate: '2026-12-23', snapshotSource: 'daily', totalValueCad: 1100, netDepositsCad: 950 },
    ];
    render(
      <PreferencesProvider>
        <PortfolioValueChart
          snapshots={snapshots}
          transactions={[{ transactionType: 'DEPOSIT', totalAmount: 50, transactionDate: '2026-12-20' }]}
          holdings={HOLDINGS}
          isSample
        />
      </PreferencesProvider>
    );
    expect(screen.queryByRole('button', { name: /see what moved it/ })).toBeNull();
  });
});
