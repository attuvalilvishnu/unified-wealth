import { Suspense } from 'react';
import { PortfolioBreakdownView } from '@/components/portfolio/PortfolioBreakdownView';
import { fetchLiveQuotesBatch } from '@/lib/market/instrumentMarketData';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Portfolio — UnifiedWealth',
};

async function PortfolioDataLoader() {
  const ctx = await getAuthenticatedContext();
  const data = await loadPortalPortfolioData(ctx);

  let initialLiveQuotes = {};
  if (!data.isSample && data.holdings?.length > 0) {
    const tickers = Array.from(
      new Set(
        data.holdings
          .filter((h) => String(h.assetType || '').toUpperCase() !== 'CASH')
          .map((h) => String(h.ticker || '').trim().toUpperCase())
          .filter(Boolean)
      )
    );
    if (tickers.length > 0) {
      try {
        initialLiveQuotes = await Promise.race([
          fetchLiveQuotesBatch(tickers),
          new Promise((resolve) => setTimeout(() => resolve({}), 2500)),
        ]);
      } catch {
        initialLiveQuotes = {};
      }
    }
  }

  return (
    <PortfolioBreakdownView
      accounts={data.accounts}
      holdings={data.holdings}
      snapshots={data.snapshots}
      transactions={data.transactions}
      fxRate={data.fxRate}
      isSample={data.isSample}
      initialLiveQuotes={initialLiveQuotes}
    />
  );
}

export default function PortfolioPage() {
  return (
    <Suspense
      fallback={
        <div style={{ padding: 24, color: 'var(--text-muted)' }}>
          Loading portfolio…
        </div>
      }
    >
      <PortfolioDataLoader />
    </Suspense>
  );
}
