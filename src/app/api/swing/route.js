import { NextResponse } from 'next/server';
import { holdReturnPct, loadStrategyPrices, strategyEstimates } from '@/lib/swing/data';
import { PAPER_AMOUNTS, easternToday, paperReport, readSwingPaper } from '@/lib/swing/paper';
import { RULES } from '@/lib/swing/strategy';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { canViewPaperTrading } from '@/lib/trading/access';
import { saveMovedSettings } from '@/lib/supabase/userSettings';

const fail = (error, status) => NextResponse.json({ error }, { status });

// Reading 20 symbols' prices and running 10 years of rules can take a few seconds
export const maxDuration = 60;

/** Paper trading by swing rules: the member's choices, each list's paper trades and estimate. */
export async function GET() {
  const ctx = await getAuthenticatedContext();
  if (ctx.configured && !ctx.user) return fail('Unauthorized', 401);
  // Private to the admin, as the page is: anyone else is told nothing is here
  if (!canViewPaperTrading(ctx.user)) return fail('Not found', 404);
  const settings = readSwingPaper(ctx.user);
  const prices = await loadStrategyPrices();
  return NextResponse.json({
    settings,
    rules: RULES,
    estimates: strategyEstimates(prices),
    strategies: paperReport(prices, settings.start),
    holdPct: settings.start ? await holdReturnPct(settings.start) : null,
  });
}

/**
 * Starts paper trading today ({ action: 'start' }), stops it ({ action: 'stop' }), the same for
 * intraday ({ action: 'start-intraday' | 'stop-intraday' }), or changes
 * the alerts or the pretend amount ({ alerts?, amount? }).
 */
export async function POST(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) return fail('Supabase is not configured.', 503);
  if (!ctx.user) return fail('Unauthorized', 401);
  if (!canViewPaperTrading(ctx.user)) return fail('Not found', 404);
  const body = await request.json().catch(() => null);
  const current = readSwingPaper(ctx.user);
  const next = { ...current };
  if (body?.action === 'start') next.start = easternToday();
  if (body?.action === 'stop') next.start = null;
  if (body?.action === 'start-intraday') {
    // From this moment: a breakout earlier today is not a trade, and nothing earlier is alerted
    const now = new Date().toISOString();
    next.intradayStart = now;
    next.intradayLastAlerted = now;
  }
  if (body?.action === 'stop-intraday') next.intradayStart = null;
  if (typeof body?.alerts === 'boolean') next.alerts = body.alerts;
  if (typeof body?.intradayAlerts === 'boolean') next.intradayAlerts = body.intradayAlerts;
  if (body?.intradayAmount !== undefined) {
    if (!PAPER_AMOUNTS.includes(Number(body.intradayAmount)))
      return fail('Choose one of the amounts.', 400);
    next.intradayAmount = Number(body.intradayAmount);
  }
  if (body?.amount !== undefined) {
    if (!PAPER_AMOUNTS.includes(Number(body.amount)))
      return fail('Choose one of the amounts.', 400);
    next.amount = Number(body.amount);
  }
  const { error } = await saveMovedSettings(
    { client: ctx.supabase, user: ctx.user },
    { swing_paper: next },
  );
  if (error) return fail('Could not save. Has migration 0028 been run?', 500);
  return NextResponse.json({ settings: next });
}
