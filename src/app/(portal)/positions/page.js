import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { HoldingsLiveClient } from '@/components/holdings/HoldingsLiveClient';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Positions — UnifiedWealth',
};

async function HoldingsDataLoader() {
  const ctx = await getAuthenticatedContext();
  const data = await loadPortalPortfolioData(ctx, {
    transactions: false,
    snapshots: false,
    contributionEntries: false,
  });

  return (
    <HoldingsLiveClient
      initialHoldings={data.holdings}
      accounts={data.accounts}
      fxRate={data.fxRate}
      isSample={data.isSample}
    />
  );
}

export default function HoldingsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <HoldingsDataLoader />
    </Suspense>
  );
}
