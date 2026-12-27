'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useRefreshPages } from '@/lib/hooks/useRefreshPages';
import { useArrived } from '@/lib/hooks/useArrived';
import { CsvImportModal } from '@/components/brokerage/CsvImportModal';
import { useBrokerAccess } from '@/components/brokerage/useBrokerAccess';
import { AccountsView } from './AccountsView';

export function AccountsLiveClient({
  connections,
  accounts,
  holdings = [],
  transactions = [],
  // When given, the page shows before the history is in, and fills it in when it arrives.
  transactionsPromise,
  // The Tax page's saved drafts, for the spousal RRSPs in the RRSP room
  taxDraftsPromise,
  contributionEntries = [],
  fxRate = null,
  isSample = false,
}) {
  const router = useRouter();
  // Linking a brokerage is by the admin's OK: without it, the connect buttons stay hidden.
  // Brokerage by brokerage: a new link opens straight to an approved one.
  const broker = useBrokerAccess({ defaultAccess: 'allowed' });
  const canConnect = broker.anyBrokerage || broker.approved.length > 0;
  const refreshPages = useRefreshPages();
  const streamedTransactions = useArrived(transactionsPromise);
  const taxDrafts = useArrived(taxDraftsPromise);
  const searchParams = useSearchParams();
  const [csvOpen, setCsvOpen] = useState(() => searchParams?.get('action') === 'csv');
  const [autoSyncError, setAutoSyncError] = useState('');
  const autoSyncedRef = useRef(false);

  const runSyncRequest = async () => {
    const res = await fetch('/api/snaptrade/sync', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Brokerage sync failed.');
    }
    refreshPages();
    if (Array.isArray(data.warnings) && data.warnings.length > 0 && data.accountsSynced === 0) {
      throw new Error(data.warnings[0]);
    }
  };

  const handleSyncAll = async () => {
    setAutoSyncError('');
    await runSyncRequest();
  };

  useEffect(() => {
    if (isSample || autoSyncedRef.current) return;
    if (searchParams?.get('connected') !== '1') return;
    autoSyncedRef.current = true;
    runSyncRequest()
      .then(() => {
        router.replace('/accounts');
      })
      .catch((err) => {
        setAutoSyncError(err.message || 'Brokerage sync failed.');
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSample, searchParams]);

  const handleConnectBrokerage = async (reconnectConnectionId = null) => {
    if (!reconnectConnectionId) {
      broker.connect();
      return;
    }
    const res = await fetch('/api/snaptrade/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        reconnectConnectionId ? { reconnectConnectionId } : {}
      ),
    });
    const data = await res.json();
    if (!res.ok || !data.redirectURI) {
      throw new Error(data.error || 'Unable to start SnapTrade connection.');
    }
    window.location.assign(data.redirectURI);
  };

  const handleDisconnect = async (connectionId) => {
    const res = await fetch('/api/snaptrade/disconnect', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ connectionId }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to disconnect brokerage.');
    }
    refreshPages();
  };

  return (
    <>
      {autoSyncError && (
        <div style={{ margin: '0 0 16px', padding: '12px 16px', borderRadius: 10, background: 'rgba(239, 68, 68, 0.12)', color: '#fca5a5', border: '1px solid rgba(239, 68, 68, 0.3)' }}>
          {autoSyncError}
        </div>
      )}
      <AccountsView
        initialCraUploadOpen={searchParams?.get('action') === 'cra'}
        // Other pages keep a copy of the contributions, so they are loaded again.
        onContributionsSaved={isSample ? undefined : () => refreshPages()}
        connections={connections}
        accounts={accounts}
        holdings={holdings}
        transactions={transactionsPromise ? streamedTransactions : transactions}
        initialTab={searchParams?.get('tab')}
        contributionEntries={contributionEntries}
        taxDrafts={taxDrafts && !Array.isArray(taxDrafts) ? taxDrafts : null}
        fxRate={fxRate}
        isSample={isSample}
        onConnectBrokerage={isSample || !canConnect ? undefined : handleConnectBrokerage}
        onSyncAll={isSample ? undefined : handleSyncAll}
        onDisconnect={isSample ? undefined : handleDisconnect}
        onOpenCsvModal={isSample ? undefined : () => setCsvOpen(true)}
      />

      {broker.error && (
        <p role="alert" style={{ color: 'var(--accent-red-text)', fontSize: 13 }}>
          {broker.error}
        </p>
      )}
      {broker.modals}
      {!isSample && (
        <CsvImportModal
          open={csvOpen}
          accounts={accounts}
          onClose={() => setCsvOpen(false)}
          onImported={() => {
            refreshPages();
          }}
        />
      )}
    </>
  );
}
