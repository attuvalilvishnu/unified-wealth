import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { GoogleSignIn } from '@/components/auth/GoogleSignIn';

const signInWithOAuth = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { signInWithOAuth } }) }));
vi.mock('@/lib/supabase/config', () => ({
  getSupabaseConfig: () => ({ url: 'https://db.test', anonKey: 'key', configured: true }),
}));

const onError = vi.fn();
const setGoogle = (google) =>
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ external: { google } }) })));
beforeEach(() => {
  onError.mockReset();
  signInWithOAuth.mockReset().mockResolvedValue({ error: null });
});

it('goes to Google and comes back to this site', async () => {
  setGoogle(true);
  render(<GoogleSignIn onError={onError} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
  expect(signInWithOAuth).toHaveBeenCalledWith({
    provider: 'google',
    options: expect.objectContaining({ redirectTo: `${window.location.origin}/auth/callback` }),
  });
  expect(screen.getByRole('button', { name: 'Opening Google…' })).toBeDisabled();
});

it('tells why Google could not be opened', async () => {
  setGoogle(true);
  signInWithOAuth.mockResolvedValue({ error: { message: 'Not allowed' } });
  render(<GoogleSignIn onError={onError} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
  await waitFor(() => expect(onError).toHaveBeenLastCalledWith('Not allowed'));
  expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
});

it('shows nothing while Google is off in Supabase', async () => {
  setGoogle(false);
  const { container } = render(<GoogleSignIn onError={onError} />);
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve));
  expect(container).toBeEmptyDOMElement();
});
