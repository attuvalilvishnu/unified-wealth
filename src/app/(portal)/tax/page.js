import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { TaxCalculatorClient } from '@/components/tax/TaxCalculatorClient';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Tax Calculator — UnifiedWealth',
};

async function TaxDataLoader() {
  const ctx = await getAuthenticatedContext();
  const data = await loadPortalPortfolioData(ctx, { snapshots: false });

  return (
    <TaxCalculatorClient
      accounts={data.accounts}
      transactions={data.transactions}
      contributionEntries={data.contributionEntries}
      fxRate={data.fxRate}
      initialSavedDrafts={ctx.user?.user_metadata?.uwTaxDrafts || null}
    />
  );
}

export default function TaxPage() {
  return (
    <Suspense
      fallback={
        <PageSkeleton
          title="Tax refund"
          subtitle="See your refund or what you owe, from your T4 slip, RRSP, FHSA and other deductions."
         
        />
      }
    >
      <TaxDataLoader />
    </Suspense>
  );
}
