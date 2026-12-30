/**
 * Loading a V2 strategy's report for a member: the prices it needs, its saved days, and saving
 * finished days (intraday only). Shared by the page's routes and the alert job.
 */
import { loadSwingV2Data } from '@/lib/swing/data';
import { loadIntradayBars } from '@/lib/swing/intraday';
import { loadSavedDays, saveDays } from '@/lib/swing/history';
import { SWING_RUN_KEYS, intradayV2Report, swingV2Report } from '@/lib/swing/runs';

/** A V2 report ({ key } of RUN_KEYS) for a member's run settings, saving finished intraday days. */
export async function loadRunReport(key, run, { client, userId, now = Date.now(), cache = {} }) {
  if (SWING_RUN_KEYS.includes(key)) {
    cache.swing ||= loadSwingV2Data(now);
    return swingV2Report(key, await cache.swing, run, now);
  }
  cache.intraday ||= loadIntradayBars(now);
  const [bars, saved] = await Promise.all([
    cache.intraday,
    loadSavedDays(client, userId, key, run.start),
  ]);
  const { toSave, ...report } = intradayV2Report(bars, run, saved, now);
  await saveDays(client, userId, key, run.start, toSave);
  return report;
}
