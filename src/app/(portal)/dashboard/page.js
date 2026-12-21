import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { DashboardLiveClient } from '@/components/dashboard/DashboardLiveClient';
import { startPortalPortfolioLoad } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Dashboard — UnifiedWealth',
};

async function DashboardDataLoader() {
  const ctx = await getAuthenticatedContext();
  // The page shows as soon as balances are in; the long transaction history follows.
  const { core, transactions } = startPortalPortfolioLoad(ctx, { contributionEntries: false });
  const data = await core;

  return (
    <DashboardLiveClient
      accounts={data.accounts}
      holdings={data.holdings}
      transactionsPromise={transactions}
      snapshots={data.snapshots}
      connections={data.connections}
      fxRate={data.fxRate}
      isSample={data.isSample}
    />
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <DashboardDataLoader />
    </Suspense>
  );
}
