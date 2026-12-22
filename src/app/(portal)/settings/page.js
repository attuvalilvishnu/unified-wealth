import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { SettingsLiveClient } from '@/components/settings/SettingsLiveClient';
import { loadSettingsData } from '@/lib/portfolio/settingsData';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export const metadata = {
  title: 'Settings — UnifiedWealth',
};

async function SettingsDataLoader() {
  const ctx = await getAuthenticatedContext();
  return <SettingsLiveClient {...await loadSettingsData(ctx)} />;
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Settings" />}>
      <SettingsDataLoader />
    </Suspense>
  );
}
