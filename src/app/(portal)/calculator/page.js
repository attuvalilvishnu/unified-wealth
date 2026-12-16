import { Suspense } from 'react';
import { CalculatorView } from '@/components/calculator/CalculatorView';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Calculator — UnifiedWealth',
};

async function CalculatorDataLoader() {
  const ctx = await getAuthenticatedContext();
  const data = await loadPortalPortfolioData(ctx);

  return (
    <CalculatorView
      accounts={data.accounts}
      holdings={data.holdings}
      transactions={data.transactions}
      snapshots={data.snapshots}
      contributionEntries={data.contributionEntries}
      fxRate={data.fxRate}
    />
  );
}

export default function CalculatorPage() {
  return (
    <Suspense
      fallback={
        <div style={{ padding: 24, color: 'var(--text-muted)' }}>
          Loading calculator…
        </div>
      }
    >
      <CalculatorDataLoader />
    </Suspense>
  );
}
