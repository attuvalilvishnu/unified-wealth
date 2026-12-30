import { describe, expect, it } from 'vitest';
import { calendarCagrPct, calendarDays } from '@/lib/swing/metrics';
import { firstDayFrom, simulate, summarize } from '@/lib/swing/strategy';
import { SWING_V2, V1_NORMALISED, prepareDaily, simulateSwingV2 } from '@/lib/swing/swingV2';
import { compareRows } from '@/lib/swing/compare';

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

// A made-up stock: 240 days of a steady rise, one sharp down day (the signal), then `after`
// as [open, high, low, close] per day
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
  return { rows, price, days };
}

const LATER = Date.parse('2030-01-01T00:00:00Z');
const run = (rows, version, { hourly = {}, ...extra } = {}) =>
  simulateSwingV2({ TEST: prepareDaily(rows) }, hourly, {
    version,
    symbols: ['TEST'],
    amount: 3000,
    now: LATER,
    ...extra,
  });

describe('yearly rate by calendar time', () => {
  it('counts weekends and holidays as elapsed time', () => {
    expect(calendarDays('2026-01-02', '2026-01-05')).toBe(3);
    expect(calendarDays('2025-01-01', '2026-01-01')).toBe(365);
  });

  it('works out (end / start)^(365.25 / calendar days) - 1', () => {
    expect(calendarCagrPct(1.1, '2025-01-01', '2026-01-01')).toBeCloseTo(
      (1.1 ** (365.25 / 365) - 1) * 100,
      10,
    );
    expect(calendarCagrPct(1.21, '2025-01-01', '2027-01-01')).toBeCloseTo(
      (1.21 ** (365.25 / 730) - 1) * 100,
      10,
    );
  });

  it('gives no yearly rate for under half a year', () => {
    expect(calendarCagrPct(1.05, '2026-01-01', '2026-05-01')).toBeNull();
  });

  it('is what V1 and V2 summaries both use', () => {
    const { rows } = dipStock(
      Array.from({ length: 200 }, (_, k) => {
        const p = 100 * 1.001 ** k;
        return [p, p, p, p];
      }),
    );
    const v1run = simulate(
      {
        days: rows.map((r) => r.date),
        adj: { TEST: rows.map((r) => r.adjClose) },
        close: { TEST: rows.map((r) => r.close) },
        symbols: ['TEST'],
      },
      {},
    );
    expect(summarize(v1run).perYearPct).toBe(
      calendarCagrPct(v1run.growth, v1run.firstDay, v1run.lastDay),
    );
  });
});

describe('Swing V1 start', () => {
  const days = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-04'];

  it('reads an older start kept as a day exactly as before', () => {
    expect(firstDayFrom(days, '2026-12-29')).toBe(1);
  });

  it('does not count a close that had passed when Start was pressed', () => {
    // 11:23 PM on Dec 29 in New York
    expect(firstDayFrom(days, '2026-12-30T04:23:00.000Z')).toBe(2);
    // 3:00 PM on Dec 29: that day's close is still to come
    expect(firstDayFrom(days, '2026-12-29T20:00:00.000Z')).toBe(1);
  });

  it('starts on the next session after a weekend start', () => {
    // Saturday, Jan 2, 2027
    expect(firstDayFrom(days, '2027-01-02T15:00:00.000Z')).toBe(4);
  });

  it('uses the right close either side of the clock change', () => {
    const march = ['2026-03-06', '2026-03-09', '2026-03-10'];
    // Summer time from Mar 8, 2026: the close is 20:00 UTC
    expect(firstDayFrom(march, '2026-03-09T19:59:00.000Z')).toBe(1);
    expect(firstDayFrom(march, '2026-03-09T20:01:00.000Z')).toBe(2);
    const january = ['2026-01-15', '2026-01-16'];
    // Winter: the close is 21:00 UTC
    expect(firstDayFrom(january, '2026-01-15T20:59:00.000Z')).toBe(0);
    expect(firstDayFrom(january, '2026-01-15T21:01:00.000Z')).toBe(1);
  });

  it('makes no buy at a close that had passed, and buys at one still to come', () => {
    const { rows, days: d } = dipStock([[100, 100, 100, 100]]);
    const aligned = {
      days: rows.map((r) => r.date),
      adj: { TEST: rows.map((r) => r.adjClose) },
      close: { TEST: rows.map((r) => r.close) },
      symbols: ['TEST'],
    };
    const signalDay = d[240];
    const afterClose = simulate(aligned, { start: `${signalDay}T23:00:00.000Z` });
    expect([...afterClose.open, ...afterClose.trades].some((t) => t.buyDate === signalDay)).toBe(
      false,
    );
    const beforeClose = simulate(aligned, { start: `${signalDay}T15:00:00.000Z` });
    expect([...beforeClose.open, ...beforeClose.trades].some((t) => t.buyDate === signalDay)).toBe(
      true,
    );
  });
});

describe('V1 normalised (comparison only)', () => {
  it("buys V1's signal at the next open and sells on V1's bounce, 0.05% each way", () => {
    const { price: p } = dipStock();
    const { rows, days } = dipStock([
      // The buy day: bought at its open; its close is not above the 5-day average yet
      [p, p * 1.02, p * 0.9, p * 1.02],
      // Back above the 5-day average at the close: V1's sale
      [p * 1.02, p * 1.08, p * 1.01, p * 1.08],
      [p, p, p, p],
    ]);
    const r = run(rows, V1_NORMALISED);
    expect(r.trades).toHaveLength(1);
    const t = r.trades[0];
    expect(t.buyDay).toBe(days[241]);
    expect(t.buyPrice).toBeCloseTo(p);
    expect(t.sellDay).toBe(days[242]);
    expect(t.sellPrice).toBeCloseTo(p * 1.08);
    expect(t.reason).toBe('bounce');
    // No stop: a fall of 10% inside the buy day sold nothing
    // Each way 0.05%: (sell * 0.9995 - buy * 1.0005) / buy
    expect(t.returnPct).toBeCloseTo((1.08 * 0.9995 - 1.0005) * 100, 8);
    // A third of the portfolio's value at the signal close, as V2
    const atSignal = r.equity.find((e) => e.day === days[240]).equity;
    expect(t.qty * t.buyPrice * 1.0005).toBeCloseTo(atSignal / 3, 6);
  });

  it('is labelled apart from V1 and never marked as a portfolio', () => {
    const estimates = {
      common: { start: '2017-10-24', end: '2026-12-29' },
      v1: { medium: { common: { perYearPct: 14 } }, higher: { common: { perYearPct: 18 } } },
      'v1-normalised': {
        medium: { common: { perYearPct: 8, trades: 10 } },
        higher: { common: { perYearPct: 15, trades: 10 } },
      },
      'swing-v2a': {
        medium: { common: { perYearPct: 9 }, all: { perYearPct: 9.5 } },
        higher: { common: { perYearPct: 10 }, all: { perYearPct: 10.5 } },
      },
    };
    const report = (list) => ({ summary: null, trades: [], key: list });
    const rows = compareRows({
      kind: 'swing',
      settings: { start: null },
      v1: { report: { medium: report(), higher: report() }, estimates: {} },
      v2: {
        'swing-v2a': {
          label: 'V2A',
          name: 'Fixed stop and target',
          settings: { start: null },
          portfolios: { medium: { summary: null }, higher: { summary: null } },
          estimates,
        },
      },
    });
    const v1 = rows.find((r) => r.key === 'swing-v1-medium');
    const norm = rows.find((r) => r.key === 'swing-v1n-medium');
    expect(v1.name).toMatch(/original/);
    expect(norm.comparison).toBe(true);
    expect(norm.paper).toBeNull();
    expect(norm.estimate.perYearPct).toBe(8);
    // Every backtest row in the table covers the same window
    for (const r of rows) {
      expect(r.estimate.since).toBe('2017-10-24');
      expect(r.estimate.until).toBe('2026-12-29');
    }
    expect(rows.find((r) => r.key === 'swing-v2a-medium').estimate.perYearPct).toBe(9);
  });
});

describe('a bar that reaches both the stop and the target', () => {
  it('takes the stop and says the order inside a daily bar is unknown', () => {
    const { price: p } = dipStock();
    const t = run(dipStock([[p, p * 1.05, p * 0.96, p]]).rows, 'v2a').trades[0];
    expect(t.reason).toBe('stop');
    expect(t.sellPrice).toBeCloseTo(p * 0.97);
    expect(t.ambiguous).toBe(true);
    expect(t.resolution).toBe('daily');
    expect(t.gap).toBe(false);
  });

  it('marks a sale decided on hourly bars as hourly', () => {
    const { price: p, days } = dipStock([[1, 1, 1, 1]]);
    const after = [[p, p * 1.01, p * 0.96, p * 0.97]];
    const { rows } = dipStock(after);
    const hourly = {
      TEST: {
        [days[241]]: [
          { o: p, h: p * 1.01, l: p * 0.995, c: p, end: `${days[241]}T15:30:00.000Z` },
          { o: p, h: p, l: p * 0.96, c: p * 0.97, end: `${days[241]}T16:30:00.000Z` },
        ],
      },
    };
    const t = run(rows, 'v2a', { hourly }).trades[0];
    expect(t.reason).toBe('stop');
    expect(t.ambiguous).toBe(false);
    expect(t.resolution).toBe('hourly');
  });

  it('fills a price that opens past the stop or the target at that open, not ambiguous', () => {
    const { price: p } = dipStock();
    const down = run(
      dipStock([
        [p, p, p, p],
        [p * 0.95, p * 0.96, p * 0.94, p * 0.95],
      ]).rows,
      'v2a',
    );
    expect(down.trades[0]).toMatchObject({ reason: 'stop', gap: true, ambiguous: false });
    expect(down.trades[0].sellPrice).toBeCloseTo(p * 0.95);
    const up = run(
      dipStock([
        [p, p, p, p],
        [p * 1.06, p * 1.07, p * 1.05, p * 1.06],
      ]).rows,
      'v2a',
    );
    expect(up.trades[0]).toMatchObject({ reason: 'target', gap: true, ambiguous: false });
    expect(up.trades[0].sellPrice).toBeCloseTo(p * 1.06);
  });

  it('keeps the stop-first rule for every version', () => {
    expect(SWING_V2.v2c.stopPct).toBe(3);
    expect(SWING_V2.v2c.targetPct).toBe(4);
  });
});
