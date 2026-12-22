import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { PortfolioBreakdownView } from '@/components/portfolio/PortfolioBreakdownView';
import {
  loadPrivatePortfolioCore,
  loadPrivateTransactions,
} from '@/lib/portfolio/privatePortfolio';

export const metadata = {
  title: 'Portfolio — UnifiedWealth',
};

async function PortfolioDataLoader() {
  // Kept per member in the browser, so the menu links load it before the page is opened.
  // The page shows once balances are in; the transaction history follows.
  const transactions = loadPrivateTransactions();
  const data = await loadPrivatePortfolioCore({ contributionEntries: false });

  return (
    <PortfolioBreakdownView
      accounts={data.accounts}
      holdings={data.holdings}
      snapshots={data.snapshots}
      transactionsPromise={transactions}
      fxRate={data.fxRate}
      isSample={data.isSample}
    />
  );
}

export default function PortfolioPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Portfolio" />}>
      <PortfolioDataLoader />
    </Suspense>
  );
}
