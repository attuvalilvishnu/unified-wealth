'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { DashboardClient } from './DashboardClient';

export function DashboardLiveClient({
  accounts,
  holdings,
  transactions,
  snapshots,
  connections,
  fxRate,
  isSample = false,
}) {
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');

  const handleSyncAll = async () => {
    setSyncing(true);
    setSyncMessage('');
    try {
      const res = await fetch('/api/snaptrade/sync', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Brokerage sync failed.');
      }
      const warnSuffix =
        Array.isArray(data.warnings) && data.warnings.length > 0
          ? ` (${data.warnings.length} warning${data.warnings.length === 1 ? '' : 's'})`
          : '';
      setSyncMessage(
        `Synced ${data.accountsSynced || 0} accounts and ${data.holdingsSynced || 0} holdings${warnSuffix}.`
      );
      router.refresh();
    } catch (err) {
      setSyncMessage(err.message || 'Unable to sync brokerages.');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <DashboardClient
      accounts={accounts}
      holdings={holdings}
      transactions={transactions}
      snapshots={snapshots}
      connections={connections}
      fxRate={fxRate}
      isSample={isSample}
      onSyncAll={isSample ? undefined : handleSyncAll}
      syncing={syncing}
      syncMessage={syncMessage}
    />
  );
}
