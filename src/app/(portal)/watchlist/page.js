import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { WatchlistClient } from '@/components/watchlist/WatchlistClient';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Watchlist — UnifiedWealth',
};

async function WatchlistDataLoader() {
  const ctx = await getAuthenticatedContext();
  const data = await loadPortalPortfolioData(ctx);

  return (
    <WatchlistClient
      holdings={data.holdings.map((holding) => ({
        ticker: holding.ticker,
        name: holding.securityName || holding.name || '',
        assetType: holding.assetType,
        currency: holding.currency,
        currentPrice: holding.currentPrice,
      }))}
    />
  );
}

export default function WatchlistPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <WatchlistDataLoader />
    </Suspense>
  );
}
