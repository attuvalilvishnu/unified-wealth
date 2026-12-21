import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { StockAnalyseClient } from '@/components/analyse/StockAnalyseClient';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Analyse & Compare — UnifiedWealth',
};

async function AnalyseDataLoader() {
  const ctx = await getAuthenticatedContext();
  const data = await loadPortalPortfolioData(ctx, {
    transactions: false,
    snapshots: false,
    contributionEntries: false,
  });

  return (
    <StockAnalyseClient
      holdings={data.holdings}
      accounts={data.accounts}
      fxRate={data.fxRate}
      isSample={data.isSample}
    />
  );
}

export default function AnalysePage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AnalyseDataLoader />
    </Suspense>
  );
}
