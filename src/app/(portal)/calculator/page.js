import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { CalculatorView } from '@/components/calculator/CalculatorView';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Calculator — UnifiedWealth',
};

async function CalculatorDataLoader() {
  const ctx = await getAuthenticatedContext();
  const data = await loadPortalPortfolioData(ctx);

  return (
    <CalculatorView
      accounts={data.accounts}
      holdings={data.holdings}
      transactions={data.transactions}
      snapshots={data.snapshots}
      contributionEntries={data.contributionEntries}
      fxRate={data.fxRate}
      savedPlans={ctx.user?.user_metadata?.calculator_plans || {}}
    />
  );
}

export default function CalculatorPage() {
  return (
    <Suspense
      fallback={
        <PageSkeleton
          title="Calculator"
          subtitle="See what your portfolio could grow to, and what it would pay you each year."
         
        />
      }
    >
      <CalculatorDataLoader />
    </Suspense>
  );
}
