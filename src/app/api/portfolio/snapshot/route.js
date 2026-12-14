import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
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

  const rl = checkRateLimit(`portfolio-snapshot:${ctx.user.id}`, { limit: 20, windowMs: 60_000 });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many snapshot requests. Please wait a moment.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
    );
  }

  const snapshot = await recordPortfolioSnapshot({
    supabase: ctx.supabase,
    userId: ctx.user.id,
    snapshotSource: 'manual_refresh',
  });

  return NextResponse.json({ ok: true, snapshot });
}
