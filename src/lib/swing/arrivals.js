/**
 * When the app first saw each completed 5-minute bar (migration 0031), so a live paper buy fills
 * at the first bar opening strictly after its signal was actually processed. A row is written
 * once and never changed; the first sighting wins. Before the migration runs, or when the table
 * cannot be read, nothing is recorded and the run says so: no arrival time is ever made up.
 */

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

/**
 * The day's first sightings as a Map of 'SYM|barStartSeconds' to ms, or null when they cannot
 * be read (the table is missing, or the read failed).
 */
export async function loadArrivals(client, userId, strategy, day, nextDay) {
  if (!client || !userId) return null;
  try {
    const { data, error } = await client
      .from(ARRIVALS_TABLE)
      .select('symbol, bar_timestamp, first_seen_at')
      .eq('user_id', userId)
      .eq('strategy', strategy)
      .gte('bar_timestamp', day)
      .lt('bar_timestamp', nextDay)
      .limit(5000);
    if (error) return null;
    return arrivalMap(data);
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

/** When a bar (its symbol and start in seconds) was first seen, in ms; null when not recorded. */
export const firstSeen = (arrivals, symbol, startSec) =>
  arrivals?.get(key(symbol, startSec)) ?? null;
