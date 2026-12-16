import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { AppShell } from '@/components/layout/AppShell';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { getAuthenticatedContext } from '@/lib/supabase/server';

async function PortalSessionShell({ children }) {
  const ctx = await getAuthenticatedContext();

  if (ctx.configured && !ctx.user) {
    redirect('/login');
  }

  const initialUser = ctx.user
    ? {
        id: ctx.user.id,
        email: ctx.user.email,
        displayName: ctx.profile?.display_name || ctx.user.email?.split('@')[0],
        craRoomOverrides: ctx.profile?.cra_room_overrides || {},
      }
    : null;

  let alertCount = 0;
  if (ctx.user && ctx.supabase) {
    const { count } = await ctx.supabase
      .from('brokerage_connections')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', ctx.user.id)
      .in('connection_status', ['needs_reauth', 'error']);
    alertCount = count || 0;
  }

  return (
    <PreferencesProvider
      initialCurrency={ctx.profile?.preferred_currency || 'CAD'}
      initialTheme={ctx.profile?.theme_preference || 'dark'}
      initialUser={initialUser}
    >
      <AppShell alertCount={alertCount}>{children}</AppShell>
    </PreferencesProvider>
  );
}

export default function PortalLayout({ children }) {
  return (
    <Suspense
      fallback={
        <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
          <AppShell>
            <div style={{ padding: 24, color: 'var(--text-muted)' }}>Loading…</div>
          </AppShell>
        </PreferencesProvider>
      }
    >
      <PortalSessionShell>{children}</PortalSessionShell>
    </Suspense>
  );
}
