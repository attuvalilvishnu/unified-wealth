import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { TransactionsView } from '@/components/transactions/TransactionsView';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Transactions — UnifiedWealth',
};

async function TransactionsDataLoader({ initialAccountId, initialAccountType }) {
  const ctx = await getAuthenticatedContext();
  const data = await loadPortalPortfolioData(ctx);

  return (
    <TransactionsView
      key={initialAccountId || initialAccountType || 'all'}
      transactions={data.transactions}
      accounts={data.accounts}
      fxRate={data.fxRate}
      isSample={data.isSample}
      initialAccountId={initialAccountId}
      initialAccountType={initialAccountType}
    />
  );
}

export default async function TransactionsPage({ searchParams }) {
  const { accountId, accountType } = (await searchParams) || {};

  return (
    <Suspense fallback={<PageSkeleton />}>
      <TransactionsDataLoader initialAccountId={accountId} initialAccountType={accountType} />
    </Suspense>
  );
}
