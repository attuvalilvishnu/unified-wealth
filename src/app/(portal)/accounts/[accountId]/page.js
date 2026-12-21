import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { AccountDetailClient } from '@/components/accounts/AccountDetailClient';
import { CashView } from '@/components/accounts/CashView';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Account Detail — UnifiedWealth',
};

async function AccountDetailLoader({ paramsPromise }) {
  const [{ accountId }, ctx] = await Promise.all([
    paramsPromise,
    getAuthenticatedContext(),
  ]);
  const data = await loadPortalPortfolioData(ctx, { snapshots: false });

  if (accountId === 'cash') {
    return (
      <CashView
        accounts={data.accounts}
        holdings={data.holdings}
        transactions={data.transactions}
        fxRate={data.fxRate}
      />
    );
  }

  return (
    <AccountDetailClient
      accountId={decodeURIComponent(accountId || '')}
      accounts={data.accounts}
      holdings={data.holdings}
      transactions={data.transactions}
      contributionEntries={data.contributionEntries}
      fxRate={data.fxRate}
      isSample={data.isSample}
    />
  );
}

export default function AccountDetailPage({ params }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AccountDetailLoader paramsPromise={params} />
    </Suspense>
  );
}
