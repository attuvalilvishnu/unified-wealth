import { NextResponse } from 'next/server';
import { loadStrategyPrices, strategyEstimates } from '@/lib/swing/data';
import {
  INTRADAY_V1_VARIANTS,
  intradayReport,
  loadIntradayBars,
  simulateIntraday,
  summarizeIntraday,
} from '@/lib/swing/intraday';
import { loadSavedDays } from '@/lib/swing/history';
import { paperReport, readSwingPaper } from '@/lib/swing/paper';
import { compareRows, minutesHeld, tradeStats } from '@/lib/swing/compare';
import { STRATEGIES, simulate } from '@/lib/swing/strategy';
import { RUN_KEYS } from '@/lib/swing/runs';
import { loadRunReport } from '@/lib/swing/v2load';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { canViewPaperTrading } from '@/lib/trading/access';

const fail = (error, status) => NextResponse.json({ error }, { status });

export const maxDuration = 60;

/**
 * Every strategy side by side (?kind=swing | intraday): each portfolio's paper result since its
 * own start and its backtest estimate. Portfolios are never added together.
 */
export async function GET(request) {
  const ctx = await getAuthenticatedContext();
  if (ctx.configured && !ctx.user) return fail('Unauthorized', 401);
  if (!canViewPaperTrading(ctx.user)) return fail('Not found', 404);
  const kind = new URL(request.url).searchParams.get('kind') === 'intraday' ? 'intraday' : 'swing';
  const settings = readSwingPaper(ctx.user);
  const opts = { client: ctx.supabase, userId: ctx.user?.id, cache: {} };
  if (kind === 'swing') {
    const prices = await loadStrategyPrices();
    const v1 = {
      report: paperReport(prices, settings.start),
      estimates: strategyEstimates(prices),
      estimateStats: Object.fromEntries(
        Object.values(STRATEGIES).map((s) => [
          s.key,
          tradeStats(simulate(prices[s.key], { slots: s.slots }).trades),
        ]),
      ),
    };
    const v2 = {};
    for (const key of RUN_KEYS.filter((k) => k.startsWith('swing-'))) {
      v2[key] = await loadRunReport(key, settings.runs[key], opts);
    }
    return NextResponse.json({ kind, rows: compareRows({ kind, settings, v1, v2 }) });
  }
  const bars = await loadIntradayBars();
  opts.cache.intraday = Promise.resolve(bars);
  const saved = await loadSavedDays(
    ctx.supabase,
    ctx.user?.id,
    'intraday-v1',
    settings.intradayStart,
  );
  const { toSave: _unused, ...report } = intradayReport(bars, settings.intradayStart, saved);
  const v1 = {
    ...report,
    estimateStats: tradeStats(simulateIntraday(bars).trades, minutesHeld),
    // The comparison only: V1's rules at 0.05% each way, and at the next bar's open, over the
    // same 60 days; V1's own result above is not touched
    variants: Object.fromEntries(
      Object.entries(INTRADAY_V1_VARIANTS).map(([key, { rules }]) => {
        const run = simulateIntraday(bars, { rules });
        return [
          key,
          {
            estimate: summarizeIntraday(run),
            stats: tradeStats(run.trades, minutesHeld),
            since: run.days[0]?.day ?? null,
          },
        ];
      }),
    ),
  };
  const v2 = {
    'intraday-v2': await loadRunReport('intraday-v2', settings.runs['intraday-v2'], opts),
  };
  return NextResponse.json({ kind, rows: compareRows({ kind, settings, v1, v2 }) });
}
