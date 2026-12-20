import { beforeEach, describe, expect, it, vi } from 'vitest';

const context = vi.hoisted(() => ({ current: null }));
vi.mock('@/lib/supabase/server', () => ({
  getAuthenticatedContext: async () => context.current,
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => null }));

import { GET } from '@/app/api/notifications/route';
import { findSettledOrderIds } from '@/lib/snaptrade/sync';

const trade = (id, created_at, overrides = {}) => ({
  id,
  account_id: 'acct',
  transaction_type: 'BUY',
  ticker: 'XEQT.TO',
  quantity: 2,
  total_amount: -70,
  currency: 'CAD',
  transaction_date: '2026-12-18',
  created_at,
  ...overrides,
});

const mockTransactions = (transactions, { accounts, plan } = {}) => {
  const tables = {
    transactions,
    investment_accounts: accounts || [
      { id: 'acct', brokerage_name: 'Questrade', account_name: 'Individual TFSA', account_type: 'TFSA' },
    ],
  };
  context.current = {
    configured: true,
    user: { id: 'user', user_metadata: { wealthsimple_plan: plan } },
    supabase: {
      from: (table) => {
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => chain,
          limit: () => chain,
          then: (resolve) => resolve({ data: tables[table] || [] }),
        };
        return chain;
      },
    },
  };
};

const loadItems = async () => (await (await GET()).json()).items;

describe('Trade notifications', () => {
  beforeEach(() => {
    context.current = null;
  });

  it('keeps the same id when a filled order is replaced by its settled trade', async () => {
    const order = trade('order-row', '2026-12-18T18:00:00Z');
    const settled = trade('settled-row', '2026-12-19T06:00:00Z');

    mockTransactions([order]);
    const [before] = await loadItems();
    mockTransactions([settled, order]);
    const both = await loadItems();
    mockTransactions([settled]);
    const [after] = await loadItems();

    expect(both).toHaveLength(1);
    expect(both[0].timestamp).toBe('2026-12-18T18:00:00Z');
    expect(new Set([before.id, both[0].id, after.id]).size).toBe(1);
    expect(before.detail).toContain('TFSA · Questrade');
  });

  it('still shows different trades separately', async () => {
    mockTransactions([
      trade('a', '2026-12-18T18:00:00Z'),
      trade('b', '2026-12-18T18:00:00Z', { quantity: 3 }),
      trade('c', '2026-12-18T18:00:00Z', { ticker: 'VFV.TO' }),
    ]);
    expect(await loadItems()).toHaveLength(3);
  });
});

describe('Wealthsimple plan alert', () => {
  const tfsa = { id: 'ws', brokerage_name: 'Wealthsimple', account_type: 'TFSA', cash_balance: 4000, currency: 'CAD' };
  const ids = async (options) => {
    mockTransactions([], options);
    return (await loadItems()).map((item) => item.id);
  };

  it('asks for the plan only while it is missing and matters', async () => {
    expect(await ids({ accounts: [tfsa] })).toEqual(['wealthsimple-plan']);
    expect(await ids({ accounts: [tfsa], plan: { plan: 'premium', setOn: '2026-12-20' } })).toEqual([]);
    expect(await ids({ accounts: [{ ...tfsa, cash_balance: 0 }] })).toEqual([]);
    expect(await ids({ accounts: [{ ...tfsa, brokerage_name: 'Questrade' }] })).toEqual([]);
  });
});

describe('findSettledOrderIds', () => {
  it('returns only orders matched one-to-one by a settled trade', () => {
    const orders = [
      trade('o1'),
      trade('o2'),
      trade('o3', null, { transaction_date: '2026-12-19' }),
      trade('o4', null, { ticker: 'SHOP.TO', transaction_type: 'SELL', quantity: 5 }),
    ];
    const settled = [
      trade('s1'),
      trade('s2', null, { ticker: 'SHOP.TO', transaction_type: 'SELL', quantity: -5 }),
    ];
    expect(findSettledOrderIds(orders, settled)).toEqual(['o1', 'o4']);
  });
});
