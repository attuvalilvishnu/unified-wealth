import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { HoldingDetailClient } from '@/components/holdings/HoldingDetailClient';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Holding Detail — UnifiedWealth',
};

async function HoldingDetailLoader({ paramsPromise }) {
  const [{ symbol }, ctx] = await Promise.all([
    paramsPromise,
    getAuthenticatedContext(),
  ]);
  const data = await loadPortalPortfolioData(ctx, { snapshots: false, contributionEntries: false });

  return (
    <HoldingDetailClient
      symbol={decodeURIComponent(symbol || '')}
      accounts={data.accounts}
      holdings={data.holdings}
      transactions={data.transactions}
      fxRate={data.fxRate}
      isSample={data.isSample}
    />
  );
}

export default function HoldingDetailPage({ params }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <HoldingDetailLoader paramsPromise={params} />
    </Suspense>
  );
}
