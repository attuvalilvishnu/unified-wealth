import { beforeEach, describe, expect, it, vi } from 'vitest';

const context = vi.hoisted(() => ({ current: null }));
vi.mock('@/lib/supabase/server', () => ({
  getAuthenticatedContext: async () => context.current,
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => null }));

import { GET, PATCH } from '@/app/api/notifications/route';
import { isNotificationUnread, normalizeReadState } from '@/lib/notifications/readState';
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

const mockTransactions = (transactions, { accounts, plan, values = [] } = {}) => {
  const tables = {
    transactions,
    portfolio_snapshots: values,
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
          neq: () => chain,
          gte: (_, value) => ({ ...chain, then: (resolve) => resolve({ data: (tables[table] || []).filter((r) => r.total_value_cad >= value).slice(0, 1) }) }),
          order: () => chain,
          limit: () => chain,
          maybeSingle: async () => ({ data: null, error: null }),
          // No settings table in this database yet, as PostgREST reports it
          upsert: async () => ({
            error: { code: 'PGRST205', message: "Could not find the table 'public.user_settings'" },
          }),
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

describe('Read notifications', () => {
  const save = (body) =>
    PATCH(new Request('http://localhost/api/notifications', { method: 'PATCH', body: JSON.stringify(body) }));

  it('keeps what any device marked as read with the login', async () => {
    mockTransactions([trade('a', '2026-12-18T18:00:00Z'), trade('b', '2026-12-19T18:00:00Z', { quantity: 3 })]);
    const { user } = context.current;
    context.current.supabase.auth = {
      updateUser: vi.fn(async ({ data }) => {
        Object.assign(user.user_metadata, data);
        return {};
      }),
    };
    const unread = async () => {
      const { items, read } = await (await GET()).json();
      return items.filter((item) => isNotificationUnread(item, read)).length;
    };
    const [newest] = await loadItems();

    expect(await unread()).toBe(2);
    expect((await save({ seenAt: 0, ids: [newest.id] })).status).toBe(200);
    expect(await unread()).toBe(1);
    // A second device that knows nothing about the first one.
    await save({ seenAt: Date.parse('2026-12-18T19:00:00Z'), ids: [] });
    expect(await unread()).toBe(0);
  });

  it('requires a login', async () => {
    context.current = { configured: true, user: null };
    expect((await save({ seenAt: 1, ids: [] })).status).toBe(401);
  });

  it('stays small and ignores bad values', () => {
    const ids = Array.from({ length: 400 }, (_, i) => `trade-${'x'.repeat(80)}-${i}`);
    const read = normalizeReadState({ seenAt: 9e15, ids: [null, 5, ...ids] });
    expect(read.ids).toHaveLength(300);
    expect(new Set(read.ids).size).toBe(300);
    expect(JSON.stringify(read).length).toBeLessThan(5000);
    expect(read.seenAt).toBeLessThan(Date.now() + 2 * 86400000);
    expect(normalizeReadState({ seenAt: 'x', ids: 'y' })).toEqual({ seenAt: 0, ids: [] });
    expect(normalizeReadState(read).ids).toEqual(read.ids);
  });
});

describe('Read on one device, read on the other', () => {
  it('keeps what another device just cleared, even when this one remembers many', async () => {
    const { mergeReadStates, isNotificationUnread } = await import('@/lib/notifications/readState');
    // This device remembers 300 old clears; the other just cleared five trades.
    const local = { seenAt: 1000, ids: Array.from({ length: 300 }, (_, i) => `old-${i}`) };
    const fresh = Array.from({ length: 5 }, (_, i) => `trade-acct-BUY-VFV-2026-12-31-${i}`);
    const server = { seenAt: 1000, ids: fresh };
    const merged = mergeReadStates(local, server);
    // A sync re-recorded them, so their time is after seenAt: only their ids keep them read.
    for (const id of fresh) {
      expect(isNotificationUnread({ id, timestamp: new Date(5000).toISOString() }, merged)).toBe(false);
    }
  });
});

describe('Milestone notifications', () => {
  it('tells of each total value milestone passed, on the day it was first reached', async () => {
    mockTransactions([], {
      values: [
        { snapshot_date: '2025-02-05', total_value_cad: 60000 },
        { snapshot_date: '2026-03-10', total_value_cad: 101000 },
        { snapshot_date: '2026-06-01', total_value_cad: 120000 },
      ],
    });
    const items = await loadItems();
    const milestone = items.find((item) => item.category === 'milestone');
    expect(milestone).toMatchObject({
      id: 'milestone-100000',
      title: 'Your portfolio reached $100K',
      href: '/dashboard',
    });
    expect(milestone.timestamp.slice(0, 10)).toBe('2026-03-10');
    expect(items.filter((item) => item.category === 'milestone')).toHaveLength(1);
  });
});

describe('read list trimming', () => {
  it('keeps only ids of notifications still in the feed', async () => {
    const { keepIdsOf, shortNotificationId } = await import('@/lib/notifications/readState');
    const read = { seenAt: 5, ids: ['old-1', 'old-2', 'live-1'] };
    const kept = keepIdsOf(read, [{ id: 'live-1' }, { id: 'live-2' }]);
    expect(kept).toEqual({ seenAt: 5, ids: [shortNotificationId('live-1')] });
  });

  it('never drops an id saved by another device while trimming', async () => {
    const { trimReadIds, shortNotificationId: s } = await import('@/lib/notifications/readState');
    const earlier = { seenAt: 5, ids: ['gone', 'shown'] };
    // Another device cleared "fresh" between the read and the save
    const latest = { seenAt: 9, ids: ['gone', 'shown', 'fresh'] };
    const out = trimReadIds(earlier, latest, [{ id: 'shown' }]);
    expect(out).toEqual({ seenAt: 9, ids: [s('shown'), s('fresh')] });
  });
});
