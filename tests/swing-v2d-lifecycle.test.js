import { describe, expect, it } from 'vitest';
import { nyMoment } from '@/lib/swing/clock';
import { SWING_V2_RULES, prepareDaily, simulateSwingV2 } from '@/lib/swing/swingV2';
import { runAlert } from '@/lib/swing/runs';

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

const DAYS = weekdays('2025-01-06', 270);

/**
 * A made-up stock on the shared calendar: a steady rise until `dipAt`, a sharp fall that day
 * (a V1 dip: Day 0), then each later day as a function of the dip price p: 'flat' (no
 * recovery), 'up' (a close above the day before's high) or [open, high, low, close] factors.
 */
function stock(dipAt, plan) {
  const rows = [];
  let price = 100;
  for (let i = 0; i < dipAt; i += 1) {
    price *= 1.003;
    rows.push(row(i, price, price, price, price));
  }
  const p = price * 0.95;
  rows.push(row(dipAt, p, p, p, p));
  let high = p;
  let close = p;
  plan.forEach((step, k) => {
    const i = dipAt + 1 + k;
    if (step === 'flat') {
      rows.push(row(i, close, close, close, close));
      high = close;
    } else if (step === 'up') {
      const c = high * 1.01;
      rows.push(row(i, close, high * 1.02, close, c));
      high *= 1.02;
      close = c;
    } else {
      const [o, h, l, c] = step.map((f) => f * p);
      rows.push(row(i, o, h, l, c));
      high = h;
      close = c;
    }
  });
  return { rows, p };
}

function row(i, open, high, low, close) {
  return { date: DAYS[i], open, high, low, close, adjClose: close };
}

const LATER = Date.parse('2030-01-01T00:00:00Z');
const run = (stocks, extra = {}) =>
  simulateSwingV2(
    Object.fromEntries(Object.entries(stocks).map(([s, x]) => [s, prepareDaily(x.rows)])),
    {},
    { version: 'v2d', symbols: Object.keys(stocks), amount: 3000, now: LATER, ...extra },
  );
const buysOf = (r, s) =>
  [...r.trades, ...r.open].filter((t) => t.symbol === s).map((t) => t.buyDay);
const flats = (n) => Array.from({ length: n }, () => 'flat');

describe('V2D recovery window', () => {
  it('buys a Day 4 confirmation at the Day 5 open', () => {
    const r = run({ A: stock(240, [...flats(3), 'up', ...flats(8)]) });
    expect(buysOf(r, 'A')).toEqual([DAYS[245]]);
    expect(r.events.some((e) => e.kind === 'expired')).toBe(false);
  });

  it('keeps a Day 5 confirmation as an entry after its candidate ends that close', () => {
    // Prices end at the Day 5 close: the candidate is gone, the entry waits for the Day 6 open
    const r = run({ A: stock(240, [...flats(4), 'up']) });
    expect(r.candidates).toEqual([]);
    expect(r.pending).toMatchObject([{ symbol: 'A', signalDay: DAYS[245] }]);
    // A confirmed candidate does not also expire
    expect(r.events.some((e) => e.kind === 'expired')).toBe(false);
    expect(r.events.filter((e) => e.kind === 'confirmed')).toHaveLength(1);
  });

  it('with no confirmation, is still watching after Day 4 and gone after Day 5', () => {
    const day4 = run({ A: stock(240, flats(4)) });
    expect(day4.candidates).toMatchObject([{ symbol: 'A', sessionsLeft: 1 }]);
    const day5 = run({ A: stock(240, flats(5)) });
    expect(day5.candidates).toEqual([]);
    expect(day5.events.filter((e) => e.kind === 'expired')).toHaveLength(1);
  });

  it('buys a Day 5 confirmation at the Day 6 open', () => {
    const r = run({ A: stock(240, [...flats(4), 'up', ...flats(8)]) });
    expect(buysOf(r, 'A')).toEqual([DAYS[246]]);
  });

  it('expires after the Day 5 close with no confirmation, and ignores a Day 6 one', () => {
    const r = run({ A: stock(240, [...flats(5), 'up', ...flats(8)]) });
    expect(buysOf(r, 'A')).toEqual([]);
    const expired = r.events.filter((e) => e.kind === 'expired');
    expect(expired).toHaveLength(1);
    expect(expired[0].time).toBe(nyMoment(DAYS[245], '16:00'));
  });

  it('keeps watching after a blocked confirmation and buys a later one by Day 5', () => {
    const rules = { ...SWING_V2_RULES, slots: 1 };
    // B is bought at the Day 0 open and sold at the close of its 5th session (Day 4)
    const B = stock(238, ['up', ...flats(20)]);
    const A = stock(240, [
      'flat',
      'flat',
      // Day 3: a recovery while B holds the one slot: blocked
      [1.0, 1.03, 1.0, 1.02],
      // Day 4: B sells at this close first, so this recovery buys at the Day 5 open
      [1.02, 1.06, 1.02, 1.05],
      ...flats(8),
    ]);
    const r = run({ A, B }, { rules });
    expect(buysOf(r, 'B')).toEqual([DAYS[240]]);
    expect(buysOf(r, 'A')).toEqual([DAYS[245]]);
    // With a slot free, the Day 3 recovery itself buys, at the Day 4 open
    expect(buysOf(run({ A, B }), 'A')).toEqual([DAYS[244]]);
  });

  it('expires a candidate whose confirmations stay blocked through Day 5', () => {
    const rules = { ...SWING_V2_RULES, slots: 1 };
    // B is bought at the Day 2 open and held through the Day 5 close
    const B = stock(240, ['up', ...flats(20)]);
    const A = stock(240, [
      'flat',
      'flat',
      // Day 3 and Day 5: recoveries while B holds the one slot
      [1.0, 1.03, 1.0, 1.02],
      'flat',
      [1.02, 1.06, 1.02, 1.05],
      // Day 6: B has sold, and this is a recovery too, but the window has passed
      [1.05, 1.09, 1.05, 1.08],
      ...flats(8),
    ]);
    const r = run({ A, B }, { rules });
    expect(buysOf(r, 'B')).toEqual([DAYS[242]]);
    expect(buysOf(r, 'A')).toEqual([]);
    expect(r.events.some((e) => e.kind === 'expired' && e.symbol === 'A')).toBe(true);
    // With a slot free, the Day 3 recovery buys at the Day 4 open
    expect(buysOf(run({ A, B }), 'A')).toEqual([DAYS[244]]);
  });

  it('keeps one candidate per stock: a second dip does not restart the window', () => {
    const r = run({
      A: stock(240, [
        'flat',
        // Day 2: another sharp fall while watching
        [0.9, 0.9, 0.88, 0.88],
        'flat',
        'flat',
        'flat',
        // Day 6 (Day 4 from the second fall): too late for the first dip's window
        [0.88, 0.92, 0.88, 0.91],
        ...flats(8),
      ]),
    });
    expect(buysOf(r, 'A')).toEqual([]);
    expect(r.events.filter((e) => e.kind === 'candidate')).toHaveLength(1);
  });
});

describe('V2D entry at the next open', () => {
  it('cancels an entry that cannot buy because new buys are paused, and never retries it', () => {
    const pauses = [{ from: nyMoment(DAYS[242], '09:00'), to: nyMoment(DAYS[242], '10:00') }];
    const r = run({ A: stock(240, ['up', 'up', 'up', ...flats(8)]) }, { pauses });
    // Day 1 confirms for the Day 2 open, which falls in the pause
    expect(buysOf(r, 'A')).toEqual([]);
    expect(r.cancelled).toHaveLength(1);
    expect(r.cancelled[0]).toMatchObject({ symbol: 'A', reason: 'paused', signalDay: DAYS[241] });
    expect(r.events.filter((e) => e.kind === 'cancelled')).toHaveLength(1);
  });

  it('never buys a recovery confirmed before Start', () => {
    // Day 1 confirms; Start is pressed at 9:45 on Day 2, after that open: the replay begins the
    // day before Start, so the earlier dip is no candidate and nothing waits for an open
    const r = run({ A: stock(240, ['up', ...flats(8)]) }, { start: nyMoment(DAYS[242], '09:45') });
    expect(buysOf(r, 'A')).toEqual([]);
    expect(r.cancelled).toEqual([]);
  });

  it('cancels an entry with no opening price, and never retries it', () => {
    const A = stock(240, ['up', ...flats(8)]);
    A.rows[242] = { ...A.rows[242], open: 0 };
    const r = run({ A });
    expect(buysOf(r, 'A')).toEqual([]);
    expect(r.cancelled).toMatchObject([{ symbol: 'A', reason: 'no-price' }]);
  });

  describe('names the cap that left too little to buy', () => {
    const one = () => ({ A: stock(240, ['up', ...flats(8)]) });
    it('cash: the first entry spends it all, the second has none left', () => {
      const rules = {
        ...SWING_V2_RULES,
        slots: 2,
        riskPct: 100,
        maxPositionPct: 100,
        maxExposurePct: 1000,
      };
      const r = run(
        { A: stock(240, ['up', ...flats(8)]), B: stock(240, ['up', ...flats(8)]) },
        { rules },
      );
      expect(r.trades.length + r.open.length).toBe(1);
      expect(r.cancelled).toMatchObject([{ reason: 'cash' }]);
    });
    it('exposure: no room under the cap on money in trades', () => {
      const r = run(one(), { rules: { ...SWING_V2_RULES, maxExposurePct: 0 } });
      expect(buysOf(r, 'A')).toEqual([]);
      expect(r.cancelled).toMatchObject([{ reason: 'exposure' }]);
    });
    it('position: the cap on one trade', () => {
      const r = run(one(), { rules: { ...SWING_V2_RULES, maxPositionPct: 0.001 } });
      expect(r.cancelled).toMatchObject([{ reason: 'position' }]);
    });
    it('risk: the risk budget', () => {
      const r = run(one(), { rules: { ...SWING_V2_RULES, riskPct: 0.0001 } });
      expect(r.cancelled).toMatchObject([{ reason: 'risk' }]);
    });
    it('the same prices and rules buy when no cap binds', () => {
      expect(buysOf(run(one()), 'A')).toEqual([DAYS[242]]);
    });
  });

  it('says why in the alert', () => {
    const alert = runAlert({ label: 'V2D', portfolios: {} }, [
      { kind: 'cancelled', symbol: 'AAPL', reason: 'paused', time: '2026-01-02T14:30:00.000Z' },
    ]);
    expect(alert.body).toMatch(/AAPL could not buy at the open \(new buys paused\)/);
  });

  it('replays to the same candidates, entries, trades and events', () => {
    const stocks = { A: stock(240, [...flats(2), 'up', ...flats(8)]) };
    expect(run(stocks)).toEqual(run(stocks));
  });
});

describe('V2D and the existing limits on a buy', () => {
  // A is bought on a first recovery and sold after its 5 sessions; then a second dip and a
  // recovery come within days
  const twice = () => stock(240, ['up', ...flats(8), [0.9, 0.9, 0.9, 0.9], 'up', 'flat']);
  const second = (r) => buysOf(r, 'A').length;

  it('buys the second recovery when no limit stands in the way', () => {
    expect(second(run({ A: twice() }))).toBe(2);
  });

  it('keeps watching, never buying, while a second buy would break the buys-in-a-window limit', () => {
    const rules = { ...SWING_V2_RULES, maxEntriesPerWindow: 1, entryWindowDays: 30 };
    const r = run({ A: twice() }, { rules });
    expect(second(r)).toBe(1);
    expect(r.candidates).toMatchObject([{ symbol: 'A', blocked: 'limit' }]);
    expect(r.cancelled).toEqual([]);
  });

  it('keeps watching while the wait after a sale lasts', () => {
    const rules = { ...SWING_V2_RULES, cooldownSessions: 20 };
    const r = run({ A: twice() }, { rules });
    expect(second(r)).toBe(1);
    expect(r.candidates).toMatchObject([{ symbol: 'A', blocked: 'cooldown' }]);
  });

  it('records the same block at the close that stops the buy (trace)', () => {
    for (const [extra, reason] of [
      [{ maxEntriesPerWindow: 1, entryWindowDays: 30 }, 'limit'],
      [{ cooldownSessions: 20 }, 'cooldown'],
    ]) {
      const r = run({ A: twice() }, { rules: { ...SWING_V2_RULES, ...extra }, trace: true });
      expect(r.blockedChecks.length).toBeGreaterThan(0);
      for (const b of r.blockedChecks) expect(b).toMatchObject({ state: reason, limit: reason });
      // The first entry was queued with no block, and its open agreed
      expect(r.limitChecks).toMatchObject([{ close: { limit: null }, open: { limit: null } }]);
    }
  });

  it('blocks exactly at the edge of the wait and of the window, and not one session before', () => {
    // The gap in this made-up stock between the first sale and the second confirmation, and
    // between the first buy and the second confirmation, in sessions
    const free = run({ A: twice() }, { trace: true });
    const at = (day) => DAYS.indexOf(day);
    const [first] = free.trades;
    const second = free.limitChecks[1];
    const afterSale = at(second.signalDay) - at(first.sellDay);
    const afterBuy = at(second.signalDay) + 1 - at(first.buyDay);
    const buys = (extra) =>
      buysOf(run({ A: twice() }, { rules: { ...SWING_V2_RULES, ...extra } }), 'A').length;
    // The wait: blocked while sessions since the sale < cooldownSessions
    expect(buys({ cooldownSessions: afterSale })).toBe(2);
    expect(buys({ cooldownSessions: afterSale + 1 })).toBe(1);
    // The window, counted to the buy day: blocked while the earlier buy is inside it
    expect(buys({ maxEntriesPerWindow: 1, entryWindowDays: afterBuy })).toBe(2);
    expect(buys({ maxEntriesPerWindow: 1, entryWindowDays: afterBuy + 1 })).toBe(1);
  });

  it('several entries queued for one open each keep the slot they reserved', () => {
    const rules = { ...SWING_V2_RULES, slots: 2 };
    // A, B and C confirm on the same close; two slots: two are queued, the third is full
    const r = run(
      {
        A: stock(240, ['up', ...flats(3)]),
        B: stock(240, ['up', ...flats(3)]),
        C: stock(240, ['up', ...flats(3)]),
      },
      { rules, trace: true },
    );
    expect(r.limitChecks.map((c) => c.close.slot).sort()).toEqual([1, 2]);
    // At the open: the first holds 2 reservations (its own and the next), the second 1
    expect(r.limitChecks.map((c) => [c.open.slotsFree, c.open.reserved])).toEqual([
      [2, 2],
      [1, 1],
    ]);
    expect(r.blockedChecks).toMatchObject([{ state: 'full', slotsFree: 0 }]);
    expect([...r.trades, ...r.open]).toHaveLength(2);
    expect(r.cancelled).toEqual([]);
  });

  it('reserves a slot for each entry waiting for its open, so a waiting entry is never crowded out', () => {
    const rules = { ...SWING_V2_RULES, slots: 1 };
    // A and B confirm on the same close: one takes the slot, the other keeps watching as full
    const r = run({ A: stock(240, ['up']), B: stock(240, ['up']) }, { rules });
    expect(r.pending).toHaveLength(1);
    expect(r.candidates).toMatchObject([{ blocked: 'full' }]);
    expect(r.cancelled).toEqual([]);
  });
});

describe("the trial export's signal log", () => {
  const stocks = () => ({
    A: stock(240, [...flats(3), 'up', ...flats(8)]),
    B: stock(242, ['up', ...flats(10)]),
    C: stock(241, [...flats(2), 'up', ...flats(9)]),
  });
  for (const version of ['v2a', 'v2d']) {
    it(`${version}: changes nothing the replay decides, and lists every signal with its state`, () => {
      const plain = run(stocks(), { version, rules: { ...SWING_V2_RULES, slots: 1 } });
      const logged = run(stocks(), { version, rules: { ...SWING_V2_RULES, slots: 1 }, log: true });
      const { signalLog, ...rest } = logged;
      expect(rest).toEqual(plain);
      expect(plain.signalLog).toBeUndefined();
      expect(signalLog.length).toBeGreaterThan(0);
      // Each buy in the log is a buy the replay made at the next open
      const bought = [...plain.trades, ...plain.open].map((t) => `${t.symbol}|${t.signalDay}`);
      for (const s of signalLog.filter((x) => x.state === 'buy'))
        expect(bought).toContain(`${s.symbol}|${s.day}`);
      // With one slot, a second signal is logged as not bought
      expect(signalLog.some((x) => x.state !== 'buy')).toBe(true);
    });
  }
});
