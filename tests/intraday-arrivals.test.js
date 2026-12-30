import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { nyMoment } from '@/lib/swing/clock';
import { groupBars } from '@/lib/swing/intraday';
import { simulateIntradayV2 } from '@/lib/swing/intradayV2';
import {
  arrivalMap,
  arrivalRows,
  loadArrivals,
  newYorkDayBounds,
  recordArrivals,
} from '@/lib/swing/arrivals';
import { loadRunReport } from '@/lib/swing/v2load';
import { intradayV2Report } from '@/lib/swing/runs';

const sec = (day, time) => Date.parse(nyMoment(day, time)) / 1000;
const at = (day, time) => Date.parse(nyMoment(day, time));
const LATER = Date.parse('2030-01-01T00:00:00Z');
const D = '2026-12-01';

// Yahoo's chart for two made-up days: a quiet one, then a breakout on the 10:00 bar, each later
// bar opening 0.01 higher than the one before, so a fill's price shows which bar it was
function chart() {
  const timestamp = [];
  const q = { open: [], high: [], low: [], close: [], volume: [] };
  const periods = [];
  for (const [day, bars] of [
    ['2026-11-30', Array.from({ length: 78 }, () => [100, 100.2, 99.8, 100, 1000])],
    [
      D,
      Array.from({ length: 78 }, (_, k) => {
        if (k < 6) return [100, 100.5, 99.5, 100, 1000];
        if (k === 6) return [100.2, 101, 100.1, 100.9, 5000];
        const o = 101 + (k - 7) * 0.01;
        return [o, o + 0.005, o - 0.005, o + 0.004, 1000];
      }),
    ],
  ]) {
    const open = sec(day, '09:30');
    periods.push([{ start: open, end: sec(day, '16:00') }]);
    bars.forEach(([o, h, l, c, v], k) => {
      timestamp.push(open + k * 300);
      q.open.push(o);
      q.high.push(h);
      q.low.push(l);
      q.close.push(c);
      q.volume.push(v);
    });
  }
  return { meta: { tradingPeriods: periods }, timestamp, indicators: { quote: [q] } };
}

const bars = () => ({ SPY: groupBars(chart(), LATER) });
// The breakout bar runs 10:00 to 10:05
const SIGNAL_BAR = sec(D, '10:00');
const run = (arrivals, extra = {}) =>
  simulateIntradayV2(bars(), { amount: 3000, now: LATER, arrivals, ...extra });
const seenAt = (ms) => new Map([[`SPY|${SIGNAL_BAR}`, ms]]);

describe('live paper buys wait for the bar after the signal was seen', () => {
  it('a backtest, with no arrival times, buys at the next bar open as before', () => {
    const t = run(null).trades[0];
    expect(t.buyTime).toBe(new Date(at(D, '10:05')).toISOString());
    expect(t.buyPrice).toBe(101);
    expect(t.arrival).toBeUndefined();
  });

  it('a signal bar seen 20 minutes late buys at the first bar opening after that', () => {
    // The 10:00 bar ended at 10:05 but came in at 10:25: the 10:30 bar is the first after it
    const t = run(seenAt(at(D, '10:25'))).trades[0];
    expect(t.buyTime).toBe(new Date(at(D, '10:30')).toISOString());
    expect(t.buyPrice).toBeCloseTo(101.05, 10);
    expect(t.arrival).toEqual({
      signalBar: new Date(SIGNAL_BAR * 1000).toISOString(),
      observedAt: new Date(at(D, '10:25')).toISOString(),
      processed: new Date(at(D, '10:25')).toISOString(),
      eligible: new Date(at(D, '10:30')).toISOString(),
    });
  });

  it('a bar seen seconds after it ended buys at the next bar, strictly after', () => {
    const t = run(seenAt(at(D, '10:05') + 20000)).trades[0];
    expect(t.buyTime).toBe(new Date(at(D, '10:10')).toISOString());
    expect(t.buyPrice).toBeCloseTo(101.01, 10);
  });

  it('never fills before the bar ended, whatever the record says', () => {
    // A sighting before the bar's end is impossible; the bar's end counts instead
    const t = run(seenAt(at(D, '10:01'))).trades[0];
    expect(t.buyTime).toBe(new Date(at(D, '10:10')).toISOString());
    expect(Date.parse(t.buyTime)).toBeGreaterThan(Date.parse(t.arrival.processed));
  });

  it('a signal seen after the last bar opened is not bought, and is listed', () => {
    const r = run(seenAt(at(D, '15:56')));
    expect(r.trades.filter((t) => t.day === D)).toEqual([]);
    expect(r.unfilled).toMatchObject([{ symbol: 'SPY', day: D, reason: 'day-ended' }]);
  });

  it('gives the same result each time it is replayed, and later in the day', () => {
    const arrivals = seenAt(at(D, '10:25'));
    const midday = at(D, '12:00');
    const a = run(arrivals, { now: midday });
    const b = run(arrivals, { now: midday });
    expect(b).toEqual(a);
    expect(run(arrivals).trades[0].buyTime).toBe(a.open[0].buyTime);
  });
});

describe('fills at actual bars, and says when a record is missing', () => {
  it('fills at the first bar that exists after the signal was processed', () => {
    // Observed at 10:25; SPY has no 10:30 bar, so the 10:35 bar is the first after it
    const b = bars();
    b.SPY[D] = b.SPY[D].filter((x) => x.t !== sec(D, '10:30'));
    const t = simulateIntradayV2(b, {
      amount: 3000,
      now: LATER,
      arrivals: seenAt(at(D, '10:25')),
    }).trades[0];
    expect(t.buyTime).toBe(new Date(at(D, '10:35')).toISOString());
    expect(t.arrival.eligible).toBe(t.buyTime);
  });

  it('marks a signal bar with no record, timed at the next bar, and counts it', () => {
    // Arrivals are kept, but this bar has none
    const r = run(new Map([['QQQ|1', 1]]));
    expect(r.trades[0].buyTime).toBe(new Date(at(D, '10:05')).toISOString());
    expect(r.trades[0].arrival).toMatchObject({ observedAt: null, processed: null });
    expect(r.arrivalGaps).toBe(1);
  });
});

describe("the report's arrival status", () => {
  const settings = { start: '2026-11-30T14:00:00.000Z', amount: 3000, pauses: [], alerts: false };
  const report = (arrivals) => intradayV2Report(bars(), settings, [], LATER, arrivals);
  it('recorded, partial or not recorded', () => {
    expect(report(seenAt(at(D, '10:25'))).arrivals).toBe('recorded');
    // Kept, but empty for this signal's bar: not shown as recorded
    expect(report(new Map()).arrivals).toBe('partial');
    expect(report(null).arrivals).toBe('not-recorded');
  });
});

describe('the record of arrivals', () => {
  it("bounds a day by New York's midnights, not the database's, summer and winter", () => {
    // Winter: New York is UTC-5; summer: UTC-4; the spring change day lasts 23 hours
    expect(newYorkDayBounds('2026-12-01')).toEqual({
      from: '2026-12-01T05:00:00.000Z',
      to: '2026-12-02T05:00:00.000Z',
    });
    expect(newYorkDayBounds('2026-07-01')).toEqual({
      from: '2026-07-01T04:00:00.000Z',
      to: '2026-07-02T04:00:00.000Z',
    });
    expect(newYorkDayBounds('2026-03-08')).toEqual({
      from: '2026-03-08T05:00:00.000Z',
      to: '2026-03-09T04:00:00.000Z',
    });
    expect(newYorkDayBounds('2026-12-31').to).toBe('2027-01-01T05:00:00.000Z');
  });

  for (const day of ['2026-12-01', '2026-07-01']) {
    it(`loads every observation of the New York day ${day} and nothing of the days beside it`, async () => {
      const row = (d, time, symbol = 'SPY') => ({
        user_id: 'u',
        strategy: 'intraday-v2',
        symbol,
        bar_timestamp: nyMoment(d, time),
        first_seen_at: nyMoment(d, time),
      });
      const before = new Date(`${day}T12:00:00Z`);
      before.setUTCDate(before.getUTCDate() - 1);
      const after = new Date(`${day}T12:00:00Z`);
      after.setUTCDate(after.getUTCDate() + 1);
      const prev = before.toISOString().slice(0, 10);
      const next = after.toISOString().slice(0, 10);
      const wanted = [
        row(day, '00:00'),
        row(day, '09:30'),
        // The last bar of the session and a row late in the New York evening: both are after
        // midnight UTC in winter or summer, and still the same New York day
        row(day, '15:55'),
        row(day, '15:55', 'QQQ'),
        row(day, '20:30'),
        row(day, '23:55'),
      ];
      const table = [
        row(prev, '15:55'),
        row(prev, '23:55'),
        ...wanted,
        row(next, '00:00'),
        row(next, '09:30'),
        { ...row(day, '10:00'), user_id: 'someone-else' },
        { ...row(day, '10:05'), strategy: 'intraday-v1' },
      ];
      // A table that applies each filter as the database does: timestamps compared as moments
      const moment = (v) => Date.parse(v);
      const query = (rows) => ({
        select: () => query(rows),
        eq: (col, v) => query(rows.filter((r) => r[col] === v)),
        gte: (col, v) => query(rows.filter((r) => moment(r[col]) >= moment(v))),
        lt: (col, v) => query(rows.filter((r) => moment(r[col]) < moment(v))),
        order: () => query(rows),
        range: async (from, to) => ({ data: rows.slice(from, to + 1), error: null }),
      });
      const map = await loadArrivals({ from: () => query(table) }, 'u', 'intraday-v2', day);
      expect([...map.keys()].sort()).toEqual(
        wanted.map((r) => `${r.symbol}|${Date.parse(r.bar_timestamp) / 1000}`).sort(),
      );
    });
  }

  it('reads every page of observations, in a fixed order', async () => {
    const pages = [];
    const all = Array.from({ length: 1005 }, (_, k) => ({
      symbol: 'SPY',
      bar_timestamp: new Date((sec(D, '09:30') + k * 300) * 1000).toISOString(),
      first_seen_at: new Date(at(D, '16:30')).toISOString(),
    }));
    const query = {
      select: () => query,
      eq: () => query,
      gte: () => query,
      lt: () => query,
      order: (col) => {
        pages.push(`order:${col}`);
        return query;
      },
      range: async (from, to) => {
        pages.push(`${from}-${to}`);
        return { data: all.slice(from, to + 1), error: null };
      },
    };
    const map = await loadArrivals({ from: () => query }, 'u', 'intraday-v2', D);
    expect(map.size).toBe(1005);
    expect(pages.filter((p) => !p.startsWith('order'))).toEqual(['0-999', '1000-1999']);
    expect(pages).toContain('order:bar_timestamp');
  });

  it('keeps the earliest sighting, whatever order rows come in', () => {
    const map = arrivalMap([
      {
        symbol: 'SPY',
        bar_timestamp: '2026-12-01T15:00:00Z',
        first_seen_at: '2026-12-01T15:30:00Z',
      },
      {
        symbol: 'SPY',
        bar_timestamp: '2026-12-01T15:00:00Z',
        first_seen_at: '2026-12-01T15:06:00Z',
      },
      {
        symbol: 'QQQ',
        bar_timestamp: '2026-12-01T15:00:00Z',
        first_seen_at: '2026-12-01T15:10:00Z',
      },
    ]);
    expect(map.get(`SPY|${Date.parse('2026-12-01T15:00:00Z') / 1000}`)).toBe(
      Date.parse('2026-12-01T15:06:00Z'),
    );
    expect(map.size).toBe(2);
  });

  it("records only the day's bars, in UTC", () => {
    const rows = arrivalRows(bars(), D, at(D, '10:25'));
    expect(rows).toHaveLength(78);
    expect(rows[0]).toEqual({
      symbol: 'SPY',
      bar_timestamp: '2026-12-01T14:30:00.000Z',
      first_seen_at: '2026-12-01T15:25:00.000Z',
    });
  });

  it('inserts without overwriting: a bar seen before keeps its first sighting', async () => {
    const calls = [];
    const client = {
      from: (table) => ({
        upsert: async (rows, opts) => {
          calls.push({ table, rows, opts });
          return { error: null };
        },
      }),
    };
    const out = await recordArrivals(client, 'user-1', 'intraday-v2', bars(), D, at(D, '10:25'));
    expect(out.ok).toBe(true);
    expect(calls[0].table).toBe('paper_bar_arrivals');
    expect(calls[0].opts).toEqual({
      onConflict: 'user_id,strategy,symbol,bar_timestamp',
      ignoreDuplicates: true,
    });
    expect(calls[0].rows.every((r) => r.user_id === 'user-1' && r.strategy === 'intraday-v2')).toBe(
      true,
    );
  });

  it('says so, and makes nothing up, when the table is missing', async () => {
    const failing = () =>
      new Proxy(() => {}, {
        get: (_t, prop) =>
          prop === 'then'
            ? (resolve) => resolve({ data: null, error: { message: 'x' } })
            : failing(),
        apply: () => failing(),
      });
    const missing = {
      from: () => ({
        upsert: async () => ({ error: { message: 'relation does not exist' } }),
        select: () => failing(),
      }),
    };
    expect((await recordArrivals(missing, 'u', 'intraday-v2', bars(), D, 0)).ok).toBe(false);
    expect(await loadArrivals(missing, 'u', 'intraday-v2', D)).toBeNull();
    const throws = {
      from: () => {
        throw new Error('offline');
      },
    };
    expect((await recordArrivals(throws, 'u', 'intraday-v2', bars(), D, 0)).ok).toBe(false);
    expect(await loadArrivals(throws, 'u', 'intraday-v2', D)).toBeNull();
  });

  it('runs the live report without the table, timed at the next bar as before', async () => {
    // Any query on any table fails, as before migration 0031
    const chain = () =>
      new Proxy(() => {}, {
        get: (_t, prop) =>
          prop === 'then'
            ? (resolve) => resolve({ data: null, error: { message: 'missing' } })
            : chain(),
        apply: () => chain(),
      });
    const client = { from: () => chain() };
    const report = await loadRunReport(
      'intraday-v2',
      { start: '2026-11-30T14:00:00.000Z', amount: 3000, pauses: [], alerts: false },
      { client, userId: 'u', now: at(D, '12:00'), cache: { intraday: Promise.resolve(bars()) } },
    );
    expect(report.arrivals).toBe('not-recorded');
    expect(report.open[0].buyTime).toBe(new Date(at(D, '10:05')).toISOString());
  });
});

describe('migration 0031', () => {
  const sql = fs.readFileSync('supabase/migrations/0031_paper_bar_arrivals.sql', 'utf8');

  it('adds its own table, one row a bar, never changed, kept at least 30 days', () => {
    expect(sql).toMatch(/create table if not exists public\.paper_bar_arrivals/);
    expect(sql).toMatch(/unique \(user_id, strategy, symbol, bar_timestamp\)/);
    expect(sql).toMatch(/bar_timestamp timestamptz not null/);
    expect(sql).toMatch(/first_seen_at timestamptz not null/);
    expect(sql).toMatch(/before update on public\.paper_bar_arrivals/);
    expect(sql).not.toMatch(/for update using/);
    const days = Number(sql.match(/interval '(\d+) days'/)[1]);
    expect(days).toBeGreaterThanOrEqual(30);
    // No other table is touched
    const tables = [
      ...sql.matchAll(/(?:alter|create) table (?:if not exists )?public\.(\w+)/g),
    ].map((m) => m[1]);
    expect(new Set(tables)).toEqual(new Set(['paper_bar_arrivals']));
  });
});
