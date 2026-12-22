'use client';

import { useState } from 'react';
import { useRefreshPages } from '@/lib/hooks/useRefreshPages';
import { useArrived } from '@/lib/hooks/useArrived';
import { DashboardClient } from './DashboardClient';

export function DashboardLiveClient({
  accounts,
  holdings,
  transactionsPromise,
  snapshots,
  connections,
  fxRate,
  isSample = false,
}) {
  const refreshPages = useRefreshPages();
  const transactions = useArrived(transactionsPromise);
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
      refreshPages();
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
      // Only with a brokerage linked: there is nothing to sync without one
      onSyncAll={isSample || !(connections || []).some((c) => c.provider === 'snaptrade') ? undefined : handleSyncAll}
      syncing={syncing}
      syncMessage={syncMessage}
      syncWarnings={syncWarnings}
    />
  );
}
