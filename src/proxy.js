import { createServerClient } from '@supabase/ssr';
import { NextResponse } from 'next/server';
import { getSupabaseConfig } from '@/lib/supabase/config';

const PROTECTED_PREFIXES = [
  '/dashboard',
  '/portfolio',
  '/plan',
  '/positions',
  '/watchlist',
  '/dividends',
  '/accounts',
  '/liabilities',
  '/transactions',
  '/community',
  '/settings',
  '/paper-trading',
  '/signals',
  '/admin',
];

const AUTH_PAGES = ['/login', '/register'];

export function isProtectedPath(pathname) {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export function isAuthPage(pathname) {
  return AUTH_PAGES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export async function handleAuthProxy(request, createSupabaseClient = createServerClient) {
  let response = NextResponse.next({ request });
  const { url, anonKey, configured } = getSupabaseConfig();

  if (!configured) {
    return response;
  }

  const supabase = createSupabaseClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options)
        );
      },
    },
  });

  // Checked on the server itself against the project's public key: no trip to Supabase.
  // An expired session is still refreshed here, as before.
  const { data } = await supabase.auth.getClaims();
  const user = data?.claims?.sub ? data.claims : null;

  const { pathname } = request.nextUrl;

  if (!user && isProtectedPath(pathname)) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = '/login';
    loginUrl.searchParams.set('next', pathname);
    return NextResponse.redirect(loginUrl);
  }

  if (user && isAuthPage(pathname)) {
    const dashUrl = request.nextUrl.clone();
    dashUrl.pathname = '/dashboard';
    dashUrl.search = '';
    return NextResponse.redirect(dashUrl);
  }

  return response;
}

export async function proxy(request) {
  return handleAuthProxy(request);
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|tesseract/|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
