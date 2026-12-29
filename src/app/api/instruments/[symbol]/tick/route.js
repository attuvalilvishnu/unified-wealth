import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { fetchLatestTick } from '@/lib/market/instrumentMarketData';

/** The latest price of one symbol, for the price chart's live (1 second) view. */
export async function GET(_request, { params }) {
  const ctx = await getAuthenticatedContext();
  if (ctx.configured && !ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { symbol } = await params;
  const decoded = decodeURIComponent(symbol || '').trim();
  if (!decoded) return NextResponse.json({ error: 'Symbol is required.' }, { status: 400 });

  const tick = await fetchLatestTick(decoded);
  if (!tick) return NextResponse.json({ error: 'No price right now.' }, { status: 404 });
  return NextResponse.json(tick, { headers: { 'Cache-Control': 'no-store' } });
}
