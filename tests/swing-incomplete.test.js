// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STRATEGIES } from '@/lib/swing/strategy';
import { loadSwingV2Data } from '@/lib/swing/data';
import { swingV2Estimates } from '@/lib/swing/runs';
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

const SYMBOLS = [...new Set(Object.values(STRATEGIES).flatMap((s) => s.symbols))];
const DAYS = weekdays('2024-01-02', 320);

// Made-up prices for every symbol: a slow rise with a small wobble
function madeUpDaily() {
  return Object.fromEntries(
    SYMBOLS.map((s, k) => [
      s,
      DAYS.map((date, i) => {
        const p = 50 + k + i * 0.05 + (i % 7 === 0 ? -1 : 0);
        return { date, open: p, high: p + 0.5, low: p - 0.5, close: p, adjClose: p };
      }),
    ]),
  );
}

// A symbol only one list holds, so the other list stays complete
const onlyIn = (key) =>
  STRATEGIES[key].symbols.find((s) =>
    Object.values(STRATEGIES).every((l) => l.key === key || !l.symbols.includes(s)),
  );

const NOW = Date.parse('2025-06-01T00:00:00Z');
const HOUR = 60 * 60 * 1000;

describe('hourly prices that could not be read', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists symbols whose daily prices loaded but hourly ones did not', async () => {
    const missing = SYMBOLS[0];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const hourly = url.includes('interval=60m');
        if (hourly && url.includes(`/chart/${encodeURIComponent(missing)}?`)) {
          return { ok: false, json: async () => ({}) };
        }
        const t = Math.floor(Date.parse('2025-05-28T14:30:00Z') / 1000);
        return {
          ok: true,
          json: async () => ({
            chart: {
              result: [
                {
                  timestamp: [t],
                  indicators: {
                    quote: [{ open: [10], high: [11], low: [9], close: [10.5], volume: [100] }],
                    adjclose: [{ adjclose: [10.5] }],
                  },
                },
              ],
            },
          }),
        };
      }),
    );
    const data = await loadSwingV2Data(NOW);
    expect(data.hourlyFailed).toEqual([missing]);
    expect(data.failed).toEqual([]);
  });

  it('marks only the lists that use them incomplete, and works it out again within the hour', () => {
    const symbol = onlyIn('medium');
    expect(symbol).toBeTruthy();
    const data = { daily: madeUpDaily(), hourly: {}, failed: [], hourlyFailed: [symbol] };
    const first = swingV2Estimates(data, NOW);
    expect(first.hourlyFailed).toEqual([symbol]);
    expect(first['swing-v2a'].medium.incomplete).toMatchObject({ hourly: [symbol] });
    expect(first['v1-normalised'].medium.incomplete).toMatchObject({ hourly: [symbol] });
    expect(first['swing-v2a'].higher.incomplete).toBeNull();

    // Within the hour the same result; after it, worked out again with the prices now read
    expect(swingV2Estimates({ ...data, hourlyFailed: [] }, NOW + 30 * 60 * 1000)).toBe(first);
    const again = swingV2Estimates({ ...data, hourlyFailed: [] }, NOW + HOUR + 1);
    expect(again).not.toBe(first);
    expect(again['swing-v2a'].medium.incomplete).toBeNull();
    // A complete result is kept for the day
    expect(swingV2Estimates(data, NOW + 3 * HOUR)).toBe(again);
    // Two full workings-out, the V1 variants included: slow when the whole suite runs at once
  }, 30000);

  it('carries the mark onto the comparison rows, which stay in the table', () => {
    const symbol = onlyIn('medium');
    const data = { daily: madeUpDaily(), hourly: {}, failed: [], hourlyFailed: [symbol] };
    const estimates = swingV2Estimates(data, NOW + 48 * HOUR);
    const report = { summary: null, trades: [] };
    const rows = compareRows({
      kind: 'swing',
      settings: { start: null },
      v1: { report: { medium: report, higher: report }, estimates: {} },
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
    const v2a = rows.find((r) => r.key === 'swing-v2a-medium');
    expect(v2a.estimate.incomplete).toMatchObject({ hourly: [symbol] });
    expect(v2a.comparison).toBeFalsy();
    expect(rows.find((r) => r.key === 'swing-v1n-medium').estimate.incomplete).toBeTruthy();
    expect(rows.find((r) => r.key === 'swing-v2a-higher').estimate.incomplete).toBeNull();
  });
});
