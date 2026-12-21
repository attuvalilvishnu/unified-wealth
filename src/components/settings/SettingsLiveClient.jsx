'use client';

import { useRouter } from 'next/navigation';
import { SettingsView } from './SettingsView';

export function SettingsLiveClient({
  connections,
  csvHistory,
  craImports,
  holdings,
  isSample = false,
}) {
  const router = useRouter();

  const handleSavePreferences = async (payload) => {
    const res = await fetch('/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Unable to update settings.');
    }
    router.refresh();
  };

  return (
    <SettingsView
      connections={connections}
      csvHistory={csvHistory}
      craImports={craImports}
      holdings={holdings}
      onSavePreferences={isSample ? undefined : handleSavePreferences}
    />
  );
}
