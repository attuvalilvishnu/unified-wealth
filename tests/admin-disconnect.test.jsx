import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('@/lib/supabase/server', () => ({ getAuthenticatedContext: vi.fn(), createClient: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));
vi.mock('@/lib/snaptrade/client', () => ({ getSnapTradeConfig: () => ({ configured: false }), createSnapTradeClient: vi.fn() }));
vi.mock('@/lib/push/sendPush', () => ({ sendPushToUser: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/admin',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { getAuthenticatedContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { sendPushToUser } from '@/lib/push/sendPush';
import { DELETE } from '@/app/api/admin/members/[id]/connections/[connectionId]/route';
import { AdminView } from '@/components/admin/AdminView';
import { buildAdminOverview } from '@/lib/admin/members';

const fakeAdmin = (target, row) => {
  const updates = [];
  const from = () => {
    const q = {
      select: () => q,
      eq: () => q,
      maybeSingle: async () => ({ data: row, error: null }),
      update: (change) => {
        updates.push(change);
        return q;
      },
      then: (ok) => ok({ error: null }),
    };
    return q;
  };
  createAdminClient.mockReturnValue({
    from,
    auth: { admin: { getUserById: vi.fn().mockResolvedValue({ data: { user: target }, error: null }) } },
  });
  return updates;
};
const call = (id = 'm1') => DELETE(new Request('http://localhost/x', { method: 'DELETE' }), { params: Promise.resolve({ id, connectionId: 'c1' }) });

describe('the admin disconnects a member’s brokerage', () => {
  beforeEach(() => {
    process.env.ADMIN_EMAIL = 'boss@example.com';
    sendPushToUser.mockClear();
  });

  it('is only for the admin', async () => {
    const updates = fakeAdmin({ id: 'm1', email: 'm@example.com' }, { id: 'c1', provider: 'snaptrade' });
    getAuthenticatedContext.mockResolvedValue({ user: { id: 'm2', email: 'm2@example.com' } });
    expect((await call()).status).toBe(404);
    expect(updates).toEqual([]);
  });

  it('marks the link disconnected and tells the member', async () => {
    const updates = fakeAdmin({ id: 'm1', email: 'm@example.com' }, { id: 'c1', provider: 'snaptrade', brokerage_name: 'Questrade' });
    getAuthenticatedContext.mockResolvedValue({ user: { id: 'b', email: 'boss@example.com' } });
    const res = await call();
    expect(res.status).toBe(200);
    expect(updates).toEqual([{ connection_status: 'disconnected', last_error_message: null }]);
    expect(sendPushToUser).toHaveBeenCalledWith(expect.objectContaining({ userId: 'm1', body: 'The admin disconnected Questrade.' }));
  });

  it('leaves the admin’s own links alone', async () => {
    const updates = fakeAdmin({ id: 'b', email: 'boss@example.com' }, { id: 'c1', provider: 'snaptrade' });
    getAuthenticatedContext.mockResolvedValue({ user: { id: 'b', email: 'boss@example.com' } });
    expect((await call('b')).status).toBe(403);
    expect(updates).toEqual([]);
  });

  it('asks before disconnecting on the Admin page, and not on the admin’s own row', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    vi.stubGlobal('fetch', fetchMock);
    const users = [
      { id: 'm1', email: 'one@example.com', created_at: '2026-01-01' },
      { id: 'b', email: 'boss@example.com', created_at: '2026-01-01' },
    ];
    const link = (id, user) => ({ id, user_id: user, provider: 'snaptrade', brokerage_name: 'Questrade', connection_status: 'connected' });
    const overview = buildAdminOverview({ users, connections: [link('c1', 'm1'), link('c2', 'b')], accounts: [{ brokerage_connection_id: 'c1' }, { brokerage_connection_id: 'c2' }] });
    render(<AdminView overview={overview} selfId="b" />);
    expect(within(screen.getByText('boss@example.com').closest('li')).queryByRole('button', { name: /Disconnect/ })).toBeNull();
    const row = within(screen.getByText('one@example.com').closest('li'));
    fireEvent.click(row.getByRole('button', { name: 'Disconnect Questrade' }));
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(row.getByRole('button', { name: 'Disconnect Questrade' }));
    await waitFor(() => expect(row.getByText('Questrade · Disconnected')).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledWith('/api/admin/members/m1/connections/c1', { method: 'DELETE' });
    vi.unstubAllGlobals();
  });
});
