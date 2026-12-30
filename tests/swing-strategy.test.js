import { describe, expect, it } from 'vitest';
import { paperAlert, paperEventsOn, readSwingPaper } from '@/lib/swing/paper';
import { alignSeries, rsi2, simulate, summarize } from '@/lib/swing/strategy';

// Business days from 2026-01-01, as YYYY-MM-DD
const days = (n) => {
  const out = [];
  for (let d = new Date('2026-01-01T12:00:00Z'); out.length < n; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() % 6 !== 0) out.push(d.toISOString().slice(0, 10));
  }
  return out;
};

// A steady climb of 0.1% a day, with a sharp one-day fall of 5% on days `dips`, then a 6% rise
function climbWithDips(n, dips) {
  const dates = days(n);
  let price = 100;
  return dates.map((date, i) => {
    if (dips.includes(i)) price *= 0.95;
    else if (dips.includes(i - 1)) price *= 1.06;
    else price *= 1.001;
    return { date, close: price, adjClose: price };
  });
}

describe('swing rules', () => {
  it('reads the 2-day RSI: 0 after two falls, 100 after two rises', () => {
    expect(rsi2([10, 9, 8], 2)).toBe(0);
    expect(rsi2([8, 9, 10], 2)).toBe(100);
    expect(rsi2([10, 11, 10], 2)).toBeCloseTo(50);
  });

  it('lines symbols up on the days they all traded', () => {
    const a = [
      { date: '2026-01-02', close: 1 },
      { date: '2026-01-05', close: 2 },
    ];
    const b = [{ date: '2026-01-05', close: 3, adjClose: 3.1 }];
    const aligned = alignSeries({ A: a, B: b }, ['A', 'B', 'MISSING']);
    expect(aligned.days).toEqual(['2026-01-05']);
    expect(aligned.adj.B).toEqual([3.1]);
    expect(aligned.symbols).toEqual(['A', 'B']);
  });

  it('buys a sharp dip in an uptrend at the close and sells on the bounce', () => {
    const series = climbWithDips(260, [240]);
    const aligned = alignSeries({ X: series }, ['X']);
    const run = simulate(aligned, { slots: 1 });
    expect(run.trades).toHaveLength(1);
    const [t] = run.trades;
    // Bought at the close of the down day, sold the next day, when it rose 6%
    expect(t.buyDate).toBe(series[240].date);
    expect(t.sellDate).toBe(series[241].date);
    expect(t.reason).toBe('bounce');
    expect(t.returnPct).toBeCloseTo(6, 5);
    expect(summarize(run).rightPct).toBe(100);
  });

  it('takes no trade before the start day, and none while the trend is down', () => {
    const series = climbWithDips(260, [240]);
    const aligned = alignSeries({ X: series }, ['X']);
    expect(simulate(aligned, { slots: 1, start: series[245].date }).trades).toHaveLength(0);
    // Falling for good: below its 200-day average, so a dip is no buy
    const falling = days(260).map((date, i) => ({ date, close: 200 * 0.998 ** i }));
    expect(simulate(alignSeries({ Y: falling }, ['Y']), { slots: 1 }).trades).toHaveLength(0);
  });

  it('trades nothing when the start is after the latest prices, but still lists each stock', () => {
    const series = climbWithDips(260, [240]);
    const run = simulate(alignSeries({ X: series }, ['X']), { slots: 1, start: '2099-01-01' });
    expect(run.trades).toHaveLength(0);
    expect(run.growth).toBe(1);
    expect(run.watch).toHaveLength(1);
  });

  it('sells after 5 trading days when there is no bounce', () => {
    const dates = days(260);
    let price = 100;
    const series = dates.map((date, i) => {
      if (i === 240 || i === 241) price *= 0.97;
      else if (i > 241)
        price *= 0.999; // drifts lower, never back above its 5-day average
      else price *= 1.001;
      return { date, close: price };
    });
    const run = simulate(alignSeries({ X: series }, ['X']), { slots: 1 });
    expect(run.trades[0]).toMatchObject({
      buyDate: dates[240],
      sellDate: dates[245],
      days: 5,
      reason: 'time',
    });
  });
});

describe('the watch list', () => {
  const run = (series) => simulate(alignSeries({ X: series }, ['X']), { slots: 1 }).watch[0];

  it('after a small fall in an uptrend, a flat or lower close buys', () => {
    const series = climbWithDips(260, []);
    series.push({ date: '2027-01-04', close: series.at(-1).close * 0.995 });
    const w = run(series);
    expect(w.state).toBe('possible');
    // RSI under 10: it may rise by at most 1/9 of the fall
    expect(w.nextPct).toBeCloseTo((0.005 / 0.995 / 9) * 100, 3);
  });

  it('after a rise, it must fall more than 9 times that rise', () => {
    const w = run(climbWithDips(260, []));
    expect(w.state).toBe('possible');
    expect(w.nextPct).toBeCloseTo(-0.9, 2);
  });

  it('marks a stock below its 200-day average, and a held one', () => {
    const falling = days(260).map((date, i) => ({ date, close: 200 * 0.998 ** i }));
    expect(run(falling).state).toBe('trend');
    const dip = climbWithDips(242, [241]);
    expect(run(dip).state).toBe('bought');
  });
});

describe('paper trading', () => {
  it('reads the saved choices with safe defaults', () => {
    const { runs, ...v1 } = readSwingPaper({ user_metadata: {} });
    expect(Object.keys(runs)).toEqual([
      'swing-v2a',
      'swing-v2b',
      'swing-v2c',
      'swing-v2d',
      'intraday-v2',
    ]);
    expect(v1).toEqual({
      start: null,
      startDay: null,
      alerts: true,
      amount: 1000,
      lastAlerted: null,
      intradayStart: null,
      intradayAmount: 1000,
      intradayAlerts: true,
      intradayLastAlerted: null,
    });
    expect(
      readSwingPaper({
        user_metadata: { swing_paper: { start: '2026-12-30', alerts: false, amount: 2000 } },
      }),
    ).toMatchObject({ start: '2026-12-30', startDay: '2026-12-30', alerts: false, amount: 2000 });
    // A start kept as the moment it was pressed: its New York day for the page
    expect(
      readSwingPaper({ user_metadata: { swing_paper: { start: '2026-12-30T04:23:00.000Z' } } }),
    ).toMatchObject({ start: '2026-12-30T04:23:00.000Z', startDay: '2026-12-29' });
    expect(readSwingPaper({ user_metadata: { swing_paper: { amount: 7 } } }).amount).toBe(1000);
  });

  it("says the day's paper buys and sells in one alert", () => {
    const report = {
      medium: {
        trades: [
          { symbol: 'MSFT', sellDate: '2026-12-30', sellPrice: 420.5, returnPct: 1.83, days: 3 },
        ],
        open: [{ symbol: 'RY.TO', buyDate: '2026-12-30', buyPrice: 180.25 }],
      },
      higher: { trades: [], open: [{ symbol: 'NVDA', buyDate: '2026-12-29', buyPrice: 140 }] },
    };
    const events = paperEventsOn(report, '2026-12-30');
    expect(events).toHaveLength(2);
    expect(paperAlert(events)).toEqual({
      title: 'Paper trades at the close: 1 buy, 1 sell',
      body: 'Sell MSFT at $420.50, +1.8% in 3 days (Medium)\nBuy RY at $180.25 (Medium)',
    });
    expect(paperAlert([])).toBeNull();
  });
});
