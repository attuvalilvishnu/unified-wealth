'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { CsvImportModal } from '@/components/brokerage/CsvImportModal';
import { AccountsView } from './AccountsView';

export function AccountsLiveClient({
  connections,
  accounts,
  isSample = false,
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [csvOpen, setCsvOpen] = useState(() => searchParams?.get('action') === 'csv');

  const handleConnectBrokerage = async (reconnectConnectionId = null) => {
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

  const handleSyncAll = async () => {
    const res = await fetch('/api/snaptrade/sync', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Brokerage sync failed.');
    }
    router.refresh();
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
    router.refresh();
  };

  return (
    <>
      <AccountsView
        connections={connections}
        accounts={accounts}
        isSample={isSample}
        onConnectBrokerage={isSample ? undefined : handleConnectBrokerage}
        onSyncAll={isSample ? undefined : handleSyncAll}
        onDisconnect={isSample ? undefined : handleDisconnect}
        onOpenCsvModal={isSample ? undefined : () => setCsvOpen(true)}
      />

      {!isSample && (
        <CsvImportModal
          open={csvOpen}
          onClose={() => setCsvOpen(false)}
          onImported={() => {
            router.refresh();
          }}
        />
      )}
    </>
  );
}
