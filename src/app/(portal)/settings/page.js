import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { SettingsLiveClient } from '@/components/settings/SettingsLiveClient';
import { listCraImports } from '@/lib/portfolio/contributions';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Settings — UnifiedWealth',
};

async function SettingsDataLoader() {
  const ctx = await getAuthenticatedContext();
  const data = await loadPortalPortfolioData(ctx);

  return (
    <SettingsLiveClient
      connections={data.connections}
      csvHistory={data.csvHistory}
      craImports={listCraImports(data.contributionEntries)}
      holdings={data.holdings.map(({ ticker, assetType, currency, currentPrice }) => ({
        ticker,
        assetType,
        currency,
        currentPrice,
      }))}
      isSample={data.isSample}
    />
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <SettingsDataLoader />
    </Suspense>
  );
}
