import { describe, expect, it } from 'vitest';
import { swingV2Report } from '@/lib/swing/runs';
import { STRATEGIES } from '@/lib/swing/strategy';
import { swingMarket } from './helpers/swingMarket';

const LATER = Date.parse('2030-01-01T00:00:00Z');

// The page's trades are worked out from only the last 60 days of hourly bars when the run began
// within 55 days: they must come out exactly as with the 3 years
describe('a recent run read with 60 days of hourly bars', () => {
  it('gives the same report as with every hourly bar, for each V2 version', () => {
    const m = swingMarket({ count: 12, n: 520, hourlyDays: 300 });
    const names = Object.values(STRATEGIES).flatMap((l) => l.symbols);
    const full = { daily: {}, hourly: {}, failed: [], hourlyFailed: [] };
    const recent = { daily: {}, hourly: {}, failed: [], hourlyFailed: [] };
    const last = m.days.at(-1);
    const cutoff = new Date(Date.parse(`${last}T12:00:00Z`) - 60 * 86400000)
      .toISOString()
      .slice(0, 10);
    names.forEach((s, k) => {
      const src = m.symbols[k % m.symbols.length];
      full.daily[s] = m.rows[src];
      recent.daily[s] = m.rows[src];
      full.hourly[s] = m.hourly[src];
      recent.hourly[s] = Object.fromEntries(
        Object.entries(m.hourly[src]).filter(([day]) => day >= cutoff),
      );
    });
    // Started about 7 weeks before the last day: well inside the 60 days
    const start = `${m.days.at(-35)}T15:00:00.000Z`;
    const settings = { start, amount: 2000, pauses: [] };
    let traded = 0;
    for (const key of ['swing-v2a', 'swing-v2b', 'swing-v2c', 'swing-v2d']) {
      const a = swingV2Report(key, full, settings, LATER, {});
      const b = swingV2Report(key, recent, settings, LATER, {});
      traded += Object.values(a.portfolios).reduce(
        (n, p) => n + p.trades.length + p.open.length,
        0,
      );
      expect(b.portfolios).toEqual(a.portfolios);
    }
    expect(traded).toBeGreaterThan(0);
  }, 60000);
});
