import { describe, expect, it } from 'vitest';
import { normalizeAssetClass } from '../src/lib/portfolio/calculator';
import { DASHBOARD_SECTIONS } from '../src/lib/portfolio/dashboardLayout';
import { mapManualHoldingRow } from '../src/lib/portfolio/snapshots';

describe('mutual funds', () => {
  it('are a group plan’s funds, also those saved before as "Other"', () => {
    const row = (ticker, asset_type) =>
      mapManualHoldingRow({
        id: 'r',
        brokerage: 'Example Life',
        account_name: 'Group RPP',
        ticker,
        asset_type,
        quantity: 1,
        current_price: 1,
      });
    expect(row('GROUP-RPP-1111', 'Other').assetType).toBe('Mutual Fund');
    expect(row('XEQT', 'ETF').assetType).toBe('ETF');
  });

  it('are their own asset class, not ETFs, stocks or other', () => {
    expect(normalizeAssetClass('Mutual Fund')).toBe('Mutual funds');
  });

  it('can be left out of the top holdings card', () => {
    const holdings = DASHBOARD_SECTIONS.find((section) => section.id === 'holdings');
    expect(holdings.options.find((option) => option.key === 'mutualFunds')).toMatchObject({
      label: 'Mutual funds',
      fallback: true,
    });
  });
});
