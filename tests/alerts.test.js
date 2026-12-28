import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  sendPushToUser: vi.fn(),
  createAdminClient: vi.fn(),
  getAuthenticatedContext: vi.fn(),
  fetchLiveQuotesBatch: vi.fn(),
  loadPortalPortfolioData: vi.fn(),
}));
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

vi.mock('@/lib/push/sendPush', () => ({ sendPushToUser: mocks.sendPushToUser }));
vi.mock('next/cache', () => ({ revalidateTag: vi.fn(), cacheLife: vi.fn(), cacheTag: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock('@/lib/supabase/server', () => ({ getAuthenticatedContext: mocks.getAuthenticatedContext }));
vi.mock('@/lib/market/instrumentMarketData', () => ({ fetchLiveQuotesBatch: mocks.fetchLiveQuotesBatch }));
vi.mock('@/lib/portfolio/repository', () => ({ loadPortalPortfolioData: mocks.loadPortalPortfolioData }));

const { POST: marketHours } = await import('@/app/api/cron/market-hours/route');
const { POST: lowCash } = await import('@/app/api/cron/low-cash/route');
const { PATCH: saveSchedule } = await import('@/app/api/admin/schedule/route');
const { POST: checkAlerts } = await import('@/app/api/cron/price-alerts/route');
const { POST: addAlert, DELETE: removeAlert } = await import('@/app/api/price-alerts/route');
const { PATCH: saveProfile } = await import('@/app/api/profile/route');
const { moneyInMessage } = await import('@/lib/snaptrade/sync');
const { buildComingUp } = await import('@/lib/portfolio/comingUp');
const { investedBySymbol, normalizeTargetMix, planNewMoney } = await import('@/lib/portfolio/targetMix');

const request = (body, headers = { authorization: 'Bearer test-secret' }) =>
  new Request('http://localhost/api', { method: 'POST', headers, body: JSON.stringify(body || {}) });

const holding = (ticker, value) => ({
  id: ticker, accountId: 'a1', ticker, assetType: 'ETF', currency: 'CAD',
  quantity: value / 10, currentPrice: 10, marketValue: value,
});
const quote = (dayChangePct, price = 10) => ({
  price, dayChangePct, currency: 'CAD', marketTime: '2026-12-21T20:59:00Z',
});
const buy = (day, ticker, amount, accountId = 'a1') => ({
  id: `${ticker}${day}`, accountId, ticker, transactionType: 'BUY', transactionDate: day,
  totalAmount: -amount, currency: 'CAD', brokerageName: 'Broker', accountName: 'TFSA',
});
const portfolio = (more = {}) => ({
  accounts: [{ id: 'a1', accountName: 'TFSA', accountType: 'TFSA', brokerageName: 'Broker', currency: 'CAD', cashBalance: 20, totalBalance: 1020 }],
  holdings: [holding('XEQT', 800), holding('VFV', 200)],
  transactions: ['2026-12-01', '2026-12-08', '2026-12-15'].map((day) => buy(day, 'XEQT', 50)),
  fxRate: { rate: 1.4 },
  ...more,
});

let user;
let appSettings;
beforeEach(() => {
  vi.stubEnv('CRON_SECRET', 'test-secret');
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-21T21:00:02Z') });
  user = { id: 'u1', user_metadata: { market_alerts: true } };
  mocks.sendPushToUser.mockReset().mockResolvedValue({ sent: 1 });
  mocks.loadPortalPortfolioData.mockReset().mockResolvedValue(portfolio());
  mocks.fetchLiveQuotesBatch.mockReset().mockResolvedValue({ XEQT: quote(1.2), VFV: quote(-0.4) });
  const updateUser = async (_id, { user_metadata }) => {
    Object.assign(user.user_metadata, user_metadata);
    return { error: null };
  };
  appSettings = {};
  mocks.createAdminClient.mockReturnValue({
    from: (table) =>
      table === 'app_settings'
        ? {
            select: () => ({
              eq: (_column, key) => ({
                maybeSingle: async () => ({ data: key in appSettings ? { value: appSettings[key] } : null }),
              }),
            }),
            upsert: async ({ key, value }) => {
              appSettings[key] = value;
              return { error: null };
            },
          }
        : { select: async () => ({ data: [{ user_id: 'u1' }] }) },
    auth: { admin: { getUserById: async () => ({ data: { user } }), updateUserById: updateUser } },
  });
  mocks.getAuthenticatedContext.mockImplementation(async () => ({
    configured: true,
    user,
    supabase: {
      auth: { updateUser: async ({ data }) => updateUser(null, { user_metadata: data }) },
    },
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
const sentMessages = () => mocks.sendPushToUser.mock.calls.map(([message]) => message);

describe('End of the market day', () => {
  it('says how the day went, in percentages only', async () => {
    await marketHours(request());
    const message = sentMessages().find((m) => m.title === 'The market is closed');
    expect(message.body).toBe('You are up 0.9% today. Best: XEQT +1.2%. Worst: VFV -0.4%.');
    expect(message.body).not.toContain('$');
  });

  it('still reports the close without prices of today or when loading fails', async () => {
    mocks.fetchLiveQuotesBatch.mockResolvedValue({});
    await marketHours(request());
    mocks.loadPortalPortfolioData.mockRejectedValue(new Error('down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await marketHours(request());
    const bodies = sentMessages().filter((m) => m.title === 'The market is closed').map((m) => m.body);
    expect(bodies).toEqual(Array(2).fill('Canadian and US trading is done for the day.'));
  });

  it('does not warn about recurring buys at the close any more', async () => {
    await marketHours(request());
    expect(sentMessages().filter((m) => m.kind === 'low_cash')).toEqual([]);
  });
});

describe('Low cash before a recurring buy', () => {
  const morning = (day, time = '13:30:02') => vi.setSystemTime(new Date(`${day}T${time}Z`));
  const warnings = () => sentMessages().filter((m) => m.kind === 'low_cash');

  it('warns at 8:30 a.m. on the day of a recurring buy without enough cash', async () => {
    morning('2026-12-22');
    const res = await lowCash(request());
    expect(await res.json()).toMatchObject({ ok: true, checked: 1, sent: 1 });
    expect(sentMessages()).toEqual([
      expect.objectContaining({
        kind: 'low_cash',
        title: 'Low cash for a recurring buy',
        body: 'TFSA needs $30.00 more to buy XEQT today.',
        url: '/transactions?tab=recurring',
      }),
    ]);
  });

  it('checks every 15 minutes but warns only in the quarter hour of the time', async () => {
    for (const time of ['13:15:00', '13:29:59', '13:45:00', '14:30:00']) {
      morning('2026-12-22', time);
      await lowCash(request());
    }
    expect(warnings()).toEqual([]);
  });

  it('also warns at 8:30 a.m. in summer time', async () => {
    mocks.loadPortalPortfolioData.mockResolvedValue(
      portfolio({ transactions: ['2026-06-02', '2026-06-09', '2026-06-16'].map((d) => buy(d, 'XEQT', 50)) })
    );
    vi.setSystemTime(new Date('2026-06-23T12:30:02Z'));
    await lowCash(request());
    expect(warnings()[0].body).toBe('TFSA needs $30.00 more to buy XEQT today.');
  });

  it('goes out at the time the member picked, else at the default the admin set', async () => {
    user.user_metadata.low_cash_time = 7 * 60;
    morning('2026-12-22');
    await lowCash(request());
    morning('2026-12-22', '12:00:05');
    await lowCash(request());
    expect(warnings()).toHaveLength(1);

    delete user.user_metadata.low_cash_time;
    appSettings.default_low_cash_time = 9 * 60 + 15;
    mocks.sendPushToUser.mockClear();
    morning('2026-12-22');
    await lowCash(request());
    morning('2026-12-22', '14:15:05');
    await lowCash(request());
    expect(warnings()).toHaveLength(1);
  });

  it('does not check when turned off, on a day without trading, or without the secret', async () => {
    morning('2026-12-26');
    const closed = await lowCash(request());
    expect(await closed.json()).toMatchObject({ sent: 0, reason: 'No market is open today.' });
    expect((await lowCash(request({}, {}))).status).toBe(401);
    user.user_metadata.push_off = ['low_cash'];
    morning('2026-12-22');
    expect(await (await lowCash(request())).json()).toMatchObject({ checked: 0, sent: 0 });
    expect(mocks.loadPortalPortfolioData).not.toHaveBeenCalled();
  });

  it('does not warn with enough cash, on other days, or when a deposit pays for each buy', async () => {
    morning('2026-12-22');
    const enough = portfolio();
    enough.accounts[0].cashBalance = 50;
    const paid = portfolio();
    paid.transactions.push(
      ...['2026-12-01', '2026-12-07', '2026-12-15'].map((day) => ({
        ...buy(day, null, 50), id: `d${day}`, transactionType: 'DEPOSIT', totalAmount: 50,
      }))
    );
    for (const data of [enough, paid]) {
      mocks.loadPortalPortfolioData.mockResolvedValue(data);
      await lowCash(request());
    }
    mocks.loadPortalPortfolioData.mockResolvedValue(portfolio());
    morning('2026-12-21');
    await lowCash(request());
    expect(warnings()).toEqual([]);
  });

  it('warns once, on the morning of a buy moved past a long weekend', async () => {
    // Every Friday, and December 25 and 28 are holidays: the buy moves to December 29.
    mocks.loadPortalPortfolioData.mockResolvedValue(
      portfolio({ transactions: ['2026-12-04', '2026-12-11', '2026-12-18'].map((d) => buy(d, 'XEQT', 50)) })
    );
    for (const day of ['2026-12-24', '2026-12-25', '2026-12-28', '2026-12-29']) {
      morning(day);
      await lowCash(request());
    }
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0].body).toBe('TFSA needs $30.00 more to buy XEQT today.');
  });
});

describe('Choosing when the low-cash warning comes', () => {
  const patch = (body) =>
    new Request('http://localhost/api/profile', { method: 'PATCH', body: JSON.stringify(body) });

  it('saves a member’s own time, or goes back to the default', async () => {
    expect(await (await saveProfile(patch({ lowCashTime: 7 * 60 }))).json()).toEqual({ lowCashTime: 420 });
    expect(user.user_metadata.low_cash_time).toBe(420);
    expect(await (await saveProfile(patch({ lowCashTime: null }))).json()).toEqual({ lowCashTime: null });
    expect(user.user_metadata.low_cash_time).toBeNull();
  });

  it('refuses a time that is not on the list', async () => {
    for (const lowCashTime of [8 * 60 + 10, 10 * 60, 'soon']) {
      expect((await saveProfile(patch({ lowCashTime }))).status).toBe(400);
    }
  });

  it('lets only the admin change the default', async () => {
    const schedule = (body) =>
      new Request('http://localhost/api/admin/schedule', { method: 'PATCH', body: JSON.stringify(body) });
    expect((await saveSchedule(schedule({ defaultLowCashTime: 420 }))).status).toBe(404);
    expect(appSettings).toEqual({});

    vi.stubEnv('ADMIN_EMAIL', 'boss@example.com');
    user.email = 'boss@example.com';
    expect(await (await saveSchedule(schedule({ defaultLowCashTime: 420 }))).json()).toEqual({
      defaultLowCashTime: 420,
    });
    expect(appSettings.default_low_cash_time).toBe(420);
    expect((await saveSchedule(schedule({ defaultLowCashTime: 600 }))).status).toBe(400);
  });
});

describe('Price alerts', () => {
  it('are saved with the direction, sent once, and then removed', async () => {
    const add = await (await addAlert(request({ symbol: 'vfv', currency: 'CAD', alerts: [{ price: 9.5 }] }))).json();
    expect(add.priceAlerts).toEqual([
      expect.objectContaining({ symbol: 'VFV', when: 'below', price: 9.5, currency: 'CAD' }),
    ]);
    await addAlert(request({ symbol: 'XEQT', currency: 'CAD', alerts: [{ price: 12 }] }));

    await checkAlerts(request());
    expect(mocks.sendPushToUser).not.toHaveBeenCalled();

    mocks.fetchLiveQuotesBatch.mockResolvedValue({ XEQT: quote(0), VFV: quote(-6, 9.4) });
    await checkAlerts(request());
    await checkAlerts(request());
    expect(sentMessages()).toEqual([
      expect.objectContaining({ title: 'VFV is below $9.50 (-5%)', url: '/positions/VFV' }),
    ]);
    expect(user.user_metadata.price_alerts.map((a) => a.symbol)).toEqual(['XEQT']);

    const [{ id }] = user.user_metadata.price_alerts;
    await removeAlert(request({ id }));
    expect(user.user_metadata.price_alerts).toEqual([]);
  });

  it('are kept when no device could be reached, and need a price in the same currency', async () => {
    await addAlert(request({ symbol: 'VFV', currency: 'CAD', alerts: [{ price: 9.5 }] }));
    mocks.fetchLiveQuotesBatch.mockResolvedValue({ VFV: { ...quote(0, 9), currency: 'USD' } });
    await checkAlerts(request());
    expect(mocks.sendPushToUser).not.toHaveBeenCalled();
    mocks.fetchLiveQuotesBatch.mockResolvedValue({ VFV: quote(0, 9) });
    mocks.sendPushToUser.mockResolvedValue({ sent: 0 });
    await checkAlerts(request());
    expect(user.user_metadata.price_alerts).toHaveLength(1);
    expect((await addAlert(request({ symbol: 'VFV', currency: 'USD', alerts: [{ price: 5 }] }))).status).toBe(422);
    expect((await addAlert(request({ symbol: 'VFV', currency: 'CAD', alerts: [{ price: -1 }] }))).status).toBe(400);
    expect((await checkAlerts(request({}, { authorization: 'Bearer no' }))).status).toBe(401);
  });
});

describe('Several price alerts for one investment', () => {
  it('are saved together, up and down, without doubles or more than ten', async () => {
    const add = (prices) => addAlert(request({ symbol: 'XEQT', currency: 'CAD', alerts: prices.map((price) => ({ price })) }));
    await add([9.5, 10.5, 9.5]);
    await add([9.5, 11]);
    expect(user.user_metadata.price_alerts.map((a) => `${a.when} ${a.price}`)).toEqual([
      'below 9.5', 'above 10.5', 'above 11',
    ]);
    expect((await add([9.5])).status).toBe(400);
    expect((await add([1, 2, 3, 4, 5, 6, 7, 8])).status).toBe(400);
    expect((await add([])).status).toBe(400);
    expect(user.user_metadata.price_alerts).toHaveLength(3);
  });
});

describe('Notification choices', () => {
  it('are saved one at a time', async () => {
    await saveProfile(request({ pushAlert: { kind: 'dividends', on: false } }));
    const res = await saveProfile(request({ pushAlert: { kind: 'deposits', on: false } }));
    expect((await res.json()).pushOff).toEqual(['dividends', 'deposits']);
    await saveProfile(request({ pushAlert: { kind: 'dividends', on: true } }));
    expect(user.user_metadata.push_off).toEqual(['deposits']);
    expect((await saveProfile(request({ pushAlert: { kind: 'x', on: true } }))).status).toBe(400);
  });

  it('keep a kind that is off from being sent', async () => {
    const { sendPushToUser } = await vi.importActual('@/lib/push/sendPush');
    vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', `B${'A'.repeat(86)}`);
    vi.stubEnv('VAPID_PRIVATE_KEY', 'A'.repeat(43));
    const from = vi.fn(() => ({ select: () => ({ eq: async () => ({ data: [] }) }) }));
    mocks.createAdminClient.mockReturnValue({
      from,
      auth: { admin: { getUserById: async () => ({ data: { user } }) } },
    });
    user.user_metadata.push_off = ['dividends'];
    await sendPushToUser({ userId: 'u1', kind: 'dividends' });
    expect(from).not.toHaveBeenCalled();
    await sendPushToUser({ userId: 'u1', kind: 'deposits' });
    expect(from).toHaveBeenCalledTimes(1);
  });

  it('name new dividends and keep currencies apart', () => {
    const items = [
      { symbol: 'VFV', amount: 10, currency: 'CAD' },
      { symbol: 'SCHD', amount: 5, currency: 'USD' },
    ];
    expect(moneyInMessage('dividends', items.slice(0, 1), 'TFSA (Broker)')).toMatchObject({
      title: 'Dividend Received',
      body: '+$10.00 from VFV in TFSA (Broker)',
    });
    expect(moneyInMessage('dividends', items, '').body).toBe('+$10.00 CAD and +$5.00 USD from VFV, SCHD');
  });
});

describe('Coming up', () => {
  it('lists holidays, dividends and buys of the next 7 days', () => {
    const days = buildComingUp({
      ...portfolio(),
      now: Date.now(),
      dividends: {
        upcomingThisMonth: {
          items: [
            { symbol: 'VFV', estimatedDate: '2026-12-23', estimatedAmount: 4, status: 'Upcoming' },
            { symbol: 'XEQT', estimatedDate: '2026-12-23', estimatedAmount: 9, status: 'Received' },
          ],
        },
      },
    });
    expect(days.map(({ day, events }) => [day, events.map((e) => `${e.title} · ${e.detail}`)])).toEqual([
      ['2026-12-22', ['XEQT recurring buy · TFSA']],
      ['2026-12-23', ['VFV dividend · expected']],
      ['2026-12-24', ['Markets close early · at 1 p.m. ET']],
      ['2026-12-25', ['Markets closed · Christmas']],
    ]);
    expect(days[0].events[0].short).toEqual([{ account: 'TFSA', amount: 30, currency: 'CAD' }]);
  });

  it('knows monthly buys, and forgets an amount that was replaced', () => {
    const titles = (transactions) =>
      buildComingUp({ ...portfolio({ transactions }), now: Date.now() })
        .flatMap(({ day, events }) => events.filter((e) => e.kind === 'buy').map((e) => [day, e.amount]));
    expect(titles(['2026-09-23', '2026-10-23', '2026-11-23'].map((d) => buy(d, 'XEQT', 100)))).toEqual([
      ['2026-12-23', 100],
    ]);
    expect(
      titles([
        ...['2026-11-17', '2026-11-24', '2026-12-01'].map((d) => buy(d, 'XEQT', 50)),
        ...['2026-12-08', '2026-12-15'].map((d) => buy(d, 'XEQT', 80)),
        buy('2026-12-01', 'XEQT', 80),
      ])
    ).toEqual([['2026-12-22', 80]]);
  });
});

describe('Target mix', () => {
  const values = investedBySymbol([
    { ticker: 'XEQT.TO', marketValueDisplay: 500 },
    { ticker: 'VFV.TO', marketValueDisplay: 500 },
    { ticker: 'CASH', assetType: 'Cash', marketValueDisplay: 999 },
  ]);
  const plan = (mix, amount) => {
    const { rows, rest } = planNewMoney({ mix, values, amount });
    return [...rows.map((row) => row.buy), rest];
  };

  it('puts new money where it is missing', () => {
    const mix = [{ symbol: 'XEQT', pct: 60 }, { symbol: 'VFV', pct: 40 }];
    expect(plan(mix, 100)).toEqual([100, 0, 0]);
    expect(plan(mix, 1000)).toEqual([700, 300, 0]);
    // What the target leaves open, and an investment not held yet.
    expect(plan([{ symbol: 'XEQT', pct: 50 }], 200)).toEqual([100, 100]);
    // Missing 100 and 120, with 200 to spend.
    expect(plan([{ symbol: 'XEQT', pct: 50 }, { symbol: 'BTC', pct: 10 }], 200)).toEqual([91, 109, 0]);
    const thirds = ['A', 'B', 'C'].map((symbol) => ({ symbol, pct: 33.3 }));
    expect(plan(thirds, 100).reduce((sum, value) => sum + value, 0)).toBe(100);
  });

  it('rejects a mix above 100% or with the same symbol twice', () => {
    expect(normalizeTargetMix([{ symbol: 'a', pct: 60 }, { symbol: 'b', pct: 50 }])).toBeNull();
    expect(normalizeTargetMix([{ symbol: 'a', pct: 6 }, { symbol: 'A', pct: 5 }])).toBeNull();
    expect(normalizeTargetMix([{ symbol: 'xeqt', pct: '60' }])).toEqual([{ symbol: 'XEQT', pct: 60 }]);
  });
});

describe('Watchlist', () => {
  it('keeps an investment when its alerts are removed or sent, and drops the alerts with it', async () => {
    user.user_metadata.price_alerts = [{ id: 'old', symbol: 'VFV', currency: 'CAD', when: 'below', price: 9.5 }];
    await addAlert(request({ symbol: 'XEQT', currency: 'CAD', alerts: [{ price: 12 }] }));
    expect(user.user_metadata.watchlist).toEqual(['VFV', 'XEQT']);
    mocks.fetchLiveQuotesBatch.mockResolvedValue({ XEQT: quote(0), VFV: quote(-6, 9.4) });
    await checkAlerts(request());
    const [{ id }] = user.user_metadata.price_alerts;
    const removed = await (await removeAlert(request({ id }))).json();
    expect(removed).toEqual({ priceAlerts: [], watchlist: ['VFV', 'XEQT'] });

    mocks.fetchLiveQuotesBatch.mockResolvedValue({ XEQT: quote(0), VFV: quote(0) });
    await addAlert(request({ symbol: 'VFV', currency: 'CAD', alerts: [{ price: 12 }] }));
    await addAlert(request({ symbol: 'XEQT', currency: 'CAD', alerts: [{ price: 12 }, { price: 9 }] }));
    await removeAlert(request({ symbol: 'XEQT' }));
    expect(user.user_metadata.price_alerts.map((a) => a.symbol)).toEqual(['VFV']);
    expect(user.user_metadata.watchlist).toEqual(['VFV', 'XEQT']);
    expect((await removeAlert(request({}))).status).toBe(400);
    await removeAlert(request({ symbol: 'VFV' }));

    await addAlert(request({ symbol: 'XEQT', currency: 'CAD', alerts: [{ price: 12 }] }));
    await saveProfile(request({ watch: { symbol: 'XEQT', on: false } }));
    expect(user.user_metadata).toMatchObject({ watchlist: ['VFV'], price_alerts: [] });
  });

  it('adds and removes one symbol at a time, up to 30', async () => {
    let user = { id: 'u1', user_metadata: { watchlist: ['VFV.TO'] } };
    const updateUser = async ({ data }) => {
      user = { ...user, user_metadata: { ...user.user_metadata, ...data } };
      return {};
    };
    mocks.getAuthenticatedContext.mockImplementation(async () => ({
      configured: true, user, supabase: { auth: { updateUser } },
    }));
    const watch = async (symbol, on) => {
      const response = await saveProfile(request({ watch: { symbol, on } }));
      return [response.status, await response.json()];
    };
    expect(await watch('aapl', true)).toEqual([200, { watchlist: ['VFV.TO', 'AAPL'], priceAlerts: [] }]);
    expect(await watch('AAPL', true)).toEqual([200, { watchlist: ['VFV.TO', 'AAPL'], priceAlerts: [] }]);
    expect(await watch('VFV.TO', false)).toEqual([200, { watchlist: ['AAPL'], priceAlerts: [] }]);
    expect((await watch('<b>', true))[0]).toBe(400);
    user.user_metadata.watchlist = Array.from({ length: 30 }, (_, i) => `S${i}`);
    expect((await watch('AAPL', true))[0]).toBe(400);
    expect((await watch('S1', false))[1].watchlist).toHaveLength(29);
  });
});
