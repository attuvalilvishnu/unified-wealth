/**
 * Loading a V2 strategy's report for a member: the prices it needs, its saved days, and saving
 * finished days (intraday only). Shared by the page's routes and the alert job.
 */
import { loadSwingV2Data } from '@/lib/swing/data';
import { loadIntradayBars } from '@/lib/swing/intraday';
import { loadSavedDays, saveDays } from '@/lib/swing/history';
import { SWING_RUN_KEYS, intradayV2Report, swingV2Report } from '@/lib/swing/runs';
import { cachedSwingV2Estimates } from '@/lib/swing/estimatesCache';

/** A V2 report ({ key } of RUN_KEYS) for a member's run settings, saving finished intraday days. */
export async function loadRunReport(key, run, { client, userId, now = Date.now(), cache = {} }) {
  if (SWING_RUN_KEYS.includes(key)) {
    // Hourly prices only matter for open trades: a version not started needs the daily ones only
    const data = run.start
      ? (cache.swing ||= loadSwingV2Data(now))
      : (cache.swingDaily ||= loadSwingV2Data(now, { hourly: false }));
    cache.estimates ||= cachedSwingV2Estimates();
    const [prices, estimates] = await Promise.all([data, cache.estimates]);
    return swingV2Report(key, prices, run, now, estimates);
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
