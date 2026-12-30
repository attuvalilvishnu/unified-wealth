/**
 * Loading a V2 strategy's report for a member: the prices it needs, its saved days, and saving
 * finished days (intraday only). Shared by the page's routes and the alert job.
 */
import { loadSwingV2Data } from '@/lib/swing/data';
import { loadIntradayBars } from '@/lib/swing/intraday';
import { loadSavedDays, saveDays } from '@/lib/swing/history';
import { loadArrivals, recordArrivals } from '@/lib/swing/arrivals';
import { easternDayOf } from '@/lib/swing/clock';
import { SWING_RUN_KEYS, intradayV2Report, swingV2Report } from '@/lib/swing/runs';
import { cachedSwingV2Estimates } from '@/lib/swing/estimatesCache';

// The 60 days of hourly bars read for the page cover a run started this recently
const RECENT_RUN_MS = 55 * 24 * 60 * 60 * 1000;

/** A V2 report ({ key } of RUN_KEYS) for a member's run settings, saving finished intraday days. */
export async function loadRunReport(
  key,
  run,
  { client, userId, now = Date.now(), cache = {}, log = false, withEstimates = true },
) {
  if (SWING_RUN_KEYS.includes(key)) {
    // Hourly prices only matter for open trades: a version not started needs the daily ones only
    const recentOnly = !withEstimates && run.start && now - Date.parse(run.start) < RECENT_RUN_MS;
    const data = recentOnly
      ? null
      : run.start
        ? (cache.swing ||= loadSwingV2Data(now))
        : (cache.swingDaily ||= loadSwingV2Data(now, { hourly: false }));
    // The page asks for the backtests apart, so its trades show without waiting for them; a run
    // started within the last 55 days needs only the last 60 days of hourly bars, read quickly
    if (!withEstimates) {
      const recent = run.start && now - Date.parse(run.start) < RECENT_RUN_MS;
      const prices = recent
        ? (cache.swingRecent ||= loadSwingV2Data(now, { recentHourly: true }))
        : data;
      return swingV2Report(key, await prices, run, now, {}, { log });
    }
    cache.estimates ||= cachedSwingV2Estimates();
    const [prices, estimates] = await Promise.all([data, cache.estimates]);
    return swingV2Report(key, prices, run, now, estimates, { log });
  }
  cache.intraday ||= loadIntradayBars(now);
  const [bars, saved] = await Promise.all([
    cache.intraday,
    loadSavedDays(client, userId, key, run.start),
  ]);
  const arrivals = run.start ? await liveArrivals(client, userId, key, bars, now) : null;
  const { toSave, ...report } = intradayV2Report(bars, run, saved, now, arrivals, { log });
  await saveDays(client, userId, key, run.start, toSave);
  return report;
}

/**
 * Today's bars recorded as seen now (a bar seen before keeps its first sighting), then every
 * sighting of today read back. Null when they cannot be kept or read (before migration 0031):
 * the run then buys at the next bar's open as before, and the page says arrival times are not
 * recorded.
 */
async function liveArrivals(client, userId, key, bars, now) {
  const day = easternDayOf(now);
  const recorded = await recordArrivals(client, userId, key, bars, day, now);
  if (!recorded.ok) return null;
  return loadArrivals(client, userId, key, day);
}
