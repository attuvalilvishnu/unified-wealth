/**
 * Reads saved paper-account history from the `trading` schema (read-only).
 *
 * Uses the signed-in user's Supabase session, so row-level security applies; the user ID
 * filter is a second guard. Never pass a service-role client here.
 * The same file is used in unifiedwealth-trading and unified-wealth.
 */

const PAGE = 1000; // Supabase returns at most 1000 rows per request
const MAX_PAGES = 9; // one year of hourly snapshots
const DAY_MS = 86_400_000;
const HOURLY_DAYS = 30;

const number = (value) => (value === null || value === undefined || value === '' ? null : Number(value));

function rows({ data, error }, what) {
  if (error) throw new Error(`Could not read ${what} (${error.code || 'unknown'}).`);
  return data || [];
}

/** Newest first in, oldest first out: hourly for 30 days, then the last value of each day. */
export function toPoints(snapshots, now = Date.now()) {
  const days = new Set();
  const points = [];
  for (const row of snapshots) {
    const value = number(row.net_liquidation);
    if (value === null) continue;
    if (now - new Date(row.captured_at).getTime() > HOURLY_DAYS * DAY_MS) {
      const day = new Date(row.captured_at).toISOString().slice(0, 10);
      if (days.has(day)) continue;
      days.add(day);
    }
    points.push({ at: row.captured_at, value });
  }
  return points.reverse();
}

async function loadSnapshots(db, userId, accountId, since) {
  const all = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const batch = rows(
      await db
        .from('account_snapshots')
        .select('captured_at, net_liquidation')
        .eq('user_id', userId)
        .eq('broker_account_id', accountId)
        .gte('captured_at', since)
        .order('captured_at', { ascending: false })
        .range(page * PAGE, (page + 1) * PAGE - 1),
      'account history'
    );
    all.push(...batch);
    if (batch.length < PAGE) break;
  }
  return all;
}

async function loadLatest(db, userId, accountId) {
  const [latest] = rows(
    await db
      .from('account_snapshots')
      .select('*')
      .eq('user_id', userId)
      .eq('broker_account_id', accountId)
      .order('captured_at', { ascending: false })
      .limit(1),
    'the latest snapshot'
  );
  if (!latest) return null;
  const positions = rows(
    await db
      .from('position_snapshots')
      .select('id, symbol, description, currency, quantity, average_cost, market_price, market_value, unrealized_pnl')
      .eq('user_id', userId)
      .eq('account_snapshot_id', latest.id)
      .order('symbol'),
    'saved positions'
  );
  return {
    capturedAt: latest.captured_at,
    netLiquidation: number(latest.net_liquidation),
    availableFunds: number(latest.available_funds),
    totalCashValue: number(latest.total_cash_value),
    unrealizedPnL: number(latest.unrealized_pnl),
    positions: positions.map((p) => ({
      id: p.id,
      symbol: p.symbol,
      description: p.description,
      currency: p.currency,
      quantity: number(p.quantity),
      averageCost: number(p.average_cost),
      marketPrice: number(p.market_price),
      marketValue: number(p.market_value),
      unrealizedPnL: number(p.unrealized_pnl),
    })),
  };
}

/** Paper accounts with up to one year of saved values. Contains masked IDs only. */
export async function loadAccountHistory(supabase, userId, { now = Date.now() } = {}) {
  const db = supabase.schema('trading');
  const accounts = rows(
    await db
      .from('broker_accounts')
      .select('id, masked_account_id, account_type, base_currency')
      .eq('user_id', userId)
      .eq('environment', 'PAPER')
      .order('created_at'),
    'paper accounts'
  );
  const since = new Date(now - 365 * DAY_MS).toISOString();
  return Promise.all(
    accounts.map(async (account) => {
      const [snapshots, latest] = await Promise.all([
        loadSnapshots(db, userId, account.id, since),
        loadLatest(db, userId, account.id),
      ]);
      return {
        id: account.id,
        maskedId: account.masked_account_id,
        accountType: account.account_type,
        currency: account.base_currency || 'CAD',
        points: toPoints(snapshots, now),
        latest,
      };
    })
  );
}
