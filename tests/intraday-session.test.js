import { describe, expect, it } from 'vitest';
import { nyMoment } from '@/lib/swing/clock';
import {
  breakout,
  groupBars,
  intradayReport,
  openingRange,
  regularBars,
  sessionOfDay,
  sessionsOf,
  simulateIntraday,
} from '@/lib/swing/intraday';
import { simulateIntradayV2 } from '@/lib/swing/intradayV2';

const sec = (day, time) => Date.parse(nyMoment(day, time)) / 1000;
const LATER = Date.parse('2030-01-01T00:00:00Z');

/**
 * Yahoo's chart for made-up days: each day is { day, bars: [[o, h, l, c, v]] from 9:30, close
 * ('16:00' or '13:00'), extra (bars after the close, as Yahoo adds them), listed (false leaves the
 * day out of the calendar) }.
 */
function chart(days) {
  const timestamp = [];
  const q = { open: [], high: [], low: [], close: [], volume: [] };
  const periods = [];
  for (const d of days) {
    const open = sec(d.day, '09:30');
    if (d.listed !== false) periods.push([{ start: open, end: sec(d.day, d.close ?? '16:00') }]);
    [...d.bars, ...(d.extra ?? [])].forEach(([o, h, l, c, v], k) => {
      if (d.skip?.includes(k)) return;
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

// A day with a breakout at 10:00: quiet range bars, a jump with volume, then a slow rise
function breakoutBars(n = 78) {
  const bars = [];
  for (let k = 0; k < 6; k += 1) bars.push([100, 100.5, 99.5, 100, 1000]);
  bars.push([100.2, 101, 100.1, 100.9, 5000]);
  while (bars.length < n) {
    const p = 100.9 + (bars.length - 6) * 0.005;
    bars.push([p, p + 0.05, p - 0.05, p + 0.004, 1000]);
  }
  return bars;
}

// A quiet day of 78 bars, so V2 has 20 bars of volume before the next day's breakout
const quietBars = () => Array.from({ length: 78 }, () => [100, 100.2, 99.8, 100, 1000]);

const sansSession = (bars) =>
  Object.fromEntries(
    Object.entries(bars).map(([d, list]) => [d, list.map(({ session: _s, ...b }) => b)]),
  );

describe('the exchange calendar from the price data', () => {
  it("reads each day's hours, half days and today's session", () => {
    const meta = {
      tradingPeriods: [
        [{ start: sec('2026-07-02', '09:30'), end: sec('2026-07-02', '16:00') }],
        [{ start: sec('2026-11-27', '09:30'), end: sec('2026-11-27', '13:00') }],
      ],
      currentTradingPeriod: {
        regular: { start: sec('2026-12-30', '09:30'), end: sec('2026-12-30', '16:00') },
      },
    };
    const s = sessionsOf(meta);
    // Summer time: 9:30 in New York is 13:30 UTC
    expect(new Date(s['2026-07-02'].open * 1000).toISOString()).toBe('2026-07-02T13:30:00.000Z');
    expect(s['2026-11-27'].close - s['2026-11-27'].open).toBe(3.5 * 3600);
    expect(s['2026-12-30']).toBeTruthy();
    expect(sessionsOf({})).toEqual({});
  });

  it('leaves out the bar Yahoo adds at the close, so a day with it trades the same as without', () => {
    const placeholder = [[101.3, 101.3, 101.3, 101.3, 0]];
    const plain = groupBars(chart([{ day: '2026-12-01', bars: breakoutBars() }]), LATER);
    const withBell = groupBars(
      chart([{ day: '2026-12-01', bars: breakoutBars(), extra: placeholder }]),
      LATER,
    );
    expect(plain['2026-12-01']).toHaveLength(78);
    expect(withBell['2026-12-01']).toHaveLength(78);
    const v1 = (bars) => simulateIntraday({ SPY: bars }, { now: LATER });
    expect(v1(withBell)).toEqual(v1(plain));
    expect(v1(withBell).trades[0].sellTime).toBe('2026-12-01T21:00:00.000Z');
    const v2 = (bars) =>
      simulateIntradayV2(
        {
          SPY: {
            '2026-11-30': groupBars(chart([{ day: '2026-11-30', bars: quietBars() }]), LATER)[
              '2026-11-30'
            ],
            ...bars,
          },
        },
        { amount: 3000, now: LATER },
      );
    expect(v2(withBell).trades).toEqual(v2(plain).trades);
    expect(v2(withBell).trades[0].sellTime).toBe('2026-12-01T21:00:00.000Z');
  });

  it('ends a half day at the 12:55 bar, leaving out the 1:00 PM after-hours bar', () => {
    const bars = breakoutBars(42);
    const days = groupBars(
      chart([
        {
          day: '2026-12-24',
          bars,
          close: '13:00',
          // Yahoo's 1:00 PM bar: no volume, an after-hours close
          extra: [[110, 110, 105, 105, 0]],
        },
      ]),
      LATER,
    );
    expect(days['2026-12-24']).toHaveLength(42);
    const run = simulateIntraday({ SPY: days }, { now: LATER });
    expect(run.trades[0]).toMatchObject({
      reason: 'close',
      sellTime: '2026-12-24T18:00:00.000Z',
      sellPrice: bars[41][3],
    });
  });

  it('does not trade a day the calendar does not list, and says why', () => {
    const raw = chart([{ day: '2026-12-01', bars: breakoutBars(), listed: false }]);
    expect(groupBars(raw, LATER)).toEqual({});
    // Bars that arrive without the day's hours are not traded as a normal day either
    const bars = sansSession(
      groupBars(chart([{ day: '2026-12-01', bars: breakoutBars() }]), LATER),
    );
    const v1 = simulateIntraday({ SPY: bars }, { now: LATER });
    expect(v1.trades).toEqual([]);
    expect(v1.skipped).toEqual([{ day: '2026-12-01', symbol: null, reason: 'no-session' }]);
    const v2 = simulateIntradayV2({ SPY: bars }, { amount: 3000, now: LATER });
    expect(v2.trades).toEqual([]);
    expect(v2.skipped[0].reason).toBe('no-session');
  });
});

describe('bars outside the session, supplied directly', () => {
  it('are never traded, even when they did not come through the price loader', () => {
    const days = groupBars(
      chart([
        { day: '2026-11-30', bars: quietBars() },
        { day: '2026-12-01', bars: breakoutBars() },
      ]),
      LATER,
    );
    const session = days['2026-12-01'][0].session;
    // Pre-market and after-hours bars with a big jump and heavy volume, added by hand
    const extra = (t) => ({ t, o: 120, h: 125, l: 119, c: 124, v: 99999, session });
    const withExtended = {
      ...days,
      '2026-12-01': [
        extra(session.open - 600),
        extra(session.open - 300),
        ...days['2026-12-01'],
        extra(session.close),
        extra(session.close + 300),
      ],
    };
    const v1 = (bars) => simulateIntraday({ SPY: bars }, { now: LATER });
    const v2 = (bars) => simulateIntradayV2({ SPY: bars }, { amount: 3000, now: LATER });
    expect(v1(withExtended)).toEqual(v1(days));
    expect(v2(withExtended).trades).toEqual(v2(days).trades);
    expect(v2(withExtended).equity).toEqual(v2(days).equity);
    // The day still ends at the 3:55 bar
    expect(v2(withExtended).trades.at(-1).sellTime).toBe('2026-12-01T21:00:00.000Z');
  });

  it('a half day stops at 1:00 PM even if later bars are supplied', () => {
    const days = groupBars(
      chart([{ day: '2026-12-24', bars: breakoutBars(42), close: '13:00' }]),
      LATER,
    );
    const session = days['2026-12-24'][0].session;
    const late = Array.from({ length: 6 }, (_, k) => ({
      t: session.close + k * 300,
      o: 200,
      h: 201,
      l: 199,
      c: 200,
      v: 5000,
      session,
    }));
    const run = simulateIntraday(
      { SPY: { '2026-12-24': [...days['2026-12-24'], ...late] } },
      { now: LATER },
    );
    expect(run.trades[0]).toMatchObject({ reason: 'close', sellTime: '2026-12-24T18:00:00.000Z' });
  });
});

describe('the regular-session filter, case by case', () => {
  // A quiet day, then a breakout day with a 10:00 signal
  const twoDays = () =>
    groupBars(
      chart([
        { day: '2026-11-30', bars: quietBars() },
        { day: '2026-12-01', bars: breakoutBars() },
      ]),
      LATER,
    );
  const bar = (t, session, [o, h, l, c, v]) => ({ t, o, h, l, c, v, session });
  const v1 = (bars) => simulateIntraday({ SPY: bars }, { now: LATER });
  const v2 = (bars) => simulateIntradayV2({ SPY: bars }, { amount: 3000, now: LATER });

  it('keeps bars from the open up to, not including, a bar starting at the close', () => {
    const session = { open: 1000, close: 2000 };
    const bars = [700, 1000, 1700, 1999, 2000, 2300].map((t) => ({ t }));
    expect(regularBars(bars, session).map((b) => b.t)).toEqual([1000, 1700, 1999]);
    expect(regularBars(undefined, session)).toEqual([]);
  });

  it('a pre-market breakout makes no signal and leaves the opening range alone', () => {
    const days = twoDays();
    const flat = groupBars(
      chart([
        { day: '2026-11-30', bars: quietBars() },
        { day: '2026-12-01', bars: quietBars() },
      ]),
      LATER,
    );
    const session = flat['2026-12-01'][0].session;
    // Six pre-market bars breaking far above the range on heavy volume
    const pre = Array.from({ length: 6 }, (_, k) =>
      bar(session.open - (6 - k) * 300, session, [105, 110, 104, 109, 99999]),
    );
    const withPre = { ...flat, '2026-12-01': [...pre, ...flat['2026-12-01']] };
    for (const run of [v1(withPre), v2(withPre)]) {
      expect(run.trades).toEqual([]);
      expect(run.skipped).toEqual([]);
    }
    expect(v2(withPre).events.filter((e) => e.kind === 'signal')).toEqual([]);
    expect(v2(withPre).watch).toEqual(v2(flat).watch);
    // The same day with a real breakout still trades: the quiet day above is not just inert
    expect(v1(days).trades).toHaveLength(1);
  });

  it("after-hours and pre-market bars change neither V2's VWAP nor its volume average", () => {
    const days = twoDays();
    const s1 = days['2026-11-30'][0].session;
    const s2 = days['2026-12-01'][0].session;
    // Heavy after-hours volume the evening before: in the 20-bar average it would hide the
    // 10:00 volume jump
    const after = Array.from({ length: 24 }, (_, k) =>
      bar(s1.close + k * 300, s1, [100, 100.2, 99.8, 100, 99999]),
    );
    // A pre-market print far above the day's prices: in the VWAP it would sink every close
    // below it
    const pre = [bar(s2.open - 300, s2, [200, 200, 200, 200, 99999])];
    const noisy = {
      '2026-11-30': [...days['2026-11-30'], ...after],
      '2026-12-01': [...pre, ...days['2026-12-01']],
    };
    const clean = v2(days);
    const run = v2(noisy);
    expect(clean.trades).toHaveLength(1);
    expect(run.trades).toEqual(clean.trades);
    expect(run.events).toEqual(clean.events);
    expect(run.watch).toEqual(clean.watch);
    // The VWAP shown is the regular-session one, worked out here from the day's own bars
    const regular = days['2026-12-01'];
    const pv = regular.reduce((x, b) => x + ((b.h + b.l + b.c) / 3) * b.v, 0);
    const v = regular.reduce((x, b) => x + b.v, 0);
    expect(run.watch.find((w) => w.symbol === 'SPY').vwap).toBeCloseTo(pv / v, 10);
  });

  it('a bar starting exactly at the close is left out by both replays', () => {
    const days = twoDays();
    const session = days['2026-12-01'][0].session;
    // A crash at 4:00: traded, it would stop V1 out and set V2's closing price
    const crash = bar(session.close, session, [80, 80, 50, 50, 99999]);
    const withBell = { ...days, '2026-12-01': [...days['2026-12-01'], crash] };
    expect(v1(withBell)).toEqual(v1(days));
    expect(v2(withBell).trades).toEqual(v2(days).trades);
    for (const t of [...v1(withBell).trades, ...v2(withBell).trades]) {
      expect(t.sellTime).toBe('2026-12-01T21:00:00.000Z');
      expect(t.sellPrice).not.toBe(50);
    }
  });

  it('a half day keeps its last real bar, 12:55, in both replays', () => {
    const bars = breakoutBars(42);
    const days = groupBars(
      chart([
        { day: '2026-11-30', bars: quietBars() },
        { day: '2026-12-24', bars, close: '13:00' },
      ]),
      LATER,
    );
    const session = days['2026-12-24'][0].session;
    const kept = regularBars(days['2026-12-24'], session);
    expect(kept).toHaveLength(42);
    expect(new Date(kept.at(-1).t * 1000).toISOString()).toBe('2026-12-24T17:55:00.000Z');
    const last = bars[41][3];
    const t1 = v1({ '2026-12-24': days['2026-12-24'] }).trades[0];
    const t2 = v2(days).trades.find((t) => t.day === '2026-12-24');
    for (const t of [t1, t2]) {
      expect(t).toMatchObject({
        reason: 'close',
        sellTime: '2026-12-24T18:00:00.000Z',
        sellPrice: last,
      });
    }
  });

  it('does not change the bars it is given', () => {
    const days = twoDays();
    const session = days['2026-12-01'][0].session;
    const input = {
      ...days,
      '2026-12-01': [
        bar(session.open - 300, session, [120, 125, 119, 124, 99999]),
        ...days['2026-12-01'],
        bar(session.close, session, [120, 125, 119, 124, 99999]),
      ],
    };
    const before = structuredClone(input);
    const lists = Object.values(input);
    v1(input);
    v2(input);
    simulateIntradayV2({ SPY: input }, { amount: 3000, now: Date.parse('2026-12-01T16:00:00Z') });
    expect(input).toEqual(before);
    // The very same arrays, still holding the extended-hours bars
    expect(Object.values(input)).toEqual(lists);
    expect(input['2026-12-01']).toHaveLength(80);
  });
});

describe("every symbol's hours must agree", () => {
  const day = '2026-12-01';
  const normal = groupBars(chart([{ day, bars: breakoutBars() }]), LATER)[day];
  const half = groupBars(chart([{ day, bars: breakoutBars(42), close: '13:00' }]), LATER)[day];
  const session = normal[0].session;

  it('gives the common session when they agree, and none when no bar has one', () => {
    expect(sessionOfDay({ SPY: normal, QQQ: normal, AAPL: [] }, ['SPY', 'QQQ', 'AAPL'])).toEqual({
      session: { open: session.open, close: session.close },
    });
    expect(sessionOfDay({ SPY: [] }, ['SPY'])).toEqual({});
  });

  it("names each symbol whose hours differ, even within one symbol's bars", () => {
    const r = sessionOfDay({ SPY: normal, QQQ: half }, ['SPY', 'QQQ']);
    expect(r.session).toBeUndefined();
    expect(r.mismatch).toEqual([
      { symbol: 'SPY', ...session },
      { symbol: 'QQQ', open: session.open, close: half[0].session.close },
    ]);
    const mixed = [...half.slice(0, 10), ...normal.slice(10)];
    expect(sessionOfDay({ SPY: mixed }, ['SPY']).mismatch.map((m) => m.symbol)).toEqual([
      'SPY',
      'SPY',
    ]);
  });

  it("skips the day in both replays rather than using one symbol's hours for all", () => {
    const bars = { SPY: { [day]: normal }, QQQ: { [day]: half } };
    const one = simulateIntraday(bars, { now: LATER });
    const two = simulateIntradayV2(bars, { amount: 3000, now: LATER });
    for (const run of [one, two]) {
      expect(run.trades).toEqual([]);
      expect(run.skipped).toEqual([
        {
          day,
          symbol: null,
          reason: 'session-mismatch',
          sessions: [
            { symbol: 'SPY', ...session },
            { symbol: 'QQQ', open: session.open, close: half[0].session.close },
          ],
        },
      ]);
    }
    // With the hours agreeing, the same day trades
    const agreed = { SPY: { [day]: normal }, QQQ: { [day]: normal } };
    expect(simulateIntraday(agreed, { now: LATER }).trades.length).toBeGreaterThan(0);
    expect(simulateIntraday(agreed, { now: LATER }).skipped).toEqual([]);
  });
});

describe('the opening range by its times', () => {
  it('needs all six bars from 9:30 to 9:55', () => {
    const full = groupBars(chart([{ day: '2026-12-01', bars: breakoutBars() }]), LATER)[
      '2026-12-01'
    ];
    expect(openingRange(full)).toEqual({ hi: 100.5, lo: 99.5 });
    // Before 10:00, a range short of bars is still forming
    expect(openingRange(full.slice(0, 4))).toEqual({ forming: true });
  });

  for (const [name, k] of [
    ['9:30', 0],
    ['9:45', 3],
  ]) {
    it(`skips the symbol for the day when the ${name} bar is missing`, () => {
      const days = groupBars(
        chart([
          { day: '2026-11-30', bars: quietBars() },
          { day: '2026-12-01', bars: breakoutBars(), skip: [k] },
        ]),
        LATER,
      );
      expect(days['2026-12-01']).toHaveLength(77);
      expect(openingRange(days['2026-12-01'])).toEqual({ missing: true });
      expect(breakout(days['2026-12-01'])).toMatchObject({ trade: null, missing: true });
      const v1 = simulateIntraday({ SPY: days }, { now: LATER });
      expect(v1.trades).toEqual([]);
      expect(v1.skipped).toContainEqual({
        day: '2026-12-01',
        symbol: 'SPY',
        reason: 'opening-range',
      });
      expect(v1.watch.find((w) => w.symbol === 'SPY').state).toBe('no-range');
      const v2 = simulateIntradayV2({ SPY: days }, { amount: 3000, now: LATER });
      expect(v2.trades).toEqual([]);
      expect(v2.skipped).toContainEqual({
        day: '2026-12-01',
        symbol: 'SPY',
        reason: 'opening-range',
      });
      expect(v2.watch[0].state).toBe('no-range');
    });
  }

  it('lists the skipped symbols in the report', () => {
    const days = groupBars(chart([{ day: '2026-12-01', bars: breakoutBars(), skip: [2] }]), LATER);
    expect(intradayReport({ SPY: days }, null, [], LATER).skipped).toEqual([
      { day: '2026-12-01', symbol: 'SPY', reason: 'opening-range' },
    ]);
  });
});

describe("Intraday V2's late buy, against the actual close", () => {
  // The breakout comes at bar `k` of a half day
  const halfDay = (k) => {
    const bars = Array.from({ length: 42 }, () => [100, 100.4, 99.6, 100, 1000]);
    bars[k] = [100.2, 101, 100.1, 100.9, 5000];
    return groupBars(
      chart([
        { day: '2026-11-30', bars: quietBars() },
        { day: '2026-12-24', bars, close: '13:00' },
      ]),
      LATER,
    );
  };

  it('does not buy on a signal at the 12:55 bar, the last before a 1:00 PM close', () => {
    const r = simulateIntradayV2({ SPY: halfDay(41) }, { amount: 3000, now: LATER });
    expect(r.trades.filter((t) => t.day === '2026-12-24')).toEqual([]);
    expect(r.events.some((e) => e.kind === 'signal' && e.time.startsWith('2026-12-24'))).toBe(
      false,
    );
  });

  it('buys at 12:55 on a 12:50 signal and sells at the 12:55 bar close', () => {
    const r = simulateIntradayV2({ SPY: halfDay(40) }, { amount: 3000, now: LATER });
    const t = r.trades.find((x) => x.day === '2026-12-24');
    expect(t).toMatchObject({
      buyTime: '2026-12-24T17:55:00.000Z',
      sellTime: '2026-12-24T18:00:00.000Z',
      reason: 'close',
    });
  });

  it('judges the last bar by the clock, not by counting bars, when a bar is missing', () => {
    // A normal day missing its 11:00 bar: the 3:50 bar is not the last, the 3:55 bar is
    const bars = Array.from({ length: 78 }, () => [100, 100.4, 99.6, 100, 1000]);
    bars[76] = [100.2, 101, 100.1, 100.9, 5000];
    const days = groupBars(
      chart([
        { day: '2026-11-30', bars: quietBars() },
        { day: '2026-12-01', bars, skip: [18] },
      ]),
      LATER,
    );
    const r = simulateIntradayV2({ SPY: days }, { amount: 3000, now: LATER });
    expect(r.trades.find((x) => x.day === '2026-12-01')).toMatchObject({
      buyTime: '2026-12-01T20:55:00.000Z',
      reason: 'close',
    });
  });
});
