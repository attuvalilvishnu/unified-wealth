import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTIVITY_STORAGE_KEY, IdleLogoutGuard } from '@/components/auth/IdleLogoutGuard';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';

const mockSignOut = vi.fn().mockResolvedValue({ error: null });
const mockGetSession = vi.fn();
const mockRefreshSession = vi.fn().mockResolvedValue({ data: { session: null }, error: null });

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      signOut: mockSignOut,
      getSession: mockGetSession,
      refreshSession: mockRefreshSession,
    },
  }),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
}));

describe('IdleLogoutGuard', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-15T12:00:00.000Z'));
    window.localStorage.clear();
    mockSignOut.mockClear();
    mockGetSession.mockReset();
    mockGetSession.mockResolvedValue({
      data: {
        session: {
          expires_at: Math.floor(Date.now() / 1000) + 3600,
        },
      },
    });
    mockRefreshSession.mockClear();
    global.fetch = vi.fn().mockResolvedValue({ ok: true });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
    global.fetch = originalFetch;
  });

  it('keeps the user signed in past 15 minutes when active (clicks, keydowns, inner container scroll)', async () => {
    const onRedirect = vi.fn();

    render(
      <PreferencesProvider initialUser={{ id: 'user-1', email: 'test@example.com' }}>
        <div data-testid="scroll-box">scrollable table</div>
        <IdleLogoutGuard onRedirect={onRedirect} />
      </PreferencesProvider>
    );

    // Advance 10 minutes, then click
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * 60_000);
    });
    fireEvent.click(window);

    // Advance another 10 minutes (20 mins total elapsed), then scroll inner container
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * 60_000);
    });
    fireEvent.scroll(screen.getByTestId('scroll-box'));

    // Advance another 8 minutes (28 mins total elapsed)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8 * 60_000);
    });
    fireEvent.keyDown(window, { key: 'ArrowDown' });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalledWith('/api/auth/logout', expect.anything());
    expect(onRedirect).not.toHaveBeenCalled();
  });

  it('prevents a background tab from logging out when another tab records recent activity', async () => {
    const onRedirect = vi.fn();

    render(
      <PreferencesProvider initialUser={{ id: 'user-1', email: 'test@example.com' }}>
        <IdleLogoutGuard onRedirect={onRedirect} />
      </PreferencesProvider>
    );

    // Advance 14m 30s -> warning banner shows with ~30s remaining
    await act(async () => {
      await vi.advanceTimersByTimeAsync(14 * 60_000 + 30_000);
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();

    // Simulate another open tab updating shared localStorage activity
    const activeTimestamp = Date.now();
    window.localStorage.setItem(ACTIVITY_STORAGE_KEY, String(activeTimestamp));
    await act(async () => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: ACTIVITY_STORAGE_KEY,
          newValue: String(activeTimestamp),
        })
      );
      await vi.advanceTimersByTimeAsync(2 * 60_000);
    });

    // Warning banner is dismissed and session stays active
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(onRedirect).not.toHaveBeenCalled();
  });

  it('proactively refreshes the Supabase session while active when close to expiry', async () => {
    // Session expires in 10 minutes (within 15-minute threshold)
    mockGetSession.mockResolvedValue({
      data: {
        session: {
          expires_at: Math.floor(Date.now() / 1000) + 10 * 60,
        },
      },
    });

    const onRedirect = vi.fn();
    render(
      <PreferencesProvider initialUser={{ id: 'user-1', email: 'test@example.com' }}>
        <IdleLogoutGuard onRedirect={onRedirect} />
      </PreferencesProvider>
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockGetSession).toHaveBeenCalled();
    expect(mockRefreshSession).toHaveBeenCalledTimes(1);
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(onRedirect).not.toHaveBeenCalled();
  });

  it('shows warning during true inactivity, lets user stay signed in, and logs out only after full timeout', async () => {
    const onRedirect = vi.fn();

    render(
      <PreferencesProvider initialUser={{ id: 'user-1', email: 'test@example.com' }}>
        <IdleLogoutGuard onRedirect={onRedirect} />
      </PreferencesProvider>
    );

    // Advance to 14m 20s -> warning appears (~40s remaining)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(14 * 60_000 + 20_000);
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/Inactive session: signing out in/i);

    // Clicking "Stay signed in" resets activity timer
    fireEvent.click(screen.getByRole('button', { name: 'Stay signed in' }));
    expect(screen.queryByRole('alert')).toBeNull();

    // Advance past full 15 minutes of true inactivity
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15 * 60_000 + 2_000);
    });

    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith('/api/auth/logout', { method: 'POST' });
    expect(onRedirect).toHaveBeenCalledWith('/login?reason=idle');
  });
});
