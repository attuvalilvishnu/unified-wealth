import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { DashboardLiveClient } from '@/components/dashboard/DashboardLiveClient';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Dashboard — UnifiedWealth',
};

async function DashboardDataLoader() {
  const ctx = await getAuthenticatedContext();
  const data = await loadPortalPortfolioData(ctx);

  return (
    <DashboardLiveClient
      accounts={data.accounts}
      holdings={data.holdings}
      transactions={data.transactions}
      snapshots={data.snapshots}
      contributionEntries={data.contributionEntries}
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
