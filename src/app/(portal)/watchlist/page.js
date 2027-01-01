import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { WatchlistClient } from '@/components/watchlist/WatchlistClient';
import { loadPrivatePortfolio } from '@/lib/portfolio/privatePortfolio';

export const metadata = {
  title: 'Watchlist — UnifiedWealth',
};

async function WatchlistDataLoader() {
  // Kept per member in the browser, so the menu links load it before the page is opened.
  const data = await loadPrivatePortfolio({
    transactions: false,
    snapshots: false,
    contributionEntries: false,
  });

  return (
    <WatchlistClient
      holdings={data.holdings.map((holding) => ({
        ticker: holding.ticker,
        securityName: holding.securityName,
        assetType: holding.assetType,
        currency: holding.currency,
        currentPrice: holding.currentPrice,
      }))}
      fxRate={data.fxRate}
    />
  );
}

export default function WatchlistPage() {
  return (
    <Suspense
      fallback={
        <PageSkeleton
          title="Watchlist"
          subtitle="Stocks and ETFs you follow, with their price alerts"
         
        />
      }
    >
      <WatchlistDataLoader />
    </Suspense>
  );
}
