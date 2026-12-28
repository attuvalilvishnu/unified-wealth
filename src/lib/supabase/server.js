import { cache } from 'react';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { getSupabaseConfig } from './config';
import { MOVED_SETTINGS, withMovedSettings } from './userSettings';

export async function createClient() {
  const { url, anonKey, configured } = getSupabaseConfig();
  if (!configured) {
    return null;
  }

  const cookieStore = await cookies();

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options)
          );
        } catch {
          // Server Components cannot mutate cookies directly; proxy.js handles refresh.
        }
      },
    },
  });
}

/**
 * The signed-in member and their profile. Shared by the layout and the page within one request.
 * The sign-in is checked first on the server itself (the project signs with asymmetric keys), so
 * the profile loads at the same time as the full user instead of after it.
 */
export const getAuthenticatedContext = cache(async function getAuthenticatedContext() {
  await connection();
  return readAuthenticatedContext();
});

/**
 * The same as getAuthenticatedContext, for use inside a `'use cache: private'` function, where
 * connection() is not allowed. Reading the session cookies keeps the result to one member.
 */
export async function readAuthenticatedContext() {
  const supabase = await createClient();
  if (!supabase) {
    return { configured: false, supabase: null, user: null, profile: null };
  }

  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;
  if (!userId) {
    return { configured: true, supabase, user: null, profile: null };
  }

  const [
    {
      data: { user: rawUser },
      error,
    },
    { data: profile },
    { data: settingRows },
  ] = await Promise.all([
    supabase.auth.getUser(),
    supabase
      .from('profiles')
      .select(
        'id, email, display_name, preferred_currency, theme_preference, cra_room_overrides, favorite_accounts, share_portfolio_pct'
      )
      .eq('id', userId)
      .maybeSingle(),
    // The choices kept apart from the login, so the sign-in cookie stays small
    Promise.resolve(
      supabase
        .from('user_settings')
        .select('key, value')
        .eq('user_id', userId)
        .in('key', MOVED_SETTINGS)
    ).catch(() => ({ data: [] })),
  ]);

  if (error || !rawUser || rawUser.id !== userId) {
    return { configured: true, supabase, user: null, profile: null };
  }
  const user = withMovedSettings(rawUser, settingRows || []);

  return {
    configured: true,
    supabase,
    user,
    profile: profile || {
      id: user.id,
      email: user.email,
      display_name: user.email?.split('@')[0] || 'Investor',
      preferred_currency: 'CAD',
      theme_preference: 'dark',
      cra_room_overrides: {},
      favorite_accounts: [],
      share_portfolio_pct: true,
    },
  };
}
