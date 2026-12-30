/**
 * A made-up market for the Swing replays: `count` stocks over `n` weekdays from a seeded random
 * walk with a slow rise and sharp drops (so the 2-day RSI signals often), and hourly bars for the
 * last `hourlyDays` days. The same seed always gives the same prices.
 */
import { nyMoment } from '@/lib/swing/clock';

function seeded(seed) {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 2 ** 32;
  };
}

function weekdays(from, n) {
  const out = [];
  const d = new Date(`${from}T12:00:00Z`);
  while (out.length < n) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

const r4 = (v) => Math.round(v * 10000) / 10000;

export function swingMarket({ seed = 7, count = 5, n = 520, hourlyDays = 80 } = {}) {
  const rand = seeded(seed);
  const days = weekdays('2024-01-02', n);
  const symbols = Array.from({ length: count }, (_, k) => `S${k + 1}`);
  const rows = {};
  const hourly = {};
  for (const s of symbols) {
    rows[s] = [];
    hourly[s] = {};
    let price = 50 + rand() * 100;
    for (const [k, day] of days.entries()) {
      // Mostly a slow rise, now and then a sharp fall
      const move = rand() < 0.06 ? -0.03 - rand() * 0.04 : 0.0015 + (rand() - 0.5) * 0.03;
      const open = price * (1 + (rand() - 0.5) * 0.01);
      const close = price * (1 + move);
      // Hourly path: open -> 6 hourly closes ending at the close
      const path = [open];
      for (let h = 1; h < 7; h += 1) {
        path.push(open + ((close - open) * h) / 7 + price * (rand() - 0.5) * 0.02);
      }
      path.push(close);
      const bars = [];
      for (let h = 0; h < 7; h += 1) {
        const o = path[h];
        const c = path[h + 1];
        bars.push({
          t: h,
          o: r4(o),
          h: r4(Math.max(o, c) * (1 + rand() * 0.006)),
          l: r4(Math.min(o, c) * (1 - rand() * 0.006)),
          c: r4(c),
          end: nyMoment(day, h === 6 ? '16:00' : `${10 + h}:30`),
        });
      }
      rows[s].push({
        date: day,
        open: bars[0].o,
        high: Math.max(...bars.map((b) => b.h)),
        low: Math.min(...bars.map((b) => b.l)),
        close: bars[6].c,
        // A small dividend now and then shows in the adjusted close
        adjClose: r4(bars[6].c * (1 - 0.00002 * (n - k))),
      });
      if (k >= n - hourlyDays) hourly[s][day] = bars;
      price = close;
    }
  }
  return { rows, hourly, symbols, days };
}

/** A replay's result as plain numbers, rounded so a digest compares exactly. */
export function digest(run) {
  const round = (v) => (typeof v === 'number' ? Math.round(v * 1e8) / 1e8 : v);
  const clean = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, round(v)]));
  return {
    trades: run.trades.map(clean),
    open: (run.open || []).map(clean),
    pending: run.pending,
    equity: (run.equity || []).map(clean),
    cash: round(run.cash),
    events: (run.events || []).length,
    signals: run.signals,
  };
}
