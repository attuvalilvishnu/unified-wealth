import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import { brokerAccessOf, connectableOf } from '@/lib/admin/brokerAccess';
import { createBrokeragePortalUrl } from '@/lib/snaptrade/sync';
import { DELETE as withdrawDelete, GET as stateGet, POST as askPost } from '@/app/api/broker-access/route';
import { POST as answerPost } from '@/app/api/admin/members/[id]/broker-access/route';
import { POST as connectPost } from '@/app/api/snaptrade/connect/route';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { TopNav } from '@/components/layout/TopNav';
import { buildAdminOverview } from '@/lib/admin/members';

// The member's links, by status; a count of working ones stands for that many connected links.
const links = (count) => {
  const rows = typeof count === 'number' ? Array.from({ length: count }, () => 'connected') : count;
  return {
    from: () => {
      let shown = rows;
      const q = {
        select: () => q,
        eq: () => q,
        neq: (field, value) => {
          if (field === 'connection_status') shown = shown.filter((status) => status !== value);
          return q;
        },
        then: (ok) => ok({ count: shown.length, error: null }),
      };
      return q;
    },
  };
};
const adminClient = (member = { id: 'm1' }) => {
  const updateUserById = vi.fn().mockResolvedValue({ error: null });
  const getUserById = vi.fn().mockResolvedValue({ data: { user: member }, error: null });
  createAdminClient.mockReturnValue({ auth: { admin: { updateUserById, getUserById } } });
  return updateUserById;
};

const member = (requests) => ({ id: 'm1', email: 'm@example.com', app_metadata: requests ? { broker_requests: requests } : {} });
const signedIn = (user, count = 0) =>
  getAuthenticatedContext.mockResolvedValue({ configured: true, user, supabase: links(count) });
const json = (body) => new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(body) });
const saved = (update) => update.mock.calls.at(-1)[1].app_metadata.broker_requests;

describe('broker access rules', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('needs the admin’s OK, unless a link exists or it is the admin', () => {
    process.env.ADMIN_EMAIL = 'boss@example.com';
    expect(brokerAccessOf({ email: 'a@example.com' })).toBe('none');
    expect(brokerAccessOf(member({ td: 'requested' }))).toBe('requested');
    expect(brokerAccessOf(member({ td: 'declined' }))).toBe('declined');
    expect(brokerAccessOf(member({ td: 'declined', bmo: 'approved' }))).toBe('allowed');
    expect(brokerAccessOf({ email: 'a@example.com' }, { hasConnection: true })).toBe('allowed');
    expect(brokerAccessOf({ email: 'boss@example.com' })).toBe('allowed');
  });

  it('reads requests saved before brokerages were answered one by one', () => {
    expect(brokerAccessOf({ app_metadata: { broker_access: 'requested' } })).toBe('requested');
    expect(connectableOf({ app_metadata: { broker_access: 'approved' } })).toBeNull();
  });

  it('lets a member link only the brokerages approved', () => {
    expect(connectableOf(member({ td: 'approved', bmo: 'declined', ibkr: 'requested' }))).toEqual(['td']);
    // "Another brokerage" approved: any of them
    expect(connectableOf(member({ other: 'approved' }))).toBeNull();
  });

  it('shows each brokerage asked for on the admin page', () => {
    const overview = buildAdminOverview({
      users: [{ id: 'm1', email: 'm@example.com', app_metadata: { broker_requests: { td: 'requested', bmo: 'declined' } } }],
    });
    expect(overview.members[0].brokerRequests).toEqual({ td: 'requested', bmo: 'declined' });
  });
});

describe('broker access routes', () => {
  beforeEach(() => {
    resetRateLimiter();
    process.env.SNAPTRADE_CLIENT_ID = 'id';
    process.env.SNAPTRADE_CONSUMER_KEY = 'key';
    process.env.ADMIN_EMAIL = 'boss@example.com';
    createBrokeragePortalUrl.mockClear();
  });
  const connect = (body) =>
    connectPost(new Request('http://localhost/api/snaptrade/connect', { method: 'POST', body: JSON.stringify(body) }));

  it('refuses a connect link without the OK, and gives one with it', async () => {
    signedIn({ id: 'm1', email: 'm@example.com' });
    expect((await connect({})).status).toBe(403);

    signedIn({ id: 'm1', email: 'm@example.com' }, 1);
    expect((await connect({})).status).toBe(200);
  });

  it('does not count a disconnected link: the member asks again', async () => {
    signedIn({ id: 'm1', email: 'm@example.com' }, ['disconnected']);
    expect((await connect({})).status).toBe(403);
    signedIn({ id: 'm1', email: 'm@example.com' }, ['disconnected', 'needs_reauth']);
    expect((await connect({})).status).toBe(200);
  });

  it('opens the connect screen only for an approved brokerage, straight to it', async () => {
    signedIn(member({ questrade: 'approved', td: 'declined' }));
    expect((await connect({ brokerage: 'td' })).status).toBe(403);
    expect((await connect({})).status).toBe(403);
    expect((await connect({ brokerage: 'questrade' })).status).toBe(200);
    expect(createBrokeragePortalUrl).toHaveBeenCalledWith(expect.objectContaining({ broker: 'QUESTRADE' }));
  });

  it('asks for several brokerages at once, each once, and drops ones it does not know', async () => {
    const update = adminClient();
    signedIn(member());
    const res = await askPost(json({ brokerages: ['questrade', 'td', 'questrade', '<script>'] }));
    expect(saved(update)).toEqual({ questrade: 'requested', td: 'requested' });
    expect(await res.json()).toEqual({
      access: 'requested',
      requests: { questrade: 'requested', td: 'requested' },
      connectable: [],
    });

    // Asking again for one waiting changes nothing; a declined one is asked for again.
    update.mockClear();
    signedIn(member({ questrade: 'requested', td: 'declined' }));
    await askPost(json({ brokerages: ['questrade'] }));
    expect(update).not.toHaveBeenCalled();
    await askPost(json({ brokerages: ['td', 'bmo'] }));
    expect(saved(update)).toEqual({ questrade: 'requested', td: 'requested', bmo: 'requested' });
  });

  it('takes back one waiting request, or all of them, and nothing answered', async () => {
    const update = adminClient();
    signedIn(member({ questrade: 'requested', td: 'requested', bmo: 'approved' }));
    const withdraw = (body) =>
      withdrawDelete(new Request('http://localhost/x', { method: 'DELETE', body: JSON.stringify(body) }));
    await withdraw({ brokerages: ['td', 'bmo'] });
    expect(saved(update)).toEqual({ questrade: 'requested', bmo: 'approved' });

    await withdraw({});
    expect(saved(update)).toEqual({ bmo: 'approved' });
  });

  it('gives the member’s state, read fresh', async () => {
    signedIn(member({ td: 'approved' }));
    expect(await (await stateGet()).json()).toEqual({ access: 'allowed', requests: { td: 'approved' }, connectable: ['td'] });
  });

  it('lets only the admin answer, one brokerage or all waiting', async () => {
    const asked = { id: 'm1', app_metadata: { broker_requests: { questrade: 'requested', td: 'requested', bmo: 'declined' } } };
    const update = adminClient(asked);
    const params = { params: Promise.resolve({ id: 'm1' }) };

    getAuthenticatedContext.mockResolvedValue({ configured: true, user: { id: 'm2', email: 'm2@example.com' } });
    expect((await answerPost(json({ approve: true }), params)).status).toBe(404);
    expect(update).not.toHaveBeenCalled();

    getAuthenticatedContext.mockResolvedValue({ configured: true, user: { id: 'b', email: 'boss@example.com' } });
    const one = await answerPost(json({ approve: false, brokerages: ['td'] }), params);
    expect((await one.json()).answered).toEqual(['td']);
    expect(saved(update)).toEqual({ questrade: 'requested', td: 'declined', bmo: 'declined' });

    // Approve all: the waiting ones; a declined one only when named.
    const all = await answerPost(json({ approve: true }), params);
    expect((await all.json()).answered).toEqual(['questrade', 'td']);
    const again = await answerPost(json({ approve: true, brokerages: ['bmo'] }), params);
    expect((await again.json()).requests.bmo).toBe('approved');
  });
});

describe('menus for a member with no portfolio', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());
  const nav = (extra) =>
    render(
      <PreferencesProvider initialUser={{ id: 'u', displayName: 'Sam', ...extra }}>
        <TopNav />
      </PreferencesProvider>
    );
  const reply = (body) => ({ ok: true, json: async () => body });
  const menu = () => fireEvent.click(screen.getByRole('button', { name: /Sam/ }));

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

  it('asks for several brokerages from the profile menu, and takes some back', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      reply({ access: 'requested', requests: { wealthsimple: 'requested', questrade: 'requested' }, connectable: [] })
    );
    vi.stubGlobal('fetch', fetchMock);
    nav({ hasPortfolio: false, brokerAccess: 'none', brokerRequests: {}, connectable: [] });
    menu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ask for broker access' }));
    // Which brokerages first, in a window; Ask stays off until one is picked.
    const dialog = within(screen.getByRole('dialog', { name: 'Ask for broker access' }));
    expect(dialog.getByRole('button', { name: 'Ask' })).toBeDisabled();
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Wealthsimple' }));
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Questrade' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Ask for 2' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetchMock).toHaveBeenCalledWith('/api/broker-access', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brokerages: ['wealthsimple', 'questrade'] }),
    });
    menu();
    expect(screen.getByText(/Waiting for the admin: Wealthsimple and Questrade/)).toBeInTheDocument();

    // Two waiting: pick which to take back; both start ticked.
    fetchMock.mockResolvedValue(reply({ access: 'requested', requests: { wealthsimple: 'requested' }, connectable: [] }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Withdraw requests' }));
    const pick = within(screen.getByRole('dialog', { name: 'Withdraw requests' }));
    expect(pick.getByRole('button', { name: 'Withdraw all' })).toBeEnabled();
    fireEvent.click(pick.getByRole('checkbox', { name: 'Wealthsimple' }));
    fireEvent.click(pick.getByRole('button', { name: 'Withdraw 1' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetchMock).toHaveBeenLastCalledWith('/api/broker-access', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brokerages: ['questrade'] }),
    });
  });

  it('takes back a single waiting request straight away', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply({ access: 'none', requests: {}, connectable: [] }));
    vi.stubGlobal('fetch', fetchMock);
    nav({ hasPortfolio: false, brokerAccess: 'requested', brokerRequests: { td: 'requested' }, connectable: [] });
    menu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Withdraw request' }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith('/api/broker-access', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brokerages: ['td'] }),
      })
    );
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Ask for broker access' })).toBeEnabled());
  });

  it('asks which approved brokerage to connect when there are several', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply({ error: 'stop' }));
    vi.stubGlobal('fetch', fetchMock);
    nav({ hasPortfolio: false, brokerAccess: 'allowed', brokerRequests: { td: 'approved', bmo: 'approved' }, connectable: ['td', 'bmo'] });
    menu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Connect a brokerage' }));
    const pick = within(screen.getByRole('dialog', { name: 'Connect a brokerage' }));
    fireEvent.click(pick.getByRole('radio', { name: 'BMO InvestorLine' }));
    fireEvent.click(pick.getByRole('button', { name: 'Connect' }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith('/api/snaptrade/connect', expect.objectContaining({ body: JSON.stringify({ brokerage: 'bmo' }) }))
    );
  });
});

describe('the requests on the Admin page', () => {
  afterEach(() => vi.unstubAllGlobals());
  const show = async (requests) => {
    const { AdminView } = await import('@/components/admin/AdminView');
    const users = [
      { id: 'm1', email: 'one@example.com', created_at: '2026-01-01', app_metadata: { broker_requests: requests, broker_access_at: '2026-12-20T00:00:00Z' } },
    ];
    render(<AdminView overview={buildAdminOverview({ users })} />);
    return within(screen.getByText('one@example.com').closest('li'));
  };

  it('answers each waiting brokerage on its own, or all of them', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ requests: { questrade: 'requested', td: 'declined' }, answered: ['td'] }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const row = await show({ questrade: 'requested', td: 'requested' });
    expect(row.getByRole('button', { name: 'Approve all' })).toBeInTheDocument();
    expect(row.getByRole('button', { name: 'Decline all' })).toBeInTheDocument();
    fireEvent.click(row.getByRole('button', { name: 'Decline TD Direct Investing' }));
    await waitFor(() => expect(row.queryByText('TD Direct Investing')).toBeNull());
    expect(fetchMock).toHaveBeenCalledWith('/api/admin/members/m1/broker-access', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approve: false, brokerages: ['td'] }),
    });
    // One left waiting: no "all" buttons
    expect(row.queryByRole('button', { name: 'Approve all' })).toBeNull();
    expect(row.queryByRole('button', { name: 'Decline TD Direct Investing' })).toBeNull();
  });

  it('drops declined ones from the list, and shows them again when asked for again', async () => {
    const row = await show({ td: 'declined', bmo: 'approved' });
    expect(row.getByText('Approved: BMO InvestorLine')).toBeInTheDocument();
    expect(row.queryByText(/TD Direct Investing/)).toBeNull();
    // Nothing waiting: not counted as asking
    expect(screen.queryByText(/asks to link a brokerage/)).toBeNull();
  });

  it('shows nothing for a member whose requests were all declined', async () => {
    const row = await show({ td: 'declined' });
    expect(row.queryByText(/Broker/)).toBeNull();
  });
});
