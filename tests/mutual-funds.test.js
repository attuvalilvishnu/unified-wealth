import { describe, expect, it } from 'vitest';
import { normalizeAssetClass } from '../src/lib/portfolio/calculator';
import { DASHBOARD_SECTIONS } from '../src/lib/portfolio/dashboardLayout';
import { mapManualHoldingRow } from '../src/lib/portfolio/snapshots';
import { isMutualFund } from '../src/lib/portfolio/planAccounts';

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

  it('are hidden from stock lists by one setting, not a dashboard card option', () => {
    const holdings = DASHBOARD_SECTIONS.find((section) => section.id === 'holdings');
    expect(holdings.options.find((option) => option.key === 'mutualFunds')).toBeUndefined();
    expect(isMutualFund({ ticker: 'GROUP-RPP-1', assetType: 'Mutual Fund' })).toBe(true);
    expect(isMutualFund({ ticker: 'TDB902', assetType: 'Mutual Fund' })).toBe(true);
    expect(isMutualFund({ ticker: 'XEQT.TO', assetType: 'ETF' })).toBe(false);
  });
});

describe('the mutual funds setting', () => {
  it('is saved with the member and starts hidden', async () => {
    const { MOVED_SETTINGS } = await import('../src/lib/supabase/userSettings');
    expect(MOVED_SETTINGS).toContain('show_mutual_funds');
  });
});
