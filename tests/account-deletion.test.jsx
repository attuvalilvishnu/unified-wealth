import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ getAuthenticatedContext: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));
vi.mock('@/lib/snaptrade/client', () => ({
  getSnapTradeConfig: () => ({ configured: true }),
  createSnapTradeClient: vi.fn(),
}));
const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh, replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/admin',
  notFound: vi.fn(),
}));

import { DELETE as adminDelete } from '@/app/api/admin/members/[id]/route';
import { POST as requestDeletion, DELETE as cancelDeletion } from '@/app/api/account/deletion-request/route';
import { AdminView } from '@/components/admin/AdminView';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { DeleteAccountCard } from '@/components/settings/DeleteAccountCard';
import { deleteAccount, deletionRequestOf, setDeletionRequest } from '@/lib/account/deleteAccount';
import { buildAdminOverview } from '@/lib/admin/members';
import { createSnapTradeClient } from '@/lib/snaptrade/client';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';

const fakeAdmin = ({ snaptradeUserId = 'st-1', member } = {}) => ({
  from: () => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: snaptradeUserId ? { snaptrade_user_id: snaptradeUserId } : null }) }) }),
  }),
  auth: {
    admin: {
      deleteUser: vi.fn(async () => ({ error: null })),
      updateUserById: vi.fn(async () => ({ error: null })),
      getUserById: vi.fn(async () => ({ data: { user: member || null }, error: member ? null : { message: 'no' } })),
    },
  },
});
const snaptradeWith = (deleteSnapTradeUser) => ({ authentication: { deleteSnapTradeUser } });

beforeEach(() => {
  vi.clearAllMocks();
  process.env.ADMIN_EMAIL = 'admin@example.com';
});
afterEach(() => vi.unstubAllGlobals());

it('removes the SnapTrade user first, then the sign-in (which takes all their rows)', async () => {
  const admin = fakeAdmin();
  const calls = [];
  const snaptrade = snaptradeWith(vi.fn(async () => calls.push('snaptrade')));
  admin.auth.admin.deleteUser.mockImplementation(async () => (calls.push('user'), { error: null }));
  await deleteAccount({ admin, userId: 'u1', snaptrade });
  expect(snaptrade.authentication.deleteSnapTradeUser).toHaveBeenCalledWith({ userId: 'st-1' });
  expect(calls).toEqual(['snaptrade', 'user']);
});

it('deletes nothing when SnapTrade cannot remove the links, but goes on if they are already gone', async () => {
  const admin = fakeAdmin();
  const down = snaptradeWith(vi.fn(async () => { throw Object.assign(new Error('x'), { status: 500 }); }));
  await expect(deleteAccount({ admin, userId: 'u1', snaptrade: down })).rejects.toThrow(/Nothing was deleted/);
  expect(admin.auth.admin.deleteUser).not.toHaveBeenCalled();

  const gone = snaptradeWith(vi.fn(async () => { throw Object.assign(new Error('x'), { status: 404 }); }));
  await deleteAccount({ admin, userId: 'u1', snaptrade: gone });
  expect(admin.auth.admin.deleteUser).toHaveBeenCalledWith('u1');
});

it('records and withdraws the request where only the server can change it', async () => {
  const admin = fakeAdmin();
  const now = new Date('2026-12-21T10:00:00Z');
  expect(await setDeletionRequest(admin, { id: 'u1' }, true, now)).toBe('2026-12-21T10:00:00.000Z');
  expect(admin.auth.admin.updateUserById).toHaveBeenLastCalledWith('u1', { app_metadata: { deletion_requested_at: '2026-12-21T10:00:00.000Z' } });
  expect(await setDeletionRequest(admin, { id: 'u1' }, false)).toBeNull();
  expect(admin.auth.admin.updateUserById).toHaveBeenLastCalledWith('u1', { app_metadata: { deletion_requested_at: null } });
  expect(deletionRequestOf({ app_metadata: { deletion_requested_at: 'x' } })).toBe('x');
  expect(deletionRequestOf({ user_metadata: { deletion_requested_at: 'x' } })).toBeNull();
});

it('lets a member ask and cancel, but not without signing in', async () => {
  const admin = fakeAdmin();
  createAdminClient.mockReturnValue(admin);
  getAuthenticatedContext.mockResolvedValue({ configured: true, user: null });
  expect((await requestDeletion()).status).toBe(401);
  getAuthenticatedContext.mockResolvedValue({ configured: true, user: { id: 'u1' } });
  expect((await (await requestDeletion()).json()).requestedAt).toMatch(/^\d{4}-/);
  expect((await (await cancelDeletion()).json()).requestedAt).toBeNull();
});

it('lets only the admin delete, only members who asked, and never themselves', async () => {
  const params = (id) => ({ params: Promise.resolve({ id }) });
  const asked = { id: 'm1', app_metadata: { deletion_requested_at: '2026-12-20T00:00:00Z' } };
  const admin = fakeAdmin({ member: asked });
  createAdminClient.mockReturnValue(admin);
  createSnapTradeClient.mockReturnValue(snaptradeWith(vi.fn(async () => ({}))));

  getAuthenticatedContext.mockResolvedValue({ user: { id: 'x', email: 'someone@example.com' } });
  expect((await adminDelete(null, params('m1'))).status).toBe(404);
  expect(admin.auth.admin.deleteUser).not.toHaveBeenCalled();

  getAuthenticatedContext.mockResolvedValue({ user: { id: 'a', email: 'admin@example.com' } });
  expect((await adminDelete(null, params('a'))).status).toBe(400);

  admin.auth.admin.getUserById.mockResolvedValueOnce({ data: { user: { id: 'm1', app_metadata: {} } }, error: null });
  expect((await adminDelete(null, params('m1'))).status).toBe(409);
  expect(admin.auth.admin.deleteUser).not.toHaveBeenCalled();

  expect((await adminDelete(null, params('m1'))).status).toBe(200);
  expect(admin.auth.admin.deleteUser).toHaveBeenCalledWith('m1');
});

it('asks in Settings after a second step, and can cancel', async () => {
  const fetchMock = vi.fn(async (_url, { method }) =>
    Response.json({ requestedAt: method === 'POST' ? '2026-12-21T10:00:00Z' : null })
  );
  vi.stubGlobal('fetch', fetchMock);
  render(
    <PreferencesProvider initialUser={{ id: 'u1' }}>
      <DeleteAccountCard />
    </PreferencesProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: 'Request account deletion' }));
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Yes, request deletion' }));
  expect(await screen.findByRole('status')).toHaveTextContent(/You asked for your account to be deleted/);
  expect(fetchMock).toHaveBeenCalledWith('/api/account/deletion-request', { method: 'POST' });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel request' }));
  expect(await screen.findByRole('button', { name: 'Request account deletion' })).toBeInTheDocument();
});

it('shows the admin who asked, and deletes them after a second click', async () => {
  const fetchMock = vi.fn(async () => Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetchMock);
  const users = [
    { id: 'm1', email: 'leaving@example.com', created_at: '2026-01-01', app_metadata: { deletion_requested_at: '2026-12-20T00:00:00Z' } },
    { id: 'm2', email: 'staying@example.com', created_at: '2026-01-02', app_metadata: {} },
  ];
  render(<AdminView overview={buildAdminOverview({ users })} />);
  expect(screen.getByText(/1 member asked for their account to be deleted/)).toBeInTheDocument();
  const row = screen.getByText('leaving@example.com').closest('li');
  expect(within(screen.getByText('staying@example.com').closest('li')).queryByRole('button', { name: 'Delete account' })).toBeNull();
  fireEvent.click(within(row).getByRole('button', { name: 'Delete account' }));
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.click(within(row).getByRole('button', { name: 'Delete for good' }));
  await waitFor(() => expect(screen.queryByText('leaving@example.com')).toBeNull());
  expect(screen.getByText("Deleted leaving@example.com's account and everything in it.")).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith('/api/admin/members/m1', { method: 'DELETE' });
  expect(refresh).toHaveBeenCalled();
});

it('still shows the request when Settings is opened again', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ requestedAt: '2026-12-21T10:00:00Z' })));
  const { rerender } = render(
    <PreferencesProvider initialUser={{ id: 'u1' }}>
      <DeleteAccountCard key="first" />
    </PreferencesProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: 'Request account deletion' }));
  fireEvent.click(screen.getByRole('button', { name: 'Yes, request deletion' }));
  await screen.findByRole('status');
  // Closing Settings unmounts the card; opening it again mounts a new one.
  rerender(
    <PreferencesProvider initialUser={{ id: 'u1' }}>
      <DeleteAccountCard key="second" />
    </PreferencesProvider>
  );
  expect(screen.getByRole('status')).toHaveTextContent(/You asked for your account to be deleted/);
});

it('shows the admin their own request without a delete button', () => {
  const users = [{ id: 'me', email: 'admin@example.com', created_at: '2026-01-01', app_metadata: { deletion_requested_at: '2026-12-20T00:00:00Z' } }];
  render(<AdminView overview={buildAdminOverview({ users })} selfId="me" />);
  const row = screen.getByText('admin@example.com').closest('li');
  expect(within(row).getByText(/Asked to delete/)).toBeInTheDocument();
  expect(within(row).getByText('That is you: cancel it in Settings.')).toBeInTheDocument();
  expect(within(row).queryByRole('button', { name: 'Delete account' })).toBeNull();
});

it('fetches the Admin page again when the copy shown is from an earlier visit', () => {
  render(<AdminView overview={buildAdminOverview({ users: [], now: Date.now() - 60000 })} />);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('updates an open Admin page when a request changes, and on coming back to it', () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    render(<AdminView overview={buildAdminOverview({ users: [], now: Date.now() })} />);
    expect(refresh).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('uw:deletion-request'));
    expect(refresh).toHaveBeenCalledTimes(1);
    // Coming back right away does not fetch again; after 10 seconds it does.
    window.dispatchEvent(new Event('focus'));
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 11000);
    window.dispatchEvent(new Event('focus'));
    expect(refresh).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it('confirms a request to the member and the admin, and tells the member when it is done', async () => {
  const { noticeDeletionRequest, noticeAccountDeleted, deletionBellItems } = await import('@/lib/account/deletionNotices');
  const send = vi.fn(async () => ({ sent: 1 }));
  const theAdmin = { id: 'adm', email: 'admin@example.com' };
  const member = { id: 'm1', email: 'sam@example.com', user_metadata: { full_name: 'Sam' }, app_metadata: { deletion_requested_at: '2026-12-21T00:00:00Z' } };
  const admin = { auth: { admin: { listUsers: async () => ({ data: { users: [theAdmin, member] } }) } } };

  await noticeDeletionRequest({ admin, user: member, requested: true, send });
  expect(send.mock.calls.map(([n]) => [n.userId, n.title])).toEqual([
    ['m1', 'Account deletion requested'],
    ['adm', 'Account deletion request'],
  ]);
  expect(send.mock.calls[1][0].body).toBe('Sam asked to delete their account.');
  send.mockClear();
  await noticeDeletionRequest({ admin, user: member, requested: false, send });
  expect(send.mock.calls.map(([n]) => n.title)).toEqual(['Deletion request cancelled', 'Deletion request cancelled']);

  send.mockClear();
  await noticeAccountDeleted({ userId: 'm1', send });
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ userId: 'm1', title: 'Account deleted' }));

  expect((await deletionBellItems({ admin, user: member })).map((i) => i.title)).toEqual(['Account deletion requested']);
  expect((await deletionBellItems({ admin, user: theAdmin })).map((i) => i.title)).toEqual(['Sam asked to delete their account']);
});

it('sends the last message only once SnapTrade is done, right before deleting', async () => {
  const admin = fakeAdmin();
  const calls = [];
  admin.auth.admin.deleteUser.mockImplementation(async () => (calls.push('user'), { error: null }));
  const failing = snaptradeWith(vi.fn(async () => { throw Object.assign(new Error('x'), { status: 500 }); }));
  const beforeDelete = vi.fn(async () => calls.push('notice'));
  await expect(deleteAccount({ admin, userId: 'u1', snaptrade: failing, beforeDelete })).rejects.toThrow();
  expect(beforeDelete).not.toHaveBeenCalled();
  await deleteAccount({ admin, userId: 'u1', snaptrade: snaptradeWith(vi.fn(async () => ({}))), beforeDelete });
  expect(calls).toEqual(['notice', 'user']);
});
