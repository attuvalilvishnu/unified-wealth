import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { PlanClient } from '@/components/plan/PlanClient';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { readSavedMixList } from '@/lib/portfolio/savedMixes';

export const metadata = {
  title: 'Plan — UnifiedWealth',
};

async function PlanDataLoader() {
  const ctx = await getAuthenticatedContext();
  const data = await loadPortalPortfolioData(ctx);

  return (
    <PlanClient
      accounts={data.accounts}
      holdings={data.holdings}
      transactions={data.transactions}
      snapshots={data.snapshots}
      contributionEntries={data.contributionEntries}
      fxRate={data.fxRate}
      savedPlans={ctx.user?.user_metadata?.calculator_plans || {}}
      savedMixes={readSavedMixList(ctx.user?.user_metadata?.saved_mixes)}
      isSample={data.isSample}
    />
  );
}

export default function PlanPage() {
  return (
    <Suspense
      fallback={
        <PageSkeleton
          title="Plan"
          subtitle="What your portfolio could grow to, and mixes and securities compared."
        />
      }
    >
      <PlanDataLoader />
    </Suspense>
  );
}
