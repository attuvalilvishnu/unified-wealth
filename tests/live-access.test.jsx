import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { resetRateLimiter } from '@/lib/validation/rateLimit';

vi.mock('@/lib/supabase/server', () => ({ getAuthenticatedContext: vi.fn(), createClient: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/admin',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/push/sendPush', () => ({ sendPushToUser: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/market/instrumentMarketData', () => ({
  fetchLiveQuotesBatch: vi.fn().mockResolvedValue({}),
  LIVE_QUOTE_MAX_AGE_MS: 8000,
  QUOTE_MAX_AGE_MS: 120000,
}));

import { getAuthenticatedContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { fetchLiveQuotesBatch } from '@/lib/market/instrumentMarketData';
import { hasLivePrices, liveStatusOf } from '@/lib/admin/liveAccess';
import { DELETE as takeBack, POST as ask } from '@/app/api/live-prices/route';
import { POST as answer } from '@/app/api/admin/members/[id]/live-prices/route';
import { GET as quotes } from '@/app/api/instruments/quotes/route';
import { LivePricesSection } from '@/components/settings/LivePricesSection';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { buildAdminOverview } from '@/lib/admin/members';
import { AdminView } from '@/components/admin/AdminView';
import { within } from '@testing-library/react';

// Made-up people
const ADMIN = { id: 'a1', email: 'boss@example.com', app_metadata: {} };
const member = (status) => ({ id: 'm1', email: 'm@example.com', app_metadata: status ? { live_prices: status } : {} });
const signedIn = (user) => getAuthenticatedContext.mockResolvedValue({ configured: true, user, supabase: {} });
const adminClient = (who = member()) => {
  const updateUserById = vi.fn().mockResolvedValue({ error: null });
  const getUserById = vi.fn().mockResolvedValue({ data: { user: who }, error: null });
  const listUsers = vi.fn().mockResolvedValue({ data: { users: [ADMIN, who] }, error: null });
  createAdminClient.mockReturnValue({ auth: { admin: { updateUserById, getUserById, listUsers } } });
  return updateUserById;
};
const savedStatus = (update) => update.mock.calls.at(-1)[1].app_metadata.live_prices;
const answerFor = (approve) =>
  answer(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ approve }) }), {
    params: Promise.resolve({ id: 'm1' }),
  });

const env = { ...process.env };
beforeEach(() => {
  process.env.ADMIN_EMAIL = 'boss@example.com';
  resetRateLimiter();
});
afterEach(() => {
  process.env = { ...env };
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('live prices rules', () => {
  it('are on for the admin and the members the admin approved', () => {
    expect(liveStatusOf(ADMIN)).toBe('admin');
    expect(hasLivePrices(ADMIN)).toBe(true);
    expect(hasLivePrices(member('approved'))).toBe(true);
    expect(hasLivePrices(member('requested'))).toBe(false);
    expect(hasLivePrices(member('declined'))).toBe(false);
    expect(liveStatusOf(member('something else'))).toBe('none');
    expect(hasLivePrices(null)).toBe(false);
  });

  it('give fresh prices from the server only to those with live prices', async () => {
    const request = new Request('http://localhost/api/instruments/quotes?symbols=VFV.TO');
    signedIn(member());
    await quotes(request);
    expect(fetchLiveQuotesBatch).toHaveBeenLastCalledWith(['VFV.TO'], { maxAgeMs: 120000 });
    signedIn(member('approved'));
    await quotes(request);
    expect(fetchLiveQuotesBatch).toHaveBeenLastCalledWith(['VFV.TO'], { maxAgeMs: 8000 });
    signedIn(ADMIN);
    await quotes(request);
    expect(fetchLiveQuotesBatch).toHaveBeenLastCalledWith(['VFV.TO'], { maxAgeMs: 8000 });
  });
});

describe('asking for live prices', () => {
  it('saves the request, and lets it be taken back while it waits', async () => {
    const update = adminClient();
    signedIn(member());
    expect(await (await ask()).json()).toEqual({ status: 'requested' });
    expect(savedStatus(update)).toBe('requested');

    signedIn(member('requested'));
    expect(await (await takeBack()).json()).toEqual({ status: 'none' });
    expect(savedStatus(update)).toBeNull();
  });

  it('asks nothing when they are on already', async () => {
    const update = adminClient();
    signedIn(member('approved'));
    expect(await (await ask()).json()).toEqual({ status: 'approved' });
    signedIn(ADMIN);
    expect(await (await ask()).json()).toEqual({ status: 'admin' });
    expect(update).not.toHaveBeenCalled();
  });
});

describe('the admin’s answer', () => {
  it('approves, declines a waiting request, and turns approved ones off', async () => {
    signedIn(ADMIN);
    let update = adminClient(member('requested'));
    expect(await (await answerFor(true)).json()).toEqual({ status: 'approved' });
    expect(savedStatus(update)).toBe('approved');

    update = adminClient(member('requested'));
    expect(await (await answerFor(false)).json()).toEqual({ status: 'declined' });
    expect(savedStatus(update)).toBe('declined');

    update = adminClient(member('approved'));
    expect(await (await answerFor(false)).json()).toEqual({ status: 'none' });
    expect(savedStatus(update)).toBeNull();
  });

  it('is for the admin alone', async () => {
    signedIn(member('approved'));
    expect((await answerFor(true)).status).toBe(404);
  });

  it('shows the count of members with live prices, and those waiting, on the Admin page', () => {
    const overview = buildAdminOverview({
      users: [ADMIN, member('approved'), { ...member('requested'), id: 'm2' }, { ...member(), id: 'm3' }],
    });
    expect(overview.totals).toMatchObject({ livePrices: 1, liveWaiting: 1 });
  });
});

describe('the Settings card', () => {
  const show = (user) =>
    render(
      <PreferencesProvider initialUser={user}>
        <LivePricesSection />
      </PreferencesProvider>
    );

  it('asks for live prices, then says it waits', async () => {
    const fetchMock = vi.fn(async () => Response.json({ status: 'requested' }));
    vi.stubGlobal('fetch', fetchMock);
    show({ id: 'm1', liveStatus: 'none', livePrices: false });
    fireEvent.click(await screen.findByRole('button', { name: 'Ask for live prices' }));
    expect(await screen.findByText(/The admin has your request/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Take back the request' })).toBeInTheDocument();
  });

  it('says they are on once approved, with no button', async () => {
    show({ id: 'm1', liveStatus: 'approved', livePrices: true });
    expect(await screen.findByText(/updates every 10 seconds/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows the admin’s answer to a waiting request without a reload', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'approved' })));
    show({ id: 'm1', liveStatus: 'requested', livePrices: false });
    expect(await screen.findByText(/updates every 10 seconds/)).toBeInTheDocument();
    expect(screen.getByText('Reload the dashboard to see the change.')).toBeInTheDocument();
  });
});

describe('the Admin page', () => {
  const row = (status) => {
    render(
      <AdminView
        overview={buildAdminOverview({
          users: [{ id: 'm1', email: 'one@example.com', created_at: '2026-01-01', app_metadata: { live_prices: status, live_prices_at: '2026-12-20T00:00:00Z' } }],
        })}
      />
    );
    return within(screen.getByText('one@example.com').closest('li'));
  };

  it('approves a waiting request', async () => {
    const fetchMock = vi.fn(async () => Response.json({ status: 'approved' }));
    vi.stubGlobal('fetch', fetchMock);
    const member = row('requested');
    expect(screen.getByRole('button', { name: /Asks for live prices/ })).toBeInTheDocument();
    fireEvent.click(member.getByRole('button', { name: 'Approve live prices for one@example.com' }));
    await waitFor(() => expect(member.getByRole('button', { name: 'Turn off live prices for one@example.com' })).toBeInTheDocument());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ approve: true });
    expect(fetchMock.mock.calls[0][0]).toBe('/api/admin/members/m1/live-prices');
  });

  it('shows nothing for a member who never asked', () => {
    const member = row(undefined);
    expect(member.queryByText('Live prices')).toBeNull();
  });
});
