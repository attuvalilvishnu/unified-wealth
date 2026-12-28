import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetRateLimiter } from '@/lib/validation/rateLimit';

// Saving to user_settings is tested on its own (user-settings.test.js): here it goes to the fake login
vi.mock('@/lib/supabase/userSettings', async (importOriginal) => ({
  ...(await importOriginal()),
  saveMovedSettings: async ({ client, user, admin }, values) => {
    const { error } = admin
      ? await client.auth.admin.updateUserById(user.id, { user_metadata: values })
      : await client.auth.updateUser({ data: values });
    return { error: error || null };
  },
}));

vi.mock('@/lib/supabase/server', () => ({
  getAuthenticatedContext: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock('@/lib/portfolio/snapshots', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    recordPortfolioSnapshot: vi.fn().mockResolvedValue({ id: 'snap-1' }),
  };
});

vi.mock('@/lib/market/wealthsimpleRates', async () => {
  const { WEALTHSIMPLE_PLANS } = await import('@/lib/portfolio/wealthsimplePlan');
  return { loadWealthsimpleRates: async () => ({ plans: WEALTHSIMPLE_PLANS, live: true }) };
});
vi.mock('@/lib/market/cachedWealthsimpleRates', async () => {
  const { WEALTHSIMPLE_PLANS } = await import('@/lib/portfolio/wealthsimplePlan');
  return { loadCachedWealthsimpleRates: async () => ({ plans: WEALTHSIMPLE_PLANS, live: true }) };
});

vi.mock('@/lib/snaptrade/sync', () => ({
  createBrokeragePortalUrl: vi.fn().mockResolvedValue('https://app.snaptrade.com/portal'),
  syncSnapTradePortfolio: vi.fn().mockResolvedValue({
    connectionsSynced: 1,
    accountsSynced: 1,
    holdingsSynced: 2,
    transactionsSynced: 1,
    warnings: [],
    syncedAt: '2026-12-13T12:00:00Z',
  }),
}));

import { getAuthenticatedContext } from '@/lib/supabase/server';
import { POST as manualPost, DELETE as manualDelete } from '@/app/api/holdings/manual/route';
import { PATCH as profilePatch } from '@/app/api/profile/route';
import { POST as csvImportPost } from '@/app/api/csv/import/route';
import { POST as snaptradeConnectPost } from '@/app/api/snaptrade/connect/route';
import { POST as snaptradeSyncPost } from '@/app/api/snaptrade/sync/route';

// A database with no brokerage links for the member
const noLinks = {
  from: () => {
    const q = { select: () => q, eq: () => q, neq: () => q, then: (ok) => ok({ count: 0, error: null }) };
    return q;
  },
};

describe('Protected API routes & error handling', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    resetRateLimiter();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.clearAllMocks();
  });

  it('returns 503 when Supabase is unconfigured and 401 when unauthenticated', async () => {
    getAuthenticatedContext.mockResolvedValueOnce({ configured: false, user: null });
    const res503 = await manualPost(new Request('http://localhost/api/holdings/manual', { method: 'POST' }));
    expect(res503.status).toBe(503);

    getAuthenticatedContext.mockResolvedValueOnce({ configured: true, user: null });
    const res401 = await profilePatch(new Request('http://localhost/api/profile', { method: 'PATCH' }));
    expect(res401.status).toBe(401);
  });

  it('persists normalized favorite account IDs', async () => {
    let receivedUpdates;
    const mockSupabase = {
      from: vi.fn(() => ({
        update: (updates) => {
          receivedUpdates = updates;
          return {
            eq: () => ({
              select: () => ({
                single: async () => ({
                  data: {
                    id: 'user-1',
                    favorite_accounts: updates.favorite_accounts,
                  },
                  error: null,
                }),
              }),
            }),
          };
        },
      })),
    };

    getAuthenticatedContext.mockResolvedValue({
      configured: true,
      user: { id: 'user-1', email: 'test@example.com' },
      supabase: mockSupabase,
    });

    const res = await profilePatch(
      new Request('http://localhost/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          favoriteAccounts: [' acct-2 ', 'acct-1', 'acct-2', '', '  '],
        }),
      })
    );

    expect(res.status).toBe(200);
    expect(receivedUpdates).toEqual({
      favorite_accounts: ['acct-2', 'acct-1'],
    });
  });

  it('saves the Wealthsimple plan with the login and rejects unknown plans', async () => {
    const updateUser = vi.fn().mockResolvedValue({ error: null });
    getAuthenticatedContext.mockResolvedValue({
      configured: true,
      user: { id: 'user-1' },
      supabase: { auth: { updateUser } },
    });
    const save = (wealthsimplePlan) =>
      profilePatch(
        new Request('http://localhost/api/profile', {
          method: 'PATCH',
          body: JSON.stringify({ wealthsimplePlan }),
        })
      );

    expect((await save('gold')).status).toBe(400);
    expect(updateUser).not.toHaveBeenCalled();

    const res = await save('premium');
    expect(res.status).toBe(200);
    const { wealthsimplePlan } = await res.json();
    expect(wealthsimplePlan).toEqual({
      plan: 'premium',
      setOn: expect.any(String),
      ratesKey: '2.5/3/1.25',
    });
    expect(updateUser).toHaveBeenCalledWith({ data: { wealthsimple_plan: wealthsimplePlan } });

    updateUser.mockResolvedValue({ error: { message: 'nope' } });
    expect((await save('core')).status).toBe(500);
  });

  it('saves whether the AI button is shown with the login', async () => {
    const updateUser = vi.fn().mockResolvedValue({ error: null });
    getAuthenticatedContext.mockResolvedValue({
      configured: true,
      user: { id: 'user-1' },
      supabase: { auth: { updateUser } },
    });
    const res = await profilePatch(
      new Request('http://localhost/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ showAiButton: false }),
      })
    );
    expect(await res.json()).toEqual({ showAiButton: false });
    expect(updateUser).toHaveBeenCalledWith({ data: { show_ai_button: false } });
  });

  it('saves a Calculator plan with the login, never the portfolio value, and removes it', async () => {
    const updateUser = vi.fn().mockResolvedValue({ error: null });
    getAuthenticatedContext.mockResolvedValue({
      configured: true,
      user: { id: 'user-1', user_metadata: { calculator_plans: { 'ALL:USD': { years: 10 } } } },
      supabase: { auth: { updateUser } },
    });
    const save = (calculatorPlan) =>
      profilePatch(
        new Request('http://localhost/api/profile', {
          method: 'PATCH',
          body: JSON.stringify({ calculatorPlan }),
        })
      );
    expect((await save({ plan: { years: 5 } })).status).toBe(400);
    expect(updateUser).not.toHaveBeenCalled();

    const res = await save({
      key: 'ALL:CAD',
      plan: { monthly: 1500, returnPct: 9, years: 25, startingBalance: 1, dividendYieldPct: 3, goal: '', addEvery: 'week' },
    });
    expect(await res.json()).toEqual({ calculatorPlan: { monthly: 1500, returnPct: 9, years: 25 } });
    expect(updateUser).toHaveBeenCalledWith({
      data: { calculator_plans: { 'ALL:USD': { years: 10 }, 'ALL:CAD': { monthly: 1500, returnPct: 9, years: 25 } } },
    });

    expect(await (await save({ key: 'ALL:USD', plan: null })).json()).toEqual({ calculatorPlan: null });
    expect(updateUser).toHaveBeenLastCalledWith({ data: { calculator_plans: {} } });

    updateUser.mockResolvedValue({ error: { message: 'nope' } });
    expect((await save({ key: 'ALL:CAD', plan: { years: 5 } })).status).toBe(500);
  });

  it('saves a mix with the login, replaces one of the same name, and removes one', async () => {
    const updateUser = vi.fn().mockResolvedValue({ error: null });
    const kept = { id: 'mix-a', name: 'Steady', rows: [{ symbol: 'XEQT.TO', weight: 100 }], returnPct: 8, months: 120 };
    getAuthenticatedContext.mockResolvedValue({
      configured: true,
      user: { id: 'user-1', user_metadata: { saved_mixes: [kept] } },
      supabase: { auth: { updateUser } },
    });
    const send = (savedMix) =>
      profilePatch(
        new Request('http://localhost/api/profile', { method: 'PATCH', body: JSON.stringify({ savedMix }) })
      );
    // Weights that don't add up to 100 aren't saved
    expect((await send({ mix: { ...kept, id: 'mix-b', rows: [{ symbol: 'VFV.TO', weight: 60 }] } })).status).toBe(400);
    expect(updateUser).not.toHaveBeenCalled();

    const growth = {
      id: 'mix-b', name: 'Growth', returnPct: 14.27, yieldPct: 1.234, months: 73, from: '2020-11', to: '2026-11',
      account: 'TFSA', rows: [{ symbol: 'vfv.to', weight: 80 }, { symbol: 'QQQM', weight: 20 }], extra: 'dropped',
    };
    const res = await send({ mix: growth });
    const saved = {
      id: 'mix-b', name: 'Growth', rows: [{ symbol: 'VFV.TO', weight: 80 }, { symbol: 'QQQM', weight: 20 }],
      returnPct: 14.3, yieldPct: 1.2, months: 73, from: '2020-11', to: '2026-11', account: 'TFSA',
    };
    expect((await res.json()).savedMixes[1]).toEqual(saved);
    expect(updateUser).toHaveBeenLastCalledWith({ data: { saved_mixes: [expect.objectContaining({ id: 'mix-a' }), saved] } });

    expect(await (await send({ removeId: 'mix-a' })).json()).toEqual({ savedMixes: [] });
    updateUser.mockResolvedValue({ error: { message: 'nope' } });
    expect((await send({ mix: growth })).status).toBe(500);
  });

  it('saves the choice to share dollar totals with the login', async () => {
    const updateUser = vi.fn().mockResolvedValue({ error: null });
    getAuthenticatedContext.mockResolvedValue({
      configured: true,
      user: { id: 'user-1' },
      supabase: { auth: { updateUser } },
    });
    const save = (sharePortfolioValue) =>
      profilePatch(
        new Request('http://localhost/api/profile', {
          method: 'PATCH',
          body: JSON.stringify({ sharePortfolioValue }),
        })
      );
    expect((await save('yes')).status).toBe(400);
    expect(updateUser).not.toHaveBeenCalled();
    expect(await (await save(true)).json()).toEqual({ sharePortfolioValue: true });
    expect(updateUser).toHaveBeenCalledWith({ data: { share_portfolio_value: true } });
    updateUser.mockResolvedValue({ error: { message: 'nope' } });
    expect((await save(false)).status).toBe(500);
  });

  it('persists and returns the percentage-only portfolio preference', async () => {
    let receivedUpdates;
    let receivedSelect;
    const mockSupabase = {
      from: vi.fn(() => ({
        update: (updates) => {
          receivedUpdates = updates;
          return {
            eq: () => ({
              select: (fields) => {
                receivedSelect = fields;
                return {
                  single: async () => ({
                    data: {
                      id: 'user-1',
                      share_portfolio_pct: updates.share_portfolio_pct,
                    },
                    error: null,
                  }),
                };
              },
            }),
          };
        },
      })),
    };

    getAuthenticatedContext.mockResolvedValue({
      configured: true,
      user: { id: 'user-1', email: 'test@example.com' },
      supabase: mockSupabase,
    });

    const res = await profilePatch(
      new Request('http://localhost/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ sharePortfolioPct: false }),
      })
    );

    expect(res.status).toBe(200);
    expect(receivedUpdates).toEqual({ share_portfolio_pct: false });
    expect(receivedSelect).toContain('share_portfolio_pct');
    expect(await res.json()).toEqual({
      profile: { id: 'user-1', share_portfolio_pct: false },
    });
  });

  it('validates manual holdings input and persists valid holdings', async () => {
    const insertSingle = vi.fn().mockResolvedValue({
      data: { id: 'mh-1', ticker: 'XEQT.TO', quantity: 50, currency: 'CAD' },
      error: null,
    });
    const mockSupabase = {
      from: vi.fn(() => ({
        insert: () => ({
          select: () => ({ single: insertSingle }),
        }),
        delete: () => ({
          eq: () => ({
            eq: async () => ({ error: null }),
          }),
        }),
      })),
    };

    getAuthenticatedContext.mockResolvedValue({
      configured: true,
      user: { id: 'user-1', email: 'test@example.com' },
      supabase: mockSupabase,
    });

    const badReq = new Request('http://localhost/api/holdings/manual', {
      method: 'POST',
      body: JSON.stringify({ ticker: '', quantity: -5, currency: 'EUR' }),
    });
    const badRes = await manualPost(badReq);
    expect(badRes.status).toBe(400);

    const goodReq = new Request('http://localhost/api/holdings/manual', {
      method: 'POST',
      body: JSON.stringify({ ticker: 'xeqt.to', quantity: 50, currency: 'CAD', averageCost: 30 }),
    });
    const goodRes = await manualPost(goodReq);
    expect(goodRes.status).toBe(201);
    const body = await goodRes.json();
    expect(body.holding.ticker).toBe('XEQT.TO');

    const delRes = await manualDelete(
      new Request('http://localhost/api/holdings/manual?id=mh-1', { method: 'DELETE' })
    );
    expect(delRes.status).toBe(200);
  });

  it('prevents CSV holdings import from double-counting a SnapTrade-synced account (409)', async () => {
    const mockSupabase = {
      from: vi.fn((table) => {
        if (table === 'transactions') {
          const query = { eq: () => query, order: () => query, range: async () => ({ data: [] }) };
          return { select: () => query };
        }
        if (table === 'investment_accounts') {
          return {
            select: () => ({
              eq: async () => ({
                data: [
                  {
                    id: 'acct-1',
                    account_name: 'Questrade TFSA',
                    brokerage_name: 'Questrade',
                    currency: 'CAD',
                    sync_source: 'snaptrade',
                  },
                ],
              }),
            }),
          };
        }
        if (table === 'holdings') {
          return { select: () => ({ eq: async () => ({ data: [] }) }) };
        }
        return {};
      }),
    };

    getAuthenticatedContext.mockResolvedValue({
      configured: true,
      user: { id: 'user-1', email: 'test@example.com' },
      supabase: mockSupabase,
    });

    const csvText =
      'Symbol,Account Name,Qty,Avg Price,Price,Mkt Val,Currency\nXEQT.TO,Questrade TFSA,10,30,34,340,CAD';
    const res = await csvImportPost(
      new Request('http://localhost/api/csv/import', {
        method: 'POST',
        body: JSON.stringify({ csvText, filename: 'qt.csv' }),
      })
    );

    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.error).toContain('already synced via SnapTrade');
  });

  it('lets an approved member connect and rate limits sync', async () => {
    process.env.SNAPTRADE_CLIENT_ID = 'mock-id';
    process.env.SNAPTRADE_CONSUMER_KEY = 'mock-secret';

    getAuthenticatedContext.mockResolvedValue({
      configured: true,
      user: { id: 'user-1', email: 'owner@example.com', app_metadata: { broker_access: 'approved' } },
      supabase: noLinks,
    });

    const okConnect = await snaptradeConnectPost(
      new Request('http://localhost/api/snaptrade/connect', { method: 'POST', body: '{}' })
    );
    expect(okConnect.status).toBe(200);

    // Exhaust 10/min sync rate limit
    for (let i = 0; i < 10; i++) {
      const r = await snaptradeSyncPost();
      expect(r.status).toBe(200);
    }
    const limited = await snaptradeSyncPost();
    expect(limited.status).toBe(429);
  });
});
