import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/community/portfolio/route';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { buildPercentageOnlyPortfolio } from '@/lib/community/publicPortfolio';
import { SAMPLE_ACCOUNTS, SAMPLE_FX_RATE, SAMPLE_HOLDINGS } from '@/lib/sample/portfolioSample';

vi.mock('@/lib/supabase/server', () => ({ getAuthenticatedContext: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));
vi.mock('@/lib/portfolio/repository', () => ({ loadPortalPortfolioData: vi.fn() }));
vi.mock('@/lib/market/instrumentMarketData', () => ({ fetchLiveQuotesBatch: vi.fn(async () => ({})) }));

describe('Sharing dollar totals', () => {
  const ask = async ({ metadata = {}, sharePct = true, getUserById } = {}) => {
    const maybeSingle = async () => ({
      data: { id: 'peer', display_name: 'Peer', share_portfolio_pct: sharePct },
      error: null,
    });
    createAdminClient.mockReturnValue({
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }),
      auth: {
        admin: {
          getUserById:
            getUserById || (async () => ({ data: { user: { user_metadata: metadata } }, error: null })),
        },
      },
    });
    const res = await GET(new Request('http://localhost/api/community/portfolio?userId=peer'));
    return res.json();
  };

  beforeEach(() => {
    getAuthenticatedContext.mockResolvedValue({ configured: true, user: { id: 'me' } });
    loadPortalPortfolioData.mockResolvedValue({
      accounts: [{ id: 'a', accountType: 'TFSA', currency: 'CAD', cashBalance: 0, totalBalance: 1100 }],
      holdings: [
        {
          accountId: 'a', ticker: 'XEQT.TO', assetType: 'ETF', currency: 'CAD', quantity: 10,
          currentPrice: 110, marketValue: 1100, averageCost: 100,
        },
      ],
      transactions: [
        { accountId: 'a', transactionType: 'CONTRIBUTION', totalAmount: 1000, currency: 'CAD', transactionDate: '2026-01-05' },
      ],
      fxRate: { rate: 1.37 },
    });
  });

  it('sends no dollar amount unless the owner turned it on', async () => {
    const answers = [
      await ask(),
      await ask({ metadata: { share_portfolio_value: false } }),
      await ask({ metadata: { share_portfolio_value: 'true' } }),
      await ask({ getUserById: async () => ({ data: { user: null }, error: { message: 'down' } }) }),
      await ask({ getUserById: async () => { throw new Error('down'); } }),
    ];
    for (const { portfolio } of answers) {
      expect(portfolio.allTimeReturnPct).toBe(10);
      expect(portfolio).not.toHaveProperty('totals');
      expect(JSON.stringify(portfolio)).not.toContain('1100');
    }
  });

  it('sends only the total value and the all-time return once turned on', async () => {
    const { portfolio } = await ask({ metadata: { share_portfolio_value: true } });
    expect(portfolio.totals).toEqual({ currency: 'CAD', portfolioValue: 1100, allTimeReturn: 100 });
    expect(JSON.stringify(portfolio.holdings)).not.toContain('1100');
  });

  it('sends nothing when the allocation is private, even with totals turned on', async () => {
    const answer = await ask({ sharePct: false, metadata: { share_portfolio_value: true } });
    expect(answer).toMatchObject({ shareEnabled: false, portfolio: null });
  });
});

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

  it('uses the full return, today and live yields, like the Portfolio page', () => {
    const account = { id: 'a', accountType: 'TFSA', currency: 'CAD', cashBalance: 0, totalBalance: 1100 };
    const holding = {
      accountId: 'a', ticker: 'XEQT.TO', assetType: 'ETF', currency: 'CAD', quantity: 10,
      currentPrice: 110, marketValue: 1100, averageCost: 120,
    };
    const result = buildPercentageOnlyPortfolio({
      accounts: [account],
      holdings: [holding],
      transactions: [
        { accountId: 'a', transactionType: 'CONTRIBUTION', totalAmount: 1000, currency: 'CAD', transactionDate: '2026-01-05' },
      ],
      quotes: {
        'XEQT.TO': {
          price: 110, currency: 'CAD', dayChangePct: 1.5, dividendYieldPct: 1.63,
          marketTime: '2026-12-18T21:00:00Z',
        },
      },
      fxRate: { rate: 1.37 },
    });
    // Bought at 120 and now at 110, but 1,000 paid in has become 1,100
    expect(result.allTimeReturnPct).toBe(10);
    expect(result.holdings[0]).toMatchObject({ returnPct: -8.3, dayReturnPct: 1.5 });
    expect(result).toMatchObject({
      dayReturnPct: 1.5, dayReturnDate: '2026-12-18', dividendYieldPct: 1.63,
    });
  });

  it('shows no return or yield rather than a guess when the data is missing', () => {
    const result = buildPercentageOnlyPortfolio({
      accounts: [{ id: 'a', accountType: 'TFSA', currency: 'CAD', cashBalance: 0, totalBalance: 500 }],
      holdings: [
        { accountId: 'a', ticker: 'ZZZZ.TO', assetType: 'Equity', currency: 'CAD', quantity: 5, currentPrice: 100, marketValue: 500 },
      ],
      fxRate: { rate: 1.37 },
    });
    expect(result).toMatchObject({ allTimeReturnPct: null, dayReturnPct: null, dividendYieldPct: null });
  });
});
