import { describe, expect, it } from 'vitest';
import { nyMoment, inPause } from '@/lib/swing/clock';
import { SWING_V2, prepareDaily, simulateSwingV2, stepBar, summarizeV2 } from '@/lib/swing/swingV2';
import { INTRADAY_V2_RULES, simulateIntradayV2 } from '@/lib/swing/intradayV2';
import { applyRunAction, readRun, readRuns, runAlert, runEventsAfter } from '@/lib/swing/runs';
import { intradayReport } from '@/lib/swing/intraday';
import { tradeStats } from '@/lib/swing/compare';

// Weekdays from a day, as YYYY-MM-DD
function weekdays(from, n) {
  const out = [];
  const d = new Date(`${from}T12:00:00Z`);
  while (out.length < n) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/**
 * A made-up stock: a steady rise for 240 days, then one sharp down day (a buy signal: one is
 * enough for the 2-day RSI), then `after` as [open, high, low, close] per day.
 */
function dipStock(after = []) {
  const days = weekdays('2025-01-06', 241 + after.length);
  const rows = [];
  let price = 100;
  for (let i = 0; i < 240; i += 1) {
    price *= 1.003;
    rows.push({
      date: days[i],
      open: price,
      high: price,
      low: price,
      close: price,
      adjClose: price,
    });
  }
  price *= 0.95;
  rows.push({
    date: days[240],
    open: price,
    high: price,
    low: price,
    close: price,
    adjClose: price,
  });
  after.forEach(([o, h, l, c], k) => {
    rows.push({ date: days[241 + k], open: o, high: h, low: l, close: c, adjClose: c });
  });
  return { rows, signalDay: days[240], price, days };
}

const LATER = Date.parse('2030-01-01T00:00:00Z');
const run = (rows, version, extra = {}) =>
  simulateSwingV2(
    { TEST: prepareDaily(rows) },
    {},
    {
      version,
      symbols: ['TEST'],
      amount: 3000,
      now: LATER,
      ...extra,
    },
  );

describe('New York time', () => {
  it('gives the right moment in winter and in summer', () => {
    expect(nyMoment('2026-01-15', '09:30')).toBe('2026-01-15T14:30:00.000Z');
    expect(nyMoment('2026-07-15', '16:00')).toBe('2026-07-15T20:00:00.000Z');
  });

  it('knows a moment inside an open or closed pause', () => {
    const pauses = [{ from: '2026-01-02T00:00:00.000Z', to: '2026-01-03T00:00:00.000Z' }];
    expect(inPause(pauses, '2026-01-02T12:00:00.000Z')).toBe(true);
    expect(inPause(pauses, '2026-01-04T12:00:00.000Z')).toBe(false);
    expect(
      inPause([{ from: '2026-01-02T00:00:00.000Z', to: null }], '2027-01-01T00:00:00.000Z'),
    ).toBe(true);
  });
});

describe('one bar of an open trade', () => {
  const pos = (extra = {}) => ({
    entryPrice: 100,
    stop: 97,
    initialStop: 97,
    target: 104,
    highest: 100,
    trailOn: false,
    fresh: false,
    ...extra,
  });

  it('sells at the open when the price opens past the stop, not at the stop', () => {
    expect(stepBar(pos(), { o: 95, h: 96, l: 94, c: 95 }, SWING_V2.v2a)).toEqual({
      price: 95,
      reason: 'stop',
      gap: true,
    });
  });

  it('counts the stop when one bar touches both the stop and the target', () => {
    expect(stepBar(pos(), { o: 100, h: 105, l: 96, c: 101 }, SWING_V2.v2a).reason).toBe('stop');
  });

  it('sells at the target', () => {
    expect(stepBar(pos(), { o: 101, h: 104.5, l: 100.5, c: 104 }, SWING_V2.v2a)).toEqual({
      price: 104,
      reason: 'target',
      gap: false,
    });
  });

  it('starts the trailing stop at +2% and only ever moves it up', () => {
    const p = pos({ target: null });
    expect(stepBar(p, { o: 100, h: 102.5, l: 99.5, c: 102 }, SWING_V2.v2b)).toBeNull();
    expect(p.trailOn).toBe(true);
    expect(p.stop).toBeCloseTo(102.5 * 0.98);
    const raised = p.stop;
    expect(stepBar(p, { o: 101.5, h: 101.8, l: 100.6, c: 101 }, SWING_V2.v2b)).toBeNull();
    expect(p.stop).toBe(raised);
    expect(stepBar(p, { o: 101, h: 101.2, l: 100, c: 100.2 }, SWING_V2.v2b)).toEqual({
      price: raised,
      reason: 'trail',
      gap: false,
      ambiguous: false,
    });
  });

  it('raises the trailing stop from a bar only for the bars after it', () => {
    // The bar's high starts the trail; its own low is not checked against the new stop
    const p = pos({ target: null });
    expect(stepBar(p, { o: 100, h: 103, l: 100.2, c: 100.5 }, SWING_V2.v2b)).toBeNull();
    expect(p.stop).toBeCloseTo(100.94);
  });
});

describe('Swing V2', () => {
  it('earns no interest for a day that closed before the start', () => {
    const rows = dipStock().rows.slice(0, 240);
    const last = rows.at(-1).date;
    const after = run(rows, 'v2a', { start: `${last}T23:30:00.000Z` });
    expect(after.cash).toBe(3000);
    const before = run(rows, 'v2a', { start: `${last}T14:00:00.000Z` });
    expect(before.cash).toBeGreaterThan(3000);
  });

  it('buys at the open after the signal, never at the signal close', () => {
    const s = dipStock([
      [95, 96, 94.5, 95.5],
      [95.5, 96, 95, 95.8],
      [95.8, 96, 95.5, 95.9],
      [95.9, 96.2, 95.6, 96],
      [96, 96.3, 95.8, 96.1],
      [96.1, 96.4, 96, 96.2],
    ]);
    const r = run(s.rows, 'v2a');
    expect(r.trades).toHaveLength(1);
    const t = r.trades[0];
    expect(t.signalDay).toBe(s.signalDay);
    expect(t.buyDay).toBe(s.days[241]);
    expect(t.buyPrice).toBe(95);
    // Neither the 3% stop nor the 4% target: sold at the close of the 5th day
    expect(t.reason).toBe('time');
    expect(t.sellDay).toBe(s.days[245]);
    expect(t.sellPrice).toBe(96.1);
    expect(t.days).toBe(5);
  });

  it('sells at the stop, paying the cost both ways', () => {
    const s = dipStock([[95, 95.5, 92, 92.5]]);
    const r = run(s.rows, 'v2a');
    const t = r.trades[0];
    expect(t.reason).toBe('stop');
    expect(t.sellPrice).toBeCloseTo(95 * 0.97);
    expect(t.returnPct).toBeLessThan(-3);
    expect(t.fees).toBeGreaterThan(0);
  });

  it('sizes each trade at a third of the portfolio and never spends more cash than there is', () => {
    const s = dipStock([[95, 95.5, 94.8, 95.2]]);
    const r = run(s.rows, 'v2c');
    const p = r.open[0];
    // A third of the portfolio goes in (it grew a little with interest), two thirds stay cash
    const spent = p.qty * p.buyPrice;
    expect(spent).toBeGreaterThan(1000);
    expect(r.cash / spent).toBeGreaterThan(1.98);
    expect(r.cash / spent).toBeLessThan(2.02);
  });

  it('takes no buy before the moment it was started', () => {
    const s = dipStock([[95, 95.5, 94.8, 95.2]]);
    const start = `${s.days[241]}T15:00:00.000Z`;
    expect(run(s.rows, 'v2a', { start }).open).toEqual([]);
    const before = `${s.days[240]}T22:00:00.000Z`;
    expect(run(s.rows, 'v2a', { start: before }).open).toHaveLength(1);
  });

  it('stops new buys while paused, but still sells what is open', () => {
    const s = dipStock([[95, 95.5, 94.8, 95.2]]);
    const pauses = [{ from: `${s.days[240]}T22:00:00.000Z`, to: null }];
    expect(run(s.rows, 'v2a', { pauses }).open).toEqual([]);
    const held = dipStock([
      [95, 95.5, 94.8, 95.2],
      [95, 95.2, 91, 91.5],
    ]);
    const paused = [{ from: `${held.days[241]}T18:00:00.000Z`, to: null }];
    const r = run(held.rows, 'v2a', { pauses: paused });
    expect(r.trades.map((t) => t.reason)).toEqual(['stop']);
  });

  it('runs the same way every time from the same prices', () => {
    const s = dipStock([
      [95, 97, 94.5, 96.8],
      [96.8, 99.5, 96.5, 99],
    ]);
    expect(run(s.rows, 'v2c')).toEqual(run(s.rows, 'v2c'));
  });

  it('keeps each portfolio to its own money', () => {
    const s = dipStock([[95, 95.5, 94.8, 95.2]]);
    const a = run(s.rows, 'v2a', { amount: 1000 });
    const b = run(s.rows, 'v2a', { amount: 10000 });
    expect(a.open[0].qty * 10).toBeCloseTo(b.open[0].qty, 6);
  });

  it('uses hourly bars for the order of a stop and a target inside a day', () => {
    // The day touches both 4% up and 3% down; the hourly bars show the target came first
    const s = dipStock([[95, 99, 92, 93]]);
    const day = s.days[241];
    const bar = (h, o, hi, lo, c) => ({ t: 0, o, h: hi, l: lo, c, end: nyMoment(day, h) });
    const hourly = {
      TEST: { [day]: [bar('10:30', 95, 99, 94.9, 98.9), bar('11:30', 98.9, 98.9, 92, 93)] },
    };
    const r = simulateSwingV2({ TEST: prepareDaily(s.rows) }, hourly, {
      version: 'v2a',
      symbols: ['TEST'],
      amount: 3000,
      now: LATER,
    });
    expect(r.trades[0].reason).toBe('target');
    // Daily bars only: the stop is assumed first
    expect(run(s.rows, 'v2a').trades[0].reason).toBe('stop');
  });

  it('waits one full session after a sale before the stock can signal again', () => {
    const s = dipStock([
      [95, 95.5, 92, 92.2],
      [92.2, 92.3, 89, 89.4],
    ]);
    const r = run(s.rows, 'v2a');
    // Sold at the stop on the first day; the next close is still a signal but cooling down
    expect(r.trades).toHaveLength(1);
    expect(r.signals.find((x) => x.symbol === 'TEST')?.state ?? 'none').not.toBe('buy');
  });

  it('summarizes the money and the record', () => {
    const s = dipStock([[95, 95.5, 92, 92.5]]);
    const r = run(s.rows, 'v2a');
    const sum = summarizeV2(r, 3000);
    expect(sum.trades).toBe(1);
    expect(sum.rightPct).toBe(0);
    expect(sum.realised).toBeLessThan(0);
    expect(sum.value).toBeCloseTo(r.cash, 6);
  });
});

describe('Swing V2D: the recovery hybrid', () => {
  // The dip closes at p; each later day as [open, high, low, close] in multiples of p
  const at = (mults) => {
    const p = dipStock().price;
    return dipStock(mults.map((m) => m.map((x) => x * p)));
  };

  it('does not buy on the dip: it waits on the watchlist', () => {
    const s = at([[1, 1.005, 0.99, 0.995]]);
    const r = run(s.rows, 'v2d');
    expect(r.open).toEqual([]);
    expect(r.pending).toEqual([]);
    expect(r.candidates).toMatchObject([{ symbol: 'TEST', day: s.signalDay, sessionsLeft: 4 }]);
    expect(r.events.map((e) => e.kind)).toContain('candidate');
  });

  it('buys at the open after a completed close above the day before’s high', () => {
    const s = at([
      [1, 1.01, 0.995, 1.008],
      [1.01, 1.012, 1.005, 1.01],
    ]);
    const r = run(s.rows, 'v2d');
    expect(r.open).toHaveLength(1);
    expect(r.open[0]).toMatchObject({ signalDay: s.days[241], buyDay: s.days[242] });
    expect(r.open[0].buyPrice).toBeCloseTo(s.price * 1.01);
    // Exit levels come from the price paid
    expect(r.open[0].target).toBeCloseTo(s.price * 1.01 * 1.04);
    expect(r.events.map((e) => e.kind)).toEqual(['candidate', 'confirmed', 'buy']);
  });

  it('only confirms on a finished day', () => {
    const s = at([[1, 1.01, 0.995, 1.008]]);
    // During the day after the dip, its price so far tops the dip's high, but the day is not over
    const now = Date.parse(nyMoment(s.days[241], '12:00'));
    const r = run(s.rows, 'v2d', { now });
    expect(r.pending).toEqual([]);
    expect(r.candidates).toHaveLength(1);
  });

  it('drops the candidate after 5 sessions without a recovery', () => {
    const flat = [1, 1, 0.99, 0.995];
    const s = at([flat, flat, flat, flat, flat, [1, 1.02, 1, 1.015]]);
    const r = run(s.rows, 'v2d');
    expect(r.events.map((e) => e.kind)).toEqual(['candidate', 'expired']);
    expect(r.open).toEqual([]);
    expect(r.pending).toEqual([]);
  });

  it('keeps the 4% target after the trailing stop starts', () => {
    const s = at([
      [1, 1.01, 0.995, 1.008],
      [1.01, 1.035, 1.005, 1.03],
      [1.03, 1.06, 1.025, 1.055],
    ]);
    const r = run(s.rows, 'v2d');
    const t = r.trades[0];
    expect(t.reason).toBe('target');
    expect(t.sellPrice).toBeCloseTo(s.price * 1.01 * 1.04);
  });

  it('runs on its own: V2C on the same prices buys at the dip instead', () => {
    const s = at([
      [1, 1.01, 0.995, 1.008],
      [1.01, 1.012, 1.005, 1.01],
    ]);
    expect(run(s.rows, 'v2c').open[0]?.buyDay ?? run(s.rows, 'v2c').trades[0].buyDay).toBe(
      s.days[241],
    );
    expect(run(s.rows, 'v2d').open[0].buyDay).toBe(s.days[242]);
  });
});

// A made-up intraday day: 6 quiet opening bars, then `rest` as [o, h, l, c, v]
function intradayDay(day, rest, open = 100) {
  const t0 = Date.parse(nyMoment(day, '09:30')) / 1000;
  const bars = [];
  for (let k = 0; k < 6; k += 1)
    bars.push({ o: open, h: open + 0.5, l: open - 0.5, c: open, v: 1000 });
  rest.forEach(([o, h, l, c, v]) => bars.push({ o, h, l, c, v }));
  const session = { open: t0, close: Date.parse(nyMoment(day, '16:00')) / 1000 };
  return bars.map((b, k) => ({ ...b, t: t0 + k * 300, session }));
}
// A quiet day before, so there are 20 bars of volume to compare with
const quiet = (day) =>
  intradayDay(
    day,
    Array.from({ length: 72 }, () => [100, 100.2, 99.8, 100, 1000]),
  );

describe('Intraday V2', () => {
  const run2 = (days, extra = {}) =>
    simulateIntradayV2({ SPY: days }, { amount: 3000, now: LATER, ...extra });

  it('buys at the next bar open after a breakout with volume, above VWAP', () => {
    const days = {
      '2026-03-02': quiet('2026-03-02'),
      '2026-03-03': intradayDay('2026-03-03', [
        [100.2, 101, 100.1, 100.9, 5000],
        [101, 101.3, 100.8, 101.2, 1000],
      ]),
    };
    const r = run2(days);
    const t = r.trades[0];
    expect(t.signalPrice).toBe(100.9);
    expect(t.buyPrice).toBe(101);
    expect(t.reason).toBe('close');
  });

  it('does not buy a breakout on low volume', () => {
    const days = {
      '2026-03-02': quiet('2026-03-02'),
      '2026-03-03': intradayDay('2026-03-03', [
        [100.2, 101, 100.1, 100.9, 900],
        [101, 101.3, 100.8, 101.2, 900],
      ]),
    };
    expect(run2(days).trades).toEqual([]);
  });

  it('sells at the 1% stop and at the 2% target', () => {
    const stop = {
      '2026-03-02': quiet('2026-03-02'),
      '2026-03-03': intradayDay('2026-03-03', [
        [100.2, 101, 100.1, 100.9, 5000],
        [101, 101.1, 99.8, 100, 1000],
      ]),
    };
    const s = run2(stop).trades[0];
    expect(s.reason).toBe('stop');
    expect(s.sellPrice).toBeCloseTo(101 * 0.99);
    const target = {
      '2026-03-02': quiet('2026-03-02'),
      '2026-03-03': intradayDay('2026-03-03', [
        [100.2, 101, 100.1, 100.9, 5000],
        [101, 103.2, 100.95, 103, 1000],
      ]),
    };
    expect(run2(target).trades[0].reason).toBe('target');
  });

  it('stops buying for the day once the loss limit is reached', () => {
    // A tiny amount makes one stop worth more than 2% of it
    const days = {
      '2026-03-02': quiet('2026-03-02'),
      '2026-03-03': intradayDay('2026-03-03', [
        [100.2, 101, 100.1, 100.9, 5000],
        [101, 101.1, 99.8, 100, 1000],
        [100, 100.1, 99.9, 100, 1000],
        [100, 101.5, 100, 101.4, 9000],
        [101.4, 101.6, 101.3, 101.5, 1000],
      ]),
    };
    const r = simulateIntradayV2(
      { SPY: days },
      { amount: 100, now: LATER, rules: { ...INTRADAY_V2_RULES, maxDailyLossPct: 0.1 } },
    );
    expect(r.trades).toHaveLength(1);
    expect(r.events.some((e) => e.kind === 'limit')).toBe(true);
  });

  it('starts from saved history and does not trade those days again', () => {
    const days = {
      '2026-03-02': quiet('2026-03-02'),
      '2026-03-03': intradayDay('2026-03-03', [
        [100.2, 101, 100.1, 100.9, 5000],
        [101, 101.3, 100.8, 101.2, 1000],
      ]),
    };
    const r = run2(days, { carry: { lastDay: '2026-03-03', equity: 3100 } });
    expect(r.trades).toEqual([]);
    expect(r.cash).toBe(3100);
  });

  it('uses only completed bars: a breakout still forming is not a signal', () => {
    const days = {
      '2026-03-02': quiet('2026-03-02'),
      '2026-03-03': intradayDay('2026-03-03', [[100.2, 101, 100.1, 100.9, 5000]]),
    };
    // The data has the bar, but it is "now" during that bar: the loader leaves such bars out,
    // and without a next bar there is nothing to buy at
    const now = Date.parse(nyMoment('2026-03-03', '10:04'));
    const r = run2(days, { now });
    expect(r.open).toEqual([]);
    expect(r.watch[0].state).toBe('pending');
  });
});

describe('V2 runs', () => {
  it('reads a run with defaults and drops bad values', () => {
    expect(readRun(undefined)).toMatchObject({
      start: null,
      amount: 2000,
      alerts: true,
      paused: false,
    });
    expect(readRun({ start: 'nope', amount: 7 }).start).toBeNull();
    expect(Object.keys(readRuns({}))).toEqual([
      'swing-v2a',
      'swing-v2b',
      'swing-v2c',
      'swing-v2d',
      'intraday-v2',
    ]);
  });

  it('starts, pauses, resumes and stops', () => {
    let r = readRun({});
    r = applyRunAction(r, 'start', { amount: 5000, now: '2026-03-02T15:00:00.000Z' });
    expect(r).toMatchObject({
      start: '2026-03-02T15:00:00.000Z',
      amount: 5000,
      lastAlerted: '2026-03-02T15:00:00.000Z',
    });
    r = readRun(applyRunAction(r, 'pause', { now: '2026-03-03T15:00:00.000Z' }));
    expect(r.paused).toBe(true);
    r = readRun(applyRunAction(r, 'resume', { now: '2026-03-04T15:00:00.000Z' }));
    expect(r.paused).toBe(false);
    expect(r.pauses).toEqual([
      { from: '2026-03-03T15:00:00.000Z', to: '2026-03-04T15:00:00.000Z' },
    ]);
    expect(applyRunAction(r, 'stop').start).toBeNull();
  });

  it('alerts the events after the last alert, oldest first, with each portfolio named', () => {
    const report = {
      label: 'V2A',
      portfolios: {
        medium: {
          label: 'Medium',
          events: [
            {
              kind: 'buy',
              time: '2026-03-03T14:30:00.000Z',
              symbol: 'RY.TO',
              price: 150,
              stop: 145.5,
              target: 156,
            },
            { kind: 'signal', time: '2026-03-02T21:00:00.000Z', symbol: 'RY.TO', price: 151 },
          ],
        },
        higher: {
          label: 'Higher',
          events: [
            {
              kind: 'sell',
              time: '2026-03-03T16:30:00.000Z',
              symbol: 'NVDA',
              price: 104,
              returnPct: 3.9,
              reason: 'target',
            },
          ],
        },
      },
    };
    const events = runEventsAfter(report, '2026-03-02T22:00:00.000Z');
    expect(events.map((e) => e.kind)).toEqual(['buy', 'sell']);
    const alert = runAlert(report, events);
    expect(alert.title).toBe('Swing V2A paper trades: 1 buy, 1 sell');
    expect(alert.body).toBe(
      'Bought RY at $150.00, stop $145.50, target $156.00 (Medium)\nSold NVDA at $104.00, +3.9% (target) (Higher)',
    );
  });
});

describe('Intraday V1 with saved days', () => {
  it('keeps saved days and their trades, and replays only the days after', () => {
    const saved = [
      {
        day: '2026-01-05',
        return_pct: 1,
        trades: [{ symbol: 'SPY', day: '2026-01-05', returnPct: 3, sellTime: 'x' }],
      },
    ];
    const report = intradayReport({}, '2026-01-05T14:00:00.000Z', saved, LATER);
    expect(report.summary.returnPct).toBeCloseTo(1);
    expect(report.trades).toHaveLength(1);
    expect(report.toSave).toEqual([]);
  });
});

describe('comparison figures', () => {
  it('works out the average trade, profit factor and hold', () => {
    expect(
      tradeStats([
        { returnPct: 4, days: 2 },
        { returnPct: -2, days: 4 },
      ]),
    ).toEqual({ avgTradePct: 1, profitFactor: 2, avgHold: 3 });
  });
});
