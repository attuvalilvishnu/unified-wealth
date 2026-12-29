import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { fetchFullHoldings } from '@/lib/market/fundHoldings';

/** A fund's full list of holdings, read from its fund company or the SEC, for "Show all". */
export async function GET(_request, { params }) {
  const ctx = await getAuthenticatedContext();
  if (ctx.configured && !ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { symbol } = await params;
  const decoded = decodeURIComponent(symbol || '').trim();
  if (!decoded) return NextResponse.json({ error: 'Symbol is required.' }, { status: 400 });

  const result = await fetchFullHoldings(decoded);
  if (!result) {
    return NextResponse.json(
      { error: 'The full list is not available for this fund.' },
      { status: 404 },
    );
  }
  return NextResponse.json(result, { headers: { 'Cache-Control': 'private, max-age=3600' } });
}
