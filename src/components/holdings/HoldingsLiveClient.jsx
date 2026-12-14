'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { HoldingsView } from './HoldingsView';

export function HoldingsLiveClient({
  initialHoldings,
  accounts,
  fxRate,
  isSample = false,
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialOpenAdd = searchParams?.get('action') === 'add';

  const handleAddManualHolding = async (payload) => {
    const res = await fetch('/api/holdings/manual', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to save manual holding.');
    }
    router.refresh();
  };

  const handleDeleteManualHolding = async (id) => {
    const res = await fetch(`/api/holdings/manual?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to delete manual holding.');
    }
    router.refresh();
  };

  return (
    <HoldingsView
      initialHoldings={initialHoldings}
      accounts={accounts}
      fxRate={fxRate}
      isSample={isSample}
      initialOpenAdd={initialOpenAdd}
      onAddManualHolding={isSample ? undefined : handleAddManualHolding}
      onDeleteManualHolding={isSample ? undefined : handleDeleteManualHolding}
    />
  );
}
