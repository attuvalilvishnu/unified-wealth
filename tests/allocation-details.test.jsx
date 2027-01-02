import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { AllocationDonutChart } from '@/components/charts/AllocationDonutChart';
import { underlyingStocks } from '@/components/charts/AllocationSliceDetails';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { buildPercentageOnlyPortfolio } from '@/lib/community/publicPortfolio';
import { buildPortfolioSummary } from '@/lib/portfolio/calculator';
import { computePortfolioSectorBreakdown } from '@/lib/portfolio/sectorBreakdown';

// Made-up accounts and holdings
const accounts = [
  { id: 'a1', brokerageName: 'Broker', accountType: 'TFSA', currency: 'CAD', cashBalance: 500 },
];
const holdings = [
  { ticker: 'XEQT.TO', quantity: 100, marketValue: 3000, currency: 'CAD', assetType: 'ETF', brokerageName: 'Broker', accountId: 'a1' },
  { ticker: 'XEQT.TO', quantity: 50, marketValue: 1500, currency: 'CAD', assetType: 'ETF', brokerageName: 'Broker', accountId: 'a1' },
  { ticker: 'FUND123', quantity: 10, marketValue: 1000, currency: 'CAD', assetType: 'Mutual Fund', securityName: 'A made-up fund', brokerageName: 'Broker', accountId: 'a1' },
];

// Made-up live profiles (sectors and top holdings come from live sources, passed in)
const PROFILES = {
  'XEQT.TO': {
    type: 'ETF',
    sectorAllocation: [
      { name: 'Information Technology', weightPct: 60 },
      { name: 'Financials', weightPct: 32.4 },
      { name: 'Other Sectors', weightPct: 7.6 },
    ],
    topHoldings: [{ symbol: 'NVDA', name: 'NVIDIA Corp', weightPct: 2.95 }],
  },
};

describe('What a slice is made of', () => {
  it('lists the holdings (added up by symbol) and cash by account in each slice', () => {
    const summary = buildPortfolioSummary({ holdings, accounts, displayCurrency: 'CAD' });
    const etfs = summary.allocations.byAssetClass.find((s) => s.parts.some((p) => p.label === 'XEQT'));
    expect(etfs.parts).toHaveLength(1);
    expect(etfs.parts[0]).toMatchObject({ kind: 'holding', label: 'XEQT', value: 4500 });
    const cash = summary.allocations.byAssetClass.find((s) => s.label === 'Cash');
    expect(cash.parts).toEqual([expect.objectContaining({ kind: 'cash', label: 'Cash · TFSA', value: 500 })]);
  });

  it('merges a fund’s own "Other Sectors" into Other, and says why each part is there', () => {
    const rows = computePortfolioSectorBreakdown(
      holdings.map((h) => ({ ...h, marketValueDisplay: h.marketValue })),
      PROFILES
    );
    expect(rows.find((r) => r.label === 'Other Sectors')).toBeUndefined();
    const other = rows.find((r) => r.label === 'Other');
    const why = Object.fromEntries(other.parts.map((p) => [`${p.label}|${p.why}`, p.value]));
    // XEQT's own 7.6% of other sectors, and the fund with no sector data at all
    expect(why['XEQT|sector']).toBeCloseTo(4500 * 0.076, 2);
    expect(why['A made-up fund|unknown'] ?? why['FUND123|unknown']).toBe(1000);
  });

  it('adds up the stocks inside the funds from their top holdings', () => {
    const { funds, stocks } = underlyingStocks(
      [{ kind: 'holding', label: 'XEQT', ticker: 'XEQT.TO', value: 10000 }],
      PROFILES
    );
    expect(funds).toBe(1);
    const nvda = stocks.find((s) => s.symbol === 'NVDA');
    expect(nvda.value).toBeCloseTo(295, 2);
    expect(nvda.via).toEqual(['XEQT']);
  });

  it('keeps holdings and amounts out of the portfolio shared with the community', () => {
    const shared = buildPercentageOnlyPortfolio({ holdings, accounts });
    for (const list of [shared.byAssetClass, shared.byCurrency, shared.bySector]) {
      for (const row of list) expect(Object.keys(row).sort()).toEqual(['label', 'pct']);
    }
  });

  it('opens a slice in a drawer from its row', () => {
    const summary = buildPortfolioSummary({ holdings, accounts, displayCurrency: 'CAD' });
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <AllocationDonutChart
          byAssetClass={summary.allocations.byAssetClass}
          byBrokerage={summary.allocations.byBrokerage}
          byCurrency={summary.allocations.byCurrency}
        />
      </PreferencesProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: /^Cash: show what's in it/ }));
    const drawer = screen.getByRole('dialog', { name: 'Cash' });
    expect(within(drawer).getByText('Cash · TFSA')).toBeInTheDocument();
  });
});

describe('One brokerage’s dividends in the quick look', () => {
  it('splits paid and expected dividends by brokerage', async () => {
    const { buildDividendAnalytics, EXPECTED_PERIOD } = await import('@/lib/portfolio/dividends');
    const { brokerDividends } = await import('@/components/dashboard/KpiQuickLook');
    // Made-up accounts and figures: the same fund held at two brokers, 3 shares to 1
    const paid = (id, broker, amount, date) => ({
      id, ticker: 'XEQT.TO', transactionType: 'DIVIDEND', totalAmount: amount, currency: 'CAD',
      transactionDate: date, brokerageName: broker, accountName: 'TFSA', accountId: broker,
    });
    const analytics = buildDividendAnalytics({
      transactions: [
        paid('1', 'One', 30, '2026-03-30'),
        paid('2', 'Two', 10, '2026-03-30'),
        paid('3', 'One', 30, '2026-06-29'),
        paid('4', 'Two', 10, '2026-06-29'),
        paid('5', 'One', 25, '2025-12-29'),
      ],
      holdings: [
        { ticker: 'XEQT.TO', quantity: 300, marketValue: 9000, currency: 'CAD', accountId: 'One', brokerageName: 'One', accountName: 'TFSA' },
        { ticker: 'XEQT.TO', quantity: 100, marketValue: 3000, currency: 'CAD', accountId: 'Two', brokerageName: 'Two', accountName: 'TFSA' },
      ],
      fxRate: { rate: 1.4 },
      displayCurrency: 'CAD',
      referenceDate: '2026-12-14',
    });
    const two = brokerDividends(analytics, 'ALL', 'Two');
    expect(two.total).toBe(20);
    expect(two.years).toEqual([{ year: 2026, total: 20 }]);
    expect(brokerDividends(analytics, '2025', 'One').total).toBe(25);
    // Next year: a quarter of the expected dividend, by the shares held there
    const expected = brokerDividends(analytics, EXPECTED_PERIOD, 'Two');
    expect(expected.total).toBeCloseTo(analytics.totals.expectedNextYear / 4, 2);
  });
});
