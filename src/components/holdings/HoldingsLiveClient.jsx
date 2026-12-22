'use client';

import { useSearchParams } from 'next/navigation';
import { useRefreshPages } from '@/lib/hooks/useRefreshPages';
import { HoldingsView } from './HoldingsView';

export function HoldingsLiveClient({
  initialHoldings,
  accounts,
  fxRate,
  isSample = false,
}) {
  const refreshPages = useRefreshPages();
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
    refreshPages();
  };

  const handleDeleteManualHolding = async (id) => {
    const res = await fetch(`/api/holdings/manual?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to delete manual holding.');
    }
    refreshPages();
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
