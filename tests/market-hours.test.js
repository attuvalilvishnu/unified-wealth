import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { marketBell, marketHoursOn, marketStatus } from '@/lib/market/marketHours';

const mocks = vi.hoisted(() => ({ sendPushToUser: vi.fn(), createAdminClient: vi.fn() }));
vi.mock('@/lib/push/sendPush', () => ({ sendPushToUser: mocks.sendPushToUser }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }));

const { POST } = await import('@/app/api/cron/market-hours/route');

describe('Market days', () => {
  const closed = (year, market) => {
    const days = [];
    for (let d = new Date(Date.UTC(year, 0, 1)); d.getUTCFullYear() === year; d.setUTCDate(d.getUTCDate() + 1)) {
      const day = d.toISOString().slice(0, 10);
      if (d.getUTCDay() % 6 !== 0 && !marketHoursOn(market, day)) days.push(day.slice(5));
    }
    return days;
  };

  it('knows the holidays of both markets', () => {
    expect(closed(2026, 'us')).toEqual([
      '01-01', '01-19', '02-16', '04-03', '05-25', '06-19', '07-03', '09-07', '11-26', '12-25',
    ]);
    expect(closed(2026, 'canada')).toEqual([
      '01-01', '02-16', '04-03', '05-18', '07-01', '08-03', '09-07', '10-12', '12-25', '12-28',
    ]);
    expect(closed(2027, 'us')).toEqual([
      '01-01', '01-18', '02-15', '03-26', '05-31', '06-18', '07-05', '09-06', '11-25', '12-24',
    ]);
    expect(closed(2027, 'canada')).toEqual([
      '01-01', '02-15', '03-26', '05-24', '07-01', '08-02', '09-06', '10-11', '12-27', '12-28',
    ]);
    // New Year's Day on a Saturday closes only Canada, on the Monday.
    expect(closed(2022, 'us')[0]).toBe('01-17');
    expect(closed(2022, 'canada')[0]).toBe('01-03');
  });

  const bell = (time) => marketBell(Date.parse(time))?.title ?? null;

  it('names the market that opened', () => {
    expect(bell('2026-12-20T14:30:00Z')).toBeNull();
    expect(bell('2026-12-21T14:30:00Z')).toBe('The market is open');
    expect(bell('2026-12-28T14:30:00Z')).toBe('The US market is open');
    expect(bell('2026-11-26T14:30:00Z')).toBe('The Canadian market is open');
    // Summer time.
    expect(bell('2026-07-06T13:30:00Z')).toBe('The market is open');
    expect(bell('2026-07-06T14:30:00Z')).toBeNull();
  });

  it('names the market that closed, also on short days', () => {
    expect(bell('2026-12-21T21:00:00Z')).toBe('The market is closed');
    expect(bell('2026-12-21T18:00:00Z')).toBeNull();
    // Christmas Eve ends early for both.
    expect(bell('2026-12-24T18:00:00Z')).toBe('The market is closed');
    expect(bell('2026-12-24T21:00:00Z')).toBeNull();
    // The day after US Thanksgiving is short only in the US.
    expect(bell('2026-11-27T18:00:00Z')).toBe('The US market is closed');
    expect(bell('2026-11-27T21:00:00Z')).toBe('The Canadian market is closed');
  });

  it('says whether the market is open and when that changes', () => {
    const status = (time) => {
      const { label, detail } = marketStatus(Date.parse(time));
      return `${label} · ${detail}`;
    };
    expect(status('2026-12-21T13:00:00Z')).toBe('Market closed · opens at 9:30 a.m. ET');
    expect(status('2026-12-21T14:30:00Z')).toBe('Market open · closes at 4 p.m. ET');
    expect(status('2026-12-21T21:00:00Z')).toBe('Market closed · opens tomorrow at 9:30 a.m. ET');
    expect(status('2026-12-18T22:00:00Z')).toBe('Market closed · opens Monday at 9:30 a.m. ET');
    expect(status('2026-12-24T15:00:00Z')).toBe('Market open · closes at 1 p.m. ET');
    // Canada stays closed on the Monday after Christmas.
    expect(status('2026-12-24T19:00:00Z')).toBe('Market closed · US opens Monday at 9:30 a.m. ET');
    expect(status('2026-12-28T15:00:00Z')).toBe('US market open · Canada closed for a holiday');
    expect(status('2026-11-26T15:00:00Z')).toBe('Canadian market open · US closed for a holiday');
    expect(status('2026-11-27T19:00:00Z')).toBe('Canadian market open · closes at 4 p.m. ET');
  });
});

describe('Market notification', () => {
  const call = (secret = 'test-secret') =>
    POST(new Request('http://localhost/api/cron/market-hours', {
      method: 'POST',
      headers: { authorization: `Bearer ${secret}` },
    }));

  beforeEach(() => {
    vi.stubEnv('CRON_SECRET', 'test-secret');
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-21T14:30:02Z') });
    mocks.sendPushToUser.mockReset().mockResolvedValue({ sent: 1 });
    const alerts = { on: true, off: false };
    mocks.createAdminClient.mockReturnValue({
      from: () => ({
        select: async () => ({ data: ['on', 'on', 'off', 'unset'].map((user_id) => ({ user_id })) }),
      }),
      auth: {
        admin: {
          getUserById: async (id) => ({
            data: { user: { id, user_metadata: { market_alerts: alerts[id] } } },
          }),
        },
      },
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('goes once to each person who turned it on', async () => {
    expect(await (await call()).json()).toEqual({ ok: true, sent: 1 });
    expect(mocks.sendPushToUser).toHaveBeenCalledTimes(1);
    expect(mocks.sendPushToUser).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'on', title: 'The market is open', url: '/dashboard' })
    );
  });

  it('is not sent early, late, on a holiday or without the key', async () => {
    for (const time of ['2026-12-21T14:29:00Z', '2026-12-21T15:30:00Z', '2026-12-25T14:30:00Z']) {
      vi.setSystemTime(new Date(time));
      expect((await (await call()).json()).sent).toBe(0);
    }
    vi.setSystemTime(new Date('2026-12-21T14:30:02Z'));
    expect((await call('wrong')).status).toBe(401);
    expect(mocks.sendPushToUser).not.toHaveBeenCalled();
  });
});
