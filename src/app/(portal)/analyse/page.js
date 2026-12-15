import { Suspense } from 'react';
import { StockAnalyseClient } from '@/components/analyse/StockAnalyseClient';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Analyse & Compare — UnifiedWealth',
};

async function AnalyseDataLoader() {
  const ctx = await getAuthenticatedContext();
  const data = await loadPortalPortfolioData(ctx);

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
    <Suspense
      fallback={
        <div style={{ padding: 24, color: 'var(--text-muted)' }}>
          Loading stock &amp; ETF analyser…
        </div>
      }
    >
      <AnalyseDataLoader />
    </Suspense>
  );
}
