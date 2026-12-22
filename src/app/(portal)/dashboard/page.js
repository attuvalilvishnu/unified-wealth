import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { DashboardLiveClient } from '@/components/dashboard/DashboardLiveClient';
import {
  loadPrivatePortfolioCore,
  loadPrivateTransactions,
} from '@/lib/portfolio/privatePortfolio';

export const metadata = {
  title: 'Dashboard — UnifiedWealth',
};

async function DashboardDataLoader() {
  // Kept per member in the browser, so the menu links load it before the page is opened.
  // The page shows once balances are in; the transaction history follows.
  const transactions = loadPrivateTransactions();
  const data = await loadPrivatePortfolioCore({ contributionEntries: false });

  return (
    <DashboardLiveClient
      accounts={data.accounts}
      holdings={data.holdings}
      transactionsPromise={transactions}
      snapshots={data.snapshots}
      connections={data.connections}
      fxRate={data.fxRate}
      isSample={data.isSample}
    />
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Dashboard" />}>
      <DashboardDataLoader />
    </Suspense>
  );
}
