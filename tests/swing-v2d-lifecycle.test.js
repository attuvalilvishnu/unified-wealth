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

  it('cancels an entry when there is not enough cash, with that reason', () => {
    const r = run({ A: stock(240, ['up', ...flats(8)]) }, { amount: 2 });
    expect(buysOf(r, 'A')).toEqual([]);
    expect(r.cancelled[0].reason).toBe('cash');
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
