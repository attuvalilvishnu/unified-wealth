import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { getSnapTradeConfig, isAuthorizedForSnapTrade } from '@/lib/snaptrade/client';
import { syncSnapTradePortfolio } from '@/lib/snaptrade/sync';
import { recordPortfolioSnapshot } from '@/lib/portfolio/snapshots';
import { checkRateLimit } from '@/lib/validation/rateLimit';

export async function POST() {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const rl = checkRateLimit(`snaptrade-sync:${ctx.user.id}`, { limit: 10, windowMs: 60_000 });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Sync rate limit exceeded. Please wait before syncing again.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
    );
  }
  if (!isAuthorizedForSnapTrade(ctx.user)) {
    return NextResponse.json(
      { error: 'Personal SnapTrade integration is restricted to the configured owner.' },
      { status: 403 }
    );
  }
  if (!getSnapTradeConfig().configured) {
    return NextResponse.json(
      { error: 'SnapTrade API credentials are not configured.' },
      { status: 503 }
    );
  }

  try {
    const result = await syncSnapTradePortfolio({
      supabase: ctx.supabase,
      userId: ctx.user.id,
    });
    const snapshot = await recordPortfolioSnapshot({
      supabase: ctx.supabase,
      userId: ctx.user.id,
      snapshotSource: 'snaptrade_sync',
    });
    return NextResponse.json({ ...result, snapshot });
  } catch (err) {
    const status = (err?.status ?? err?.response?.status) === 429 ? 429 : 502;
    const body = err?.responseBody ?? err?.response?.data;
    const detail =
      (typeof body === 'string' ? body : body?.detail || body?.message || (body ? JSON.stringify(body) : null)) ||
      err?.message ||
      'Brokerage synchronization failed.';
    return NextResponse.json({ error: detail }, { status });
  }
}
