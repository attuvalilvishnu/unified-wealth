'use client';

import { usePreferences } from '@/components/layout/PreferencesContext';
import { SettingsView } from './SettingsView';

/** The /settings page, for a direct link. Within the app Settings opens as a window. */
export function SettingsLiveClient(props) {
  const { user, saveProfile } = usePreferences();
  return <SettingsView {...props} onSavePreferences={user?.id ? saveProfile : undefined} />;
}
