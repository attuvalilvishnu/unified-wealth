import { Suspense } from 'react';
import { LiabilitiesSection } from '@/components/accounts/LiabilitiesSection';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { getLatestUsdToCadRate } from '@/lib/currency/fx';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Liabilities — UnifiedWealth',
};

async function LiabilitiesLoader() {
  // Today's rate, so the loans show in US dollars with the page in USD
  // (the sign-in check, shared with the layout, makes the page per request)
  const ctx = await getAuthenticatedContext();
  const fxRate = await getLatestUsdToCadRate({ supabase: ctx?.supabase || null }).catch(() => null);
  return <LiabilitiesSection fxRate={fxRate} />;
}

export default function LiabilitiesPage() {
  return (
    <Suspense
      fallback={
        <PageSkeleton
          title="Liabilities"
          subtitle="What you owe: each loan's balance, where each payment goes and when it is paid off"
        />
      }
    >
      <LiabilitiesLoader />
    </Suspense>
  );
}
