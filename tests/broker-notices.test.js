import { describe, expect, it, vi } from 'vitest';
import { brokerBellItems, noticeBrokerAnswer, noticeBrokerRequest } from '@/lib/admin/brokerNotices';

vi.mock('@/lib/admin/access', () => ({ isAdmin: (user) => user?.id === 'boss' }));

const boss = { id: 'boss', email: 'boss@example.test', app_metadata: {} };
const asker = {
  id: 'm1',
  email: 'sam@example.test',
  user_metadata: { full_name: 'Sam' },
  app_metadata: {
    broker_access: 'requested',
    broker_access_at: '2026-12-01T10:00:00.000Z',
    broker_wanted: ['wealthsimple', 'questrade'],
  },
};
const fakeAdmin = (users) => ({
  auth: { admin: { listUsers: vi.fn(async () => ({ data: { users }, error: null })) } },
});

describe('broker access notices', () => {
  it('tells the admin when a member asks, and when they take it back', async () => {
    const send = vi.fn();
    const admin = fakeAdmin([boss, asker]);
    await noticeBrokerRequest({ admin, user: asker, requested: true, ids: ['wealthsimple', 'questrade'], send });
    expect(send).toHaveBeenLastCalledWith({
      userId: 'boss',
      url: '/admin',
      title: 'Broker access request',
      body: 'Sam asks to link Wealthsimple and Questrade.',
    });
    await noticeBrokerRequest({ admin, user: asker, requested: false, ids: ['questrade'], send });
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: 'Broker request withdrawn', body: 'Sam took back their request for Questrade.' })
    );
  });

  it('sends nothing when the admin is the one asking, and never throws', async () => {
    const send = vi.fn();
    await noticeBrokerRequest({ admin: fakeAdmin([boss]), user: boss, requested: true, send });
    expect(send).not.toHaveBeenCalled();
    const failing = vi.fn().mockRejectedValue(new Error('push down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(noticeBrokerRequest({ admin: fakeAdmin([boss]), user: asker, requested: true, send: failing })).resolves.toBeUndefined();
    await expect(noticeBrokerAnswer({ userId: 'm1', approved: false, send: failing })).resolves.toBeUndefined();
  });

  it('tells the member the answer either way', async () => {
    const send = vi.fn();
    await noticeBrokerAnswer({ userId: 'm1', approved: true, ids: ['td'], send });
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({ userId: 'm1', url: '/accounts', title: 'You can connect a brokerage now', body: expect.stringContaining('approved TD Direct Investing') })
    );
    await noticeBrokerAnswer({ userId: 'm1', approved: false, send });
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 'm1', title: 'Broker access not approved' }));
  });

  it('puts waiting requests in the admin’s bell, and a decline in the member’s', async () => {
    const declined = { ...asker, app_metadata: { broker_access: 'declined', broker_access_at: '2026-12-02T10:00:00.000Z' } };
    const forAdmin = await brokerBellItems({ admin: fakeAdmin([boss, asker, declined]), user: boss });
    expect(forAdmin.map((item) => item.title)).toEqual(['Sam asks to link Wealthsimple and Questrade']);
    expect(forAdmin[0].href).toBe('/admin');

    const forMember = await brokerBellItems({ admin: fakeAdmin([]), user: declined });
    expect(forMember.map((item) => item.title)).toEqual(['Broker access not approved']);
    // A member who only asked has nothing in their bell for it.
    expect(await brokerBellItems({ admin: fakeAdmin([]), user: asker })).toEqual([]);
  });
});
