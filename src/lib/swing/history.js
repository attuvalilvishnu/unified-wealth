/**
 * Saved paper trading days (migration 0030): each finished day of an intraday run, with its
 * value and trades, so the record outlives Yahoo's 60 days of 5-minute prices and a day once
 * saved never changes. Rows belong to one member, one strategy and one run (its start).
 */

export const HISTORY_TABLE = 'paper_strategy_days';

/** A run's saved days, oldest first ([] when none, or before the migration has run). */
export async function loadSavedDays(client, userId, strategy, runStart) {
  if (!client || !userId || !runStart) return [];
  const { data, error } = await client
    .from(HISTORY_TABLE)
    .select('day, equity, return_pct, trades')
    .eq('user_id', userId)
    .eq('strategy', strategy)
    .eq('run_start', runStart)
    .order('day', { ascending: true });
  if (error) return [];
  return data || [];
}

/** Saves finished days not saved yet; a day already saved is kept as it was. */
export async function saveDays(client, userId, strategy, runStart, rows) {
  if (!client || !userId || !runStart || !rows?.length) return { saved: 0 };
  const { error } = await client.from(HISTORY_TABLE).upsert(
    rows.map((r) => ({
      user_id: userId,
      strategy,
      run_start: runStart,
      day: r.day,
      equity: r.equity ?? null,
      return_pct: r.return_pct,
      trades: r.trades ?? [],
    })),
    { onConflict: 'user_id,strategy,run_start,day', ignoreDuplicates: true },
  );
  return error ? { saved: 0, error: error.message } : { saved: rows.length };
}

/** Clears every saved day of a strategy, when its run is stopped and cleared. */
export async function clearSavedDays(client, userId, strategy) {
  if (!client || !userId) return;
  await client.from(HISTORY_TABLE).delete().eq('user_id', userId).eq('strategy', strategy);
}
