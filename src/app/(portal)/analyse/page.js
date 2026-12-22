import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { StockAnalyseClient } from '@/components/analyse/StockAnalyseClient';
import { loadPrivatePortfolio } from '@/lib/portfolio/privatePortfolio';

export const metadata = {
  title: 'Analyse & Compare — UnifiedWealth',
};

async function AnalyseDataLoader() {
  // Kept per member in the browser, so the menu links load it before the page is opened.
  const data = await loadPrivatePortfolio({
    transactions: false,
    snapshots: false,
    contributionEntries: false,
  });

  return (
    <StockAnalyseClient
      holdings={data.holdings}
      accounts={data.accounts}
      fxRate={data.fxRate}
      isSample={data.isSample}
    />
  );
}

export default function AnalysePage() {
  return (
    <Suspense fallback={<PageSkeleton title="Analyse" />}>
      <AnalyseDataLoader />
    </Suspense>
  );
}
