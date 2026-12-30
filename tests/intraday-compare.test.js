import { describe, expect, it } from 'vitest';
import {
  INTRADAY_RULES,
  INTRADAY_V1_VARIANTS,
  breakout,
  simulateIntraday,
} from '@/lib/swing/intraday';
import { compareRows } from '@/lib/swing/compare';

// 9:30 AM New York on a made-up winter day (UTC−5), in seconds
const OPEN = Date.UTC(2026, 11, 1, 14, 30) / 1000;
const session = { open: OPEN, close: OPEN + 6.5 * 3600 };
const day = (rows) =>
  rows.map(([o, c], k) => ({
    t: OPEN + k * 300,
    o,
    h: Math.max(o, c) + 0.1,
    l: Math.min(o, c) - 0.1,
    c,
    session,
  }));
const range = () => Array.from({ length: 6 }, () => [100, 100]);
const pad = (rows) => {
  while (rows.length < 78) rows.push(rows.at(-1));
  return rows;
};

describe("V1's comparison variants", () => {
  it('keep V1 itself on its own rules', () => {
    expect(INTRADAY_RULES.costEachWay).toBe(0.0003);
    expect(INTRADAY_RULES.entry).toBeUndefined();
    expect(INTRADAY_V1_VARIANTS['v1-normalised'].rules).toMatchObject({ costEachWay: 0.0005 });
    expect(INTRADAY_V1_VARIANTS['v1-next-open'].rules).toMatchObject({
      costEachWay: 0.0005,
      entry: 'next-open',
    });
    // Every other number is V1's
    const { costEachWay: _a, entry: _b, ...rest } = INTRADAY_V1_VARIANTS['v1-next-open'].rules;
    const { costEachWay: _c, ...v1 } = INTRADAY_RULES;
    expect(rest).toEqual(v1);
  });

  it("buys at the next bar's open, and only once that bar has come", () => {
    const rows = [...range(), [100.1, 100.5], [100.7, 101]];
    const nextOpen = INTRADAY_V1_VARIANTS['v1-next-open'].rules;
    expect(breakout(day(rows), nextOpen).trade).toMatchObject({ i: 7, entry: 100.7, atOpen: true });
    // The breakout bar is the latest: nothing bought yet
    expect(breakout(day(rows.slice(0, 7)), nextOpen).trade).toBeNull();
    const run = simulateIntraday(
      { SPY: { '2026-12-01': day(pad(rows)) } },
      {
        rules: nextOpen,
        now: Date.UTC(2026, 11, 2),
      },
    );
    expect(run.trades[0]).toMatchObject({ buyTime: '2026-12-01T15:05:00.000Z', buyPrice: 100.7 });
    const net = (101 * (1 - 0.0005)) / (100.7 * (1 + 0.0005)) - 1;
    expect(run.trades[0].returnPct).toBeCloseTo(net * 100, 10);
    // V1 itself still buys at the breakout bar's close, at 0.03%
    const v1 = simulateIntraday(
      { SPY: { '2026-12-01': day(pad(rows)) } },
      { now: Date.UTC(2026, 11, 2) },
    );
    expect(v1.trades[0]).toMatchObject({ buyTime: '2026-12-01T15:05:00.000Z', buyPrice: 100.5 });
  });

  it('while the session runs: no fill until the next bar exists, then its open', () => {
    const nextOpen = INTRADAY_V1_VARIANTS['v1-next-open'].rules;
    const rows = [...range(), [100.1, 100.5], [100.7, 101], [101, 101.2]];
    // 10:05: only the breakout bar (10:00) has ended, so nothing is bought yet
    const early = simulateIntraday(
      { SPY: { '2026-12-01': day(rows.slice(0, 7)) } },
      { rules: nextOpen, now: Date.UTC(2026, 11, 1, 15, 6) },
    );
    expect(early.open).toEqual([]);
    expect(early.trades).toEqual([]);
    // 10:10: the breakout is the second-to-last bar: bought at the latest bar's open, still open
    const later = simulateIntraday(
      { SPY: { '2026-12-01': day(rows.slice(0, 8)) } },
      { rules: nextOpen, now: Date.UTC(2026, 11, 1, 15, 11) },
    );
    expect(later.trades).toEqual([]);
    expect(later.open).toMatchObject([
      { buyTime: '2026-12-01T15:05:00.000Z', buyPrice: 100.7, price: 101 },
    ]);
  });

  it('can stop out on the bar it buys at', () => {
    const rows = [...range(), [100.1, 100.5], [100.4, 99.5], [99.5, 99.5]];
    const t = breakout(day(pad(rows)), INTRADAY_V1_VARIANTS['v1-next-open'].rules).trade;
    expect(t).toMatchObject({ i: 7, j: 7, entry: 100.4, reason: 'stop', gap: false });
    expect(t.exit).toBeCloseTo(99.9);
  });

  it('shows four labelled backtest rows, the two variants as comparisons only', () => {
    const est = (returnPct) => ({ returnPct, trades: 10, perMonthPct: returnPct / 3 });
    const rows = compareRows({
      kind: 'intraday',
      settings: { intradayStart: '2026-12-01T15:00:00Z' },
      v1: {
        summary: est(1),
        trades: [],
        estimate: est(1.04),
        since: '2026-10-05',
        variants: {
          'v1-normalised': { estimate: est(0.5), stats: {}, since: '2026-10-05' },
          'v1-next-open': { estimate: est(0.2), stats: {}, since: '2026-10-05' },
        },
      },
      v2: {
        'intraday-v2': {
          settings: { start: null },
          summary: null,
          estimate: { ...est(-2.31), since: '2026-10-05' },
        },
      },
    });
    expect(rows.map((r) => r.key)).toEqual([
      'intraday-v1',
      'intraday-v1-normalised',
      'intraday-v1-next-open',
      'intraday-v2',
    ]);
    expect(rows[0].name).toMatch(/original, 0\.03%/);
    expect(rows[1].name).toMatch(/0\.05%.*comparison only/);
    expect(rows[2].name).toMatch(/next bar's open.*comparison only/);
    expect(rows[3].name).toMatch(/0\.05%/);
    for (const r of rows.slice(1, 3)) {
      expect(r.comparison).toBe(true);
      expect(r.paper).toBeNull();
    }
    expect(rows[0].estimate.returnPct).toBe(1.04);
    expect(rows[0].paper.returnPct).toBe(1);
    expect(rows[1].estimate.returnPct).toBe(0.5);
  });
});
