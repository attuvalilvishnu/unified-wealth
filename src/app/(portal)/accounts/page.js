import { Suspense } from 'react';
import { AccountsLiveClient } from '@/components/accounts/AccountsLiveClient';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Accounts — UnifiedWealth',
};

async function AccountsDataLoader() {
  const ctx = await getAuthenticatedContext();
  const data = await loadPortalPortfolioData(ctx);

  return (
    <AccountsLiveClient
      connections={data.connections}
      accounts={data.accounts}
      transactions={data.transactions}
      contributionEntries={data.contributionEntries}
      fxRate={data.fxRate}
      isSample={data.isSample}
    />
  );
}

export default function AccountsPage() {
  return (
    <Suspense fallback={<div style={{ padding: 24, color: 'var(--text-muted)' }}>Loading accounts…</div>}>
      <AccountsDataLoader />
    </Suspense>
  );
}
