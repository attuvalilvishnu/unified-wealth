import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { AssistantDrawer } from '@/components/assistant/AssistantDrawer';
import { listCraImports } from '@/lib/portfolio/contributions';
import { SettingsView } from '@/components/settings/SettingsView';

const push = vi.hoisted(() => vi.fn());
const pushClient = vi.hoisted(() => ({
  isPushSupported: vi.fn(() => false),
  getExistingPushSubscription: vi.fn(async () => null),
  resaveExistingPush: vi.fn(async () => false),
  subscribeToPush: vi.fn(),
  ensurePush: vi.fn(),
  unsubscribeFromPush: vi.fn(),
}));
vi.mock('@/lib/push/client', () => pushClient);
vi.mock('next/navigation', () => ({
  usePathname: () => '/settings',
  useRouter: () => ({ push, refresh() {} }),
}));

describe('Closing Settings', () => {
  const close = () => {
    render(
      <PreferencesProvider>
        <SettingsView />
      </PreferencesProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close settings' }));
    return push.mock.calls.at(-1)[0];
  };

  it('goes back to the page it was opened from, or else to the dashboard', () => {
    sessionStorage.clear();
    expect(close()).toBe('/dashboard');
    cleanup();
    sessionStorage.setItem('uw_previous_page', '/accounts?tab=accounts');
    expect(close()).toBe('/accounts?tab=accounts');
    cleanup();
    sessionStorage.setItem('uw_previous_page', '/settings');
    expect(close()).toBe('/dashboard');
  });
});

describe('Import history', () => {
  const entry = (accountType, taxYear, createdAt, extra) => ({
    accountType, taxYear, createdAt, source: 'cra_pdf', description: `CRA ${taxYear} NOA`, ...extra,
  });

  it('lists CRA documents with statements, one row per upload, newest first', () => {
    const craImports = listCraImports([
      entry('RRSP', 2025, '2026-12-10T10:00:00Z'),
      entry('FHSA', 2025, '2026-12-10T10:00:00Z'),
      entry('TFSA', 2024, '2026-11-01T10:00:00Z', { source: 'cra_text', description: 'CRA TFSA Summary' }),
      entry('RRSP', 2023, '2026-12-12T10:00:00Z', { source: 'manual', description: 'Manual RRSP 2023' }),
      entry('RRSP', 2022, '2026-12-13T10:00:00Z', { source: 'csv', description: 'Broker file' }),
    ]);
    render(
      <PreferencesProvider initialCurrency="CAD">
        <SettingsView
          craImports={craImports}
          csvHistory={[
            {
              id: 'c', filename: 'nov.pdf', brokerage: 'Questrade', importType: 'transactions',
              importStatus: 'completed', importedRows: 3, rejectedRows: 0, createdAt: '2026-11-20T10:00:00Z',
            },
          ]}
        />
      </PreferencesProvider>
    );
    const titles = screen
      .getAllByText(/^(CRA Notice of Assessment|CRA TFSA summary \(pasted text\)|nov\.pdf)$/)
      .map((el) => el.textContent);
    expect(titles).toEqual(['CRA Notice of Assessment', 'nov.pdf', 'CRA TFSA summary (pasted text)']);
    expect(screen.getByText(/FHSA 2025 · RRSP 2025/)).toBeInTheDocument();
    expect(screen.getByText('2 totals saved')).toBeInTheDocument();
    expect(craImports).toHaveLength(2);
  });
});

describe('Import history, a few at a time', () => {
  it('shows the 3 latest, and the rest on Show more', () => {
    const csvHistory = Array.from({ length: 5 }, (_, i) => ({
      id: `c${i}`, filename: `file-${i}.pdf`, brokerage: 'Questrade', importType: 'transactions',
      importStatus: 'completed', importedRows: 1, rejectedRows: 0,
      createdAt: `2026-11-2${i}T10:00:00Z`,
    }));
    render(
      <PreferencesProvider initialCurrency="CAD">
        <SettingsView csvHistory={csvHistory} />
      </PreferencesProvider>
    );
    const shown = () => screen.getAllByText(/^file-\d\.pdf$/).map((el) => el.textContent);
    expect(shown()).toEqual(['file-4.pdf', 'file-3.pdf', 'file-2.pdf']);
    // On a tab not open here, so found by its words
    fireEvent.click(screen.getByText('Show more (2 left)'));
    expect(shown()).toHaveLength(5);
    expect(screen.queryByText(/Show more/)).toBeNull();
  });
});

describe('AI button on screen', () => {
  const fab = () => screen.queryByRole('button', { name: 'Open AI Portfolio Assistant' });
  const off = () =>
    within(screen.getByRole('group', { name: 'AI button on screen' })).getByRole('button', { name: 'Off' });
  const open = (user) =>
    render(
      <PreferencesProvider initialUser={{ id: 'u', displayName: 'Sam', ...user }}>
        <SettingsView />
        <AssistantDrawer />
      </PreferencesProvider>
    );
  afterEach(() => vi.unstubAllGlobals());

  it('is off unless turned on', () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({})));
    open();
    expect(fab()).toBeNull();
  });

  it('shows once turned on, and stays when turning it off is not saved', async () => {
    const save = vi.fn().mockResolvedValue(Response.json({ error: 'Nope' }, { status: 500 }));
    vi.stubGlobal('fetch', save);
    open({ showAiButton: true });
    expect(fab()).toBeInTheDocument();
    fireEvent.click(off());
    expect(await screen.findByRole('alert')).toHaveTextContent('Nope');
    expect(fab()).toBeInTheDocument();

    save.mockResolvedValue(Response.json({ showAiButton: false }));
    fireEvent.click(off());
    await waitFor(() => expect(fab()).toBeNull());
    expect(JSON.parse(save.mock.calls.at(-1)[1].body)).toEqual({ showAiButton: false });
  });

  it('still opens from the top bar when it is off', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({})));
    open({ showAiButton: false });
    expect(fab()).toBeNull();
    act(() => window.dispatchEvent(new CustomEvent('uw:open-ai-assistant')));
    expect(await screen.findByRole('dialog', { name: 'UnifiedWealth AI Assistant' })).toBeInTheDocument();
  });
});

describe('Market notifications in Settings', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    pushClient.isPushSupported.mockReturnValue(false);
  });

  it('turns on notifications on this device first, and stays off when they are blocked', async () => {
    pushClient.isPushSupported.mockReturnValue(true);
    const save = vi.fn().mockResolvedValue(Response.json({ marketAlerts: true }));
    vi.stubGlobal('fetch', save);
    render(
      <PreferencesProvider initialUser={{ id: 'u', displayName: 'Sam' }}>
        <SettingsView />
      </PreferencesProvider>
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Notifications' }));
    const on = within(
      screen.getByRole('group', { name: 'Market open and close' })
    ).getByRole('button', { name: 'On' });

    pushClient.ensurePush.mockResolvedValue({ here: false, anywhere: false, reason: 'Blocked.' });
    fireEvent.click(on);
    expect(await screen.findByText('Blocked.')).toBeInTheDocument();
    expect(on).toHaveAttribute('aria-pressed', 'false');

    pushClient.ensurePush.mockResolvedValue({ here: false, anywhere: true });
    await waitFor(() => expect(on).toBeEnabled());
    fireEvent.click(on);
    await waitFor(() => expect(on).toHaveAttribute('aria-pressed', 'true'));
    expect(JSON.parse(save.mock.calls.at(-1)[1].body)).toEqual({ marketAlerts: true });
  });
});

describe('Notification choices in Settings', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists every notification, also while they are off on this device', async () => {
    const save = vi.fn().mockResolvedValue(Response.json({ pushOff: ['dividends', 'deposits'] }));
    vi.stubGlobal('fetch', save);
    render(
      <PreferencesProvider initialUser={{ id: 'u', displayName: 'Sam', pushOff: ['dividends'] }}>
        <SettingsView />
      </PreferencesProvider>
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Notifications' }));
    const button = (group, name) =>
      within(screen.getByRole('group', { name: group })).getByRole('button', { name });
    expect(screen.getByText(/off on this device/)).toBeInTheDocument();
    expect(button('Messages', 'On')).toHaveAttribute('aria-pressed', 'true');
    expect(button(/^Low cash/, 'On')).toHaveAttribute('aria-pressed', 'true');
    expect(button('Dividends', 'Off')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('Deposits', 'Off'));
    await waitFor(() => expect(button('Deposits', 'Off')).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.getByText('Saved.')).toBeInTheDocument();
    expect(JSON.parse(save.mock.calls[0][1].body)).toEqual({ pushAlert: { kind: 'deposits', on: false } });
  });
});

describe('Schedule in Settings', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('follows the admin’s time by default, or a custom time the member picks', async () => {
    const save = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ lowCashTime: 525 }))
      .mockResolvedValueOnce(Response.json({ lowCashTime: 420 }))
      .mockResolvedValueOnce(Response.json({ lowCashTime: null }));
    vi.stubGlobal('fetch', save);
    render(
      <PreferencesProvider initialUser={{ id: 'u', displayName: 'Sam', defaultLowCashTime: 525 }}>
        <SettingsView />
      </PreferencesProvider>
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Notifications' }));
    const choice = (name) =>
      within(screen.getByRole('group', { name: 'Time of the low-cash warning' })).getByRole(
        'button',
        { name }
      );
    const ownTime = () => screen.queryByRole('combobox', { name: 'Your time for the low-cash warning' });
    expect(choice('Default')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('8:45 a.m.')).toBeInTheDocument();
    expect(ownTime()).toBeNull();
    expect(screen.getByText('Deposits, dividends, stocks bought and sold, portfolio milestones')).toBeInTheDocument();
    expect(screen.getByText('Every 30 min')).toBeInTheDocument();
    // Turned off, so not listed.
    expect(screen.queryByText('9:30 a.m. · 4 p.m.')).toBeNull();
    expect(screen.queryByText('Every 15 min')).toBeNull();

    // Custom starts from the default time, then any time can be picked.
    fireEvent.click(choice('Custom'));
    await waitFor(() => expect(ownTime()).toHaveValue('525'));
    expect(JSON.parse(save.mock.calls[0][1].body)).toEqual({ lowCashTime: 525 });
    fireEvent.change(ownTime(), { target: { value: '420' } });
    await waitFor(() => expect(ownTime()).toHaveValue('420'));
    expect(JSON.parse(save.mock.calls[1][1].body)).toEqual({ lowCashTime: 420 });
    expect(screen.getByText(/your own time\. Default is 8:45 a\.m\./)).toBeInTheDocument();

    fireEvent.click(choice('Default'));
    await waitFor(() => expect(ownTime()).toBeNull());
    expect(JSON.parse(save.mock.calls[2][1].body)).toEqual({ lowCashTime: null });
    expect(screen.getByText('Saved. You now follow the default (8:45 a.m.).')).toBeInTheDocument();
  });

  it('lists only the notifications that are on', () => {
    render(
      <PreferencesProvider
        initialUser={{
          id: 'u',
          displayName: 'Sam',
          marketAlerts: true,
          pushOff: ['low_cash', 'deposits', 'trades'],
        }}
      >
        <SettingsView />
      </PreferencesProvider>
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Notifications' }));
    expect(screen.queryByRole('group', { name: 'Time of the low-cash warning' })).toBeNull();
    expect(screen.getByText('9:30 a.m. · 4 p.m.')).toBeInTheDocument();
    expect(screen.getByText('Every 30 min').closest('li')).toHaveTextContent(/^Dividends/);
  });

  it('leaves the schedule out when every timed notification is off', () => {
    render(
      <PreferencesProvider
        initialUser={{ id: 'u', displayName: 'Sam', pushOff: ['low_cash', 'deposits', 'dividends', 'trades', 'milestones'] }}
      >
        <SettingsView />
      </PreferencesProvider>
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Notifications' }));
    expect(screen.queryByText('Schedule')).toBeNull();
  });
});

describe('Price alerts in Settings', () => {
  it('says how many are set and leads to the Watchlist', () => {
    const alert = { id: 'a', symbol: 'XEQT.TO', currency: 'CAD', when: 'below', price: 37.5 };
    render(
      <PreferencesProvider initialUser={{ id: 'u', displayName: 'Sam', priceAlerts: [alert] }}>
        <SettingsView />
      </PreferencesProvider>
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Notifications' }));
    expect(screen.getByText('1 set')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Watchlist' })).toHaveAttribute('href', '/watchlist');
  });
});

describe('Sharing dollar totals in Settings', () => {
  const open = (user) => {
    const onSave = vi.fn().mockResolvedValue();
    render(
      <PreferencesProvider initialCurrency="CAD" initialUser={{ id: 'u', displayName: 'Sam', ...user }}>
        <SettingsView onSavePreferences={onSave} />
      </PreferencesProvider>
    );
    return onSave;
  };
  const button = (name) => screen.getByRole('button', { name });
  const save = async (onSave) => {
    fireEvent.click(button('Save preferences'));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    return onSave.mock.calls.at(-1)[0];
  };

  it('is hidden by default and saved only when chosen', async () => {
    const onSave = open({});
    expect(button('Hidden')).toHaveAttribute('aria-pressed', 'true');
    // Nothing to save yet.
    expect(button('Save preferences')).toBeDisabled();
    fireEvent.click(button('Show totals'));
    expect(screen.getByText(/every member can see your total portfolio value/)).toBeInTheDocument();
    onSave.mockRejectedValueOnce(new Error('No connection.'));
    fireEvent.click(button('Save preferences'));
    expect(await screen.findByRole('alert')).toHaveTextContent('No connection.');
    expect(screen.getByText('Not saved')).toBeInTheDocument();
    await waitFor(() => expect(button('Save preferences')).toBeEnabled());
    onSave.mockClear();
    expect(await save(onSave)).toMatchObject({ sharePortfolioValue: true });
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(button('Save preferences')).toBeDisabled();
  });

  it('can put back what is saved', () => {
    const onSave = open({ sharePortfolioValue: true });
    expect(screen.queryByRole('button', { name: 'Reset changes' })).toBeNull();
    fireEvent.click(button('Private'));
    fireEvent.click(button(/^USD/));
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Max' } });
    fireEvent.click(button('Reset changes'));
    expect(screen.getByLabelText('Display name')).toHaveValue('Sam');
    expect(button('Show totals')).toHaveAttribute('aria-pressed', 'true');
    expect(button('Save preferences')).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('turns off when the allocation is made private', async () => {
    const onSave = open({ sharePortfolioValue: true });
    expect(button('Show totals')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('Private'));
    expect(button('Show totals')).toBeDisabled();
    fireEvent.click(button('Share % only'));
    expect(button('Hidden')).toHaveAttribute('aria-pressed', 'true');
    expect(await save(onSave)).toMatchObject({ sharePortfolioPct: true, sharePortfolioValue: false });
  });
});

describe('Settings tabs', () => {
  it('shows one group at a time, and opens a part linked to directly on its tab', () => {
    const { unmount } = render(
      <PreferencesProvider initialUser={{ id: 'u', displayName: 'Sam' }}>
        <SettingsView />
      </PreferencesProvider>
    );
    expect(screen.getByRole('tab', { name: 'Profile' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('heading', { name: 'Profile & display preferences' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Password & security' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Security' }));
    expect(screen.getByRole('heading', { name: 'Password & security' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Delete account' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Profile & display preferences' })).toBeNull();
    // Saving still works from another tab: the form stays on the page.
    expect(document.getElementById('preferences')).not.toBeNull();
    unmount();

    render(
      <PreferencesProvider initialUser={{ id: 'u', displayName: 'Sam' }}>
        <SettingsView section="wealthsimple-plan" />
      </PreferencesProvider>
    );
    expect(screen.getByRole('tab', { name: 'Profile' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('heading', { name: 'Wealthsimple plan' })).toBeInTheDocument();
  });
});

describe('Spouse privacy, under Security', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows by default, and saves Hide the moment it is tapped', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ shareFinancesWithSpouse: false }) }));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <PreferencesProvider>
        <SettingsView user={{ id: 'u1', email: 'a@example.com' }} />
      </PreferencesProvider>
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Security' }));
    const group = within(screen.getByRole('group', { name: 'Show my personal financial info to my spouse' }));
    expect(group.getByRole('button', { name: 'Show' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(group.getByRole('button', { name: 'Hide' }));
    await waitFor(() => expect(group.getByRole('button', { name: 'Hide' })).toHaveAttribute('aria-pressed', 'true'));
    const call = fetchMock.mock.calls.find(([url, init]) => url === '/api/profile' && init?.method === 'PATCH');
    expect(JSON.parse(call[1].body)).toEqual({ shareFinancesWithSpouse: false });
    expect(screen.getByText(/won’t show your income or refund/)).toBeInTheDocument();
  });
});

describe('Mutual funds in stock lists', () => {
  it('starts hidden and is saved right away when shown', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ showMutualFunds: true }))
    );
    render(
      <PreferencesProvider initialUser={{ id: 'u', displayName: 'Sam' }}>
        <SettingsView />
      </PreferencesProvider>
    );
    const group = screen.getByRole('group', { name: 'Mutual funds in stock lists', hidden: true });
    expect(within(group).getByText('Hide')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(group).getByText('Show'));
    await waitFor(() => expect(within(group).getByText('Show')).toHaveAttribute('aria-pressed', 'true'));
    const [, init] = fetchMock.mock.calls.find(([url, o]) => url === '/api/profile' && o?.method === 'PATCH');
    expect(JSON.parse(init.body)).toEqual({ showMutualFunds: true });
    fetchMock.mockRestore();
  });
});
