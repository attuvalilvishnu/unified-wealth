'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { DashboardClient } from './DashboardClient';

export function DashboardLiveClient({
  accounts,
  holdings,
  transactions,
  snapshots,
  contributionEntries = [],
  connections,
  fxRate,
  isSample = false,
}) {
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const [syncWarnings, setSyncWarnings] = useState([]);

  const handleSyncAll = async () => {
    setSyncing(true);
    setSyncMessage('');
    setSyncWarnings([]);
    try {
      const res = await fetch('/api/snaptrade/sync', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Brokerage sync failed.');
      }
      setSyncMessage(
        `Synced ${data.accountsSynced || 0} accounts and ${data.holdingsSynced || 0} holdings.`
      );
      setSyncWarnings(Array.isArray(data.warnings) ? data.warnings : []);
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
      contributionEntries={contributionEntries}
      connections={connections}
      fxRate={fxRate}
      isSample={isSample}
      onSyncAll={isSample ? undefined : handleSyncAll}
      syncing={syncing}
      syncMessage={syncMessage}
      syncWarnings={syncWarnings}
    />
  );
}
