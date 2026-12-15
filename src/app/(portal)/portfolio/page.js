import { Suspense } from 'react';
import { PortfolioBreakdownView } from '@/components/portfolio/PortfolioBreakdownView';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Portfolio — UnifiedWealth',
};

async function PortfolioDataLoader() {
  const ctx = await getAuthenticatedContext();
  const data = await loadPortalPortfolioData(ctx);

  return (
    <PortfolioBreakdownView
      accounts={data.accounts}
      holdings={data.holdings}
      snapshots={data.snapshots}
      transactions={data.transactions}
      fxRate={data.fxRate}
      isSample={data.isSample}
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
