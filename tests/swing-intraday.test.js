import { describe, expect, it } from 'vitest';
import {
  breakout,
  groupBars,
  intradayAlert,
  intradayEventsAfter,
  intradayReport,
  simulateIntraday,
} from '@/lib/swing/intraday';

// 9:30 AM New York on a made-up winter day (UTC−5), in seconds
const OPEN = Date.UTC(2026, 11, 1, 14, 30) / 1000;
const DAY = 24 * 60 * 60;

/**
 * A day of 5-minute bars from closes; each bar's high and low sit 0.1 around its close. The
 * session, as the calendar gives it, runs 6.5 hours from the open unless `hours` says otherwise.
 */
const day = (closes, start = OPEN, hours = 6.5) => {
  const session = { open: start, close: start + hours * 3600 };
  return closes.map((c, k) => ({ t: start + k * 300, o: c, h: c + 0.1, l: c - 0.1, c, session }));
};

// A full day: 6 range bars around 100, then `rest`, padded to 78 bars with the last close
const fullDay = (rest, start = OPEN) => {
  const closes = [100, 100.2, 99.9, 100.1, 100, 100.1, ...rest];
  while (closes.length < 78) closes.push(closes.at(-1));
  return day(closes, start);
};

describe('the opening-range breakout', () => {
  it('buys on the first 5-minute close above the range high and sells at the close', () => {
    const { hi, lo, trade } = breakout(fullDay([100.2, 100.5, 101, 101.5]));
    expect(hi).toBeCloseTo(100.3);
    expect(lo).toBeCloseTo(99.8);
    expect(trade).toMatchObject({ i: 7, j: 77, entry: 100.5, exit: 101.5, reason: 'close' });
  });

  it('sells at the range low when the price falls back to it', () => {
    const bars = fullDay([100.5, 100.2, 99.7, 101]);
    // The bar opens above the low and falls through it
    bars[8] = { ...bars[8], o: 100.1 };
    const { trade } = breakout(bars);
    expect(trade).toMatchObject({ i: 6, j: 8, entry: 100.5, reason: 'stop', gap: false });
    expect(trade.exit).toBeCloseTo(99.8);
  });

  it('sells at the open when a bar opens below the range low', () => {
    const bars = fullDay([100.5, 100.2, 99.7, 101]);
    bars[8] = { ...bars[8], o: 99.5, l: 99.4 };
    const { trade } = breakout(bars);
    expect(trade).toMatchObject({ j: 8, exit: 99.5, reason: 'stop', gap: true });
    const run = simulateIntraday({ SPY: { '2026-12-01': bars } }, { now: Date.UTC(2026, 11, 2) });
    // Sold as the 10:10 bar opened
    expect(run.trades[0]).toMatchObject({
      sellPrice: 99.5,
      sellTime: '2026-12-01T15:10:00.000Z',
      gap: true,
    });
  });

  it('keeps a trade open while the day is still running, and waits before 10:00', () => {
    const running = breakout(day([100, 100.2, 99.9, 100.1, 100, 100.1, 100.6, 100.8]));
    expect(running.trade).toMatchObject({ i: 6, j: null, entry: 100.6, exit: 100.8 });
    expect(breakout(day([100, 101, 102])).trade).toBeNull();
  });

  it('sells at the last bar of a half day, the 12:55 bar', () => {
    // Christmas Eve closes at 1 PM: 42 bars, not 78, and the calendar says so
    const closes = [100, 100.2, 99.9, 100.1, 100, 100.1, 100.6, 100.8, ...Array(34).fill(101)];
    const half = day(closes, OPEN, 3.5);
    expect(breakout(half).trade).toMatchObject({ j: 41, exit: 101, reason: 'close' });
    const run = simulateIntraday({ SPY: { '2026-12-01': half } }, { now: Date.UTC(2026, 11, 2) });
    expect(run.open).toEqual([]);
    expect(run.trades[0]).toMatchObject({ reason: 'close', sellTime: '2026-12-01T18:00:00.000Z' });
  });

  it('waits for the close when the half day lacks its last bars, then sells at the last one', () => {
    // SPY had no 12:50 or 12:55 bar on the half days
    const closes = [100, 100.2, 99.9, 100.1, 100, 100.1, 100.6, 100.8, ...Array(32).fill(101)];
    const half = day(closes, OPEN, 3.5);
    expect(breakout(half).trade.j).toBeNull();
    expect(breakout(half, undefined, true).trade).toMatchObject({ j: 39, reason: 'close' });
    // At 12:58 the day is still open; at 1:05 it is over
    const at = (h, m) => Date.UTC(2026, 11, 1, h + 5, m);
    expect(
      simulateIntraday({ SPY: { '2026-12-01': half } }, { now: at(12, 58) }).open,
    ).toHaveLength(1);
    const after = simulateIntraday({ SPY: { '2026-12-01': half } }, { now: at(13, 5) });
    expect(after.open).toEqual([]);
    expect(after.trades[0].reason).toBe('close');
  });

  it('takes no trade when nothing tops the range', () => {
    expect(breakout(fullDay([100, 100.1, 99.9])).trade).toBeNull();
  });

  it('leaves out the bar still forming', () => {
    const result = {
      meta: { tradingPeriods: [[{ start: OPEN, end: OPEN + 6.5 * 3600 }]] },
      timestamp: [OPEN, OPEN + 300, OPEN + 600],
      indicators: {
        quote: [{ open: [1, 1, 1], high: [1, 1, 1], low: [1, 1, 1], close: [1, 1, 1] }],
      },
    };
    // 9:42: the 9:40 bar has not ended yet
    const days = groupBars(result, (OPEN + 720) * 1000);
    expect(Object.values(days)[0]).toHaveLength(2);
  });
});

describe('intraday paper trading', () => {
  // Every symbol breaks out, one bar apart, on two days; SPY first
  const symbols = ['SPY', 'QQQ', 'AAPL', 'MSFT', 'NVDA', 'AMZN', 'META', 'GOOGL'];
  const twoDays = () =>
    Object.fromEntries(
      symbols.map((s, n) => {
        const rest = Array(n).fill(100.1).concat([100.5, 101]);
        return [
          s,
          {
            '2026-12-01': fullDay(rest),
            '2026-12-02': fullDay(rest, OPEN + DAY),
          },
        ];
      }),
    );

  it('takes at most 3 trades at once, the earliest breakouts first', () => {
    const run = simulateIntraday(twoDays(), { start: '2026-12-02' });
    expect(run.trades).toHaveLength(3);
    expect(run.trades.map((t) => t.symbol).sort()).toEqual(['AAPL', 'QQQ', 'SPY']);
    expect(run.trades.every((t) => t.day === '2026-12-02')).toBe(true);
    // Each part made (101 / 100.5) less the spread both ways
    expect(run.trades[0].returnPct).toBeCloseTo(((101 * 0.9997) / (100.5 * 1.0003) - 1) * 100, 6);
    expect(run.watch.find((w) => w.symbol === 'MSFT').state).toBe('full');
  });

  it('starts from the moment Start was pressed: an earlier breakout that day is not a trade', () => {
    // SPY and QQQ broke out at 10:05 and 10:10 on Dec 2; Start pressed at 10:12
    const pressed = new Date((OPEN + DAY + 42 * 60) * 1000).toISOString();
    const run = simulateIntraday(twoDays(), { start: pressed });
    const bought = run.trades.map((t) => t.symbol).sort();
    expect(bought).not.toContain('SPY');
    expect(bought).not.toContain('QQQ');
    expect(bought).toEqual(['AAPL', 'MSFT', 'NVDA']);
  });

  it('counts no day at all when Start was pressed after that day ended', () => {
    const evening = new Date((OPEN + DAY + 8 * 60 * 60) * 1000).toISOString();
    const run = simulateIntraday(twoDays(), { start: evening });
    expect(run.trades).toEqual([]);
    expect(run.days).toEqual([]);
  });

  it('reports nothing before the start, but still lists the stocks', () => {
    const report = intradayReport(twoDays(), null);
    expect(report.summary).toBeNull();
    expect(report.trades).toEqual([]);
    expect(report.watch).toHaveLength(8);
    expect(report.estimate.trades).toBe(6);
  });

  it('alerts each buy and sell once, after the last alert', () => {
    const report = intradayReport(twoDays(), '2026-12-02');
    const all = intradayEventsAfter(report, null);
    expect(all.filter((e) => e.kind === 'buy')).toHaveLength(3);
    expect(all.filter((e) => e.kind === 'sell')).toHaveLength(3);
    const later = intradayEventsAfter(report, all[2].time);
    expect(later.length).toBeLessThan(all.length);
    const alert = intradayAlert(all.slice(0, 1));
    expect(alert.title).toBe('Intraday paper trades: 1 buy');
    expect(alert.body).toBe('Buy SPY at $100.50');
    expect(intradayAlert([])).toBeNull();
  });
});
