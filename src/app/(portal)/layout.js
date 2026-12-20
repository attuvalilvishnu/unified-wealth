import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { AppShell } from '@/components/layout/AppShell';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { loadWealthsimpleRates } from '@/lib/market/wealthsimpleRates';
import { getAuthenticatedContext } from '@/lib/supabase/server';

async function PortalSessionShell({ children }) {
  const ctx = await getAuthenticatedContext();

  if (ctx.configured && !ctx.user) {
    redirect('/login');
  }

  const ratesPromise = loadWealthsimpleRates();

  const initialUser = ctx.user
    ? {
        id: ctx.user.id,
        email: ctx.user.email,
        displayName: ctx.profile?.display_name || ctx.user.email?.split('@')[0],
        craRoomOverrides: ctx.profile?.cra_room_overrides || {},
        favoriteAccounts: ctx.profile?.favorite_accounts || [],
        wealthsimplePlan: ctx.user.user_metadata?.wealthsimple_plan || null,
        sharePortfolioPct: ctx.profile?.share_portfolio_pct !== false,
      }
    : null;

  let alertCount = 0;
  let unreadMessageCount = 0;
  let hasConnectedSnaptrade = false;
  let lastSyncedAt = null;
  if (ctx.user && ctx.supabase) {
    const [{ data: connRows }, { count: unreadMsgCount }] = await Promise.all([
      ctx.supabase
        .from('brokerage_connections')
        .select('connection_status, last_synced_at, provider')
        .eq('user_id', ctx.user.id),
      ctx.supabase
        .from('direct_messages')
        .select('id', { count: 'exact', head: true })
        .eq('recipient_id', ctx.user.id)
        .is('read_at', null),
    ]);

    unreadMessageCount = unreadMsgCount || 0;
    alertCount += unreadMessageCount;

    for (const row of connRows || []) {
      if (row.connection_status === 'needs_reauth' || row.connection_status === 'error') {
        alertCount += 1;
      }
      if (row.provider === 'snaptrade' && row.connection_status === 'connected') {
        hasConnectedSnaptrade = true;
        if (row.last_synced_at) {
          if (!lastSyncedAt || new Date(row.last_synced_at) > new Date(lastSyncedAt)) {
            lastSyncedAt = row.last_synced_at;
          }
        }
      }
    }
  }

  return (
    <PreferencesProvider
      initialCurrency={ctx.profile?.preferred_currency || 'CAD'}
      initialTheme={ctx.profile?.theme_preference || 'dark'}
      initialUser={initialUser}
      wealthsimpleRates={await ratesPromise}
    >
      <AppShell
        alertCount={alertCount}
        unreadMessageCount={unreadMessageCount}
        hasConnectedSnaptrade={hasConnectedSnaptrade}
        lastSyncedAt={lastSyncedAt}
      >
        {children}
      </AppShell>
    </PreferencesProvider>
  );
}

export default function PortalLayout({ children }) {
  return (
    <Suspense
      fallback={
        <PreferencesProvider initialCurrency="CAD" initialTheme="dark" userLoading>
          <AppShell>
            <PageSkeleton />
          </AppShell>
        </PreferencesProvider>
      }
    >
      <PortalSessionShell>{children}</PortalSessionShell>
    </Suspense>
  );
}
