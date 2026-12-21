import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('@/lib/supabase/server', () => ({ getAuthenticatedContext: vi.fn() }));
vi.mock('@/lib/trading/accountHistory', () => ({ loadAccountHistory: vi.fn() }));
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NOT_FOUND'); },
  usePathname: () => '/dashboard',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));

import { PaperTradingLoader } from '@/components/trading/PaperTradingLoader';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { TopNav } from '@/components/layout/TopNav';
import { PaperTradingView } from '@/components/trading/PaperTradingView';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { canViewPaperTrading } from '@/lib/trading/access';
import { loadAccountHistory } from '@/lib/trading/accountHistory';

const OWNER = 'owner@example.com';
const account = {
  id: 'a1', maskedId: 'DU•••4567', accountType: 'INDIVIDUAL', currency: 'CAD',
  points: [{ at: '2026-12-20T10:00:00Z', value: 1000000 }, { at: '2026-12-20T11:00:00Z', value: 1000500 }],
  latest: {
    capturedAt: '2026-12-20T11:00:00Z', netLiquidation: 1000500, availableFunds: 990000, totalCashValue: 998000, unrealizedPnL: 500,
    positions: [{ id: 'p1', symbol: 'AAPL', currency: 'USD', quantity: 10, averageCost: 200, marketPrice: null, marketValue: null, unrealizedPnL: null }],
  },
};

describe('private Paper Trading page', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.PAPER_TRADING_OWNER_EMAIL = OWNER;
    window.localStorage.clear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it('allows only the configured owner, and nobody when it is not set', () => {
    expect(canViewPaperTrading({ email: 'Owner@Example.com' })).toBe(true);
    expect(canViewPaperTrading({ email: 'other@example.com' })).toBe(false);
    expect(canViewPaperTrading(null)).toBe(false);
    expect(canViewPaperTrading({ email: '' }, {})).toBe(false);
    expect(canViewPaperTrading({}, { PAPER_TRADING_OWNER_EMAIL: ' ' })).toBe(false);
    // The admin email wins when both are set.
    const env = { ADMIN_EMAIL: 'admin@example.com', PAPER_TRADING_OWNER_EMAIL: 'owner@example.com' };
    expect(canViewPaperTrading({ email: 'admin@example.com' }, env)).toBe(true);
    expect(canViewPaperTrading({ email: 'owner@example.com' }, env)).toBe(false);
  });

  it('answers "not found" to everyone else without reading any data', async () => {
    for (const user of [null, { id: 'x', email: 'other@example.com' }]) {
      getAuthenticatedContext.mockResolvedValue({ configured: true, user, supabase: {} });
      await expect(PaperTradingLoader()).rejects.toThrow('NOT_FOUND');
    }
    expect(loadAccountHistory).not.toHaveBeenCalled();
  });

  it('loads only the signed-in owner’s history', async () => {
    const supabase = {};
    getAuthenticatedContext.mockResolvedValue({ configured: true, user: { id: 'me', email: OWNER }, supabase });
    loadAccountHistory.mockResolvedValue([account]);
    expect((await PaperTradingLoader()).props.accounts).toEqual([account]);
    expect(loadAccountHistory).toHaveBeenCalledWith(supabase, 'me');
    loadAccountHistory.mockRejectedValue(new Error('down'));
    expect((await PaperTradingLoader()).props.accounts).toBeNull();
  });

  it('shows values clearly marked as paper, and missing prices as dashes', () => {
    render(<PreferencesProvider><PaperTradingView accounts={[account]} /></PreferencesProvider>);
    expect(screen.getByText('Not real money')).toBeInTheDocument();
    expect(screen.getByText('$1,000,500.00')).toBeInTheDocument();
    const row = screen.getByText('AAPL').closest('tr');
    expect(within(row).getAllByText('—')).toHaveLength(3);
    expect(screen.getByRole('group', { name: /Paper account value/ })).toBeInTheDocument();
  });

  it('follows the hide-balances setting', async () => {
    window.localStorage.setItem('uw_hide_balances', 'true');
    const { container } = render(<PreferencesProvider><PaperTradingView accounts={[account]} /></PreferencesProvider>);
    await vi.waitFor(() => expect(container.innerHTML).not.toMatch(/1,000,\d00|990,000|998,000/));
  });

  it('explains empty and failed history', () => {
    const { rerender } = render(<PaperTradingView accounts={[]} />);
    expect(screen.getByText('No paper history yet')).toBeInTheDocument();
    rerender(<PaperTradingView accounts={null} />);
    expect(screen.getByText(/Couldn't load/)).toBeInTheDocument();
  });

  it('shows the menu item only to the owner', () => {
    const nav = (extra) => render(
      <PreferencesProvider initialUser={{ id: 'u', displayName: 'Sam', ...extra }}><TopNav /></PreferencesProvider>
    );
    const { unmount } = nav({});
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByLabelText('Open navigation menu'));
    expect(screen.queryByText('Paper trading')).not.toBeInTheDocument();
    unmount();
    nav({ isAdmin: true });
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.getByRole('menuitem', { name: 'Paper trading' })).toHaveAttribute('href', '/paper-trading');
    expect(screen.getByRole('menuitem', { name: 'Admin' })).toHaveAttribute('href', '/admin');
  });

  it('has no broker library or service-role access', () => {
    const files = ['src/lib/trading/accountHistory.js', 'src/lib/trading/access.js', 'src/components/trading/PaperTradingLoader.jsx'];
    for (const file of files) {
      expect(fs.readFileSync(path.resolve(process.cwd(), file), 'utf8'), file).not.toMatch(/stoqey|SERVICE_ROLE|\.(insert|update|delete|upsert|rpc)\(/);
    }
  });
});
