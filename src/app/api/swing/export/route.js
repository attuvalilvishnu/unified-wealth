import { NextResponse } from 'next/server';
import { loadStrategyPrices } from '@/lib/swing/data';
import { paperReport, readSwingPaper } from '@/lib/swing/paper';
import { RULES, STRATEGIES } from '@/lib/swing/strategy';
import { SWING_V2, SWING_V2_RULES } from '@/lib/swing/swingV2';
import {
  INTRADAY,
  INTRADAY_RULES,
  intradayReport,
  loadIntradayBars,
  sessionOfBars,
} from '@/lib/swing/intraday';
import { INTRADAY_V2, INTRADAY_V2_RULES, simulateIntradayV2 } from '@/lib/swing/intradayV2';
import { SWING_RUN_KEYS, intradayV2Report } from '@/lib/swing/runs';
import { loadRunReport } from '@/lib/swing/v2load';
import { loadSavedDays } from '@/lib/swing/history';
import { loadArrivalsBetween } from '@/lib/swing/arrivals';
import { JOB_RUNS_TABLE } from '@/lib/swing/jobLog';
import { easternDayOf } from '@/lib/swing/clock';
import { buildTrialExport } from '@/lib/swing/trialExport';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { canViewPaperTrading } from '@/lib/trading/access';

const fail = (error, status) => NextResponse.json({ error }, { status });

// Every strategy's replay, 10 years of daily prices and 60 days of 5-minute bars
export const maxDuration = 120;

const CRON_SCHEDULES_UTC = [
  'swing-intraday */5 13-21 * * 1-5',
  'paper-strategies */5 13-21 * * 1-5',
  'swing-paper-winter 20 21 * * 1-5',
  'swing-paper-summer 20 20 * * 1-5',
  'paper-bar-arrivals-cleanup 15 6 * * *',
  'paper-job-runs-cleanup 25 6 * * *',
];

/** Every row of the jobs' run records since a moment, page by page; null if they can't be read. */
async function loadJobRuns(admin, since) {
  if (!admin || !since) return admin ? [] : null;
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin
      .from(JOB_RUNS_TABLE)
      .select('job, started_at, finished_at, http_status, outcome, details')
      .gte('started_at', since)
      .order('started_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + 999);
    if (error) return null;
    rows.push(...(data || []));
    if (!data || data.length < 1000) return rows;
  }
}

async function loadCronHistory(admin, since) {
  if (!admin || !since) return admin ? [] : null;
  const { data, error } = await admin.rpc('paper_cron_history', { since });
  return error ? null : data || [];
}

/**
 * The paper-trading trial export: a ZIP of trades, a daily summary, signals and executions, the
 * jobs' logs and the configuration, from the trial's first session to the latest completed one.
 * Reads only: no day is saved and no arrival is recorded by exporting.
 */
export async function GET() {
  const ctx = await getAuthenticatedContext();
  if (ctx.configured && !ctx.user) return fail('Unauthorized', 401);
  if (!canViewPaperTrading(ctx.user)) return fail('Not found', 404);
  const now = Date.now();
  const settings = readSwingPaper(ctx.user);
  const client = ctx.supabase;
  const userId = ctx.user?.id;
  const loadProblems = [];
  const admin = createAdminClient();
  if (!admin) loadProblems.push('The admin client is not configured: run records are not read.');

  const [prices, bars] = await Promise.all([loadStrategyPrices(now), loadIntradayBars(now)]);
  const cache = {};
  const data = { loadProblems };

  data.swingV1 = settings.start ? paperReport(prices, settings.start) : null;

  data.swingV2 = {};
  for (const key of SWING_RUN_KEYS) {
    const run = settings.runs[key];
    if (!run.start) continue;
    try {
      data.swingV2[key] = await loadRunReport(key, run, { client, userId, now, cache, log: true });
    } catch (err) {
      loadProblems.push(`Swing ${key}: the replay could not run (${err.message})`);
    }
  }

  if (settings.intradayStart) {
    const saved = await loadSavedDays(client, userId, 'intraday-v1', settings.intradayStart);
    const { toSave, ...report } = intradayReport(bars, settings.intradayStart, saved, now);
    data.intradayV1 = report;
    data.intradayV1Days = [
      ...saved.map((r) => ({ day: r.day, returnPct: Number(r.return_pct) })),
      ...toSave.map((r) => ({ day: r.day, returnPct: Number(r.return_pct) })),
    ];
  }

  const v2 = settings.runs['intraday-v2'];
  if (v2.start) {
    const saved = await loadSavedDays(client, userId, 'intraday-v2', v2.start);
    const arrivals = await loadArrivalsBetween(
      client,
      userId,
      'intraday-v2',
      easternDayOf(Date.parse(v2.start)),
      easternDayOf(now),
    );
    if (!arrivals) loadProblems.push('Intraday V2: arrival records could not be read.');
    const { toSave: _toSave, ...report } = intradayV2Report(bars, v2, saved, now, arrivals, {
      log: true,
    });
    data.intradayV2 = report;
    data.intradayV2Saved = saved;
    // The whole run replayed from Start, for every signal and for checking the saved days
    data.intradayV2Replay = simulateIntradayV2(bars, {
      amount: v2.amount,
      start: v2.start,
      pauses: v2.pauses,
      now,
      arrivals,
      log: true,
    });
  }

  const starts = [
    settings.start,
    settings.intradayStart,
    ...Object.values(settings.runs).map((r) => r.start),
  ].filter(Boolean);
  const since = starts.sort()[0] ?? null;
  [data.jobRuns, data.cronHistory] = await Promise.all([
    loadJobRuns(admin, since),
    loadCronHistory(admin, since),
  ]);

  // The market's sessions, from the 5-minute bars' calendar
  const sessions = new Map();
  for (const days of Object.values(bars || {}))
    for (const [day, list] of Object.entries(days || {})) {
      const s = sessionOfBars(list);
      if (s && !sessions.has(day)) sessions.set(day, { day, close: s.close });
    }

  const settingsSummary = {
    swingV1: { start: settings.start, amount: settings.amount },
    intradayV1: { start: settings.intradayStart, amount: settings.intradayAmount },
    ...Object.fromEntries(
      Object.entries(settings.runs).map(([k, r]) => [
        k,
        { start: r.start, amount: r.amount, paused: r.paused ?? false, pauses: r.pauses },
      ]),
    ),
  };
  const config = {
    swing: {
      v1: { lists: STRATEGIES, rules: RULES },
      v2: { versions: SWING_V2, rules: SWING_V2_RULES },
    },
    intraday: {
      v1: { strategy: INTRADAY, rules: INTRADAY_RULES },
      v2: { strategy: INTRADAY_V2, rules: INTRADAY_V2_RULES },
    },
    cronSchedulesUtc: CRON_SCHEDULES_UTC,
  };
  const { fileName, zip } = buildTrialExport(data, {
    now,
    commit: process.env.VERCEL_GIT_COMMIT_SHA || null,
    config,
    settingsSummary,
    sessions: [...sessions.values()],
  });
  return new Response(zip, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'no-store',
    },
  });
}
