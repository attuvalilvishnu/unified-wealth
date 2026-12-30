import { NextResponse } from 'next/server';
import { intradayReport, loadIntradayBars } from '@/lib/swing/intraday';
import { loadSavedDays, saveDays } from '@/lib/swing/history';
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
  const start = settings.intradayStart;
  const [bars, saved] = await Promise.all([
    loadIntradayBars(),
    loadSavedDays(ctx.supabase, ctx.user?.id, 'intraday-v1', start),
  ]);
  const { toSave, ...report } = intradayReport(bars, start, saved);
  // Finished days are kept, so the record outlives the 60 days of 5-minute prices
  await saveDays(ctx.supabase, ctx.user?.id, 'intraday-v1', start, toSave);
  return NextResponse.json({ settings, report });
}
