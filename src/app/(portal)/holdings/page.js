import { Suspense } from 'react';
import { HoldingsLiveClient } from '@/components/holdings/HoldingsLiveClient';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Holdings — UnifiedWealth',
};

async function HoldingsDataLoader() {
  const ctx = await getAuthenticatedContext();
  const data = await loadPortalPortfolioData(ctx);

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
    <Suspense fallback={<div style={{ padding: 24, color: 'var(--text-muted)' }}>Loading holdings…</div>}>
      <HoldingsDataLoader />
    </Suspense>
  );
}
