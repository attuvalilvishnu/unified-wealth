import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DashboardClient } from '@/components/dashboard/DashboardClient';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { DashboardLayoutCard } from '@/components/settings/DashboardLayoutCard';
import { DEFAULT_LAYOUT, readDashboardLayout, toRows, visibleSections } from '@/lib/portfolio/dashboardLayout';

const context = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/server', () => ({ getAuthenticatedContext: context }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push() {}, refresh() {} }),
  usePathname: () => '/dashboard',
}));
const { PATCH } = await import('@/app/api/profile/route');

let save;
beforeEach(() => {
  save = vi.fn(() => Response.json({}));
  vi.stubGlobal('fetch', async (url, options) =>
    url === '/api/profile' ? save(JSON.parse(options.body)) : Response.json({})
  );
});
afterEach(() => vi.unstubAllGlobals());

const show = (dashboard) =>
  render(
    <PreferencesProvider initialUser={{ id: 'u', dashboard }}>
      <DashboardClient fxRate={{ rate: 1.4 }} />
      <DashboardLayoutCard />
    </PreferencesProvider>
  );
const titles = () =>
  screen
    .getAllByRole('heading', { level: 2 })
    .map((h) => h.textContent)
    .filter((t) => ['Top holdings', 'Asset allocation', 'Recent transactions'].includes(t));

it('reads what was saved, whatever is in it', () => {
  expect(readDashboardLayout(undefined)).toEqual(DEFAULT_LAYOUT);
  const mine = readDashboardLayout({ isMine: true, order: ['movers', 'x', 'kpis', 'movers'], hidden: ['holdings', 5] });
  expect(mine.order).toEqual(['movers', 'kpis', 'holdings', 'allocation', 'accounts', 'comingUp', 'transactions']);
  expect(visibleSections(mine)).toEqual(['movers', 'kpis', 'allocation', 'accounts', 'comingUp', 'transactions']);
  expect(visibleSections({ ...mine, isMine: false })).toEqual(DEFAULT_LAYOUT.order);
  expect(toRows(['holdings', 'kpis', 'movers', 'allocation', 'transactions'])).toEqual([
    ['holdings'], ['kpis'], ['movers', 'allocation'], ['transactions'],
  ]);
});

it('moves and hides sections, saves them, and switches back to the default', async () => {
  show();
  expect(titles()).toEqual(['Top holdings', 'Asset allocation', 'Recent transactions']);
  fireEvent.click(screen.getByRole('button', { name: 'Customize dashboard' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Dashboard layout' }));
  expect(dialog.getByRole('button', { name: /^Move Returns.* up$/ })).toBeDisabled();
  fireEvent.click(dialog.getByRole('button', { name: 'Move Asset allocation up' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Show Recent transactions' }));
  save.mockReturnValueOnce(Response.json({ error: 'No connection.' }, { status: 500 }));
  fireEvent.click(dialog.getByRole('button', { name: 'Save layout' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent('No connection.');
  expect(titles()).toEqual(['Top holdings', 'Asset allocation', 'Recent transactions']);
  fireEvent.click(dialog.getByRole('button', { name: 'Save layout' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(titles()).toEqual(['Asset allocation', 'Top holdings']);
  const { dashboard } = save.mock.calls.at(-1)[0];
  expect(dashboard).toMatchObject({ isMine: true, hidden: ['transactions'] });
  expect(dashboard.order.slice(0, 3)).toEqual(['kpis', 'allocation', 'holdings']);

  fireEvent.click(screen.getByRole('button', { name: 'Default' }));
  await waitFor(() => expect(titles()).toEqual(['Top holdings', 'Asset allocation', 'Recent transactions']));
  await waitFor(() => expect(screen.getByRole('button', { name: 'My layout' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'My layout' }));
  await waitFor(() => expect(titles()).toEqual(['Asset allocation', 'Top holdings']));
});

it('goes back to the default order in the window', () => {
  show({ isMine: true, order: ['movers'], hidden: ['kpis'] });
  fireEvent.click(screen.getByRole('button', { name: 'Customize dashboard' }));
  const labels = () => screen.getAllByRole('button', { name: /^Show / }).map((b) => b.getAttribute('aria-label').slice(5));
  expect(labels()[0]).toBe('Best and worst');
  fireEvent.click(screen.getByRole('button', { name: 'Back to default order' }));
  expect(labels()[0]).toBe('Returns, dividends and cash');
  expect(screen.getAllByRole('button', { name: /^Show / }).every((b) => b.getAttribute('aria-pressed') === 'true')).toBe(true);
});

it('is saved with the login, cleaned up', async () => {
  const updateUser = vi.fn(async () => ({}));
  context.mockResolvedValue({ configured: true, user: { id: 'u' }, supabase: { auth: { updateUser } } });
  const body = JSON.stringify({ dashboard: { isMine: true, order: ['movers', '<b>'], hidden: ['kpis'], more: 'x' } });
  const response = await PATCH(new Request('http://localhost/api/profile', { method: 'PATCH', body }));
  expect(response.status).toBe(200);
  const { dashboard } = updateUser.mock.calls[0][0].data;
  expect(dashboard).toEqual({ isMine: true, order: ['movers', ...DEFAULT_LAYOUT.order.slice(0, -1)], hidden: ['kpis'] });
});
