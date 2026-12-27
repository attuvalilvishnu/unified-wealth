import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { AccountsLiveClient } from '@/components/accounts/AccountsLiveClient';
import {
  loadPrivatePortfolioCore,
  loadPrivateTaxDrafts,
  loadPrivateTransactions,
} from '@/lib/portfolio/privatePortfolio';

export const metadata = {
  title: 'Accounts — UnifiedWealth',
};

async function AccountsDataLoader() {
  // Kept per member in the browser, so the menu links load it before the page is opened.
  // The page shows once balances are in; the transaction history follows.
  const transactions = loadPrivateTransactions();
  // For the spousal RRSPs, as the Tax page has them: not waited for
  const taxDrafts = loadPrivateTaxDrafts();
  const data = await loadPrivatePortfolioCore({ snapshots: false });

  return (
    <AccountsLiveClient
      connections={data.connections}
      accounts={data.accounts}
      holdings={data.holdings}
      transactionsPromise={transactions}
      taxDraftsPromise={taxDrafts}
      contributionEntries={data.contributionEntries}
      fxRate={data.fxRate}
      isSample={data.isSample}
    />
  );
}

export default function AccountsPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Accounts" />}>
      <AccountsDataLoader />
    </Suspense>
  );
}
