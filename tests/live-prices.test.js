import { describe, expect, it } from 'vitest';
import { cryptoDayChange, holdsCrypto, withLivePrices } from '@/lib/portfolio/dayChange';
import { isMarketOpen } from '@/lib/hooks/useLiveTick';
import { buildPortfolioSummary } from '@/lib/portfolio/calculator';

// Made-up holdings
const stock = { ticker: 'XEQT', currency: 'CAD', assetType: 'etf', quantity: 10, currentPrice: 30, marketValue: 300, averageCost: 25 };
const coin = { ticker: 'BTC', currency: 'CAD', assetType: 'crypto', quantity: 0.5, currentPrice: 100000, marketValue: 50000, averageCost: 80000 };

describe('withLivePrices', () => {
  it('values each holding at its live price, and net worth and the gain follow', () => {
    const live = withLivePrices([stock, coin], {
      XEQT: { price: 33, currency: 'CAD' },
      'BTC-CAD': { price: 110000, currency: 'CAD' },
    });
    expect(live[0]).toMatchObject({ currentPrice: 33, marketValue: 330 });
    expect(live[1]).toMatchObject({ currentPrice: 110000, marketValue: 55000 });
    const { totals } = buildPortfolioSummary({ holdings: live, accounts: [], displayCurrency: 'CAD' });
    expect(totals.totalPortfolioDisplay).toBeCloseTo(55330, 2);
  });

  it('keeps the saved price without a quote of the same instrument', () => {
    const holdings = [stock];
    // Another currency, or too far from the saved price: another instrument with the same ticker
    expect(withLivePrices(holdings, { XEQT: { price: 33, currency: 'USD' } })).toBe(holdings);
    expect(withLivePrices(holdings, { XEQT: { price: 90, currency: 'CAD' } })).toBe(holdings);
    // The same price: the same list, so nothing is worked out again
    expect(withLivePrices(holdings, { XEQT: { price: 30, currency: 'CAD' } })).toBe(holdings);
    expect(withLivePrices(holdings, {})).toBe(holdings);
  });

  it('tells when crypto is held', () => {
    expect(holdsCrypto([stock])).toBe(false);
    expect(holdsCrypto([stock, coin])).toBe(true);
    expect(holdsCrypto([{ ...coin, quantity: 0 }])).toBe(false);
  });
});

describe('isMarketOpen', () => {
  it('is open on weekdays from 9:30 AM to 4:00 PM Eastern', () => {
    // Monday Jan 4, 2027, in Toronto (UTC-5)
    expect(isMarketOpen(Date.parse('2027-01-04T14:29:00Z'))).toBe(false);
    expect(isMarketOpen(Date.parse('2027-01-04T14:30:00Z'))).toBe(true);
    expect(isMarketOpen(Date.parse('2027-01-04T20:59:00Z'))).toBe(true);
    expect(isMarketOpen(Date.parse('2027-01-04T21:00:00Z'))).toBe(false);
    // Saturday
    expect(isMarketOpen(Date.parse('2027-01-02T16:00:00Z'))).toBe(false);
    // Summer time (UTC-4): 9:30 AM is 13:30 UTC
    expect(isMarketOpen(Date.parse('2027-07-05T13:30:00Z'))).toBe(true);
  });
});

describe('cryptoDayChange', () => {
  // Made-up: $1,000 of BTC that moved 10% on Jan 1, with the market's last day on Dec 31
  const btc = { ticker: 'BTC', currency: 'CAD', assetType: 'crypto', currentPrice: 110, marketValueDisplay: 1100 };
  const quotes = { 'BTC-CAD': { price: 110, currency: 'CAD', dayChangePct: 10, marketTime: '2027-01-01T17:00:00Z' } };

  it('gives crypto on a day the market was closed', () => {
    const change = cryptoDayChange({ holdings: [btc], quotes, marketDay: '2026-12-31' });
    expect(change.day).toBe('2027-01-01');
    expect(change.amount).toBeCloseTo(100, 2);
    expect(change.pct).toBeCloseTo(10, 4);
  });

  it('gives nothing when crypto moved on the market day already counted, or none is held', () => {
    expect(cryptoDayChange({ holdings: [btc], quotes, marketDay: '2027-01-01' })).toBeNull();
    expect(cryptoDayChange({ holdings: [{ ...btc, assetType: 'etf' }], quotes, marketDay: '2026-12-31' })).toBeNull();
  });
});
