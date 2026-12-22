import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { DividendsView } from '@/components/dividends/DividendsView';
import { loadPrivatePortfolio } from '@/lib/portfolio/privatePortfolio';

export const metadata = {
  title: 'Dividends — UnifiedWealth',
};

async function DividendsDataLoader() {
  // Kept per member in the browser, so the menu links load it before the page is opened.
  const data = await loadPrivatePortfolio({ snapshots: false, contributionEntries: false });

  return (
    <DividendsView
      transactions={data.transactions}
      holdings={data.holdings}
      fxRate={data.fxRate}
      isSample={data.isSample}
    />
  );
}

export default function DividendsPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Dividends" />}>
      <DividendsDataLoader />
    </Suspense>
  );
}
