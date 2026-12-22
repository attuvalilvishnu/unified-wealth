import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { TransactionsFromUrl } from '@/components/transactions/TransactionsFromUrl';
import { loadPrivatePortfolio } from '@/lib/portfolio/privatePortfolio';

export const metadata = {
  title: 'Transactions — UnifiedWealth',
};

async function TransactionsDataLoader() {
  // Kept per member in the browser, so the menu links load it before the page is opened.
  const data = await loadPrivatePortfolio({ snapshots: false, contributionEntries: false });

  return (
    <TransactionsFromUrl
      transactions={data.transactions}
      accounts={data.accounts}
      fxRate={data.fxRate}
      isSample={data.isSample}
    />
  );
}

export default function TransactionsPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Transactions" />}>
      <TransactionsDataLoader />
    </Suspense>
  );
}
