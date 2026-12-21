import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Link from 'next/link';
import { beforeEach, expect, it, vi } from 'vitest';
import { PreferencesProvider, usePreferences } from '@/components/layout/PreferencesContext';
import { useSettingsPopup } from '@/components/settings/SettingsPopup';
// Loaded here, so that a busy computer does not make the first test wait for it.
import '@/components/settings/SettingsView';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ usePathname: () => '/dashboard', useRouter: () => router }));

function Page() {
  const { onClickCapture, popup } = useSettingsPopup();
  const { user } = usePreferences();
  return (
    <div onClickCapture={onClickCapture}>
      <p>Hello {user.displayName}</p>
      <Link href="/settings">Settings</Link>
      {popup}
    </div>
  );
}

let isLoaded;
beforeEach(() => {
  isLoaded = true;
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/dashboard');
  vi.stubGlobal('fetch', vi.fn(async (url) => ({
    ok: url !== '/api/settings' || isLoaded,
    json: async () => ({
      connections: [{ id: 'c', brokerageName: 'Questrade', provider: 'snaptrade', connectionStatus: 'connected', accountCount: 1 }],
      csvHistory: [], craImports: [],
    }),
  })));
  render(<PreferencesProvider initialUser={{ id: 'u', displayName: 'Sam' }}><Page /></PreferencesProvider>);
});
const open = async () => {
  fireEvent.click(screen.getByRole('link', { name: 'Settings' }));
  expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
  await screen.findByRole('heading', { name: 'Settings' });
};
const isClosed = () => expect(screen.queryByRole('dialog')).toBeNull();

it('opens over the page and closes without loading any page', async () => {
  await open();
  expect(await screen.findByText('Questrade')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Close settings' }));
  isClosed();
  await waitFor(() => expect(window.history.state?.uwSettings).toBeUndefined());
  await open();
  fireEvent.keyDown(window, { key: 'Escape' });
  isClosed();
  await waitFor(() => expect(window.history.state?.uwSettings).toBeUndefined());
  await open();
  window.history.back();
  await waitFor(isClosed);
  expect(window.location.pathname).toBe('/dashboard');
  expect(router.push).not.toHaveBeenCalled();
  expect(router.replace).not.toHaveBeenCalled();
});

it('saves without refreshing the app, and shows the new name behind it', async () => {
  await open();
  fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Alex' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save preferences' }));
  expect(await screen.findByText('Hello Alex')).toBeInTheDocument();
  expect(router.refresh).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Save preferences' })).toBeDisabled();
});

it('closes when a link in it is followed', async () => {
  await open();
  fireEvent.click(screen.getByRole('tab', { name: 'Notifications' }));
  fireEvent.click(screen.getByRole('link', { name: 'Open Watchlist' }));
  isClosed();
  expect(router.replace).toHaveBeenCalledWith('/watchlist');
});

it('says so when the brokerages could not be loaded', async () => {
  isLoaded = false;
  await open();
  expect(await screen.findAllByText(/Could not load/)).toHaveLength(2);
  expect(screen.queryByText('No brokerages connected')).toBeNull();
});
