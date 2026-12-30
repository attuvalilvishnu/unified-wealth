import { describe, expect, it } from 'vitest';
import { nyMoment } from '@/lib/swing/clock';
import { groupBars } from '@/lib/swing/intraday';
import { INTRADAY_V2_RULES, simulateIntradayV2 } from '@/lib/swing/intradayV2';

const sec = (day, time) => Date.parse(nyMoment(day, time)) / 1000;
const LATER = Date.parse('2030-01-01T00:00:00Z');
const PREV = '2026-11-30';
const D = '2026-12-01';
// The time bar `k` of the day starts and ends, as the replay writes it
const startOf = (k) => new Date((sec(D, '09:30') + k * 300) * 1000).toISOString();
const endOf = (k) => startOf(k + 1);

/** Yahoo's chart for one symbol: a quiet day, then day D's bars ([o, h, l, c, v] from 9:30). */
function chart(dayBars) {
  const timestamp = [];
  const q = { open: [], high: [], low: [], close: [], volume: [] };
  const periods = [];
  const quiet = Array.from({ length: 78 }, () => [100, 100.4, 99.6, 100, 1000]);
  for (const [day, bars] of [
    [PREV, quiet],
    [D, dayBars],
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
  return groupBars(
    { meta: { tradingPeriods: periods }, timestamp, indicators: { quote: [q] } },
    LATER,
  );
}

const FLAT = [100, 100.4, 99.6, 100, 1000];
const JUMP = [100.2, 101, 100.1, 100.9, 5000];
const HELD = [100.9, 101, 100.8, 100.9, 1000];

/**
 * A day for one symbol: quiet range bars, then from bar `from` the bars `tail` gives for each
 * later bar (k), the rest flat at the last price.
 */
const day = (from, tail) =>
  Array.from({ length: 78 }, (_, k) => (k < from ? FLAT : (tail(k) ?? HELD)));

// Bought on a breakout at bar 6 (buying at bar 7's open, 100.9), then at bar 20: `exit`
const holder = (exit) => day(6, (k) => (k === 6 ? JUMP : k === 20 ? exit : k > 20 ? exit : HELD));
// A breakout at bar `k` only
const breaksAt = (at) => day(0, (k) => (k === at ? JUMP : k > at ? HELD : FLAT));

// Bar 20 opens at 95, through the stop: a 5.8% loss on a third of the money
const GAP = [95, 95.5, 94.5, 95, 1000];
// Bar 20 trades down through the stop at 99.89 during the bar
const DIP = [100.9, 101, 99, 99.5, 1000];

// A tighter loss limit, for these tests only, that one stop's loss crosses: 0.3% of 3000 is 9
const TIGHT = { ...INTRADAY_V2_RULES, maxDailyLossPct: 0.3 };
const run = (bars, rules = TIGHT) =>
  simulateIntradayV2(Object.fromEntries(Object.entries(bars).map(([s, b]) => [s, chart(b)])), {
    amount: 3000,
    now: LATER,
    rules,
  });
const on = (r, s) => r.events.filter((e) => e.symbol === s && e.time.startsWith(D));

// Both ways round: the replay goes through the symbols in a fixed order, SPY before QQQ, and
// the result must not depend on it
const PAIRS = [
  ['SPY', 'QQQ'],
  ['QQQ', 'SPY'],
];

describe("Intraday V2's daily loss limit, the moment it is crossed", () => {
  for (const [loser, other] of PAIRS) {
    it(`blocks ${other}'s signal at the close of the bar in which ${loser}'s stop crossed it`, () => {
      const r = run({ [loser]: holder(DIP), [other]: breaksAt(20) });
      const lost = r.trades.find((t) => t.symbol === loser);
      expect(lost).toMatchObject({ reason: 'stop', sellTime: endOf(20) });
      expect(lost.net).toBeLessThan(-9);
      expect(r.events.filter((e) => e.kind === 'limit')).toEqual([
        { kind: 'limit', time: endOf(20), loss: lost.net },
      ]);
      // No signal, no buy, no trade for the other symbol
      expect(on(r, other)).toEqual([]);
      expect(r.trades.filter((t) => t.symbol === other)).toEqual([]);
      expect(r.stoppedToday).toBe(true);
    });

    it(`blocks ${other}'s buy at the same open where ${loser} gapped through its stop`, () => {
      // The other symbol's signal is at bar 19's close, to buy at bar 20's open: the open at
      // which the loser's loss is already known
      const r = run({ [loser]: holder(GAP), [other]: breaksAt(19) });
      expect(r.trades.find((t) => t.symbol === loser)).toMatchObject({
        reason: 'stop',
        gap: true,
        sellTime: startOf(20),
        sellPrice: 95,
      });
      expect(r.events.filter((e) => e.kind === 'limit').map((e) => e.time)).toEqual([startOf(20)]);
      expect(on(r, other).map((e) => e.kind)).toEqual(['signal']);
      expect(r.trades.filter((t) => t.symbol === other)).toEqual([]);
      expect(r.unfilled).toEqual([]);
    });

    it(`still lets ${other} buy at an open before ${loser}'s loss later in that bar`, () => {
      // The loss comes during bar 20, after its open: the buy at that open stands, and the limit
      // sells it at the next bar's open
      const r = run({ [loser]: holder(DIP), [other]: breaksAt(19) });
      expect(r.trades.find((t) => t.symbol === other)).toMatchObject({
        buyTime: startOf(20),
        sellTime: startOf(21),
        reason: 'limit',
      });
      expect(r.events.filter((e) => e.kind === 'limit').map((e) => e.time)).toEqual([endOf(20)]);
    });
  }

  it('with the real limit, the same small loss stops nothing', () => {
    const r = run({ SPY: holder(DIP), QQQ: breaksAt(20) }, INTRADAY_V2_RULES);
    expect(r.events.some((e) => e.kind === 'limit')).toBe(false);
    expect(r.trades.find((t) => t.symbol === 'QQQ')).toMatchObject({ buyTime: startOf(21) });
  });
});

describe('a slot freed during a bar, whichever symbol comes first', () => {
  // One trade open at a time, for these tests only
  const ONE = { ...INTRADAY_V2_RULES, maxOpen: 1 };
  for (const [holderSymbol, other] of PAIRS) {
    it(`${holderSymbol}'s stop during bar 20 frees the slot for ${other}'s signal at its close`, () => {
      const r = run({ [holderSymbol]: holder(DIP), [other]: breaksAt(20) }, ONE);
      expect(r.trades.find((t) => t.symbol === holderSymbol)).toMatchObject({
        sellTime: endOf(20),
      });
      expect(on(r, other)[0]).toMatchObject({ kind: 'signal', time: endOf(20) });
      expect(r.trades.find((t) => t.symbol === other)).toMatchObject({ buyTime: startOf(21) });
    });
  }

  it("a signal while the slot is still taken at the bar's close waits", () => {
    // The stop comes at bar 21, after the other symbol's breakout at bar 20 closed
    const r = run(
      { SPY: holder(HELD).map((b, k) => (k === 21 ? DIP : b)), QQQ: breaksAt(20) },
      ONE,
    );
    expect(on(r, 'QQQ').filter((e) => e.kind === 'signal')).toEqual([]);
  });
});

describe("the trial export's signal log", () => {
  const go = (bars, rules, log) =>
    simulateIntradayV2(Object.fromEntries(Object.entries(bars).map(([s, b]) => [s, chart(b)])), {
      amount: 3000,
      now: LATER,
      rules,
      log,
    });
  const cases = {
    'a slot taken': [
      { SPY: holder(HELD), QQQ: breaksAt(12) },
      { ...INTRADAY_V2_RULES, maxOpen: 1 },
    ],
    'the loss limit': [{ SPY: holder(DIP), QQQ: breaksAt(20) }, TIGHT],
  };
  for (const [name, [bars, rules]] of Object.entries(cases)) {
    it(`changes nothing the replay decides, with ${name}`, () => {
      const plain = go(bars, rules, false);
      const { signalLog, ...rest } = go(bars, rules, true);
      expect(rest).toEqual(plain);
      expect(plain.signalLog).toBeUndefined();
      // Every signal the replay made is in the log as one, and nothing else is
      const signals = plain.events.filter((e) => e.kind === 'signal');
      expect(
        signalLog.filter((x) => x.state === 'signal').map((x) => `${x.symbol}|${x.time}`),
      ).toEqual(signals.map((e) => `${e.symbol}|${e.time}`));
    });
  }

  it('records why a breakout was not bought', () => {
    const { signalLog } = go(
      { SPY: holder(HELD), QQQ: breaksAt(12) },
      { ...INTRADAY_V2_RULES, maxOpen: 1 },
      true,
    );
    expect(signalLog.find((x) => x.symbol === 'QQQ' && x.time === endOf(12))).toMatchObject({
      state: 'full',
      open: 1,
      waiting: 0,
    });
    const limited = go({ SPY: holder(DIP), QQQ: breaksAt(20) }, TIGHT, true).signalLog;
    expect(limited.find((x) => x.symbol === 'QQQ' && x.time === endOf(20))).toMatchObject({
      state: 'stopped',
      stopped: true,
    });
  });
});
