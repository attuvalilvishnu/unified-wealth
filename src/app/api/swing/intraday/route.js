import { NextResponse } from 'next/server';
import { intradayReport, loadIntradayBars } from '@/lib/swing/intraday';
import { readSwingPaper } from '@/lib/swing/paper';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { canViewPaperTrading } from '@/lib/trading/access';

const fail = (error, status) => NextResponse.json({ error }, { status });

// Reading 60 days of 5-minute bars for 8 symbols can take a few seconds
export const maxDuration = 60;

/** Intraday paper trading by the opening-range breakout: the member's report and the estimate. */
export async function GET() {
  const ctx = await getAuthenticatedContext();
  if (ctx.configured && !ctx.user) return fail('Unauthorized', 401);
  // Private to the admin, as the page is: anyone else is told nothing is here
  if (!canViewPaperTrading(ctx.user)) return fail('Not found', 404);
  const settings = readSwingPaper(ctx.user);
  const bars = await loadIntradayBars();
  return NextResponse.json({ settings, report: intradayReport(bars, settings.intradayStart) });
}
