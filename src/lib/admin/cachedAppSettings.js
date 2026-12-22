import { cacheLife, cacheTag } from 'next/cache';
import { readDefaultLowCashTime } from './appSettings';
import { DEFAULT_LOW_CASH_TIME } from '@/lib/push/alertSchedule';
import { createAdminClient } from '@/lib/supabase/admin';

/** Cleared when the admin changes a default, so Settings shows the new one right away. */
export const APP_SETTINGS_TAG = 'app-settings';

/** The default low-cash time, kept between page loads so opening the app does not wait on it. */
export async function loadCachedDefaultLowCashTime() {
  'use cache';
  cacheTag(APP_SETTINGS_TAG);
  cacheLife('hours');
  const admin = createAdminClient();
  return admin ? readDefaultLowCashTime(admin) : DEFAULT_LOW_CASH_TIME;
}
