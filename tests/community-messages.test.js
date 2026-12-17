import { describe, expect, it } from 'vitest';
import { buildPercentageOnlyPortfolio } from '@/lib/community/publicPortfolio';
import { SAMPLE_ACCOUNTS, SAMPLE_FX_RATE, SAMPLE_HOLDINGS } from '@/lib/sample/portfolioSample';

describe('Community Percentage-Only Portfolio', () => {
  it('returns only percentage weights and strips all dollar amounts and quantities', () => {
    const result = buildPercentageOnlyPortfolio({
      holdings: SAMPLE_HOLDINGS,
      accounts: SAMPLE_ACCOUNTS,
      fxRate: SAMPLE_FX_RATE,
    });

    expect(result.holdings.length).toBeGreaterThan(0);
    const totalWeight = result.holdings.reduce((sum, h) => sum + h.weightPct, 0);
    expect(totalWeight).toBeCloseTo(100, 0);

    for (const h of result.holdings) {
      expect(h).toHaveProperty('ticker');
      expect(h).toHaveProperty('weightPct');
      expect(h).not.toHaveProperty('marketValue');
      expect(h).not.toHaveProperty('marketValueDisplay');
      expect(h).not.toHaveProperty('marketValueNative');
      expect(h).not.toHaveProperty('quantity');
      expect(h).not.toHaveProperty('averageCost');
      expect(h).not.toHaveProperty('currentPrice');
    }
  });
});
