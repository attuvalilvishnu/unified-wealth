import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getSnapTradeConfig } from '@/lib/snaptrade/client';
import { syncSnapTradePortfolio } from '@/lib/snaptrade/sync';
import { recordPortfolioSnapshot } from '@/lib/portfolio/snapshots';

const MIN_INTERVAL_MS = 25 * 60 * 1000; // 25-minute cooldown between cron runs

async function handleCronSync(request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) {
    return NextResponse.json(
      { error: 'CRON_SECRET is not configured.' },
      { status: 503 }
    );
  }

  const authHeader = request.headers.get('authorization') || '';
  if (authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = createAdminClient();
  if (!supabase) {
    return NextResponse.json(
      { error: 'Supabase admin client is not configured.' },
      { status: 503 }
    );
  }

  if (!getSnapTradeConfig().configured) {
    return NextResponse.json(
      { error: 'SnapTrade API credentials are not configured.' },
      { status: 503 }
    );
  }

  const url = new URL(request.url);
  const force = url.searchParams.get('force') === '1';

  const { data: connections, error } = await supabase
    .from('brokerage_connections')
    .select('user_id, last_synced_at')
    .eq('provider', 'snaptrade')
    .eq('connection_status', 'connected');

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Group latest sync timestamp per user
  const latestByUser = new Map();
  for (const row of connections || []) {
    const uid = row.user_id;
    const ms = row.last_synced_at ? new Date(row.last_synced_at).getTime() : 0;
    const prev = latestByUser.get(uid) ?? 0;
    if (ms > prev) latestByUser.set(uid, ms);
  }

  const now = Date.now();
  const results = [];
  let syncedUsers = 0;
  let skippedUsers = 0;

  for (const [userId, lastMs] of latestByUser.entries()) {
    if (!force && lastMs > 0 && now - lastMs < MIN_INTERVAL_MS) {
      skippedUsers += 1;
      results.push({ userId, status: 'skipped_recent' });
      continue;
    }

    try {
      const syncResult = await syncSnapTradePortfolio({ supabase, userId });
      const snapshot = await recordPortfolioSnapshot({
        supabase,
        userId,
        snapshotSource: 'cron_sync',
      });
      syncedUsers += 1;
      results.push({ userId, status: 'synced', syncResult, snapshot });
    } catch (err) {
      results.push({
        userId,
        status: 'error',
        error: err?.message || 'Sync failed',
      });
    }
  }

  return NextResponse.json({
    ok: true,
    syncedUsers,
    skippedUsers,
    totalUsers: latestByUser.size,
    results,
  });
}

export async function GET(request) {
  return handleCronSync(request);
}

export async function POST(request) {
  return handleCronSync(request);
}
