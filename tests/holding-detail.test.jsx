import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    refresh: vi.fn(),
  }),
}));

import { PreferencesProvider, usePreferences } from '@/components/layout/PreferencesContext';
import { HoldingDetailClient } from '@/components/holdings/HoldingDetailClient';
import { PortfolioBreakdownView } from '@/components/portfolio/PortfolioBreakdownView';
import { resetPortfolioView, showPortfolioView } from './helpers/portfolioView';
import { getInstrumentCatalogProfile } from '@/lib/market/etfCatalog';
import {
  clearInstrumentMarketCache,
  fetchInstrumentMarketData,
  parseYahooQuoteSummary,
} from '@/lib/market/instrumentMarketData';
import { formatCurrency } from '@/utils/format';
import {
  SAMPLE_ACCOUNTS,
  SAMPLE_FX_RATE,
  SAMPLE_HOLDINGS,
  SAMPLE_SNAPSHOTS,
  SAMPLE_TRANSACTIONS,
} from '@/lib/sample/portfolioSample';

describe('Holding Detail & ETF Catalog', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    // Hidden balances are remembered between visits, so start each test fresh.
    window.localStorage.clear();
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        symbol: 'XEQT.TO',
        yahooSymbol: 'XEQT.TO',
        liveAvailable: true,
        quote: {
          price: 43.25,
          previousClose: 43.03,
          dayChange: 0.22,
          dayChangePct: 0.51,
          fiftyTwoWeekLow: 34.1,
          fiftyTwoWeekHigh: 45.8,
          currency: 'CAD',
          exchangeName: 'TSX',
        },
        history: [
          { date: '2026-09-15', close: 40.5 },
          { date: '2026-10-15', close: 41.8 },
          { date: '2026-11-15', close: 42.6 },
          { date: '2026-12-15', close: 43.25 },
        ],
      }),
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('keeps only what identifies XEQT.TO in the catalog: its facts come from live sources', () => {
    const xeqtDotTo = getInstrumentCatalogProfile('XEQT.TO');
    const xeqtBare = getInstrumentCatalogProfile('XEQT');

    expect(xeqtDotTo).not.toBeNull();
    expect(xeqtBare?.symbol).toBe('XEQT.TO');
    expect(xeqtDotTo.name).toBeTruthy();
    // No hand-typed facts: fees, payout, holdings and mixes come from the readers and Yahoo
    for (const key of ['merPct', 'dividendFrequency', 'underlyingEtfs', 'topHoldings', 'sectorAllocation', 'geographicAllocation']) {
      expect(xeqtDotTo[key] ?? null).toBeNull();
    }
  });

  it('provides catalog coverage across major user ETFs, equities, and crypto', () => {
    for (const ticker of ['VOO', 'SCHD', 'VFV.TO', 'VDY.TO', 'QQQM', 'BTC', 'NVDA']) {
      const profile = getInstrumentCatalogProfile(ticker);
      expect(profile).not.toBeNull();
      expect(profile.name).toBeTruthy();
    }
  });

  it('shows the change from the start of the range to the point the pointer is over', async () => {
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <HoldingDetailClient
          symbol="XEQT.TO"
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          transactions={SAMPLE_TRANSACTIONS}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );
    const ranges = await screen.findByRole('group', { name: 'Price chart range' });
    fireEvent.click(within(ranges).getByRole('button', { name: '3M' }));
    const chart = await screen.findByRole('img', { name: /price history chart/ });
    chart.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 100 });
    const period = () => chart.closest('section');
    expect(period()).toHaveTextContent('+$1.45 (+3.47%)Past 3M');
    // Over the middle of three closes: 42.60 against 41.80 at the start of the range
    fireEvent.mouseMove(chart, { clientX: 150, clientY: 50 });
    expect(period()).toHaveTextContent('+$0.80 (+1.91%)Oct 15, 2026 to Nov 15, 2026');
    fireEvent.mouseLeave(chart);
    // On a phone: a tap shows that point, a finger sliding sideways moves along, lifting it ends
    fireEvent.touchStart(chart, { touches: [{ clientX: 10, clientY: 50 }] });
    expect(period()).not.toHaveTextContent('Past 3M');
    fireEvent.touchMove(chart, { touches: [{ clientX: 150, clientY: 52 }] });
    expect(period()).toHaveTextContent('+$0.80 (+1.91%)Oct 15, 2026 to Nov 15, 2026');
    fireEvent.touchEnd(chart);
    expect(period()).toHaveTextContent('+$1.45 (+3.47%)Past 3M');
    fireEvent.mouseLeave(chart);
    expect(period()).toHaveTextContent('+$1.45 (+3.47%)Past 3M');
  });

  it('switches the price chart to candlesticks, showing a bar’s open, high and low', async () => {
    const base = await global.fetch().then((r) => r.json());
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ...base,
        history: [
          { date: '2026-10-15', open: 41.0, high: 42.0, low: 40.8, close: 41.8 },
          { date: '2026-11-15', open: 41.8, high: 42.9, low: 41.5, close: 42.6 },
          { date: '2026-12-15', open: 43.5, high: 43.6, low: 43.0, close: 43.25, volume: 12500 },
        ],
      }),
    });
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <HoldingDetailClient
          symbol="XEQT.TO"
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          transactions={SAMPLE_TRANSACTIONS}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );
    // 1M is the widest range this short history offers: its last two bars
    const ranges = await screen.findByRole('group', { name: 'Price chart range' });
    fireEvent.click(within(ranges).getAllByRole('button').at(-1));
    fireEvent.click(screen.getByRole('button', { name: 'Candles' }));
    const chart = await screen.findByRole('img', { name: /price history chart/ });
    const candles = chart.querySelectorAll('[data-candle]');
    expect(candles).toHaveLength(2);
    // The last bar opened above its close: a falling (red) candle
    expect(candles[1]).toHaveAttribute('data-candle', 'down');
    chart.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 100 });
    fireEvent.mouseMove(chart, { clientX: 290, clientY: 50 });
    const tip = screen.getByRole('status', { name: 'Candle details' });
    expect(tip).toHaveTextContent('Open$43.50High$43.60Low$43.00Close$43.25');
    expect(tip).toHaveTextContent('Change-$0.25 (-0.57%)');
    expect(tip).toHaveTextContent('Volume12,500');
    fireEvent.click(screen.getByRole('button', { name: 'Line' }));
    expect(chart.querySelectorAll('[data-candle]')).toHaveLength(0);
  });

  it('marks the clock at an even step on the 1D chart', async () => {
    const base = await global.fetch().then((r) => r.json());
    // 9:30 to 4 PM in Toronto, a bar a minute
    const intradayHistory = Array.from({ length: 391 }, (_, m) => ({
      timestamp: new Date(Date.UTC(2026, 11, 15, 14, 30 + m)).toISOString(),
      close: 43 + (m % 7) / 100,
    }));
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ...base, intradayHistory }),
    });
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <HoldingDetailClient
          symbol="XEQT.TO"
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          transactions={SAMPLE_TRANSACTIONS}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );
    const ranges = await screen.findByRole('group', { name: 'Price chart range' });
    fireEvent.click(within(ranges).getByRole('button', { name: '1D' }));
    const chart = await screen.findByRole('img', { name: /1D price history chart/ });
    const labels = [...chart.querySelectorAll('text[data-time-tick]')].map((t) => t.textContent);
    // A price scale of round prices runs up the right side
    const prices = [...chart.querySelectorAll('[data-price-tick] text')].map((t) => t.textContent);
    expect(prices.length).toBeGreaterThanOrEqual(2);
    prices.forEach((p) => expect(p).toMatch(/^\d+\.\d{2}$/));
    // Clock times every half hour on a wide screen (10:00, 10:30…), whatever the time zone
    expect(labels.length).toBeGreaterThanOrEqual(10);
    for (const label of labels) expect(label).toMatch(/^\d{1,2}:(00|30)$/);
  });

  it('marks a 24-hour day that crosses midnight once per step, not at every point', async () => {
    const base = await global.fetch().then((r) => r.json());
    // A day of crypto: every 5 minutes for 24 hours, so it passes midnight wherever this runs
    const intradayHistory = Array.from({ length: 288 }, (_, i) => ({
      timestamp: new Date(Date.UTC(2026, 11, 15, 12, 5 * i)).toISOString(),
      close: 100 + (i % 9) / 10,
    }));
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ...base, intradayHistory }),
    });
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <HoldingDetailClient
          symbol="XEQT.TO"
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          transactions={SAMPLE_TRANSACTIONS}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );
    const chart = await screen.findByRole('img', { name: /1D price history chart/ });
    await waitFor(() =>
      expect(chart.querySelectorAll('text[data-time-tick]').length).toBeGreaterThan(2)
    );
    const labels = [...chart.querySelectorAll('text[data-time-tick]')].map((t) => t.textContent);
    expect(labels.length).toBeLessThanOrEqual(16);
    labels.forEach((label) => expect(label).toMatch(/^\d{1,2}:00$/));
  });

  it('reads the price each second on the live (1 sec) chart', async () => {
    const base = await global.fetch().then((r) => r.json());
    const intradayHistory = Array.from({ length: 30 }, (_, m) => ({
      timestamp: new Date(Date.UTC(2026, 11, 15, 14, 30 + m)).toISOString(),
      close: 43 + m / 100,
    }));
    let reads = 0;
    global.fetch = vi.fn(async (url) =>
      String(url).includes('/tick')
        ? {
            ok: true,
            json: async () => ({ price: 44 + (reads++ % 2) / 10, marketState: 'REGULAR' }),
          }
        : { ok: true, json: async () => ({ ...base, intradayHistory }) }
    );
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <HoldingDetailClient
          symbol="XEQT.TO"
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          transactions={SAMPLE_TRANSACTIONS}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Interval' }));
    fireEvent.click(screen.getByRole('option', { name: '1 sec (live)' }));
    expect(screen.getByRole('status', { name: 'Live prices' })).toBeInTheDocument();
    await waitFor(
      () =>
        expect(screen.getByRole('status', { name: 'Live prices' })).toHaveTextContent(
          /a price each second/
        ),
      { timeout: 3500 }
    );
    fireEvent.click(screen.getByRole('button', { name: 'Candles' }));
    const chart = screen.getByRole('img', { name: /1D price history chart/ });
    // Each second's candle opens at the price before it
    expect(chart.querySelectorAll('[data-candle]').length).toBeGreaterThanOrEqual(2);
    expect(String(global.fetch.mock.calls.at(-1)[0])).toContain('/api/instruments/');
    // 1 minute live: today's earlier minutes, then the live minute after them
    fireEvent.click(screen.getByRole('button', { name: 'Interval' }));
    fireEvent.click(screen.getByRole('option', { name: '1 min (live)' }));
    expect(chart.querySelectorAll('[data-candle]').length).toBeGreaterThanOrEqual(31);
    expect(screen.getByRole('status', { name: 'Live prices' })).toHaveTextContent(
      /1-minute candles from a price read each second/
    );
    expect(screen.getByRole('button', { name: 'Interval' })).toHaveTextContent('1 min (live)');
  }, 8000);

  it('shows an hour of the day at a time and moves through it', async () => {
    const base = await global.fetch().then((r) => r.json());
    // 9:30 to 4 PM, a bar a minute
    const intradayHistory = Array.from({ length: 391 }, (_, m) => ({
      timestamp: new Date(Date.UTC(2026, 11, 15, 14, 30 + m)).toISOString(),
      open: 43,
      high: 43.1,
      low: 42.9,
      close: 43 + (m % 7) / 100,
    }));
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ...base, intradayHistory }),
    });
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <HoldingDetailClient
          symbol="XEQT.TO"
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          transactions={SAMPLE_TRANSACTIONS}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );
    const ranges = await screen.findByRole('group', { name: 'Price chart range' });
    fireEvent.click(within(ranges).getByRole('button', { name: '1D' }));
    fireEvent.click(screen.getByRole('button', { name: 'Candles' }));
    const chart = await screen.findByRole('img', { name: /1D price history chart/ });
    expect(chart.querySelectorAll('[data-candle]')).toHaveLength(79);
    // The latest hour at 5 minutes a candle
    fireEvent.click(screen.getByRole('button', { name: 'How much of the day' }));
    fireEvent.click(screen.getByRole('option', { name: '1 hour' }));
    expect(chart.querySelectorAll('[data-candle]')).toHaveLength(12);
    expect(screen.getByRole('button', { name: 'Later' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Earlier' }));
    expect(screen.getByRole('button', { name: 'Later' })).not.toBeDisabled();
    expect(chart.querySelectorAll('[data-candle]')).toHaveLength(12);
    // Finer clock marks in an hour: every 5 or 10 minutes
    const labels = [...chart.querySelectorAll('text[data-time-tick]')].map((t) => Number(t.textContent.split(':')[1]));
    expect(labels.some((m) => m % 15 !== 0)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(chart.querySelectorAll('[data-candle]')).toHaveLength(79);
    // Zoom works on any range: in halves, out again
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(chart.querySelectorAll('[data-candle]').length).toBeLessThan(45);
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(chart.querySelectorAll('[data-candle]')).toHaveLength(79);
  });

  it('places a day’s candles at their time, so the clock marks are evenly spaced', async () => {
    const base = await global.fetch().then((r) => r.json());
    // 9:30 to 4 PM a bar a minute, but no trade (no bar) in many minutes before 11
    const intradayHistory = Array.from({ length: 391 }, (_, m) => ({
      timestamp: new Date(Date.UTC(2026, 11, 15, 14, 30 + m)).toISOString(),
      open: 43,
      high: 43.1,
      low: 42.9,
      close: 43 + (m % 7) / 100,
    })).filter((_, m) => m > 90 || m % 3 === 0);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ...base, intradayHistory }),
    });
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <HoldingDetailClient
          symbol="XEQT.TO"
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          transactions={SAMPLE_TRANSACTIONS}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );
    const ranges = await screen.findByRole('group', { name: 'Price chart range' });
    fireEvent.click(within(ranges).getByRole('button', { name: '1D' }));
    fireEvent.click(screen.getByRole('button', { name: 'Interval' }));
    fireEvent.click(screen.getByRole('option', { name: '1 min' }));
    const chart = await screen.findByRole('img', { name: /1D price history chart/ });
    const xs = [...chart.querySelectorAll('text[data-time-tick]')].map((t) => Number(t.getAttribute('x')));
    const gaps = xs.slice(1).map((x, i) => x - xs[i]);
    // Every half hour the same width, quiet minutes or not
    for (const gap of gaps) expect(Math.abs(gap - gaps[0])).toBeLessThan(1);
  });

  it('lets the 1D chart be drawn at another interval', async () => {
    const base = await global.fetch().then((r) => r.json());
    const intradayHistory = Array.from({ length: 30 }, (_, m) => ({
      timestamp: new Date(Date.UTC(2026, 11, 15, 14, 30 + m)).toISOString(),
      open: 43 + m / 100,
      high: 43.05 + m / 100,
      low: 42.95 + m / 100,
      close: 43.02 + m / 100,
    }));
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ...base, intradayHistory }),
    });
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <HoldingDetailClient
          symbol="XEQT.TO"
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          transactions={SAMPLE_TRANSACTIONS}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );
    const ranges = await screen.findByRole('group', { name: 'Price chart range' });
    fireEvent.click(within(ranges).getByRole('button', { name: '1D' }));
    fireEvent.click(screen.getByRole('button', { name: 'Candles' }));
    const chart = await screen.findByRole('img', { name: /1D price history chart/ });
    // 30 minutes at 5 minutes a bar, then at 10
    expect(screen.getByRole('button', { name: 'Interval' })).toHaveTextContent('5 min');
    expect(chart.querySelectorAll('[data-candle]')).toHaveLength(6);
    fireEvent.click(screen.getByRole('button', { name: 'Interval' }));
    fireEvent.click(screen.getByRole('option', { name: '10 min' }));
    expect(chart.querySelectorAll('[data-candle]')).toHaveLength(3);
    // Only the 1D chart has an interval
    fireEvent.click(within(ranges).getByRole('button', { name: '1W' }));
    expect(screen.queryByRole('button', { name: 'Interval' })).toBeNull();
  });

  it('draws the week every 30 minutes when the market data has it', async () => {
    const base = await global.fetch().then((r) => r.json());
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ...base,
        intradayHistory: [
          { timestamp: '2026-12-15T14:30:00.000Z', close: 43.1 },
          { timestamp: '2026-12-15T21:00:00.000Z', close: 43.25 },
        ],
        weekHistory: [
          { timestamp: '2026-12-11T14:30:00.000Z', close: 42.0 },
          { timestamp: '2026-12-11T15:00:00.000Z', close: 42.4 },
          { timestamp: '2026-12-12T15:00:00.000Z', close: 42.9 },
          { timestamp: '2026-12-15T21:00:00.000Z', close: 43.25 },
        ],
      }),
    });
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <HoldingDetailClient
          symbol="XEQT.TO"
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          transactions={SAMPLE_TRANSACTIONS}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );
    const ranges = await screen.findByRole('group', { name: 'Price chart range' });
    fireEvent.click(within(ranges).getByRole('button', { name: '1W' }));
    const chart = await screen.findByRole('img', { name: /1W price history chart/ });
    expect(chart.closest('section')).toHaveTextContent('+$1.25 (+2.98%)Past 1W');
    chart.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 100 });
    // The second point is 30 minutes after the first: the week has more than its daily closes
    fireEvent.mouseMove(chart, { clientX: 100, clientY: 50 });
    expect(chart.closest('section')).toHaveTextContent('+$0.40 (+0.95%)');
  });

  it('renders HoldingDetailClient for XEQT with MER, dividend yield, underlying stocks/ETFs toggle, allocations, accounts, and dividends', async () => {
    const xeqtDividends = [
      {
        id: 'div-xeqt-1',
        accountId: SAMPLE_ACCOUNTS[0].id,
        ticker: 'XEQT.TO',
        transactionType: 'DIVIDEND',
        totalAmount: 145.25,
        currency: 'CAD',
        transactionDate: '2026-10-01',
      },
      ...SAMPLE_TRANSACTIONS,
    ];
    // The page's data as the app serves it: Yahoo's figures, and the fund details its reader
    // read from the fund company (made-up values)
    const base = await global.fetch().then((r) => r.json());
    const stocks = [
      ['NVDA', 'NVIDIA Corp.', 'Information Technology', 4.1],
      ['AAPL', 'Apple Inc.', 'Information Technology', 3.6],
      ['MSFT', 'Microsoft Corp.', 'Information Technology', 3.2],
      ['RY.TO', 'Royal Bank of Canada', 'Financials', 2.9],
      ['TD.TO', 'Toronto-Dominion Bank', 'Financials', 2.1],
    ].map(([symbol, name, sector, weightPct]) => ({ symbol, name, sector, weightPct }));
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ...base,
        fundamentals: { merPct: 0.2, dividendYieldPct: 1.92 },
        hasFullList: true,
        fundDetails: {
          status: 'ok',
          sourceLabel: 'iShares holdings file',
          sourceDate: '2026-12-31',
          data: {
            issuer: 'BlackRock Canada',
            underlyingEtfs: [
              { symbol: 'ITOT', name: 'iShares Core S&P Total U.S. Stock Market ETF', region: 'United States', weightPct: 45 },
              { symbol: 'XIC.TO', name: 'iShares Core S&P/TSX Capped Composite Index ETF', region: 'Canada', weightPct: 25 },
              { symbol: 'XEF', name: 'iShares Core MSCI EAFE IMI Index ETF', region: 'International', weightPct: 24 },
              { symbol: 'XEC', name: 'iShares Core MSCI Emerging Markets IMI Index ETF', region: 'Emerging Markets', weightPct: 6 },
            ],
            topHoldings: stocks,
            sectorAllocation: [
              { name: 'Information Technology', weightPct: 30 },
              { name: 'Financials', weightPct: 25 },
              { name: 'Industrials', weightPct: 12 },
              { name: 'Other', weightPct: 33 },
            ],
            geographicAllocation: [
              { name: 'United States', weightPct: 45 },
              { name: 'Canada', weightPct: 25 },
              { name: 'Japan', weightPct: 6 },
              { name: 'Other', weightPct: 24 },
            ],
            autoFields: ['underlyingEtfs', 'topHoldings', 'sectorAllocation', 'geographicAllocation'],
          },
        },
      }),
    });

    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <HoldingDetailClient
          symbol="XEQT.TO"
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          transactions={xeqtDividends}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );

    expect(screen.getByRole('heading', { name: 'XEQT' })).toBeInTheDocument();
    // What the symbol is comes first, then what the user owns (once its details have loaded)
    await screen.findByText('0.20%');
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'About XEQT',
      'What’s inside',
      'Your position',
      'Your accounts (1)',
      'Activity',
    ]);
    expect(screen.getByText('Gain on shares you hold')).toBeInTheDocument();
    expect(screen.queryByText(/incl. dividends/)).not.toBeInTheDocument();
    expect(screen.queryByText('All-Time Unrealized P&L')).not.toBeInTheDocument();
    expect(screen.getByText('0.20%')).toBeInTheDocument();
    expect(screen.getByText('1.92%')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Sectors & regions' })).toBeInTheDocument();

    // Where the lists were read, and when
    expect(screen.getByText('From iShares holdings file, Dec 31, 2026.')).toBeInTheDocument();

    // Underlying stocks shown initially; toggling Underlying ETFs shows ITOT / XEC
    // A fund shows all its latest top holdings (the top 10) at once
    expect(screen.getByText('NVIDIA Corp.')).toBeInTheDocument();
    expect(screen.getByText('Toronto-Dominion Bank')).toBeInTheDocument();
    // One button goes on past them: here no full list comes back, so the page says so
    fireEvent.click(screen.getByRole('button', { name: 'Show 10 more' }));
    expect(await screen.findByRole('status')).toHaveTextContent('not available');
    // The search sits above the top rows; with no full list it searches those
    fireEvent.change(screen.getByLabelText('Search the holdings'), {
      target: { value: 'toronto' },
    });
    expect(screen.getByText('Toronto-Dominion Bank')).toBeInTheDocument();
    expect(screen.queryByText('NVIDIA Corp.')).toBeNull();
    fireEvent.change(screen.getByLabelText('Search the holdings'), { target: { value: '' } });
    expect(screen.getByText('NVIDIA Corp.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'ETFs' }));
    expect(screen.getAllByText('ITOT').length).toBeGreaterThan(0);
    expect(screen.getAllByText('XEC').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('tab', { name: 'Sectors & regions' }));
    expect(screen.getByRole('heading', { name: 'Sectors' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Regions' })).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Sector breakdown pie chart' })
    ).toBeInTheDocument();

    // A tap on a region opens its list and scrolls to it; changing tabs closes it, so coming
    // back to the tab does not scroll down again
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const regionRows = screen.getAllByTitle(/See the holdings in/);
    fireEvent.click(regionRows[regionRows.length - 1]);
    expect(scroll).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('tab', { name: 'ETFs' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Sectors & regions' }));
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('region', { name: / holdings$/ })).toBeNull();

    // Held across accounts & personal dividends
    expect(screen.getByRole('heading', { name: 'Your accounts (1)' })).toBeInTheDocument();
    expect(screen.getAllByText(/\$145\.25/).length).toBeGreaterThanOrEqual(2);

    await waitFor(() => {
      expect(screen.getByText('52-week range')).toBeInTheDocument();
    });
  });

  it('hides the position but keeps market data when balances are hidden', async () => {
    function HideButton() {
      const { toggleHideBalances } = usePreferences();
      return <button onClick={toggleHideBalances}>toggle hidden</button>;
    }
    const dividend = {
      id: 'div-1',
      accountId: SAMPLE_ACCOUNTS[0].id,
      ticker: 'XEQT.TO',
      transactionType: 'DIVIDEND',
      totalAmount: 145.25,
      currency: 'CAD',
      transactionDate: '2026-10-01',
    };
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <HideButton />
        <main>
          <HoldingDetailClient
            symbol="XEQT.TO"
            accounts={SAMPLE_ACCOUNTS}
            holdings={SAMPLE_HOLDINGS}
            transactions={[dividend, ...SAMPLE_TRANSACTIONS]}
            fxRate={SAMPLE_FX_RATE}
          />
        </main>
      </PreferencesProvider>
    );
    const main = screen.getByRole('main');
    await screen.findByText('52-week range');
    expect(screen.getByText('Price vs. your average cost')).toBeInTheDocument();
    expect(main).toHaveTextContent('$25,345.00');
    expect(main).toHaveTextContent('+$3,293.00 (+14.93%)');

    fireEvent.click(screen.getByText('toggle hidden'));
    for (const text of ['25,345', '3,293', '29.80', '145.25', '740 shares']) {
      expect(main).not.toHaveTextContent(text);
    }
    expect(main).toHaveTextContent('+14.93%');
    expect(screen.getByText('52-week range')).toBeInTheDocument();
  });

  it("shows today's and all-time returns for each account and in total", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        quote: { price: 34.75, dayChange: 0.5, dayChangePct: 1.46, currency: 'CAD' },
        history: [],
      }),
    });
    const xeqt = SAMPLE_HOLDINGS.find((h) => h.ticker === 'XEQT.TO');
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <HoldingDetailClient
          symbol="XEQT.TO"
          accounts={SAMPLE_ACCOUNTS}
          holdings={[xeqt, { ...xeqt, id: 'second', quantity: 100 }]}
          transactions={[]}
          fxRate={SAMPLE_FX_RATE}
        />
      </PreferencesProvider>
    );
    const accounts = screen.getByRole('region', { name: 'Your accounts (2)' });
    expect(await within(accounts).findByText('+$420.00 (+1.46%)')).toBeInTheDocument();
    const rows = within(accounts).getAllByRole('listitem');
    // 840 shares at $34.25, bought at $29.80
    expect(within(accounts).getByText('+$3,738.00 (+14.93%)')).toBeInTheDocument();
    expect(rows[0]).toHaveTextContent('All time +$3,293.00 (+14.93%)');
    expect(rows[0]).toHaveTextContent('Today +$370.00 (+1.46%)');
    expect(rows[1]).toHaveTextContent('Today +$50.00 (+1.46%)');

    fireEvent.click(screen.getByRole('button', { name: 'USD' }));
    expect(rows[0]).toHaveTextContent('Today +$258.38 (+1.46%)');
  });

  it('links PortfolioBreakdownView donut chart pills and holding rows to /positions/[symbol]', () => {
    resetPortfolioView();
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <PortfolioBreakdownView
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          snapshots={SAMPLE_SNAPSHOTS}
          transactions={SAMPLE_TRANSACTIONS}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );

    // The chart's pill under Overview, the row under Holdings
    const chartLinks = screen.getAllByRole('link', { name: /XEQT/i });
    showPortfolioView('Holdings');
    const xeqtLinks = [...chartLinks, ...screen.getAllByRole('link', { name: /XEQT/i })];
    expect(chartLinks.length).toBeGreaterThanOrEqual(1);
    expect(xeqtLinks.length).toBeGreaterThanOrEqual(2);
    for (const link of xeqtLinks) {
      expect(link).toHaveAttribute('href', '/positions/XEQT.TO');
    }
  });

  it('formats USD currency without US$ prefix and defaults US holding pages to USD', () => {
    expect(formatCurrency(34, 'USD')).toBe('$34.00');
    expect(formatCurrency(-34.5, 'USD')).toBe('-$34.50');
    expect(formatCurrency(12500, 'USD', { compact: true })).not.toContain('US$');

    const { container } = render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <HoldingDetailClient
          symbol="VOO"
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          transactions={SAMPLE_TRANSACTIONS}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );

    const usdBtn = screen.getByRole('button', { name: 'USD' });
    const cadBtn = screen.getByRole('button', { name: 'CAD' });
    expect(usdBtn).toHaveAttribute('aria-pressed', 'true');
    expect(cadBtn).toHaveAttribute('aria-pressed', 'false');
    expect(container.textContent).not.toContain('US$');

    fireEvent.click(cadBtn);
    expect(cadBtn).toHaveAttribute('aria-pressed', 'true');
  });

  it('parses live Yahoo quoteSummary fundamentals (MER, yield, AUM, P/E, top holdings, sectors)', () => {
    const parsed = parseYahooQuoteSummary({
      summaryDetail: {
        currency: 'USD',
        yield: { raw: 0.0128 },
        totalAssets: { raw: 590200000000 },
        trailingPE: { raw: 26.42 },
        exDividendDate: { fmt: '2026-12-18' },
      },
      fundProfile: {
        categoryName: 'Large Blend',
        family: 'Vanguard',
        feesExpensesInvestment: {
          annualReportExpenseRatio: { raw: 0.0003 },
        },
      },
      topHoldings: {
        holdings: [
          { symbol: 'AAPL', holdingName: 'Apple Inc', holdingPercent: { raw: 0.0712 } },
          { symbol: 'NVDA', holdingName: 'NVIDIA Corp', holdingPercent: { raw: 0.0684 } },
        ],
        sectorWeightings: [
          { technology: { raw: 0.318 } },
          { financial_services: { raw: 0.136 } },
        ],
      },
      assetProfile: {
        longBusinessSummary: 'Tracks the S&P 500 Index.',
      },
      price: {
        longName: 'Vanguard S&P 500 ETF',
        exchangeName: 'NYSEArca',
      },
    });

    expect(parsed.merPct).toBe(0.03);
    expect(parsed.dividendYieldPct).toBe(1.28);
    expect(parsed.aumLabel).toBe('$590.2B USD');
    expect(parsed.trailingPE).toBe(26.42);
    expect(parsed.exDividendDate).toBe('2026-12-18');
    expect(parsed.topHoldings).toEqual([
      { symbol: 'AAPL', name: 'Apple Inc', sector: null, weightPct: 7.12 },
      { symbol: 'NVDA', name: 'NVIDIA Corp', sector: null, weightPct: 6.84 },
    ]);
    expect(parsed.sectorAllocation).toEqual([
      { name: 'Information Technology', weightPct: 31.8 },
      { name: 'Financials', weightPct: 13.6 },
    ]);
  });

  it('hydrates live Yahoo Finance fundamentals for an uncataloged ticker', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        symbol: 'CUSTOMETF',
        yahooSymbol: 'CUSTOMETF',
        liveAvailable: true,
        fundamentalsLive: true,
        quote: {
          price: 55.1,
          previousClose: 54.0,
          dayChange: 1.1,
          dayChangePct: 2.04,
          currency: 'USD',
          exchangeName: 'NYSEArca',
          instrumentType: 'ETF',
        },
        history: [
          { date: '2026-11-01', close: 51.0 },
          { date: '2026-12-15', close: 55.1 },
        ],
        fundamentals: {
          name: 'Global Innovation ETF',
          exchange: 'NYSEArca',
          currency: 'USD',
          merPct: 0.35,
          dividendYieldPct: 2.15,
          exDividendDate: '2026-12-20',
          aumLabel: '$2.5B USD',
          trailingPE: 19.8,
          category: 'Global Thematic Equity',
          issuer: 'Custom Funds',
          description: 'Live Yahoo description for custom ETF.',
          topHoldings: [
            { symbol: 'TSM', name: 'Taiwan Semiconductor', sector: null, weightPct: 8.5 },
          ],
          sectorAllocation: [{ name: 'Information Technology', weightPct: 64.0 }],
        },
      }),
    });

    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <HoldingDetailClient
          symbol="CUSTOMETF"
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          transactions={SAMPLE_TRANSACTIONS}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Live Yahoo Finance')).toBeInTheDocument();
    });
    expect(screen.getByText('0.35%')).toBeInTheDocument();
    expect(screen.getByText('2.15%')).toBeInTheDocument();
    expect(screen.getByText('$2.5B USD')).toBeInTheDocument();
    expect(screen.getByText('Taiwan Semiconductor')).toBeInTheDocument();
    expect(screen.getByText('Live Yahoo description for custom ETF.')).toBeInTheDocument();
  });

  it('fetches chart and quoteSummary with Mozilla/5.0 UA and fc.yahoo.com cookie', async () => {
    clearInstrumentMarketCache();
    const calls = [];
    global.fetch = vi.fn(async (url, init = {}) => {
      calls.push({ url: String(url), headers: init.headers || {} });

      if (String(url).includes('fc.yahoo.com')) {
        return {
          ok: false,
          status: 404,
          headers: {
            getSetCookie: () => ['A3=testcookie123; Path=/; Domain=.yahoo.com'],
          },
        };
      }

      if (String(url).includes('/v1/test/getcrumb')) {
        return {
          ok: true,
          status: 200,
          text: async () => 'crumbXYZ',
        };
      }

      if (String(url).includes('/v8/finance/chart/')) {
        if (String(url).includes('range=1d')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              chart: {
                result: [
                  {
                    meta: {
                      symbol: 'XEQT.TO',
                      currency: 'CAD',
                      chartPreviousClose: 42.9,
                      regularMarketPrice: 43.2,
                    },
                    timestamp: [1765809000, 1765809300, 1765809600],
                    indicators: { quote: [{ close: [42.95, 43.1, 43.2] }] },
                  },
                ],
              },
            }),
          };
        }

        if (String(url).includes('range=max')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              chart: {
                result: [
                  {
                    meta: { symbol: 'XEQT.TO', currency: 'CAD' },
                    timestamp: [1565740800, 1765756800], // 2019-08-14, 2025-12-15
                    indicators: { quote: [{ close: [20.0, 43.0] }] },
                  },
                ],
              },
            }),
          };
        }

        return {
          ok: true,
          status: 200,
          json: async () => ({
            chart: {
              result: [
                {
                  meta: {
                    symbol: 'XEQT.TO',
                    currency: 'CAD',
                    regularMarketPrice: 43.2,
                    previousClose: 43.0,
                    fiftyTwoWeekLow: 38.6,
                    fiftyTwoWeekHigh: 46.5,
                  },
                  timestamp: [1765756800, 1765843200],
                  indicators: { quote: [{ close: [43.0, 43.2] }] },
                },
              ],
            },
          }),
        };
      }

      if (String(url).includes('/v10/finance/quoteSummary/')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            quoteSummary: {
              result: [
                {
                  summaryDetail: { currency: 'CAD', yield: { raw: 0.0163 } },
                  fundProfile: {
                    feesExpensesInvestment: { annualReportExpenseRatio: { raw: 0.002 } },
                  },
                  topHoldings: {
                    holdings: [
                      { symbol: 'ITOT', holdingName: 'iShares Core US', holdingPercent: { raw: 0.45 } },
                    ],
                  },
                },
              ],
            },
          }),
        };
      }

      return { ok: false, status: 404 };
    });

    const data = await fetchInstrumentMarketData('XEQT.TO');

    expect(data.liveAvailable).toBe(true);
    expect(data.fundamentalsLive).toBe(true);
    expect(data.history).toHaveLength(3);
    expect(data.history[0].date).toBe('2019-08-14');
    expect(data.intradayHistory).toHaveLength(3);
    expect(data.quote?.previousClose).toBe(42.9);
    expect(data.quote?.dayChange).toBeCloseTo(0.3, 4);
    expect(data.fundamentals?.merPct).toBe(0.2);

    const chartCall = calls.find((c) => c.url.includes('/v8/finance/chart/') && c.url.includes('range=10y'));
    const maxCall = calls.find((c) => c.url.includes('/v8/finance/chart/') && c.url.includes('range=max'));
    const intradayCall = calls.find((c) => c.url.includes('/v8/finance/chart/') && c.url.includes('range=1d'));
    const summaryCall = calls.find((c) => c.url.includes('/v10/finance/quoteSummary/'));
    expect(chartCall?.url).toContain('range=10y');
    expect(maxCall?.url).toContain('interval=1wk');
    expect(intradayCall?.url).toContain('interval=1m');
    expect(chartCall?.headers['User-Agent']).toBe('Mozilla/5.0');
    expect(chartCall?.headers.Cookie).toContain('A3=testcookie123');
    expect(summaryCall?.headers['User-Agent']).toBe('Mozilla/5.0');
    expect(summaryCall?.headers.Cookie).toContain('A3=testcookie123');
  });

  it('supports 1D intraday, 5Y, 10Y, and MAX chart ranges and shows Since label', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        symbol: 'XEQT.TO',
        yahooSymbol: 'XEQT.TO',
        liveAvailable: true,
        fundamentalsLive: false,
        quote: {
          price: 43.25,
          previousClose: 43.03,
          dayChange: 0.22,
          dayChangePct: 0.51,
          currency: 'CAD',
        },
        history: [
          { date: '2019-08-14', close: 20.0 },
          { date: '2021-12-20', close: 27.5 },
          { date: '2024-12-15', close: 34.0 },
          { date: '2026-12-15', close: 43.25 },
        ],
        intradayHistory: [
          { timestamp: '2026-12-15T14:30:00.000Z', close: 43.05 },
          { timestamp: '2026-12-15T17:30:00.000Z', close: 43.15 },
          { timestamp: '2026-12-15T20:55:00.000Z', close: 43.25 },
        ],
        fundamentals: null,
      }),
    });

    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <HoldingDetailClient
          symbol="XEQT.TO"
          accounts={SAMPLE_ACCOUNTS}
          holdings={SAMPLE_HOLDINGS}
          transactions={SAMPLE_TRANSACTIONS}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );

    const btn1d = await screen.findByRole('button', { name: '1D' });
    const btn5y = screen.getByRole('button', { name: '5Y' });
    const btnMax = screen.getByRole('button', { name: 'MAX' });

    // Aug 14, 2019 -> Dec 15, 2026 is ~7.3 years, so 10Y is hidden while 5Y and MAX are available
    expect(screen.queryByRole('button', { name: '10Y' })).not.toBeInTheDocument();

    fireEvent.click(btn1d);
    const chart = screen.getByRole('region', { name: 'Price history' });
    expect(within(chart).getByText(/^[A-Z][a-z]{2}\W+Dec\W+\d+$/)).toBeInTheDocument();

    fireEvent.click(btn5y);
    expect(screen.getByText('Past 5Y')).toBeInTheDocument();

    fireEvent.click(btnMax);
    expect(screen.getByText(/Since Aug 14, 2019/)).toBeInTheDocument();
  });
});
