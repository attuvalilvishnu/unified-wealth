/**
 * When the app first observed each completed 5-minute bar (migration 0031), so a live paper buy
 * fills at the first bar starting strictly after its signal was actually processed. This is the
 * app's own observation time: every bar in one price read gets the moment of that read, which is
 * when the app had it, not when the provider published it (that is not knowable from the data).
 * A row is written once and never changed; the first observation wins. Before the migration runs,
 * or when the table cannot be read, nothing is recorded and the run says so: no time is made up.
 */

import { nyMoment } from '@/lib/swing/clock';

export const ARRIVALS_TABLE = 'paper_bar_arrivals';

const key = (symbol, startSec) => `${symbol}|${startSec}`;

/** The completed bars of one New York day as arrival rows, first seen at `seenAt` (ms). */
export function arrivalRows(bars, day, seenAt) {
  const rows = [];
  for (const [symbol, days] of Object.entries(bars || {})) {
    for (const b of days?.[day] || []) {
      rows.push({
        symbol,
        bar_timestamp: new Date(b.t * 1000).toISOString(),
        first_seen_at: new Date(seenAt).toISOString(),
      });
    }
  }
  return rows;
}

/**
 * Records the day's bars as seen at `seenAt`. A bar seen before keeps its first sighting (the
 * insert skips it). Returns { ok, error }.
 */
export async function recordArrivals(client, userId, strategy, bars, day, seenAt) {
  if (!client || !userId) return { ok: false, error: 'not signed in' };
  const rows = arrivalRows(bars, day, seenAt).map((r) => ({
    user_id: userId,
    strategy,
    ...r,
  }));
  if (!rows.length) return { ok: true };
  try {
    const { error } = await client.from(ARRIVALS_TABLE).upsert(rows, {
      onConflict: 'user_id,strategy,symbol,bar_timestamp',
      ignoreDuplicates: true,
    });
    return error ? { ok: false, error: error.message } : { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

const PAGE = 1000;

/**
 * A New York day ('YYYY-MM-DD') as the UTC moments it runs between, midnight to midnight in New
 * York, summer time included: { from, to } ISO. Bare dates would be read as midnight in the
 * database's own time zone, not New York's.
 */
export function newYorkDayBounds(day) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return { from: nyMoment(day, '00:00'), to: nyMoment(d.toISOString().slice(0, 10), '00:00') };
}

/**
 * The first observations of a New York day's bars as a Map of 'SYM|barStartSeconds' to ms, read
 * page by page in a fixed order so none is cut off; null when they cannot all be read (the table
 * is missing, or a read failed).
 */
export async function loadArrivals(client, userId, strategy, day) {
  if (!client || !userId) return null;
  const { from: dayStart, to: dayEnd } = newYorkDayBounds(day);
  try {
    const rows = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await client
        .from(ARRIVALS_TABLE)
        .select('symbol, bar_timestamp, first_seen_at')
        .eq('user_id', userId)
        .eq('strategy', strategy)
        .gte('bar_timestamp', dayStart)
        .lt('bar_timestamp', dayEnd)
        .order('bar_timestamp', { ascending: true })
        .order('symbol', { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) return null;
      rows.push(...(data || []));
      if (!data || data.length < PAGE) break;
    }
    return arrivalMap(rows);
  } catch {
    return null;
  }
}

/**
 * Every first observation from New York day `fromDay` to `toDay`, both included, as loadArrivals
 * gives one day's; null when they cannot all be read. For the trial export.
 */
export async function loadArrivalsBetween(client, userId, strategy, fromDay, toDay) {
  if (!client || !userId) return null;
  const from = newYorkDayBounds(fromDay).from;
  const to = newYorkDayBounds(toDay).to;
  try {
    const rows = [];
    for (let at = 0; ; at += PAGE) {
      const { data, error } = await client
        .from(ARRIVALS_TABLE)
        .select('symbol, bar_timestamp, first_seen_at')
        .eq('user_id', userId)
        .eq('strategy', strategy)
        .gte('bar_timestamp', from)
        .lt('bar_timestamp', to)
        .order('bar_timestamp', { ascending: true })
        .order('symbol', { ascending: true })
        .range(at, at + PAGE - 1);
      if (error) return null;
      rows.push(...(data || []));
      if (!data || data.length < PAGE) break;
    }
    return arrivalMap(rows);
  } catch {
    return null;
  }
}

/** Rows of { symbol, bar_timestamp, first_seen_at } as the Map the replay reads. */
export function arrivalMap(rows) {
  const map = new Map();
  for (const r of rows || []) {
    const k = key(r.symbol, Date.parse(r.bar_timestamp) / 1000);
    const seen = Date.parse(r.first_seen_at);
    // Should two ever disagree, the earlier sighting stands
    if (!map.has(k) || seen < map.get(k)) map.set(k, seen);
  }
  return map;
}

/** When the app first observed a bar (its symbol and start in seconds), in ms; null if none. */
export const firstSeen = (arrivals, symbol, startSec) =>
  arrivals?.get(key(symbol, startSec)) ?? null;
