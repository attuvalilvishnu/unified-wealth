'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DashboardClient } from './DashboardClient';

/** The value of a promise once it is in: null until then, and the last value while a newer one loads. */
function useArrived(promise) {
  const [value, setValue] = useState(null);
  useEffect(() => {
    let active = true;
    Promise.resolve(promise).then(
      (result) => active && setValue(result),
      () => active && setValue([])
    );
    return () => {
      active = false;
    };
  }, [promise]);
  return value;
}

export function DashboardLiveClient({
  accounts,
  holdings,
  transactionsPromise,
  snapshots,
  connections,
  fxRate,
  isSample = false,
}) {
  const router = useRouter();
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
      syncWarnings={syncWarnings}
    />
  );
}
