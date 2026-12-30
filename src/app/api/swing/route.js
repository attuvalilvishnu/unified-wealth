import { NextResponse } from 'next/server';
import { holdReturnPct, loadStrategyPrices, strategyEstimates } from '@/lib/swing/data';
import {
  PAPER_AMOUNTS,
  easternToday,
  paperReport,
  readSwingPaper,
  storedSwingPaper,
} from '@/lib/swing/paper';
import { RULES } from '@/lib/swing/strategy';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { canViewPaperTrading } from '@/lib/trading/access';
import { saveMovedSettings } from '@/lib/supabase/userSettings';
import { RUN_KEYS, applyRunAction } from '@/lib/swing/runs';
import { clearSavedDays } from '@/lib/swing/history';

const fail = (error, status) => NextResponse.json({ error }, { status });

// Reading 20 symbols' prices and running 10 years of rules can take a few seconds
export const maxDuration = 60;

/** Paper trading by swing rules: the member's choices, each list's paper trades and estimate. */
export async function GET(request) {
  const ctx = await getAuthenticatedContext();
  if (ctx.configured && !ctx.user) return fail('Unauthorized', 401);
  // Private to the admin, as the page is: anyone else is told nothing is here
  if (!canViewPaperTrading(ctx.user)) return fail('Not found', 404);
  const settings = readSwingPaper(ctx.user);
  const params = new URL(request.url).searchParams;
  // ?part=extras: the 10-year estimate and the XEQT comparison, which the page fills in after
  // the trades
  if (params.get('part') === 'extras') {
    const [prices, holdPct] = await Promise.all([
      loadStrategyPrices(),
      settings.start ? holdReturnPct(settings.startDay) : null,
    ]);
    return NextResponse.json({ estimates: strategyEstimates(prices), holdPct });
  }
  const prices = await loadStrategyPrices();
  // ?extras=later: the trades only, so the page shows them without waiting for the rest
  if (params.get('extras') === 'later') {
    return NextResponse.json({
      settings,
      rules: RULES,
      estimates: null,
      strategies: paperReport(prices, settings.start),
      holdPct: null,
    });
  }
  return NextResponse.json({
    settings,
    rules: RULES,
    estimates: strategyEstimates(prices),
    strategies: paperReport(prices, settings.start),
    holdPct: settings.start ? await holdReturnPct(settings.startDay) : null,
  });
}

/**
 * Starts paper trading today ({ action: 'start' }), stops it ({ action: 'stop' }), the same for
 * intraday ({ action: 'start-intraday' | 'stop-intraday' }), or changes
 * the alerts or the pretend amount ({ alerts?, amount? }). A V2 strategy is named by `run`
 * ({ run: 'swing-v2a' | 'swing-v2b' | 'swing-v2c' | 'intraday-v2' }) with an action of 'start'
 * (and its amount), 'stop', 'pause' (no new buys; what is open is still managed) or 'resume', or
 * with { alerts }.
 */
export async function POST(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) return fail('Supabase is not configured.', 503);
  if (!ctx.user) return fail('Unauthorized', 401);
  if (!canViewPaperTrading(ctx.user)) return fail('Not found', 404);
  const body = await request.json().catch(() => null);
  const current = readSwingPaper(ctx.user);
  const next = { ...current };
  if (body?.run !== undefined) {
    if (!RUN_KEYS.includes(body.run)) return fail('No such strategy.', 400);
    if (body.amount !== undefined && !PAPER_AMOUNTS.includes(Number(body.amount)))
      return fail('Choose one of the amounts.', 400);
    let run = current.runs[body.run];
    if (['start', 'stop', 'pause', 'resume'].includes(body.action)) {
      run = applyRunAction(run, body.action, { amount: body.amount });
    } else if (body.amount !== undefined && !run.start) {
      // The amount is the run's starting money: chosen before Start, fixed once started
      run = { ...run, amount: Number(body.amount) };
    }
    if (typeof body.alerts === 'boolean') run = { ...run, alerts: body.alerts };
    const runs = { ...current.runs, [body.run]: run };
    const { error } = await saveMovedSettings(
      { client: ctx.supabase, user: ctx.user },
      { swing_paper: storedSwingPaper({ ...current, runs }) },
    );
    if (error) return fail('Could not save.', 500);
    if (body.action === 'stop' || body.action === 'start') {
      await clearSavedDays(ctx.supabase, ctx.user.id, body.run);
    }
    return NextResponse.json({ settings: { ...current, runs } });
  }
  // The moment Start was pressed: a buy needs a close after it (an older start kept only the day)
  if (body?.action === 'start') {
    next.start = new Date().toISOString();
    next.startDay = easternToday(Date.parse(next.start));
  }
  if (body?.action === 'stop') {
    next.start = null;
    next.startDay = null;
  }
  if (body?.action === 'start-intraday') {
    // From this moment: a breakout earlier today is not a trade, and nothing earlier is alerted
    const now = new Date().toISOString();
    next.intradayStart = now;
    next.intradayLastAlerted = now;
  }
  if (body?.action === 'stop-intraday') {
    next.intradayStart = null;
    await clearSavedDays(ctx.supabase, ctx.user.id, 'intraday-v1');
  }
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
    { swing_paper: storedSwingPaper(next) },
  );
  if (error) return fail('Could not save. Has migration 0028 been run?', 500);
  return NextResponse.json({ settings: next });
}
