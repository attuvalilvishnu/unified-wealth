import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const sendPushToUser = vi.hoisted(() => vi.fn());
vi.mock('@/lib/push/sendPush', () => ({ sendPushToUser }));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { snaptrade_user_id: 's', snaptrade_user_secret: 'x' } }),
        }),
      }),
    }),
  }),
}));
const { syncSnapTradePortfolio } = await import('@/lib/snaptrade/sync');
const { tradeMessage } = await import('@/lib/snaptrade/tradeAlerts');

let saved;
let known;
let activities;
let orders;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-21T20:00:00Z') });
  saved = [];
  known = [{ external_account_id: 'acct', nickname: 'TFSA' }];
  activities = [];
  orders = [];
  sendPushToUser.mockClear();
});
afterEach(() => vi.useRealTimers());

/** A table that saves, filters and removes rows like the real one. */
function transactions() {
  const tests = [];
  let isDelete = false;
  const query = {
    select: () => query,
    delete: () => {
      isDelete = true;
      return query;
    },
    eq: (key, value) => tests.push((row) => key === 'user_id' || row[key] === value) && query,
    in: (key, values) => tests.push((row) => values.includes(row[key])) && query,
    gte: (key, value) => tests.push((row) => row[key] >= value) && query,
    like: (key, value) => tests.push((row) => String(row[key]).startsWith(value.slice(0, -1))) && query,
    upsert: async (rows) => {
      for (const row of rows) {
        if (!saved.some((other) => other.dedup_hash === row.dedup_hash)) {
          saved.push({ ...row, id: row.dedup_hash });
        }
      }
      return { error: null };
    },
    then: (resolve) => {
      const data = saved.filter((row) => tests.every((test) => test(row)));
      if (isDelete) saved = saved.filter((row) => !data.includes(row));
      resolve({ data, error: null });
    },
  };
  return query;
}
const single = (data) => ({ select: () => ({ single: async () => ({ data, error: null }) }) });
const supabase = {
  from: (table) =>
    ({
      brokerage_connections: {
        upsert: () => single({ id: 'c', external_connection_id: 'auth', brokerage_name: 'Questrade' }),
      },
      investment_accounts: {
        select: () => ({ eq: async () => ({ data: known }) }),
        upsert: () => single({ id: 'a' }),
      },
      holdings: { delete: () => ({ eq: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }) }) },
      transactions: transactions(),
    })[table] || {},
};
const snaptrade = {
  connections: {
    listBrokerageAuthorizations: async () => ({
      data: [{ id: 'auth', brokerage: { name: 'Questrade' }, disabled: false }],
    }),
  },
  accountInformation: {
    listAllUserAccounts: async () => ({
      data: { results: [{ id: 'acct', connection_id: 'auth', display_name: 'TFSA', raw_type: 'TFSA' }] },
    }),
    getAccountBalancesV2: async () => ({ data: { net_value: { currency: 'CAD', amount: 1 }, cash: [] } }),
    getAllAccountPositions: async () => ({ data: { results: [] } }),
    getAccountTransactions: async () => ({ data: { data: activities, pagination: { total: activities.length } } }),
    getAllAccountRecentOrders: async () => ({ data: { results: orders } }),
  },
};
const sync = async () => {
  sendPushToUser.mockClear();
  await syncSnapTradePortfolio({ supabase, userId: 'u', snaptrade });
  return sendPushToUser.mock.calls.map(([message]) => message);
};
const order = (id, symbol, units, day = '2026-12-21', action = 'BUY') => ({
  brokerage_order_id: id, filled_quantity: units, execution_price: 44.32, time_executed: `${day}T19:00:00Z`,
  legs: [{ action, instrument: { symbol, currency: 'CAD' } }],
});
const settled = (id, symbol, units, day = '2026-12-21', type = 'BUY') => ({
  transaction_id: id, date: `${day}T00:00:00Z`, type, units, price: 44.32, amount: -units * 44.32,
  instrument: { symbol }, priced_in: { currency: 'CAD' },
});

it('tells about a buy once, as an order and also after it settles', async () => {
  orders = [order('1', 'XEQT.TO', 10)];
  const [message, ...others] = await sync();
  expect(others).toEqual([]);
  expect(message).toMatchObject({
    userId: 'u', kind: 'trades', title: 'Bought 10 XEQT', url: '/positions/XEQT.TO',
  });
  expect(message.body).toMatch(/^At \$44\.32 in TFSA/);
  expect(await sync()).toEqual([]);
  // Settled in two parts.
  activities = [settled('s1', 'XEQT.TO', 6), settled('s2', 'XEQT.TO', 4)];
  expect(await sync()).toEqual([]);
  expect(await sync()).toEqual([]);
});

it('does not repeat a trade that settles under the date beside it, but tells about the next order', async () => {
  orders = [order('1', 'VFV.TO', 2.5)];
  expect(await sync()).toHaveLength(1);
  activities = [settled('s1', 'VFV.TO', 2.5, '2026-12-20')];
  expect(await sync()).toEqual([]);
  activities = [];
  orders = [order('1', 'VFV.TO', 2.5), order('2', 'ZAG.TO', 3), order('3', 'ZAG.TO', 1, '2026-12-21', 'SELL')];
  expect(await sync()).toEqual([
    expect.objectContaining({ title: 'Stocks bought and sold', body: 'Bought ZAG. Sold ZAG.' }),
  ]);
});

it('sends one for several buys, and none for old trades or a new account', async () => {
  activities = [settled('1', 'XEQT.TO', 1), settled('2', 'VFV.TO', 1), settled('3', 'ZAG.TO', 1), settled('4', 'OLD', 1, '2026-12-01')];
  const messages = await sync();
  expect(messages).toEqual([
    expect.objectContaining({ title: '3 stocks bought', body: 'XEQT, VFV, ZAG', url: '/transactions' }),
  ]);
  saved = [];
  known = [];
  expect(await sync()).toEqual([]);
  expect(saved).toHaveLength(4);
});

it('adds up parts of a trade, and leaves out a price that is missing', () => {
  const part = (quantity, amount) => ({
    transaction_type: 'SELL', ticker: 'AAPL', currency: 'USD', quantity, total_amount: amount, account_id: 'a',
  });
  expect(tradeMessage([part(1, 100), part(3, 340)], () => 'RRSP')).toMatchObject({
    title: 'Sold 4 AAPL', body: 'At $110.00 in RRSP',
  });
  expect(tradeMessage([part(1, 0)], () => 'RRSP').body).toBe('In RRSP');
});
