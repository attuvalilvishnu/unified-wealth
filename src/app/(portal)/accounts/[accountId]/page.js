import { Suspense } from 'react';
import { AccountDetailClient } from '@/components/accounts/AccountDetailClient';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Account Detail — UnifiedWealth',
};

async function AccountDetailLoader({ paramsPromise }) {
  const [{ accountId }, ctx] = await Promise.all([
    paramsPromise,
    getAuthenticatedContext(),
  ]);
  const data = await loadPortalPortfolioData(ctx);

  return (
    <AccountDetailClient
      accountId={decodeURIComponent(accountId || '')}
      accounts={data.accounts}
      holdings={data.holdings}
      transactions={data.transactions}
      contributionEntries={data.contributionEntries}
      fxRate={data.fxRate}
      isSample={data.isSample}
    />
  );
}

export default function AccountDetailPage({ params }) {
  return (
    <Suspense
      fallback={
        <div style={{ padding: 24, color: 'var(--text-muted)' }}>
          Loading account…
        </div>
      }
    >
      <AccountDetailLoader paramsPromise={params} />
    </Suspense>
  );
}
