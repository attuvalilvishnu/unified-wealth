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
      holdings.map((h) => ({ ...h, marketValueDisplay: h.marketValue }))
    );
    expect(rows.find((r) => r.label === 'Other Sectors')).toBeUndefined();
    const other = rows.find((r) => r.label === 'Other');
    const why = Object.fromEntries(other.parts.map((p) => [`${p.label}|${p.why}`, p.value]));
    // XEQT's own 7.6% of other sectors, and the fund with no sector data at all
    expect(why['XEQT|sector']).toBeCloseTo(4500 * 0.076, 2);
    expect(why['A made-up fund|unknown'] ?? why['FUND123|unknown']).toBe(1000);
  });

  it('adds up the stocks inside the funds from their top holdings', () => {
    const { funds, stocks } = underlyingStocks([
      { kind: 'holding', label: 'XEQT', ticker: 'XEQT.TO', value: 10000 },
    ]);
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
