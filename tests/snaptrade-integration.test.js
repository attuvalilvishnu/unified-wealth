import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSnapTradeConfig, isAuthorizedForSnapTrade } from '@/lib/snaptrade/client';
import {
  mapAuthorizationToConnection,
  mapSnapTradeAccount,
  mapSnapTradeActivity,
  mapSnapTradePosition,
} from '@/lib/snaptrade/mapper';
import { createBrokeragePortalUrl, syncSnapTradePortfolio } from '@/lib/snaptrade/sync';

describe('SnapTrade client, mapper, and sync service', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it('enforces personal owner restriction when SNAPTRADE_OWNER_EMAIL is set', () => {
    process.env.SNAPTRADE_MODE = 'personal';
    process.env.SNAPTRADE_CLIENT_ID = 'mock-client-id';
    process.env.SNAPTRADE_CONSUMER_KEY = 'mock-consumer-key';
    process.env.SNAPTRADE_OWNER_EMAIL = 'owner@example.com';

    expect(getSnapTradeConfig().configured).toBe(true);
    expect(isAuthorizedForSnapTrade({ email: 'OWNER@example.com' })).toBe(true);
    expect(isAuthorizedForSnapTrade({ email: 'other@example.com' })).toBe(false);
    expect(isAuthorizedForSnapTrade(null)).toBe(false);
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
      customRedirect: 'http://localhost:3000/accounts?connected=1',
    });
    expect(url).toBe('https://app.snaptrade.com/connect/abc');
    expect(mockSnaptrade.authentication.loginSnapTradeUser).toHaveBeenCalledWith({
      connectionType: 'read',
      customRedirect: 'http://localhost:3000/accounts?connected=1',
    });
  });

  it('syncs authorizations, accounts, positions, and handles rate-limited balance warnings', async () => {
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
  });
});
