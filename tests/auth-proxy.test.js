import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { handleAuthProxy, isAuthPage, isProtectedPath } from '@/proxy';

describe('Auth proxy & route protection', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it('identifies protected routes and auth routes accurately', () => {
    expect(isProtectedPath('/dashboard')).toBe(true);
    expect(isProtectedPath('/portfolio')).toBe(true);
    expect(isProtectedPath('/plan')).toBe(true);
    expect(isProtectedPath('/positions')).toBe(true);
    expect(isProtectedPath('/watchlist')).toBe(true);
    expect(isProtectedPath('/dividends')).toBe(true);
    expect(isProtectedPath('/accounts')).toBe(true);
    expect(isProtectedPath('/transactions')).toBe(true);
    expect(isProtectedPath('/settings')).toBe(true);
    expect(isProtectedPath('/community')).toBe(true);
    expect(isProtectedPath('/paper-trading')).toBe(true);
    expect(isProtectedPath('/signals')).toBe(true);
    expect(isProtectedPath('/login')).toBe(false);

    expect(isAuthPage('/login')).toBe(true);
    expect(isAuthPage('/register')).toBe(true);
    expect(isAuthPage('/dashboard')).toBe(false);
  });

  it('allows requests through in unconfigured local demo mode', async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    const req = new NextRequest('http://localhost:3000/dashboard');
    const res = await handleAuthProxy(req);
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
  });

  it('redirects unauthenticated users from protected routes to /login with next param', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';

    const mockSupabaseFactory = vi.fn(() => ({
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: null }),
      },
    }));

    const req = new NextRequest('http://localhost:3000/positions');
    const res = await handleAuthProxy(req, mockSupabaseFactory);

    expect(res.status).toBe(307);
    const location = res.headers.get('location');
    expect(location).toContain('/login');
    expect(location).toContain('next=%2Fpositions');
  });

  it('redirects authenticated users away from /login to /dashboard', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';

    const mockSupabaseFactory = vi.fn(() => ({
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: 'user-1' } } }),
      },
    }));

    const req = new NextRequest('http://localhost:3000/login');
    const res = await handleAuthProxy(req, mockSupabaseFactory);

    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('http://localhost:3000/dashboard');
  });
});
