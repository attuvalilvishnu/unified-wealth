import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { AccountsLiveClient } from '@/components/accounts/AccountsLiveClient';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Accounts — UnifiedWealth',
};

async function AccountsDataLoader() {
  const ctx = await getAuthenticatedContext();
  const data = await loadPortalPortfolioData(ctx, { snapshots: false });

  return (
    <AccountsLiveClient
      connections={data.connections}
      accounts={data.accounts}
      holdings={data.holdings}
      transactions={data.transactions}
      contributionEntries={data.contributionEntries}
      fxRate={data.fxRate}
      isSample={data.isSample}
    />
  );
}

export default function AccountsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AccountsDataLoader />
    </Suspense>
  );
}
