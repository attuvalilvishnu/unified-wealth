import { describe, expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { nyMoment } from '@/lib/swing/clock';
import {
  EXPORT_FILES,
  buildTrialExport,
  fillChecks,
  jobWarnings,
  reconcile,
  summaryRows,
  toCsv,
  trialSpan,
} from '@/lib/swing/trialExport';
import { jobOutcome, jobRunRow, loggedJob } from '@/lib/swing/jobLog';

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => null }));

const close = (day) => Date.parse(nyMoment(day, '16:00')) / 1000;
const sessions = ['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-04', '2027-01-05'].map(
  (day) => ({ day, close: close(day) }),
);
// Start pressed the night before the trial's first session
const START = '2026-12-30T04:23:21.303Z';

describe('the trial span', () => {
  it('counts completed sessions from the first one after Start, cumulatively', () => {
    const at = Date.parse(nyMoment('2027-01-04', '18:00'));
    expect(trialSpan([START, '2026-12-30T04:25:01Z'], sessions, at)).toMatchObject({
      trialStartDate: '2026-12-30',
      exportDate: '2027-01-04',
      tradingDaysCompleted: 3,
      cumulativeCoverage: 'Day 1 through Day 3',
      dataThrough: '2027-01-04',
      days: ['2026-12-30', '2026-12-31', '2027-01-04'],
      fileName: 'paper-trading-export-2027-01-04.zip',
    });
  });

  it('does not count a session still open, nor one before Start', () => {
    const during = Date.parse(nyMoment('2026-12-30', '11:00'));
    expect(trialSpan([START], sessions, during)).toMatchObject({
      tradingDaysCompleted: 0,
      cumulativeCoverage: 'No completed trading day yet',
      trialStartDate: null,
      dataThrough: null,
    });
    // At the close the first day counts
    const closed = Date.parse(nyMoment('2026-12-30', '16:00'));
    expect(trialSpan([START], sessions, closed).cumulativeCoverage).toBe('Day 1 through Day 1');
  });

  it('names the file by the New York export date, even late in the evening UTC', () => {
    const lateEvening = Date.parse('2027-01-06T03:30:00Z');
    expect(trialSpan([START], sessions, lateEvening).fileName).toBe(
      'paper-trading-export-2027-01-05.zip',
    );
  });
});

describe('CSV', () => {
  it('quotes commas, quotes and line breaks, and leaves missing values empty', () => {
    expect(
      toCsv(
        ['a', 'b', 'c', 'd'],
        [{ a: 'x,y', b: 'say "hi"', c: null, d: 1 / 3 }, { a: 'l1\nl2' }],
      ),
    ).toBe('a,b,c,d\n"x,y","say ""hi""",,0.333333\n"l1\nl2",,,');
  });
});

describe('job run records', () => {
  it('reads the outcome from the answer', () => {
    expect(jobOutcome(200, { ok: true, sent: 1 })).toBe('ok');
    expect(jobOutcome(200, { ok: true, reason: 'The market is not open.' })).toBe('skipped');
    expect(jobOutcome(500, { error: 'x' })).toBe('failed');
    expect(jobOutcome(200, null)).toBe('failed');
    expect(
      jobRunRow('swing', { started: 0, finished: 1000, status: 200, error: new Error('boom') }),
    ).toMatchObject({ outcome: 'failed', details: { error: 'boom' }, http_status: 200 });
  });

  it('records each run, but not calls without the secret, and answers as the handler did', async () => {
    const rows = [];
    const client = () => ({
      from: () => ({ insert: async (row) => (rows.push(row), { error: null }) }),
    });
    let t = 1000;
    const now = () => (t += 500);
    const ok = loggedJob('paper-strategies', async () => Response.json({ ok: true, sent: 2 }), {
      client,
      now,
    });
    const res = await ok(new Request('http://x'));
    expect(await res.json()).toEqual({ ok: true, sent: 2 });
    expect(rows).toEqual([
      {
        job: 'paper-strategies',
        started_at: new Date(1500).toISOString(),
        finished_at: new Date(2000).toISOString(),
        http_status: 200,
        outcome: 'ok',
        details: { ok: true, sent: 2 },
      },
    ]);
    const unauthorised = loggedJob('swing', async () => Response.json({}, { status: 401 }), {
      client,
      now,
    });
    expect((await unauthorised(new Request('http://x'))).status).toBe(401);
    expect(rows).toHaveLength(1);
    const throws = loggedJob(
      'swing',
      async () => {
        throw new Error('offline');
      },
      { client, now },
    );
    expect((await throws(new Request('http://x'))).status).toBe(500);
    expect(rows[1]).toMatchObject({
      job: 'swing',
      outcome: 'failed',
      details: { error: 'offline' },
    });
  });

  it('a record that cannot be written changes nothing the job answers', async () => {
    const broken = () => ({
      from: () => ({ insert: async () => ({ error: { message: 'relation does not exist' } }) }),
    });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const job = loggedJob('swing', async () => Response.json({ ok: true, sent: 0 }), {
      client: broken,
    });
    const res = await job(new Request('http://x'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, sent: 0 });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('warns of failures, problems, overlapping runs and two runs in one slot', () => {
    const run = (job, started, finished, extra = {}) => ({
      job,
      started_at: started,
      finished_at: finished,
      http_status: 200,
      outcome: 'ok',
      details: {},
      ...extra,
    });
    const warnings = jobWarnings([
      run('paper-strategies', '2026-12-30T15:00:01Z', '2026-12-30T15:00:40Z'),
      run('paper-strategies', '2026-12-30T15:00:20Z', '2026-12-30T15:00:50Z'),
      run('paper-strategies', '2026-12-30T15:05:01Z', '2026-12-30T15:05:09Z', {
        details: { problems: [{ run: 'intraday-v2', kind: 'prices-missing', symbols: ['NVDA'] }] },
      }),
      run('swing-intraday', '2026-12-30T15:05:00Z', '2026-12-30T15:05:02Z', {
        outcome: 'failed',
        http_status: 500,
        details: { error: 'boom' },
      }),
      // Outside the hours: not a duplicate of anything
      run('swing', '2026-12-30T15:10:00Z', '2026-12-30T15:10:01Z', { outcome: 'skipped' }),
      run('swing', '2026-12-30T15:10:30Z', '2026-12-30T15:10:31Z', { outcome: 'skipped' }),
    ]);
    expect(warnings).toEqual([
      'OVERLAP paper-strategies: a run started at 2026-12-30T15:00:20Z before the one from 2026-12-30T15:00:01Z finished',
      'DUPLICATE paper-strategies: two runs in the 5 minutes from 2026-12-30T15:00:00.000Z',
      'PROBLEM paper-strategies at 2026-12-30T15:05:01Z: intraday-v2 prices-missing (NVDA)',
      'FAILED swing-intraday at 2026-12-30T15:05:00Z: HTTP 500 boom',
    ]);
  });
});

describe('Intraday V2 executions', () => {
  const trade = (extra = {}) => ({
    symbol: 'SPY',
    day: '2026-12-30',
    signalTime: '2026-12-30T15:00:00.000Z',
    signalPrice: 100,
    buyTime: '2026-12-30T15:00:00.000Z',
    buyPrice: 100.1,
    sellTime: '2026-12-30T21:00:00.000Z',
    sellPrice: 101,
    ...extra,
  });

  it('checks each fill came at a bar after its signal bar, and after it was observed', () => {
    const [onTime, late, early] = fillChecks([
      trade({
        arrival: { observedAt: '2026-12-30T15:00:20Z', processed: '2026-12-30T15:00:20.000Z' },
        buyTime: '2026-12-30T15:05:00.000Z',
      }),
      // Bought at the bar right after the signal although it was seen only 10 minutes later
      trade({ arrival: { observedAt: '2026-12-30T15:10:00Z', processed: '2026-12-30T15:10:00Z' } }),
      trade({ buyTime: '2026-12-30T14:55:00.000Z' }),
    ]);
    expect(onTime).toMatchObject({
      boughtAfterSignalBar: true,
      boughtAfterObservation: true,
      ok: true,
    });
    expect(onTime.slippageFromSignalPct).toBeCloseTo(0.1, 10);
    expect(late).toMatchObject({ boughtAfterObservation: false, ok: false });
    expect(early).toMatchObject({
      boughtAfterSignalBar: false,
      boughtAfterObservation: null,
      ok: false,
    });
  });

  it('reconciles the saved days with a replay of them', () => {
    const saved = [{ day: '2026-12-30', trades: [trade(), trade({ symbol: 'QQQ' })] }];
    expect(reconcile(saved, [trade(), trade({ symbol: 'QQQ' })])).toEqual({
      checkedDays: 1,
      matched: 2,
      mismatches: [],
    });
    expect(
      reconcile(saved, [trade({ sellPrice: 102 }), trade({ symbol: 'AAPL' })]).mismatches,
    ).toEqual([
      { day: '2026-12-30', symbol: 'SPY', issue: 'prices differ' },
      { day: '2026-12-30', symbol: 'QQQ', issue: 'saved, not in replay' },
      { day: '2026-12-30', symbol: 'AAPL', issue: 'in replay, not saved' },
    ]);
  });
});

describe('the daily summary', () => {
  it("works out each day's capital, P&L, open positions, win rate, profit factor and drawdown", () => {
    const span = { days: ['2026-12-30', '2026-12-31', '2027-01-04'] };
    const data = {
      swingV2: {
        'swing-v2a': {
          label: 'V2A',
          settings: { amount: 2000 },
          portfolios: {
            medium: {
              label: 'Medium',
              equity: [
                { day: '2026-12-30', equity: 2000 },
                { day: '2026-12-31', equity: 2100 },
                { day: '2027-01-04', equity: 1995 },
              ],
              trades: [
                { buyDay: '2026-12-30', sellDay: '2026-12-31', net: 100 },
                { buyDay: '2026-12-31', sellDay: '2027-01-04', net: -50 },
              ],
              open: [{ buyDay: '2027-01-04' }],
              signalLog: [
                { day: '2026-12-30', state: 'buy' },
                { day: '2026-12-31', state: 'full' },
                { day: '2026-12-31', state: 'cooldown' },
              ],
            },
          },
        },
      },
    };
    const rows = summaryRows(data, span, {});
    expect(rows.map((r) => [r.date, r.ending_capital, r.daily_pnl, r.open_positions])).toEqual([
      ['2026-12-30', 2000, 0, 1],
      ['2026-12-31', 2100, 100, 1],
      ['2027-01-04', 1995, -105, 1],
    ]);
    expect(rows[2]).toMatchObject({
      starting_capital: 2100,
      closed_trades: 1,
      closed_trades_to_date: 2,
      win_rate_pct: 50,
      profit_factor: 2,
      rejected_signal_checks: 0,
    });
    expect(rows[1].rejected_signal_checks).toBe(2);
    expect(rows[2].max_drawdown_pct).toBeCloseTo((1995 / 2100 - 1) * 100, 10);
  });
});

describe('the ZIP', () => {
  it('holds every file, each recording the cumulative span, named by the export date', () => {
    const now = Date.parse(nyMoment('2027-01-05', '17:00'));
    const out = buildTrialExport(
      { swingV2: {}, jobRuns: [], cronHistory: [] },
      {
        now,
        commit: 'abc1234',
        config: { intraday: { v2: { rules: { maxDailyLossPct: 2 } } } },
        settingsSummary: { 'intraday-v2': { start: START, amount: 2000 } },
        sessions,
      },
    );
    expect(out.fileName).toBe('paper-trading-export-2027-01-05.zip');
    const files = unzipSync(out.zip);
    expect(Object.keys(files)).toEqual(EXPORT_FILES);
    const info = JSON.parse(strFromU8(files['export-info.json']));
    expect(info).toMatchObject({
      trial_start_date: '2026-12-30',
      export_date: '2027-01-05',
      trading_days_completed: 4,
      cumulative_coverage: 'Day 1 through Day 4',
      data_through: '2027-01-05',
      app_commit: 'abc1234',
    });
    const config = JSON.parse(strFromU8(files['strategy-config.json']));
    expect(config).toMatchObject({ cumulative_coverage: 'Day 1 through Day 4' });
    expect(config.intraday.v2.rules.maxDailyLossPct).toBe(2);
    expect(strFromU8(files['cron-and-error-logs.txt'])).toContain(
      'cumulative_coverage: Day 1 through Day 4',
    );
    expect(JSON.parse(strFromU8(files['signals-and-executions.json'])).trading_days_completed).toBe(
      4,
    );
    expect(strFromU8(files['trades.csv']).split('\n')[0]).toMatch(
      /^strategy,profile,symbol,status/,
    );
  });
});
