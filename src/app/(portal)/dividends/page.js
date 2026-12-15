import { Suspense } from 'react';
import { DividendsView } from '@/components/dividends/DividendsView';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Dividends — UnifiedWealth',
};

async function DividendsDataLoader() {
  const ctx = await getAuthenticatedContext();
  const data = await loadPortalPortfolioData(ctx);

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
    <Suspense
      fallback={
        <div style={{ padding: 24, color: 'var(--text-muted)' }}>
          Loading dividends…
        </div>
      }
    >
      <DividendsDataLoader />
    </Suspense>
  );
}
