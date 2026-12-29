import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/components/layout/PreferencesContext', () => ({
  usePreferences: () => ({ user: { displayName: 'Test' } }),
}));

// A phone with Touch ID / Face ID turned on for the app
const ua = 'Mozilla/5.0 (Linux; Android 14) Mobile';
let fetchMock;
beforeEach(() => {
  vi.resetModules();
  Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true });
  localStorage.setItem('uw_biometric_enabled', 'true');
  localStorage.setItem('uw_biometric_cred_id', 'abc');
  fetchMock = vi.fn(async () => ({ ok: true }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

const load = async () => (await import('@/components/auth/BiometricLockGuard')).BiometricLockGuard;

describe('biometric lock', () => {
  it('opens locked when coming back without signing in', async () => {
    const Guard = await load();
    render(<Guard />);
    expect(screen.getByText('UnifiedWealth is locked')).toBeInTheDocument();
  });

  it('opens unlocked right after a password or Google sign-in, not asking for both', async () => {
    const { markSignedIn } = await import('@/lib/auth/biometric');
    markSignedIn();
    const Guard = await load();
    render(<Guard />);
    expect(screen.queryByText('UnifiedWealth is locked')).not.toBeInTheDocument();
  });

  it('when Touch ID fails (no passkey on the phone), offers signing in another way', async () => {
    Object.defineProperty(navigator, 'credentials', {
      value: { get: vi.fn(async () => Promise.reject(new Error('NotAllowedError'))) },
      configurable: true,
    });
    const Guard = await load();
    render(<Guard />);
    fireEvent.click(screen.getByRole('button', { name: /Unlock with Touch ID/ }));
    const other = await screen.findByRole('button', { name: 'Sign in with password or Google' });
    expect(screen.getByText(/no passkey for UnifiedWealth/)).toBeInTheDocument();
    fireEvent.click(other);
    await vi.waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout', expect.anything()),
    );
    // Touch ID is set up again afresh after signing in, not asked for on top of it
    expect(localStorage.getItem('uw_biometric_enabled')).toBeNull();
  });
});
