import { afterEach, describe, expect, it, vi } from 'vitest';
import { completedDays, fetchDailyPrices, yahooJson } from '@/lib/swing/data';

// 9:30 AM New York (14:30 UTC) on made-up days, in seconds
const at = (day) => Date.parse(`${day}T14:30:00Z`) / 1000;
const yahoo = (rows, quote) => ({
  chart: {
    result: [
      {
        meta: { regularMarketPrice: quote.price, regularMarketTime: Date.parse(quote.time) / 1000 },
        timestamp: rows.map(([day]) => at(day)),
        indicators: {
          quote: [{ close: rows.map(([, c]) => c) }],
          adjclose: [{ adjclose: rows.map(([, c]) => c) }],
        },
      },
    ],
  },
});

afterEach(() => vi.unstubAllGlobals());

describe("reading a symbol's daily prices", () => {
  const quote = { price: 101.5, time: '2026-12-03T21:00:00Z' };

  it("fills the latest day's empty close from the quote of that day", async () => {
    const body = yahoo(
      [
        ['2026-12-01', 100],
        ['2026-12-02', 101],
        ['2026-12-03', null],
      ],
      quote,
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(body))),
    );
    const prices = await fetchDailyPrices('TEST-A');
    expect(prices.at(-1)).toMatchObject({ date: '2026-12-03', close: 101.5, adjClose: 101.5 });
    expect(prices).toHaveLength(3);
  });

  it('adds the latest day from the quote when the history leaves it out', async () => {
    const body = yahoo(
      [
        ['2026-12-01', 100],
        ['2026-12-02', 101],
      ],
      quote,
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(body))),
    );
    const prices = await fetchDailyPrices('TEST-B');
    expect(prices.map((p) => p.date)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
  });

  it('keeps the history as it is when its latest day already has a close', async () => {
    const body = yahoo(
      [
        ['2026-12-02', 101],
        ['2026-12-03', 101.4],
      ],
      quote,
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(body))),
    );
    const prices = await fetchDailyPrices('TEST-C');
    expect(prices.at(-1).close).toBe(101.4);
    expect(prices).toHaveLength(2);
  });
});

describe("V1's completed days", () => {
  const rows = [
    { date: '2026-12-29', close: 343.4 },
    { date: '2026-12-30', close: 339.2 },
  ];
  // 3:30 pm and 4:00 pm in New York on Dec 30 (winter time, UTC-5)
  const before = Date.parse('2026-12-30T20:30:00Z');
  const atClose = Date.parse('2026-12-30T21:00:00Z');

  it("leaves out today's row while the market is open: its price is not the close yet", () => {
    expect(completedDays(rows, before).map((r) => r.date)).toEqual(['2026-12-29']);
  });

  it("keeps today's row from 4:00 pm New York, when the close is known", () => {
    expect(completedDays(rows, atClose)).toEqual(rows);
  });

  it('keeps earlier days as they are when today has no row yet', () => {
    expect(completedDays(rows.slice(0, 1), before)).toEqual(rows.slice(0, 1));
  });
});

describe('reads at the same moment', () => {
  it('share one read from Yahoo per symbol instead of each sending its own', async () => {
    const body = yahoo([['2026-12-01', 100]], { price: 100, time: '2026-12-01T21:00:00Z' });
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => body }));
    vi.stubGlobal('fetch', fetchMock);
    const [a, b, c] = await Promise.all([
      fetchDailyPrices('SHARED1'),
      fetchDailyPrices('SHARED1'),
      fetchDailyPrices('SHARED1'),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    expect(b).toBe(c);
  });
});

describe('a Yahoo read that fails', () => {
  it('is tried once more, so a one-off failure does not count', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ fine: true }) });
    vi.stubGlobal('fetch', fetchMock);
    expect(await yahooJson('https://example.test/a', 1000, { retryAfterMs: 0 })).toEqual({
      fine: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('counts as missing only when the second try fails too', async () => {
    const fetchMock = vi.fn(async () => ({ ok: false }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await yahooJson('https://example.test/b', 1000, { retryAfterMs: 0 })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
