import { Suspense } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { AppShell } from '@/components/layout/AppShell';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { loadCachedWealthsimpleRates } from '@/lib/market/cachedWealthsimpleRates';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { googlePictureOf } from '@/lib/auth/googlePicture';
import { alertsOff } from '@/lib/push/alertKinds';
import { chosenLowCashTime } from '@/lib/push/alertSchedule';
import { LAYOUT_COOKIE } from '@/lib/portfolio/dashboardLayout';
import { loadCachedDefaultLowCashTime } from '@/lib/admin/cachedAppSettings';
import { readPriceAlerts } from '@/lib/portfolio/priceAlerts';
import { normalizeTargetMix } from '@/lib/portfolio/targetMix';
import { readRecurringStatus } from '@/lib/portfolio/recurringPurchases';
import { normalizeBrokerageLabels } from '@/lib/portfolio/brokerageLabels';
import { readHiddenBrokerages } from '@/lib/portfolio/hiddenBrokerages';
import { readMyList, readWatchlist } from '@/lib/portfolio/watchlist';
import { isAdmin } from '@/lib/admin/access';
import { hasLivePrices, liveStatusOf } from '@/lib/admin/liveAccess';
import { deletionRequestOf } from '@/lib/account/deleteAccount';
import { readUserSetting } from '@/lib/supabase/userSettings';
import { brokerAccessOf, brokerRequestsOf, connectableOf } from '@/lib/admin/brokerAccess';

async function PortalSessionShell({ children }) {
  const ctx = await getAuthenticatedContext();

  if (ctx.configured && !ctx.user) {
    redirect('/login');
  }

  const ratesPromise = loadCachedWealthsimpleRates();
  const defaultLowCashPromise = loadCachedDefaultLowCashTime();
  const dashboardPromise = readUserSetting(ctx, 'dashboard');

  const initialUser = ctx.user
    ? {
        id: ctx.user.id,
        email: ctx.user.email,
        displayName: ctx.profile?.display_name || ctx.user.email?.split('@')[0],
        pictureUrl: googlePictureOf(ctx.user),
        preferredCurrency: ctx.profile?.preferred_currency || 'CAD',
        themePreference: ctx.profile?.theme_preference || 'dark',
        craRoomOverrides: ctx.profile?.cra_room_overrides || {},
        favoriteAccounts: ctx.profile?.favorite_accounts || [],
        wealthsimplePlan: ctx.user.user_metadata?.wealthsimple_plan || null,
        // Off until the member turns it on in Settings.
        showAiButton: ctx.user.user_metadata?.show_ai_button === true,
        // Mutual funds (a group plan's) left out of stock lists until shown in Settings.
        showMutualFunds: ctx.user.user_metadata?.show_mutual_funds === true,
        marketAlerts: ctx.user.user_metadata?.market_alerts === true,
        pushOff: alertsOff(ctx.user),
        // Null follows the admin's default.
        lowCashTime: chosenLowCashTime(ctx.user),
        defaultLowCashTime: await defaultLowCashPromise,
        priceAlerts: readPriceAlerts(ctx.user),
        dashboard: (await dashboardPromise) || null,
        // The layout this device shows, so the Dashboard is drawn with it right away.
        dashboardChoice: (await cookies()).get(LAYOUT_COOKIE)?.value || null,
        watchlist: readWatchlist(ctx.user),
        myList: readMyList(ctx.user),
        targetMix: normalizeTargetMix(ctx.user.user_metadata?.target_mix) || [],
        recurringStatus: readRecurringStatus(ctx.user.user_metadata?.recurring_status),
        brokerageLabels: normalizeBrokerageLabels(ctx.user.user_metadata?.brokerage_labels),
        hiddenBrokerages: readHiddenBrokerages(ctx.user),
        sharePortfolioPct: ctx.profile?.share_portfolio_pct !== false,
        sharePortfolioValue: ctx.user.user_metadata?.share_portfolio_value === true,
        shareFinancesWithSpouse: ctx.user.user_metadata?.share_finances_with_spouse !== false,
        deletionRequestedAt: deletionRequestOf(ctx.user),
        // Live prices: 'approved', 'requested', 'declined' or 'none' ('admin' for the admin)
        liveStatus: liveStatusOf(ctx.user),
        livePrices: hasLivePrices(ctx.user),
        // Added only for the admin, so nobody else is sent any trace of the page.
        ...(isAdmin(ctx.user) ? { isAdmin: true } : {}),
      }
    : null;

  let unreadMessageCount = 0;
  let hasConnectedSnaptrade = false;
  let lastSyncedAt = null;
  if (ctx.user && ctx.supabase) {
    const [{ data: connRows }, { count: unreadMsgCount }, { count: accountCount }, { count: manualCount }] =
      await Promise.all([
      ctx.supabase
        .from('brokerage_connections')
        .select('connection_status, last_synced_at, provider')
        .eq('user_id', ctx.user.id),
      ctx.supabase
        .from('direct_messages')
        .select('id', { count: 'exact', head: true })
        .eq('recipient_id', ctx.user.id)
        .is('read_at', null),
      // Only whether there are any: the menus show portfolio pages to members with a portfolio
      ctx.supabase
        .from('investment_accounts')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', ctx.user.id),
      ctx.supabase
        .from('manual_holdings')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', ctx.user.id),
    ]);

    unreadMessageCount = unreadMsgCount || 0;

    for (const row of connRows || []) {
      if (row.provider === 'snaptrade' && row.connection_status === 'connected') {
        hasConnectedSnaptrade = true;
        if (row.last_synced_at) {
          if (!lastSyncedAt || new Date(row.last_synced_at) > new Date(lastSyncedAt)) {
            lastSyncedAt = row.last_synced_at;
          }
        }
      }
    }

    const hasConnection = (connRows || []).some((row) => row.provider === 'snaptrade');
    // Only a link still in place lets a member link more without asking; a disconnected one doesn't.
    const hasWorkingLink = (connRows || []).some(
      (row) => row.provider === 'snaptrade' && row.connection_status !== 'disconnected'
    );
    initialUser.brokerAccess = brokerAccessOf(ctx.user, { hasConnection: hasWorkingLink });
    // Each brokerage asked for, and which may be linked (null: any)
    initialUser.brokerRequests = brokerRequestsOf(ctx.user.app_metadata).requests;
    initialUser.connectable = connectableOf(ctx.user, { hasConnection: hasWorkingLink });
    initialUser.hasPortfolio = hasConnection || (accountCount || 0) > 0 || (manualCount || 0) > 0;
  }

  return (
    <PreferencesProvider
      initialCurrency={ctx.profile?.preferred_currency || 'CAD'}
      initialTheme={ctx.profile?.theme_preference || 'dark'}
      initialUser={initialUser}
      wealthsimpleRates={await ratesPromise}
    >
      <AppShell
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
