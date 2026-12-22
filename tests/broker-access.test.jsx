import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { resetRateLimiter } from '@/lib/validation/rateLimit';

vi.mock('@/lib/supabase/server', () => ({ getAuthenticatedContext: vi.fn(), createClient: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));
vi.mock('@/lib/snaptrade/sync', () => ({
  createBrokeragePortalUrl: vi.fn().mockResolvedValue('https://app.snaptrade.com/portal'),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { getAuthenticatedContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { brokerAccessOf } from '@/lib/admin/brokerAccess';
import { DELETE as withdrawDelete, POST as askPost } from '@/app/api/broker-access/route';
import { POST as answerPost } from '@/app/api/admin/members/[id]/broker-access/route';
import { POST as connectPost } from '@/app/api/snaptrade/connect/route';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { TopNav } from '@/components/layout/TopNav';
import { buildAdminOverview } from '@/lib/admin/members';

const links = (count) => ({
  from: () => {
    const q = { select: () => q, eq: () => q, then: (ok) => ok({ count, error: null }) };
    return q;
  },
});
const adminClient = () => {
  const updateUserById = vi.fn().mockResolvedValue({ error: null });
  const getUserById = vi.fn().mockResolvedValue({ data: { user: { id: 'm1' } }, error: null });
  createAdminClient.mockReturnValue({ auth: { admin: { updateUserById, getUserById } } });
  return updateUserById;
};

describe('broker access rules', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('needs the admin’s OK, unless a link exists or it is the admin', () => {
    process.env.ADMIN_EMAIL = 'boss@example.com';
    expect(brokerAccessOf({ email: 'a@example.com' })).toBe('none');
    expect(brokerAccessOf({ app_metadata: { broker_access: 'requested' } })).toBe('requested');
    expect(brokerAccessOf({ app_metadata: { broker_access: 'declined' } })).toBe('declined');
    expect(brokerAccessOf({ app_metadata: { broker_access: 'approved' } })).toBe('allowed');
    expect(brokerAccessOf({ email: 'a@example.com' }, { hasConnection: true })).toBe('allowed');
    expect(brokerAccessOf({ email: 'boss@example.com' })).toBe('allowed');
  });

  it('shows the request on the admin page', () => {
    const overview = buildAdminOverview({
      users: [{ id: 'm1', email: 'm@example.com', app_metadata: { broker_access: 'requested', broker_access_at: '2026-12-01T00:00:00Z' } }],
    });
    expect(overview.members[0].brokerAccess).toBe('requested');
  });
});

describe('broker access routes', () => {
  beforeEach(() => {
    resetRateLimiter();
    process.env.SNAPTRADE_CLIENT_ID = 'id';
    process.env.SNAPTRADE_CONSUMER_KEY = 'key';
    process.env.ADMIN_EMAIL = 'boss@example.com';
  });

  it('refuses a connect link without the OK, and gives one with it', async () => {
    const req = () => new Request('http://localhost/api/snaptrade/connect', { method: 'POST', body: '{}' });
    getAuthenticatedContext.mockResolvedValue({ configured: true, user: { id: 'm1', email: 'm@example.com' }, supabase: links(0) });
    expect((await connectPost(req())).status).toBe(403);

    getAuthenticatedContext.mockResolvedValue({ configured: true, user: { id: 'm1', email: 'm@example.com' }, supabase: links(1) });
    expect((await connectPost(req())).status).toBe(200);
  });

  it('records a member’s request once', async () => {
    const update = adminClient();
    getAuthenticatedContext.mockResolvedValue({ configured: true, user: { id: 'm1', email: 'm@example.com' }, supabase: links(0) });
    const res = await askPost();
    expect(await res.json()).toEqual({ access: 'requested' });
    expect(update).toHaveBeenCalledWith('m1', { app_metadata: expect.objectContaining({ broker_access: 'requested' }) });

    update.mockClear();
    getAuthenticatedContext.mockResolvedValue({
      configured: true,
      user: { id: 'm1', email: 'm@example.com', app_metadata: { broker_access: 'requested' } },
      supabase: links(0),
    });
    await askPost();
    expect(update).not.toHaveBeenCalled();
  });

  it('takes back a waiting request, and nothing else', async () => {
    const update = adminClient();
    getAuthenticatedContext.mockResolvedValue({
      configured: true,
      user: { id: 'm1', email: 'm@example.com', app_metadata: { broker_access: 'requested' } },
      supabase: links(0),
    });
    expect(await (await withdrawDelete()).json()).toEqual({ access: 'none' });
    expect(update).toHaveBeenCalledWith('m1', { app_metadata: { broker_access: null, broker_access_at: null } });

    update.mockClear();
    getAuthenticatedContext.mockResolvedValue({
      configured: true,
      user: { id: 'm1', email: 'm@example.com', app_metadata: { broker_access: 'approved' } },
      supabase: links(0),
    });
    expect(await (await withdrawDelete()).json()).toEqual({ access: 'allowed' });
    expect(update).not.toHaveBeenCalled();
  });

  it('lets only the admin answer', async () => {
    const update = adminClient();
    const req = (approve) =>
      new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ approve }) });
    const params = { params: Promise.resolve({ id: 'm1' }) };

    getAuthenticatedContext.mockResolvedValue({ configured: true, user: { id: 'm2', email: 'm2@example.com' } });
    expect((await answerPost(req(true), params)).status).toBe(404);
    expect(update).not.toHaveBeenCalled();

    getAuthenticatedContext.mockResolvedValue({ configured: true, user: { id: 'b', email: 'boss@example.com' } });
    const ok = await answerPost(req(true), params);
    expect(await ok.json()).toEqual({ access: 'approved' });
    expect(update).toHaveBeenCalledWith('m1', { app_metadata: expect.objectContaining({ broker_access: 'approved' }) });
  });
});

describe('menus for a member with no portfolio', () => {
  beforeEach(() => window.localStorage.clear());
  const nav = (extra) =>
    render(
      <PreferencesProvider initialUser={{ id: 'u', displayName: 'Sam', ...extra }}>
        <TopNav />
      </PreferencesProvider>
    );

  it('shows only the general pages', () => {
    nav({ hasPortfolio: false, brokerAccess: 'none' });
    const bar = screen.getByRole('navigation', { name: 'Primary' });
    for (const name of ['Dashboard', 'Analyse', 'Watchlist', 'Tax', 'Community']) {
      expect(bar).toHaveTextContent(name);
    }
    for (const name of ['Portfolio', 'Positions', 'Dividends', 'Accounts', 'Transactions']) {
      expect(screen.queryByRole('link', { name })).not.toBeInTheDocument();
    }
  });

  it('shows every page once there is a portfolio', () => {
    nav({ hasPortfolio: true, brokerAccess: 'allowed' });
    expect(screen.getAllByRole('link', { name: /Portfolio/ }).length).toBeGreaterThan(0);
  });

  it('asks for broker access from the profile menu', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ access: 'requested' }) });
    vi.stubGlobal('fetch', fetchMock);
    nav({ hasPortfolio: false, brokerAccess: 'none' });
    fireEvent.click(screen.getByRole('button', { name: /Sam/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ask for broker access' }));
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Broker access asked for' })).toBeDisabled());
    expect(fetchMock).toHaveBeenCalledWith('/api/broker-access', { method: 'POST' });

    // And takes it back
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ access: 'none' }) });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Withdraw request' }));
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Ask for broker access' })).toBeEnabled());
    expect(fetchMock).toHaveBeenCalledWith('/api/broker-access', { method: 'DELETE' });
    vi.unstubAllGlobals();
  });
});
