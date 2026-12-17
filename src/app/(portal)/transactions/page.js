import { Suspense } from 'react';
import { TransactionsView } from '@/components/transactions/TransactionsView';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Transactions — UnifiedWealth',
};

async function TransactionsDataLoader() {
  const ctx = await getAuthenticatedContext();
  const data = await loadPortalPortfolioData(ctx);

  return (
    <TransactionsView
      transactions={data.transactions}
      accounts={data.accounts}
      fxRate={data.fxRate}
      isSample={data.isSample}
    />
  );
}

export default function TransactionsPage() {
  return (
    <Suspense fallback={<div style={{ padding: 24, color: 'var(--text-muted)' }}>Loading transactions…</div>}>
      <TransactionsDataLoader />
    </Suspense>
  );
}
