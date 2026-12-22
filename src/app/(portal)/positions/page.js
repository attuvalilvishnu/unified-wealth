import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { HoldingsLiveClient } from '@/components/holdings/HoldingsLiveClient';
import { loadPrivatePortfolio } from '@/lib/portfolio/privatePortfolio';

export const metadata = {
  title: 'Positions — UnifiedWealth',
};

async function HoldingsDataLoader() {
  // Kept per member in the browser, so the menu links load it before the page is opened.
  const data = await loadPrivatePortfolio({
    transactions: false,
    snapshots: false,
    contributionEntries: false,
  });

  return (
    <HoldingsLiveClient
      initialHoldings={data.holdings}
      accounts={data.accounts}
      fxRate={data.fxRate}
      isSample={data.isSample}
    />
  );
}

export default function HoldingsPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Positions" />}>
      <HoldingsDataLoader />
    </Suspense>
  );
}
