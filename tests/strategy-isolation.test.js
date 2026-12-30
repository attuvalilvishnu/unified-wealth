// Each strategy and each portfolio runs on its own money: changing one never changes another.
import { describe, expect, it } from 'vitest';
import { STRATEGIES } from '@/lib/swing/strategy';
import { SWING_RUN_KEYS, swingV2Report, intradayV2Report } from '@/lib/swing/runs';
import { intradayReport } from '@/lib/swing/intraday';
import { nyMoment } from '@/lib/swing/clock';
import { SWING_V2_RULES, prepareDaily, simulateSwingV2 } from '@/lib/swing/swingV2';

function weekdays(from, n) {
  const out = [];
  const d = new Date(`${from}T12:00:00Z`);
  while (out.length < n) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

const SYMBOLS = [...new Set(Object.values(STRATEGIES).flatMap((s) => s.symbols))];
const DAYS = weekdays('2024-01-02', 420);

// Made-up prices that rise with regular sharp dips, so every version trades
const daily = Object.fromEntries(
  SYMBOLS.map((s, n) => [
    s,
    DAYS.map((date, i) => {
      const wave = Math.sin((i + n * 3) / 6) * 4 + (i % 23 === n % 23 ? -6 : 0);
      const p = 60 + n + i * 0.08 + wave;
      return { date, open: p * 0.998, high: p * 1.012, low: p * 0.986, close: p, adjClose: p };
    }),
  ]),
);
const data = { daily, hourly: {}, failed: [], hourlyFailed: [] };
const NOW = Date.parse(`${DAYS.at(-1)}T23:00:00Z`);
const START = `${DAYS[250]}T15:00:00.000Z`;
const base = { start: START, amount: 2000, pauses: [], alerts: false };
const report = (key, settings) => swingV2Report(key, data, settings, NOW, {});
const strip = ({ settings: _s, ...r }) => r;

describe('strategies never share money or trades', () => {
  it('every Swing V2 version trades in the test prices', () => {
    for (const key of SWING_RUN_KEYS) {
      const r = report(key, base);
      expect(r.portfolios.medium.trades.length + r.portfolios.medium.open.length).toBeGreaterThan(
        0,
      );
    }
  });

  // About 50 full replays: given room beyond the 5-second default when the whole suite runs at once
  it(
    "pausing, resizing or stopping one version leaves every other version's result the same",
    {
      timeout: 60000,
    },
    () => {
      const alone = Object.fromEntries(SWING_RUN_KEYS.map((k) => [k, strip(report(k, base))]));
      for (const changed of SWING_RUN_KEYS) {
        const variations = [
          { ...base, amount: 50000 },
          { ...base, pauses: [{ from: `${DAYS[260]}T15:00:00.000Z`, to: null }] },
          { ...base, start: null },
        ];
        for (const v of variations) {
          // The changed version is worked out first, as the page and alert job do
          report(changed, v);
          for (const other of SWING_RUN_KEYS.filter((k) => k !== changed)) {
            expect(strip(report(other, base))).toEqual(alone[other]);
          }
        }
      }
    },
  );

  it("V2D's check at the open agrees with its check at the close over a long replay", () => {
    const r = report('swing-v2d', base);
    const all = Object.values(r.portfolios).flatMap((p) => p.cancelled);
    // The limits judged at the close (held, the wait, 2 in 5, slots) never cancel at the open
    for (const c of all) expect(['holding', 'cooldown', 'limit', 'full']).not.toContain(c.reason);
    const trades = Object.values(r.portfolios).flatMap((p) => [...p.trades, ...p.open]);
    expect(trades.length).toBeGreaterThan(0);
  });

  it(
    "V2D's limit decision for each entry is the same at its signal close and at its open",
    {
      timeout: 60000,
    },
    () => {
      const prepared = Object.fromEntries(
        Object.entries(daily).map(([k, rows]) => [k, prepareDaily(rows)]),
      );
      const symbols = STRATEGIES.higher.symbols;
      let compared = 0;
      const blockedSeen = new Set();
      // Tight limits make the boundaries (the session right after a sale, the window edge, the
      // last slot) come up often
      for (const extra of [
        {},
        { cooldownSessions: 1, maxEntriesPerWindow: 1, entryWindowDays: 5 },
        { cooldownSessions: 3, maxEntriesPerWindow: 2, entryWindowDays: 10, slots: 1 },
        { cooldownSessions: 0, maxEntriesPerWindow: 1, entryWindowDays: 2, slots: 2 },
      ]) {
        const slots = extra.slots ?? SWING_V2_RULES.slots;
        const r = simulateSwingV2(
          prepared,
          {},
          {
            version: 'v2d',
            symbols,
            amount: 3000,
            now: NOW,
            rules: { ...SWING_V2_RULES, ...extra },
            trace: true,
          },
        );
        for (const c of r.limitChecks) {
          expect(c.open.limit).toBe(c.close.limit);
          expect(c.close.limit).toBeNull();
          // Queued only with a slot free at its turn: it reserves slot 1 to `slots`
          expect(c.close.slotsFree).toBeGreaterThanOrEqual(1);
          expect(c.close.slot).toBeGreaterThanOrEqual(1);
          expect(c.close.slot).toBeLessThanOrEqual(slots);
          // At its open, every entry still holding a reservation (this one included) fits
          // beside the trades already open: its own slot is still held for it
          expect(slots - c.open.slotsFree + c.open.reserved).toBeLessThanOrEqual(slots);
          expect(c.open.slotsFree).toBeGreaterThanOrEqual(c.open.reserved);
        }
        // A confirmation blocked at the close is not queued, says why, and does not buy at the
        // next open
        const bought = new Set([...r.trades, ...r.open].map((t) => `${t.symbol}|${t.signalDay}`));
        for (const b of r.blockedChecks) {
          if (b.state === 'full') {
            expect(b.limit).toBeNull();
            expect(b.slotsFree).toBeLessThanOrEqual(0);
          } else {
            expect(['holding', 'cooldown', 'limit']).toContain(b.state);
            expect(b.limit).toBe(b.state);
          }
          expect(bought.has(`${b.symbol}|${b.day}`)).toBe(false);
          blockedSeen.add(b.state);
        }
        compared += r.limitChecks.length;
      }
      expect(compared).toBeGreaterThan(100);
      // Blocks for the slots come up here; blocks for the wait and the window are made on
      // purpose in tests/swing-v2d-lifecycle.test.js
      expect(blockedSeen.has('full')).toBe(true);
    },
  );

  it('Medium and Higher keep their own money: each runs on its own list only', () => {
    const r = report('swing-v2a', base);
    for (const list of Object.values(STRATEGIES)) {
      const p = r.portfolios[list.key];
      for (const t of [...p.trades, ...p.open]) expect(list.symbols).toContain(t.symbol);
    }
    // A bigger amount scales Medium; Higher's result is unchanged in percentages
    const bigger = report('swing-v2a', { ...base, amount: 4000 });
    expect(bigger.portfolios.higher.summary.returnPct).toBeCloseTo(
      r.portfolios.higher.summary.returnPct,
      8,
    );
  });

  it('Intraday V1 and V2 do not affect each other', () => {
    const day = (d, k0 = 0) => {
      const t0 = Date.parse(nyMoment(d, '09:30')) / 1000;
      const session = { open: t0, close: Date.parse(nyMoment(d, '16:00')) / 1000 };
      return Array.from({ length: 78 }, (_, k) => {
        const p = k < 6 ? 100 : k === 6 ? 100.9 : 101 + (k + k0) * 0.01;
        return {
          t: t0 + k * 300,
          o: p,
          h: p + 0.6,
          l: p - 0.5,
          c: p,
          v: k === 6 ? 5000 : 1000,
          session,
        };
      });
    };
    const bars = { SPY: { '2026-11-30': day('2026-11-30'), '2026-12-01': day('2026-12-01', 3) } };
    const later = Date.parse('2027-01-05T00:00:00Z');
    const v1 = (start) => intradayReport(bars, start, [], later);
    const v2 = (settings) => intradayV2Report(bars, settings, [], later);
    const v2Base = { start: '2026-11-30T14:00:00.000Z', amount: 3000, pauses: [], alerts: false };
    const v1Before = v1('2026-11-30T14:00:00.000Z');
    const v2Before = v2(v2Base);
    expect(v1Before.trades.length).toBeGreaterThan(0);
    expect(v2Before.trades.length).toBeGreaterThan(0);
    // Changing V2's run leaves V1's report as it was, and the other way round
    v2({ ...v2Base, amount: 99999, pauses: [{ from: '2026-12-01T10:00:00.000Z', to: null }] });
    expect(v1('2026-11-30T14:00:00.000Z')).toEqual(v1Before);
    v1(null);
    expect(v2(v2Base)).toEqual(v2Before);
  });
});
