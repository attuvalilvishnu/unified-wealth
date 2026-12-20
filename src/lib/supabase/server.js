import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { getSupabaseConfig } from './config';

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

export async function getAuthenticatedContext() {
  await connection();
  const supabase = await createClient();
  if (!supabase) {
    return { configured: false, supabase: null, user: null, profile: null };
  }

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return { configured: true, supabase, user: null, profile: null };
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, email, display_name, preferred_currency, theme_preference, cra_room_overrides, favorite_accounts, share_portfolio_pct')
    .eq('id', user.id)
    .maybeSingle();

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
