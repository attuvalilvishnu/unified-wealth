import { cacheLife } from 'next/cache';
import { loadSwingV2Data, waitAtMost } from '@/lib/swing/data';
import { swingV2Estimates } from '@/lib/swing/runs';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const STUCK_MS = 2 * 60 * 1000;

/**
 * Swing V2's 10-year backtests, worked out once a day and kept in the shared cache, so a page
 * does not wait about 10 seconds for 3 years of hourly prices and 8 replays. When some prices,
 * daily or hourly, could not be read, it is kept for an hour only and tried again.
 */
export async function cachedSwingV2Estimates() {
  // The local dev server has no shared cache store, and its 'use cache: remote' left V2's pages
  // waiting for minutes: there the result is kept in memory instead
  if (process.env.NODE_ENV === 'development') return memoryEstimates();
  return sharedEstimates();
}

async function sharedEstimates() {
  'use cache: remote';
  const data = await loadSwingV2Data();
  cacheLife(data.failed.length || data.hourlyFailed?.length ? 'hours' : 'days');
  return swingV2Estimates(data);
}

// On globalThis, so an edit that reloads these files does not throw the day's result away
const kept = (globalThis.__swingV2Estimates ||= { entry: null });

/** The same result kept in this server's memory, one working-out shared by requests at once. */
function memoryEstimates(now = Date.now()) {
  const memory = kept.entry;
  // One still working after 2 minutes is stuck (its prices never arrived): started again
  const stuck = memory && !memory.done && now - memory.at > STUCK_MS;
  if (memory && !stuck && now - memory.at < memory.keep) {
    if (memory.done) return memory.promise;
    // Still being worked out: waited on until it would count as stuck, then worked out anew
    return waitAtMost(memory.promise, STUCK_MS - (now - memory.at), () =>
      memoryEstimates(Date.now()),
    );
  }
  const entry = { at: now, keep: DAY_MS, done: false };
  entry.promise = loadSwingV2Data().then((data) => {
    if (data.failed.length || data.hourlyFailed?.length) entry.keep = HOUR_MS;
    const value = swingV2Estimates(data);
    entry.done = true;
    return value;
  });
  entry.promise.catch(() => {
    if (kept.entry === entry) kept.entry = null;
  });
  kept.entry = entry;
  return entry.promise;
}
