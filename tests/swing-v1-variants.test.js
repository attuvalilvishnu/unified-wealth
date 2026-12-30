import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { nyMoment } from '@/lib/swing/clock';
import {
  SWING_V2,
  V1_NORMALISED,
  V1_RISK_VARIANTS,
  V1_VARIANTS_NOTE,
  prepareDaily,
  simulateSwingV2,
} from '@/lib/swing/swingV2';
import { RUN_KEYS, SWING_RUN_KEYS, swingV2Estimates, swingV2Report } from '@/lib/swing/runs';
import { compareRows } from '@/lib/swing/compare';
import { STRATEGIES, alignSeries, simulate } from '@/lib/swing/strategy';
import { digest, swingMarket } from './helpers/swingMarket';
// Made with the code before the V1 variants were added: every existing replay must still match
import BASELINE from './fixtures/swing-replay-baseline.json';

const sha = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const LATER = Date.parse('2030-01-01T00:00:00Z');

describe('the V1 variants leave V1, V2 and the paper runs unchanged', () => {
  const m = swingMarket();
  const daily = Object.fromEntries(m.symbols.map((s) => [s, prepareDaily(m.rows[s])]));
  const start = `${m.days[420]}T15:00:00.000Z`;
  const pauses = [{ from: `${m.days[470]}T15:00:00.000Z`, to: `${m.days[480]}T15:00:00.000Z` }];

  for (const v of [...Object.values(SWING_V2), V1_NORMALISED]) {
    for (const [mode, opts] of [
      ['all', {}],
      ['paper', { start, pauses }],
    ]) {
      it(`${v.label} (${mode === 'all' ? 'backtest' : 'paper run from a start, with a pause'})`, () => {
        const r = simulateSwingV2(daily, m.hourly, {
          version: v,
          symbols: m.symbols,
          amount: 2000,
          now: LATER,
          ...opts,
        });
        const want = BASELINE[`${v.key}:${mode}`];
        expect(r.trades.length).toBe(want.trades);
        expect(want.trades).toBeGreaterThan(0);
        expect(sha(digest(r))).toBe(want.hash);
      });
    }
  }

  it('V1 (original)', () => {
    // `interest` was added later for the page only: a part of the growth, which stays the same
    const { interest, ...v1 } = simulate(alignSeries(m.rows, m.symbols), { slots: 3 });
    expect(interest).toBeGreaterThan(0);
    expect(v1.trades.length).toBe(BASELINE['v1:all'].trades);
    expect(sha(v1)).toBe(BASELINE['v1:all'].hash);
  });

  it('each live Swing V2 report, as the page, the cron and the export read it', () => {
    const big = swingMarket({ count: 12, n: 520 });
    const names = Object.values(STRATEGIES).flatMap((l) => l.symbols);
    const data = { daily: {}, hourly: {} };
    names.forEach((s, k) => {
      const src = big.symbols[k % big.symbols.length];
      data.daily[s] = big.rows[src];
      data.hourly[s] = big.hourly[src];
    });
    const settings = { start: `${big.days[420]}T15:00:00.000Z`, amount: 2000, pauses: [] };
    for (const key of ['swing-v2a', 'swing-v2b', 'swing-v2c', 'swing-v2d']) {
      const r = swingV2Report(key, data, settings, LATER, { marker: true }, { log: true });
      expect(Object.values(r.portfolios).some((p) => p.trades.length > 0)).toBe(true);
      expect(sha(r)).toBe(BASELINE[`report:${key}`].hash);
    }
  }, 30000);

  it('the variants are never a paper run', () => {
    for (const key of Object.keys(V1_RISK_VARIANTS)) {
      expect(V1_RISK_VARIANTS[key].comparisonOnly).toBe(true);
      expect(RUN_KEYS.some((k) => k.includes(key))).toBe(false);
      expect(SWING_RUN_KEYS.some((k) => k.includes(key))).toBe(false);
      expect(SWING_V2[key]).toBeUndefined();
    }
    // No existing version buys at the close
    for (const v of [...Object.values(SWING_V2), V1_NORMALISED]) expect(v.entryAt).toBeUndefined();
  });
});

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

/** A steady rise for 240 days, one sharp down day (a signal), then `after` as [o, h, l, c]. */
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

const run = (rows, key, hourly = {}) =>
  simulateSwingV2({ TEST: prepareDaily(rows) }, hourly, {
    version: V1_RISK_VARIANTS[key],
    symbols: ['TEST'],
    amount: 3000,
    now: LATER,
  });

describe('V1 with V2 risk exits (comparison only)', () => {
  it('buys at the signal day’s own close, as V1 does', () => {
    const s = dipStock();
    const r = run(s.rows, 'v1-stop');
    expect(r.open).toHaveLength(1);
    expect(r.open[0].buyDay).toBe(s.signalDay);
    expect(r.open[0].buyTime).toBe(nyMoment(s.signalDay, '16:00'));
    expect(r.open[0].buyPrice).toBeCloseTo(s.price, 9);
    expect(r.open[0].stop).toBeCloseTo(s.price * 0.97, 9);
    expect(r.pending).toEqual([]);
  });

  it('sells at the 3% stop the next day', () => {
    const p = dipStock().price;
    const s = dipStock([[p, p * 1.001, p * 0.95, p * 0.96]]);
    const t = run(s.rows, 'v1-stop').trades[0];
    expect(t.reason).toBe('stop');
    expect(t.sellPrice).toBeCloseTo(p * 0.97, 9);
    expect(t.resolution).toBe('daily');
  });

  it('fills a gap through the stop at the next open', () => {
    const p = dipStock().price;
    const s = dipStock([[p * 0.9, p * 0.91, p * 0.89, p * 0.9]]);
    const t = run(s.rows, 'v1-stop').trades[0];
    expect(t.gap).toBe(true);
    expect(t.sellPrice).toBeCloseTo(p * 0.9, 9);
  });

  it('takes the 4% target only in the variant with one', () => {
    const p = dipStock().price;
    const s = dipStock([[p, p * 1.05, p * 0.99, p * 0.995]]);
    expect(run(s.rows, 'v1-stop-target').trades[0].reason).toBe('target');
    expect(run(s.rows, 'v1-stop-target').trades[0].sellPrice).toBeCloseTo(p * 1.04, 9);
    expect(run(s.rows, 'v1-stop').trades).toHaveLength(0);
  });

  it('assumes the stop first on a daily bar that touched both, and flags it', () => {
    const p = dipStock().price;
    const s = dipStock([[p, p * 1.05, p * 0.95, p]]);
    const t = run(s.rows, 'v1-stop-target').trades[0];
    expect(t.reason).toBe('stop');
    expect(t.ambiguous).toBe(true);
    expect(t.resolution).toBe('daily');
  });

  it('uses hourly bars where there are any to order the stop and target', () => {
    const p = dipStock().price;
    const s = dipStock([[p, p * 1.05, p * 0.95, p]]);
    const day = s.days[241];
    const bar = (h, o, hi, lo, c) => ({ t: 0, o, h: hi, l: lo, c, end: nyMoment(day, h) });
    const hourly = {
      TEST: {
        [day]: [
          bar('10:30', p, p * 1.05, p * 0.995, p * 1.03),
          bar('11:30', p * 1.03, p, p * 0.95, p),
        ],
      },
    };
    const t = run(s.rows, 'v1-stop-target', hourly).trades[0];
    expect(t.reason).toBe('target');
    expect(t.ambiguous).toBe(false);
    expect(t.resolution).toBe('hourly');
  });

  it('trails 2% behind once up 2%', () => {
    const p = dipStock().price;
    // Day 1 rises to +3%: the stop trails to 2% under that high; day 2 falls through it
    const s = dipStock([
      [p, p * 1.03, p * 0.995, p * 1.025],
      [p * 1.02, p * 1.021, p * 0.99, p * 0.995],
    ]);
    const t = run(s.rows, 'v1-trail').trades[0];
    expect(t.reason).toBe('trail');
    expect(t.sellPrice).toBeCloseTo(p * 1.03 * 0.98, 9);
  });

  it('keeps V1’s own sale on the bounce above the 5-day average', () => {
    const p = dipStock().price;
    // The 5-day average is about 4.2% over the dip's close (four days before it were higher)
    const s = dipStock([[p, p * 1.046, p * 0.995, p * 1.045]]);
    const t = run(s.rows, 'v1-stop').trades[0];
    expect(t.reason).toBe('bounce');
    expect(t.sellPrice).toBeCloseTo(p * 1.045, 9);
    expect(t.resolution).toBeNull();
  });

  it('sells at the 5th session’s close after the buy day, as V1 does', () => {
    const p = dipStock().price;
    const flat = [p * 0.995, p * 0.996, p * 0.994, p * 0.995];
    const s = dipStock([flat, flat, flat, flat, flat, flat]);
    const t = run(s.rows, 'v1-stop').trades[0];
    expect(t.reason).toBe('time');
    expect(t.sellDay).toBe(s.days[245]);
    // V1 on the same prices sells on the same day
    const v1 = simulate(alignSeries({ TEST: s.rows }, ['TEST']), { slots: 3 });
    expect(v1.trades[0].sellDate).toBe(s.days[245]);
    expect(v1.trades[0].buyDate).toBe(t.buyDay);
  });

  it('pays 0.05% each way', () => {
    const p = dipStock().price;
    const s = dipStock([[p, p * 1.046, p * 0.995, p * 1.045]]);
    const t = run(s.rows, 'v1-stop').trades[0];
    expect(t.fees).toBeCloseTo(t.qty * (t.buyPrice + t.sellPrice) * 0.0005, 9);
  });
});

describe('the Compare rows', () => {
  it('appear as comparison-only backtest rows on each list, never with paper results', () => {
    const big = swingMarket({ count: 12, n: 520, seed: 11 });
    const names = Object.values(STRATEGIES).flatMap((l) => l.symbols);
    const data = { daily: {}, hourly: {} };
    names.forEach((s, k) => {
      const src = big.symbols[k % big.symbols.length];
      data.daily[s] = big.rows[src];
      data.hourly[s] = big.hourly[src];
    });
    const estimates = swingV2Estimates(data, LATER);
    for (const key of Object.keys(V1_RISK_VARIANTS)) {
      for (const list of Object.values(STRATEGIES)) {
        const e = estimates[key][list.key];
        expect(e.common.trades).toBeGreaterThan(0);
        expect(typeof e.common.ambiguous).toBe('number');
        expect(e.common.perYearPct).not.toBeNull();
      }
    }
    // The existing versions' estimates carry no new count
    expect(estimates['swing-v2a'].medium.common.ambiguous).toBeUndefined();
    const settings = { start: null, amount: 2000, pauses: [] };
    const v2 = Object.fromEntries(
      ['swing-v2a', 'swing-v2b'].map((k) => [
        k,
        swingV2Report(k, data, settings, LATER, estimates),
      ]),
    );
    const v1 = {
      report: Object.fromEntries(
        Object.values(STRATEGIES).map((l) => [l.key, { summary: null, trades: [] }]),
      ),
      estimates: {},
    };
    const rows = compareRows({ kind: 'swing', settings, v1, v2 });
    const variants = rows.filter((r) => /^swing-v1-(stop|trail)/.test(r.key));
    expect(variants).toHaveLength(6);
    for (const r of variants) {
      expect(r.comparison).toBe(true);
      expect(r.paper).toBeNull();
      expect(r.name).toMatch(/comparison only/);
      expect(r.estimate.since).toBe(estimates.common.start);
      expect(r.estimate.until).toBe(estimates.common.end);
    }
    expect(V1_VARIANTS_NOTE).toMatch(/just before the close/);
    expect(V1_VARIANTS_NOTE).toMatch(/never paper traded/);
    expect(V1_VARIANTS_NOTE).toMatch(/stop is assumed first/);
  }, 30000);
});
