import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { TransactionsView } from '@/components/transactions/TransactionsView';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Transactions — UnifiedWealth',
};

async function TransactionsDataLoader({
  initialAccountId,
  initialAccountType,
  initialBrokerage,
  initialActivity,
  initialTab,
}) {
  const ctx = await getAuthenticatedContext();
  const data = await loadPortalPortfolioData(ctx, { snapshots: false, contributionEntries: false });

  return (
    <TransactionsView
      key={
        [initialAccountId, initialAccountType, initialBrokerage, initialActivity, initialTab]
          .filter(Boolean)
          .join('|') || 'all'
      }
      transactions={data.transactions}
      accounts={data.accounts}
      fxRate={data.fxRate}
      isSample={data.isSample}
      initialAccountId={initialAccountId}
      initialAccountType={initialAccountType}
      initialBrokerage={initialBrokerage}
      initialActivity={initialActivity}
      initialTab={initialTab}
    />
  );
}

export default async function TransactionsPage({ searchParams }) {
  const { accountId, accountType, brokerage, activity, tab } = (await searchParams) || {};

  return (
    <Suspense fallback={<PageSkeleton />}>
      <TransactionsDataLoader
        initialAccountId={accountId}
        initialAccountType={accountType}
        initialBrokerage={brokerage}
        initialActivity={activity}
        initialTab={tab}
      />
    </Suspense>
  );
}
