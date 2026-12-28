import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE, GET } from '@/app/api/messages/route';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';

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

vi.mock('@/lib/supabase/server', () => ({ getAuthenticatedContext: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));
vi.mock('@/lib/push/sendPush', () => ({ sendPushToUser: vi.fn() }));

const ME = '11111111-1111-4111-8111-111111111111';
const PEER = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const MESSAGE = '44444444-4444-4444-8444-444444444444';

/** Records the calls made on a query and answers with `result`. */
function query(result, calls = []) {
  const chain = new Proxy({}, {
    get: (_, name) =>
      name === 'then'
        ? (resolve) => resolve(result)
        : (...args) => {
            calls.push([name, ...args]);
            return chain;
          },
  });
  return chain;
}

describe('Removing messages', () => {
  let calls;
  let updateUser;
  let result;
  let metadata;
  const remove = (params) =>
    DELETE(new Request(`http://localhost/api/messages?${new URLSearchParams(params)}`));

  beforeEach(() => {
    calls = [];
    metadata = {};
    result = { data: [{ id: MESSAGE }], error: null };
    updateUser = vi.fn().mockResolvedValue({ error: null });
    getAuthenticatedContext.mockImplementation(async () => ({
      configured: true,
      user: { id: ME, user_metadata: metadata },
      supabase: { auth: { updateUser }, from: () => query(result, calls) },
    }));
  });

  it('deletes only a message the user sent', async () => {
    expect((await remove({ id: MESSAGE })).status).toBe(200);
    expect(calls).toContainEqual(['eq', 'id', MESSAGE]);
    expect(calls).toContainEqual(['eq', 'sender_id', ME]);

    result = { data: [], error: null };
    expect((await remove({ id: MESSAGE })).status).toBe(404);
    result = { data: null, error: { message: 'permission denied' } };
    expect((await remove({ id: MESSAGE })).status).toBe(500);
  });

  it('clears a chat for the user only, keeps other cleared chats and never goes back', async () => {
    metadata = { cleared_chats: { [OTHER]: '2026-01-01T00:00:00.000Z', [PEER]: '2026-12-10T00:00:00.000Z' } };
    expect((await remove({ peerId: PEER, upTo: '2026-12-05T00:00:00Z' })).status).toBe(200);
    expect(updateUser).toHaveBeenCalledWith({ data: metadata });
    await remove({ peerId: PEER, upTo: '2026-12-15T00:00:00Z' });
    expect(updateUser).toHaveBeenLastCalledWith({
      data: { cleared_chats: { ...metadata.cleared_chats, [PEER]: '2026-12-15T00:00:00.000Z' } },
    });
    expect(calls).toEqual([]);
  });

  it('rejects a request without a valid message or chat', async () => {
    for (const params of [{}, { id: 'x' }, { peerId: PEER }, { peerId: 'x', upTo: '2026-12-05' }]) {
      expect((await remove(params)).status).toBe(400);
    }
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('hides cleared messages and shows the ones sent afterwards', async () => {
    const row = (id, sender_id, recipient_id, created_at) => ({
      id, sender_id, recipient_id, body: id, read_at: null, created_at,
    });
    metadata = { cleared_chats: { [PEER]: '2026-12-10T10:00:00.123Z' } };
    result = {
      data: [
        row('new', PEER, ME, '2026-12-11T10:00:00+00:00'),
        row('last cleared', PEER, ME, '2026-12-10T10:00:00.123456+00:00'),
        row('old', ME, PEER, '2026-12-09T10:00:00+00:00'),
      ],
    };
    createAdminClient.mockReturnValue({
      from: () => query({ data: [{ id: PEER, display_name: 'Priya' }] }),
    });
    const body = await (await GET(new Request('http://localhost/api/messages'))).json();
    expect(body.messages.map((m) => m.id)).toEqual(['new']);
    expect(body.users[0]).toMatchObject({ unreadCount: 1, lastMessage: 'new' });
  });
});
