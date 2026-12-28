import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeDayChange, marketDayName, quoteSymbolOf } from '@/lib/portfolio/dayChange';
import { fetchLiveQuotesBatch } from '@/lib/market/instrumentMarketData';
import { buildPortfolioSummary } from '@/lib/portfolio/calculator';

const holding = (ticker, marketValueDisplay, extra = {}) => ({
  ticker, marketValueDisplay, currentPrice: 10, currency: 'CAD', assetType: 'ETF', ...extra,
});
const quote = (dayChangePct, marketTime, extra = {}) => ({
  price: 10, currency: 'CAD', dayChangePct, marketTime, ...extra,
});
const FRIDAY = '2026-12-18T21:00:00Z';
const SUNDAY = '2026-12-20T15:00:00Z';

describe('computeDayChange', () => {
  it('adds up the change of the last market day', () => {
    const result = computeDayChange({
      holdings: [holding('A', 1100), holding('B', 950)],
      quotes: { A: quote(10, FRIDAY), B: quote(-5, FRIDAY) },
    });
    expect(result.amount).toBeCloseTo(50);
    expect(result.pct).toBeCloseTo(2.5);
    expect(result.day).toBe('2026-12-18');
  });

  it('leaves out weekend crypto trading when the markets are closed', () => {
    const btc = holding('BTC', 2000, { assetType: 'Crypto' });
    expect(quoteSymbolOf(btc)).toBe('BTC-CAD');
    const result = computeDayChange({
      holdings: [holding('A', 1100), btc],
      quotes: { A: quote(10, FRIDAY), 'BTC-CAD': quote(50, SUNDAY) },
    });
    expect(result.amount).toBeCloseTo(100);
    expect(result.day).toBe('2026-12-18');
  });

  it('counts one whose market was closed that day as unchanged, not leaving the day blank', () => {
    // Boxing Day observed: Toronto closed on Monday, New York open
    const MONDAY = '2026-12-28T21:00:00Z';
    const THURSDAY = '2026-12-24T18:00:00Z';
    const result = computeDayChange({
      holdings: [holding('XEQT.TO', 3000), holding('VOO', 1100, { currency: 'USD' })],
      quotes: {
        'XEQT.TO': quote(2, THURSDAY),
        VOO: quote(10, MONDAY, { currency: 'USD' }),
      },
    });
    expect(result.day).toBe('2026-12-28');
    expect(result.amount).toBeCloseTo(100);
    expect(result.pct).toBeCloseTo((100 / 4000) * 100);
  });

  it('shows nothing when a large part has no matching price', () => {
    const holdings = [holding('A', 1000), holding('B', 1000)];
    const A = quote(1, FRIDAY);
    expect(computeDayChange({ holdings, quotes: { A } })).toBeNull();
    // Another instrument with the same ticker.
    expect(computeDayChange({ holdings, quotes: { A, B: quote(1, FRIDAY, { price: 90 }) } })).toBeNull();
    expect(
      computeDayChange({ holdings, quotes: { A, B: quote(1, FRIDAY, { currency: 'USD' }) } })
    ).toBeNull();
  });
});

describe('marketDayName', () => {
  it('says Today once prices are from today, else names the last market day', () => {
    const friday = '2026-12-18';
    expect(marketDayName(friday, Date.parse('2026-12-18T14:31:00Z'))).toBe('Today');
    // After the close it is still today in Toronto, even when the UTC date has moved on
    expect(marketDayName(friday, Date.parse('2026-12-19T02:00:00Z'))).toBe('Today');
    expect(marketDayName(friday, Date.parse('2026-12-20T15:00:00Z'))).toMatch(/Fri.*Dec.*18/);
    expect(marketDayName(friday, Date.parse('2026-12-21T13:00:00Z'))).toMatch(/Fri.*Dec.*18/);
    expect(marketDayName(null)).toBe('Today');
  });
});

describe('top holdings', () => {
  it('lists an investment once with its total over all accounts', () => {
    const row = (id, accountId, ticker, quantity, currency = 'CAD') => ({
      id, accountId, ticker, quantity, currency, currentPrice: 10, marketValue: quantity * 10, assetType: 'ETF',
    });
    const { topHoldings } = buildPortfolioSummary({
      holdings: [row('1', 'a', 'VFV.TO', 50), row('2', 'a', 'X.TO', 30), row('3', 'b', 'X.TO', 40), row('4', 'b', 'X', 1, 'USD')],
      accounts: [],
      fxRate: { rate: 1 },
      displayCurrency: 'CAD',
    });
    expect(topHoldings.map((h) => [h.ticker, h.currency, h.marketValueDisplay, h.accountCount])).toEqual([
      ['X.TO', 'CAD', 700, 2],
      ['VFV.TO', 'CAD', 500, 1],
      ['X', 'USD', 10, 1],
    ]);
  });
});

describe('fetchLiveQuotesBatch', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('returns the day change and market time of each ticker', async () => {
    const asked = [];
    vi.stubGlobal('fetch', async (url) => {
      const symbol = String(url).match(/\/chart\/([^?]+)/)?.[1];
      if (!symbol) return new Response('', { status: 500 });
      asked.push(decodeURIComponent(symbol));
      return Response.json({
        chart: {
          result: [
            { meta: { regularMarketPrice: 11, chartPreviousClose: 10, currency: 'CAD', regularMarketTime: 1797627600 } },
          ],
        },
      });
    });
    const quotes = await fetchLiveQuotesBatch(['QQZZ.TO', 'QQZY.VN']);
    expect(quotes['QQZZ.TO']).toMatchObject({
      price: 11, dayChangePct: 10, currency: 'CAD', marketTime: new Date(1797627600000).toISOString(),
    });
    expect(asked).toContain('QQZY.V');
  });
});
