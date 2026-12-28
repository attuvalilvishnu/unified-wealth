import { NextResponse } from 'next/server';
import { fetchUsdCadHistory, fetchUsdCadMonthEnds } from '@/lib/currency/fx';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { checkRateLimit } from '@/lib/validation/rateLimit';

/**
 * Bank of Canada daily USD/CAD rates for capital gains: `?start=YYYY-MM-DD&end=YYYY-MM-DD`.
 * `?months=1` gives each month's last rate instead, `{ 'YYYY-MM': rate }`, for the Analyse page.
 */
export async function GET(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const rl = checkRateLimit(`fx-history:${ctx.user.id}`, { limit: 20, windowMs: 60_000 });
  if (!rl.allowed) return NextResponse.json({ rates: {} }, { status: 429 });
  const params = new URL(request.url).searchParams;
  if (params.get('months') === '1') {
    const rates = await fetchUsdCadMonthEnds();
    // Rates from before 2017 missing: a part answer, not kept by the browser
    const whole = Object.keys(rates).some((month) => month < '2017-01');
    return NextResponse.json(
      { rates },
      { headers: { 'Cache-Control': whole ? 'private, max-age=3600' : 'no-store' } }
    );
  }
  const rates = await fetchUsdCadHistory(params.get('start'), params.get('end'));
  return NextResponse.json({ rates }, { headers: { 'Cache-Control': 'private, max-age=3600' } });
}
