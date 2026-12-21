import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  mapAuthorizationToConnection,
  mapSnapTradeAccount,
  mapSnapTradeActivity,
  mapSnapTradePosition,
} from '@/lib/snaptrade/mapper';
import { mapAccountRow } from '@/lib/portfolio/snapshots';
import { createBrokeragePortalUrl, syncSnapTradePortfolio } from '@/lib/snaptrade/sync';

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table) => {
      if (table !== 'snaptrade_users') throw new Error(`Unexpected admin table: ${table}`);
      return {
        select: () => ({
          eq: (_column, userId) => ({
            maybeSingle: async () => ({
              data: {
                snaptrade_user_id: `snap-${userId}`,
                snaptrade_user_secret: `secret-${userId}`,
              },
            }),
          }),
        }),
      };
    },
  }),
}));

describe('SnapTrade client, mapper, and sync service', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it('maps broker-reported all-time return metadata from account rows', () => {
    expect(
      mapAccountRow({
        id: 'acct-1',
        broker_all_time_return_pct: '8.5',
        broker_return_as_of: '2026-12-19T12:00:00Z',
      })
    ).toMatchObject({
      brokerAllTimeReturnPct: 8.5,
      brokerReturnAsOf: '2026-12-19T12:00:00Z',
    });
  });

  it('masks full account numbers before saving or exposing account rows', () => {
    const mappedAccount = mapSnapTradeAccount({
      account: {
        id: 'ext-acct-number',
        number: '123456789012',
        raw_type: 'TFSA',
      },
      balances: { net_value: { currency: 'CAD', amount: '100' } },
      connectionIdMap: new Map(),
      connectionBrokerageMap: new Map(),
      userId: 'user-1',
      nowIso: '2026-12-19T12:00:00Z',
    });

    expect(mappedAccount.masked_account_number).toBe('********9012');
    expect(mapAccountRow({ masked_account_number: '123456789012' }).maskedAccountNumber).toBe(
      '********9012'
    );
  });

  it('refuses to call SnapTrade without a user to scope the request to', async () => {
    const snaptrade = { authentication: { loginSnapTradeUser: vi.fn() } };
    await expect(createBrokeragePortalUrl({ snaptrade })).rejects.toThrow('User ID is required');
    expect(snaptrade.authentication.loginSnapTradeUser).not.toHaveBeenCalled();
  });

  it('maps authorizations, accounts, positions, and activities safely', () => {
    const nowIso = '2026-12-13T12:00:00Z';
    const conn = mapAuthorizationToConnection(
      { id: 'auth-1', brokerage: { name: 'Questrade Canada' }, disabled: false },
      'user-1',
      nowIso
    );
    expect(conn.brokerage_name).toBe('Questrade');
    expect(conn.connection_status).toBe('connected');

    const acct = mapSnapTradeAccount({
      account: {
        id: 'ext-acct-1',
        connection_id: 'auth-1',
        display_name: 'TFSA Margin',
        masked_account_number: '****8443',
        raw_type: 'TFSA',
      },
      balances: {
        net_value: { currency: 'CAD', amount: '45200.50' },
        cash: [{ currency: 'CAD', amount: '2100.25' }],
      },
      connectionIdMap: new Map([['auth-1', 'db-conn-1']]),
      connectionBrokerageMap: new Map([['auth-1', 'Questrade']]),
      userId: 'user-1',
      nowIso,
    });
    expect(acct.brokerage_name).toBe('Questrade');
    expect(acct.masked_account_number).toBe('****8443');
    expect('nickname' in acct).toBe(false);
    expect(acct.cash_balance).toBe(2100.25);
    expect(acct.total_balance).toBe(45200.5);

    const posNoCost = mapSnapTradePosition({
      position: {
        instrument: { id: 'inst-1', symbol: 'AAPL', description: 'Apple Inc.', kind: 'stock' },
        units: 10,
        price: 230,
        cost_basis: null,
        currency: 'USD',
      },
      dbAccountId: 'db-acct-1',
      userId: 'user-1',
      asOf: nowIso,
    });
    expect(posNoCost.cost_basis_reliable).toBe(false);
    expect(posNoCost.average_cost).toBeNull();
    expect(posNoCost.market_value).toBe(2300);

    const tx = mapSnapTradeActivity({
      activity: {
        transaction_id: 'tx-99',
        date: '2026-12-10T10:00:00Z',
        type: 'BUY',
        units: 5,
        price: 34.1,
        fee: 0,
        amount: -170.5,
        instrument: { symbol: 'XEQT.TO' },
        priced_in: { currency: 'CAD' },
      },
      dbAccountId: 'db-acct-1',
      userId: 'user-1',
    });
    expect(tx.ticker).toBe('XEQT.TO');
    expect(tx.dedup_hash).toHaveLength(64);
  });

  it('requests read-only SnapTrade connection portal URL', async () => {
    const mockSnaptrade = {
      authentication: {
        loginSnapTradeUser: vi.fn().mockResolvedValue({
          data: { redirectURI: 'https://app.snaptrade.com/connect/abc' },
        }),
      },
    };

    const url = await createBrokeragePortalUrl({
      snaptrade: mockSnaptrade,
      userId: 'user-1',
      customRedirect: 'http://localhost:3000/accounts?connected=1',
    });
    expect(url).toBe('https://app.snaptrade.com/connect/abc');
    expect(mockSnaptrade.authentication.loginSnapTradeUser).toHaveBeenCalledWith({
      userId: 'snap-user-1',
      userSecret: 'secret-user-1',
      connectionType: 'read',
      customRedirect: 'http://localhost:3000/accounts?connected=1',
    });
  });

  it('syncs authorizations, accounts, positions, and handles rate-limited balance warnings', async () => {
    const savedAccountPayloads = [];
    const getUserAccountReturnRates = vi.fn().mockResolvedValue({
      data: {
        data: [
          {
            timeframe: 'ALL',
            return_percent: 8.5,
            created_date: '2026-12-19T12:00:00Z',
          },
        ],
      },
    });
    const mockSnaptrade = {
      connections: {
        listBrokerageAuthorizations: vi.fn().mockResolvedValue({
          data: [{ id: 'auth-ws', brokerage: { name: 'Wealthsimple' }, disabled: false }],
        }),
      },
      accountInformation: {
        listAllUserAccounts: vi.fn().mockResolvedValue({
          data: {
            results: [
              { id: 'acct-1', connection_id: 'auth-ws', display_name: 'WS TFSA', kind: 'investment' },
            ],
          },
        }),
        getAccountBalancesV2: vi.fn().mockRejectedValue({ response: { status: 429 } }),
        getUserAccountReturnRates,
        getAllAccountPositions: vi.fn().mockResolvedValue({
          data: {
            results: [
              {
                instrument: { id: 'i1', symbol: 'VFV.TO', kind: 'etf', description: 'Vanguard S&P 500' },
                units: 20,
                price: 145,
                cost_basis: 120,
                currency: 'CAD',
              },
              {
                cash_equivalent: true,
                instrument: { id: 'i2', symbol: 'CASH', kind: 'cash' },
                units: 100,
              },
            ],
          },
        }),
        getAccountTransactions: vi.fn().mockResolvedValue({
          data: { data: [] },
        }),
      },
    };

    const mockSupabase = {
      from: vi.fn((table) => {
        if (table === 'brokerage_connections') {
          return {
            upsert: () => ({
              select: () => ({
                single: async () => ({
                  data: { id: 'db-conn-1', external_connection_id: 'auth-ws', brokerage_name: 'Wealthsimple' },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'investment_accounts') {
          return {
            select: () => ({ eq: async () => ({ data: [{ external_account_id: 'acct-1', nickname: 'Holiday fund' }] }) }),
            upsert: (payload) => {
              savedAccountPayloads.push(payload);
              return ({
              select: () => ({
                single: async () => ({ data: { id: 'db-acct-1' }, error: null }),
              }),
              });
            },
          };
        }
        if (table === 'holdings') {
          return {
            delete: () => ({
              eq: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
            }),
            upsert: async () => ({ error: null }),
          };
        }
        return {};
      }),
    };

    const result = await syncSnapTradePortfolio({
      supabase: mockSupabase,
      userId: 'user-1',
      snaptrade: mockSnaptrade,
    });

    expect(result.connectionsSynced).toBe(1);
    expect(result.accountsSynced).toBe(1);
    expect(result.holdingsSynced).toBe(1); // filtered out cash_equivalent
    expect(result.warnings[0]).toContain('Rate limit reached');
    expect(result.warnings[0]).toContain('Holiday fund');
    expect(getUserAccountReturnRates).toHaveBeenCalledWith({
      userId: 'snap-user-1',
      userSecret: 'secret-user-1',
      accountId: 'acct-1',
      timeframes: 'ALL',
    });
    expect(savedAccountPayloads[0]).toMatchObject({
      broker_all_time_return_pct: 8.5,
      broker_return_as_of: '2026-12-19T12:00:00Z',
    });
  });

  it('paginates getAccountTransactions across multiple pages to pull pre-2026 history', async () => {
    const page1 = Array.from({ length: 1000 }, (_, i) => ({
      transaction_id: `tx-p1-${i}`,
      date: '2026-06-01T10:00:00Z',
      type: 'BUY',
      units: 1,
      price: 10,
      fee: 0,
      amount: -10,
      instrument: { symbol: 'XEQT.TO' },
      priced_in: { currency: 'CAD' },
    }));
    const page2 = Array.from({ length: 120 }, (_, i) => ({
      transaction_id: `tx-p2-${i}`,
      date: '2024-03-15T10:00:00Z',
      type: 'CONTRIBUTION',
      units: 0,
      price: 0,
      fee: 0,
      amount: 100,
      priced_in: { currency: 'CAD' },
    }));

    const getAccountTransactions = vi
      .fn()
      .mockResolvedValueOnce({ data: { data: page1, pagination: { total: 1120 } } })
      .mockResolvedValueOnce({ data: { data: page2, pagination: { total: 1120 } } });

    const mockSnaptrade = {
      connections: {
        listBrokerageAuthorizations: vi.fn().mockResolvedValue({
          data: [{ id: 'auth-ws', brokerage: { name: 'Wealthsimple' }, disabled: false }],
        }),
      },
      accountInformation: {
        listAllUserAccounts: vi.fn().mockResolvedValue({
          data: {
            results: [
              { id: 'acct-1', connection_id: 'auth-ws', display_name: 'WS TFSA', raw_type: 'TFSA' },
            ],
          },
        }),
        getAccountBalancesV2: vi.fn().mockResolvedValue({
          data: { net_value: { currency: 'CAD', amount: 15000 }, cash: [] },
        }),
        getAllAccountPositions: vi.fn().mockResolvedValue({ data: { results: [] } }),
        getAccountTransactions,
      },
    };

    const upsertedBatches = [];
    const mockSupabase = {
      from: vi.fn((table) => {
        if (table === 'brokerage_connections') {
          return {
            upsert: () => ({
              select: () => ({
                single: async () => ({
                  data: { id: 'db-conn-1', external_connection_id: 'auth-ws', brokerage_name: 'Wealthsimple' },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'investment_accounts') {
          return {
            select: () => ({ eq: async () => ({ data: [] }) }),
            upsert: () => ({
              select: () => ({
                single: async () => ({ data: { id: 'db-acct-1' }, error: null }),
              }),
            }),
          };
        }
        if (table === 'holdings') {
          return {
            delete: () => ({
              eq: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
            }),
          };
        }
        if (table === 'transactions') {
          return {
            upsert: async (rows) => {
              upsertedBatches.push(rows.length);
              return { error: null };
            },
          };
        }
        return {};
      }),
    };

    const result = await syncSnapTradePortfolio({
      supabase: mockSupabase,
      userId: 'user-1',
      snaptrade: mockSnaptrade,
    });

    expect(getAccountTransactions).toHaveBeenCalledTimes(2);
    expect(getAccountTransactions).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ accountId: 'acct-1', limit: 1000, offset: 0 })
    );
    expect(getAccountTransactions).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ accountId: 'acct-1', limit: 1000, offset: 1000 })
    );
    expect(result.transactionsSynced).toBe(1120);
    expect(upsertedBatches).toEqual([500, 500, 120]);
  });

  it('preserves multiple same-day identical ID-less Questrade contributions with distinct deterministic dedup hashes', async () => {
    const identicalDayContribs = [
      // Three $50 contributions on 2026-07-23 with transaction_id: null
      { transaction_id: null, date: '2026-07-23T00:00:00Z', type: 'CONTRIBUTION', units: 0, price: 0, fee: 0, amount: 50, description: 'CON 5393686315', priced_in: { currency: 'CAD' } },
      { transaction_id: null, date: '2026-07-23T00:00:00Z', type: 'CONTRIBUTION', units: 0, price: 0, fee: 0, amount: 50, description: 'CON 5393686315', priced_in: { currency: 'CAD' } },
      { transaction_id: null, date: '2026-07-23T00:00:00Z', type: 'CONTRIBUTION', units: 0, price: 0, fee: 0, amount: 50, description: 'CON 5393686315', priced_in: { currency: 'CAD' } },
      // Two $500 contributions on 2026-08-31 with transaction_id: null
      { transaction_id: null, date: '2026-08-31T00:00:00Z', type: 'CONTRIBUTION', units: 0, price: 0, fee: 0, amount: 500, description: 'CON 5393686315', priced_in: { currency: 'CAD' } },
      { transaction_id: null, date: '2026-08-31T00:00:00Z', type: 'CONTRIBUTION', units: 0, price: 0, fee: 0, amount: 500, description: 'CON 5393686315', priced_in: { currency: 'CAD' } },
    ];

    const mockSnaptrade = {
      connections: {
        listBrokerageAuthorizations: vi.fn().mockResolvedValue({
          data: [{ id: 'auth-qt', brokerage: { name: 'Questrade' }, disabled: false }],
        }),
      },
      accountInformation: {
        listAllUserAccounts: vi.fn().mockResolvedValue({
          data: {
            results: [
              { id: 'acct-qt-rrsp', connection_id: 'auth-qt', display_name: 'Individual RRSP', raw_type: 'RRSP' },
            ],
          },
        }),
        getAccountBalancesV2: vi.fn().mockResolvedValue({
          data: { net_value: { currency: 'CAD', amount: 25000 }, cash: [] },
        }),
        getAllAccountPositions: vi.fn().mockResolvedValue({ data: { results: [] } }),
        getAccountTransactions: vi.fn().mockResolvedValue({
          data: { data: identicalDayContribs, pagination: { total: 5 } },
        }),
      },
    };

    const upsertedRows = [];
    const mockSupabase = {
      from: vi.fn((table) => {
        if (table === 'brokerage_connections') {
          return {
            upsert: () => ({
              select: () => ({
                single: async () => ({
                  data: { id: 'db-conn-qt', external_connection_id: 'auth-qt', brokerage_name: 'Questrade' },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'investment_accounts') {
          return {
            select: () => ({ eq: async () => ({ data: [] }) }),
            upsert: () => ({
              select: () => ({
                single: async () => ({ data: { id: 'db-acct-qt' }, error: null }),
              }),
            }),
          };
        }
        if (table === 'holdings') {
          return {
            delete: () => ({
              eq: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
            }),
          };
        }
        if (table === 'transactions') {
          return {
            upsert: async (rows) => {
              upsertedRows.push(...rows);
              return { error: null };
            },
          };
        }
        return {};
      }),
    };

    const result = await syncSnapTradePortfolio({
      supabase: mockSupabase,
      userId: 'user-1',
      snaptrade: mockSnaptrade,
    });

    expect(result.transactionsSynced).toBe(5);
    expect(upsertedRows).toHaveLength(5);

    const uniqueHashes = new Set(upsertedRows.map((r) => r.dedup_hash));
    expect(uniqueHashes.size).toBe(5);

    const legacyFirstHash = mapSnapTradeActivity({
      activity: identicalDayContribs[0],
      dbAccountId: 'db-acct-qt',
      userId: 'user-1',
    }).dedup_hash;
    expect(upsertedRows[0].dedup_hash).toBe(legacyFirstHash);
  });
});
