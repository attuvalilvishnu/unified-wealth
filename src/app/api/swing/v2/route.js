import { NextResponse } from 'next/server';
import { readSwingPaper } from '@/lib/swing/paper';
import { RUN_KEYS, SWING_RUN_KEYS } from '@/lib/swing/runs';
import { loadRunReport } from '@/lib/swing/v2load';
import { cachedSwingV2Estimates } from '@/lib/swing/estimatesCache';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { canViewPaperTrading } from '@/lib/trading/access';

const fail = (error, status) => NextResponse.json({ error }, { status });

// 10 years of daily prices, 3 years of hourly bars, or 60 days of 5-minute bars
export const maxDuration = 60;

/** One V2 strategy's paper run (?key=swing-v2a | swing-v2b | swing-v2c | intraday-v2). */
export async function GET(request) {
  const ctx = await getAuthenticatedContext();
  if (ctx.configured && !ctx.user) return fail('Unauthorized', 401);
  if (!canViewPaperTrading(ctx.user)) return fail('Not found', 404);
  const params = new URL(request.url).searchParams;
  const key = params.get('key');
  if (!RUN_KEYS.includes(key)) return fail('No such strategy.', 400);
  const swing = SWING_RUN_KEYS.includes(key);
  // ?part=estimates: only the swing backtests, which the page fills in after the trades
  if (params.get('part') === 'estimates') {
    if (!swing) return fail('No such part.', 400);
    return NextResponse.json({ estimates: await cachedSwingV2Estimates() });
  }
  const settings = readSwingPaper(ctx.user);
  const report = await loadRunReport(key, settings.runs[key], {
    client: ctx.supabase,
    userId: ctx.user?.id,
    // ?estimates=later: the swing report without its backtests, asked for apart
    withEstimates: !(swing && params.get('estimates') === 'later'),
  });
  return NextResponse.json({ settings, report });
}
