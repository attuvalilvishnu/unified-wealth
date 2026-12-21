import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { DividendsView } from '@/components/dividends/DividendsView';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Dividends — UnifiedWealth',
};

async function DividendsDataLoader() {
  const ctx = await getAuthenticatedContext();
  const data = await loadPortalPortfolioData(ctx, { snapshots: false, contributionEntries: false });

  return (
    <DividendsView
      transactions={data.transactions}
      holdings={data.holdings}
      fxRate={data.fxRate}
      isSample={data.isSample}
    />
  );
}

export default function DividendsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <DividendsDataLoader />
    </Suspense>
  );
}
