import { cacheLife } from 'next/cache';
import { loadSwingV2Data } from '@/lib/swing/data';
import { swingV2Estimates } from '@/lib/swing/runs';

/**
 * Swing V2's 10-year backtests, worked out once a day and kept in the shared cache, so a page
 * does not wait about 10 seconds for 3 years of hourly prices and 8 replays. When some prices,
 * daily or hourly, could not be read, it is kept for an hour only and tried again.
 */
export async function cachedSwingV2Estimates() {
  'use cache: remote';
  const data = await loadSwingV2Data();
  cacheLife(data.failed.length || data.hourlyFailed?.length ? 'hours' : 'days');
  return swingV2Estimates(data);
}
