import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { fundsHolding } from '@/lib/market/heldBy';

// Reading every major fund's list the first time in a day can take a while
export const maxDuration = 120;

/** The major ETFs that hold a stock, with its weight in each. */
export async function GET(_request, { params }) {
  const ctx = await getAuthenticatedContext();
  if (ctx.configured && !ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { symbol } = await params;
  const decoded = decodeURIComponent(symbol || '').trim();
  if (!decoded) return NextResponse.json({ error: 'Symbol is required.' }, { status: 400 });
  const result = await fundsHolding(decoded);
  return NextResponse.json(result, { headers: { 'Cache-Control': 'private, max-age=3600' } });
}
