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

  it('shows by default, and stays when turning it off is not saved', async () => {
    const save = vi.fn().mockResolvedValue(Response.json({ error: 'Nope' }, { status: 500 }));
    vi.stubGlobal('fetch', save);
    open();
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

describe('Price alerts in Settings', () => {
  afterEach(() => vi.unstubAllGlobals());

  const held = { ticker: 'XEQT.TO', name: 'iShares All-Equity', assetType: 'ETF', currency: 'CAD', currentPrice: 40 };
  const stubFetch = (save, quotes) =>
    vi.stubGlobal('fetch', async (url, options) => {
      if (url === '/api/portfolio') return Response.json({ holdings: [held, held] });
      if (url.startsWith('/api/instruments/quotes')) return Response.json({ quotes });
      return save(url, options);
    });
  const openAlerts = () => {
    render(
      <PreferencesProvider initialUser={{ id: 'u', displayName: 'Sam' }}>
        <SettingsView holdings={[held, held]} />
      </PreferencesProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Manage price alerts' }));
    return within(screen.getByRole('dialog', { name: 'Price alerts' }));
  };
  const search = () => within(screen.getByRole('search', { name: 'Search symbols' }));

  it('can be set for a stock the user does not own, found by its symbol', async () => {
    const save = vi.fn().mockResolvedValue(Response.json({ priceAlerts: [] }));
    pushClient.ensurePush.mockResolvedValue({ here: true, anywhere: true });
    stubFetch(save, { AAPL: { price: 200, currency: 'USD' } });
    const dialog = openAlerts();
    const type = async (value) => {
      fireEvent.change(search().getByLabelText('Search symbol'), { target: { value } });
      fireEvent.click(await search().findByRole('button', { name: /Use this symbol/ }));
    };
    fireEvent.click(dialog.getByRole('button', { name: 'Search any stock or ETF' }));
    push.mockClear();
    await type('nope');
    expect(await dialog.findByText(/No live price found for NOPE/)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'NOPE, search for another' }));
    expect(search().getByLabelText('Search symbol')).toHaveFocus();
    // Escape closes only the search.
    fireEvent.keyDown(search().getByLabelText('Search symbol'), { key: 'Escape' });
    expect(screen.queryByRole('search', { name: 'Search symbols' })).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'NOPE, search for another' }));
    await type('aapl');
    fireEvent.click(await dialog.findByRole('button', { name: /^-10%/ }));
    fireEvent.click(dialog.getByRole('button', { name: 'Save alerts' }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(JSON.parse(save.mock.calls[0][1].body)).toEqual({
      symbol: 'AAPL',
      currency: 'USD',
      alerts: [{ price: 180, pct: -10 }],
    });
    expect(push).not.toHaveBeenCalled();
  });

  it('can be set for an investment the user owns, and removed', async () => {
    const saved = { id: 'a', symbol: 'XEQT.TO', currency: 'CAD', when: 'below', price: 37.5, pct: -5 };
    const typed = { ...saved, id: 'b', when: 'above', price: 42.6, pct: 6.5 };
    const other = { ...saved, id: 'c', symbol: 'VFV.TO', price: 150 };
    const save = vi.fn().mockResolvedValue(Response.json({ priceAlerts: [saved, typed, other] }));
    stubFetch(save, { 'XEQT.TO': { price: 40, currency: 'CAD' } });
    pushClient.ensurePush.mockResolvedValue({ here: false, anywhere: true });
    const dialog = openAlerts();
    fireEvent.click(dialog.getByRole('button', { name: 'Search any stock or ETF' }));
    fireEvent.click(await search().findByRole('button', { name: /XEQT/ }));
    fireEvent.click(await dialog.findByRole('button', { name: /^-5%/ }));
    fireEvent.click(dialog.getByRole('button', { name: /^\+10%/ }));
    expect(dialog.getByRole('button', { name: /^-5%/ })).toHaveAttribute('aria-pressed', 'true');
    expect(dialog.getByRole('button', { name: /^\+5%/ })).toHaveAttribute('aria-pressed', 'false');
    const own = (value) => fireEvent.change(dialog.getByLabelText('Your own %'), { target: { value } });
    own('2');
    fireEvent.click(dialog.getByRole('button', { name: /^\+2%/ }));
    own('2.5');
    fireEvent.click(dialog.getByRole('button', { name: /^-2.5%/ }));
    fireEvent.click(dialog.getByRole('button', { name: 'Save alerts' }));
    // Saving clears the search, and what is set is listed for every investment.
    const empty = await dialog.findByRole('button', { name: 'Search any stock or ETF' });
    expect(dialog.getByText('Saved')).toBeInTheDocument();
    expect(dialog.queryByLabelText('Your own %')).toBeNull();
    expect(dialog.getByRole('region', { name: 'XEQT alerts' })).toHaveTextContent('-5%$37.50+6.5%$42.60');
    expect(dialog.getByRole('region', { name: 'VFV alerts' })).toHaveTextContent('-5%$150.00');
    // A browser that refuses notifications does not stop the alert.
    expect(await dialog.findByText(/your other device does/)).toBeInTheDocument();
    expect(JSON.parse(save.mock.calls[0][1].body)).toEqual({ symbol: 'XEQT.TO', currency: 'CAD', alerts: [{ price: 38, pct: -5 }, { price: 44, pct: 10 }, { price: 39, pct: -2.5 }] });
    expect(screen.getByText('3 set')).toBeInTheDocument();
    // With one chosen, its alerts are highlighted among the changes instead.
    fireEvent.click(empty);
    fireEvent.click(await search().findByRole('button', { name: /XEQT/ }));
    const changes = within(await dialog.findByRole('group', { name: 'Changes to be told about' }));
    expect(changes.getAllByRole('button').map((b) => b.textContent.split('$')[0])).toEqual(['-10%', '-5%', '+5%', '+6.5%', '+10%']);
    expect(dialog.queryByRole('region')).toBeNull();
    expect(dialog.queryByText('Saved')).toBeNull();
    expect(changes.getByRole('button', { name: /^Remove XEQT below/ }).className).toMatch(/savedDown/);
    expect(changes.getByRole('button', { name: /^Remove XEQT above/ }).className).toMatch(/savedUp/);
    save.mockResolvedValue(Response.json({ priceAlerts: [typed, other] }));
    fireEvent.click(changes.getByRole('button', { name: 'Remove XEQT below $37.50 (-5%)' }));
    // It can be picked again.
    expect(await dialog.findByRole('button', { name: /^-5%/ })).toHaveAttribute('aria-pressed', 'false');
    expect(JSON.parse(save.mock.calls.at(-1)[1].body)).toEqual({ id: 'a' });
    // The cross in the search empties it.
    fireEvent.click(dialog.getByRole('button', { name: 'Clear XEQT' }));
    expect(dialog.getByRole('button', { name: 'Search any stock or ETF' })).toBeInTheDocument();
    expect(dialog.queryByLabelText('Your own %')).toBeNull();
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
