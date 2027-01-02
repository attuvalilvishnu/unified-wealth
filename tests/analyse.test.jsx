import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { StockAnalyseClient } from '@/components/analyse/StockAnalyseClient';
import {
  buildAlignedComparisonSeries,
  buildSectorComparison,
  computeHoldingsOverlap,
} from '@/lib/market/analyseMetrics';
import {
  SAMPLE_ACCOUNTS,
  SAMPLE_FX_RATE,
  SAMPLE_HOLDINGS,
} from '@/lib/sample/portfolioSample';

describe('Stock & ETF Analyse', () => {
  const originalFetch = global.fetch;
  // Made-up lists, as the live sources give them
  const XEQT_TOP = [
    { symbol: 'NVDA', name: 'NVIDIA Corp', weightPct: 3.1 },
    { symbol: 'AAPL', name: 'Apple Inc', weightPct: 2.8 },
    { symbol: 'MSFT', name: 'Microsoft Corp', weightPct: 2.5 },
    { symbol: 'AMZN', name: 'Amazon.com Inc', weightPct: 1.6 },
    { symbol: 'RY.TO', name: 'Royal Bank of Canada', weightPct: 2.3 },
  ];
  const VOO_TOP = [
    { symbol: 'NVDA', name: 'NVIDIA Corp', weightPct: 7.4 },
    { symbol: 'AAPL', name: 'Apple Inc', weightPct: 6.9 },
    { symbol: 'MSFT', name: 'Microsoft Corp', weightPct: 6.2 },
    { symbol: 'AMZN', name: 'Amazon.com Inc', weightPct: 3.9 },
  ];
  const XEQT_SECTORS = [
    { name: 'Information Technology', weightPct: 23.4 },
    { name: 'Financials', weightPct: 20.1 },
    { name: 'Industrials', weightPct: 12.0 },
    { name: 'Consumer Discretionary', weightPct: 9.5 },
  ];
  const VOO_SECTORS = [
    { name: 'Information Technology', weightPct: 31.8 },
    { name: 'Financials', weightPct: 13.2 },
    { name: 'Health Care', weightPct: 9.9 },
    { name: 'Consumer Discretionary', weightPct: 10.4 },
  ];

  beforeEach(() => {
    global.fetch = vi.fn(async (url) => {
      const urlStr = String(url);
      if (urlStr.includes('XEQT')) {
        return {
          ok: true,
          json: async () => ({
            symbol: 'XEQT.TO',
            liveAvailable: true,
            fundamentalsLive: true,
            quote: { price: 43.25, previousClose: 43.0, dayChangePct: 0.58, fiftyTwoWeekLow: 38.6, fiftyTwoWeekHigh: 46.5, currency: 'CAD' },
            history: [
              { date: '2020-01-02', close: 22.0 },
              { date: '2024-12-15', close: 34.0 },
              { date: '2025-12-15', close: 40.0 },
              { date: '2026-06-15', close: 38.0 },
              { date: '2026-12-15', close: 43.25 },
            ],
            intradayHistory: [
              { timestamp: '2026-12-15T14:30:00.000Z', close: 43.05 },
              { timestamp: '2026-12-15T17:30:00.000Z', close: 43.15 },
              { timestamp: '2026-12-15T20:55:00.000Z', close: 43.25 },
            ],
            fundamentals: {
              merPct: 0.2,
              dividendYieldPct: 1.92,
              aumLabel: '$7.2B CAD',
              trailingPE: 21.4,
              topHoldings: XEQT_TOP,
              sectorAllocation: XEQT_SECTORS,
            },
          }),
        };
      }
      if (urlStr.includes('SCHD')) {
        return {
          ok: true,
          json: async () => ({
            symbol: 'SCHD',
            liveAvailable: true,
            fundamentalsLive: true,
            quote: { price: 33.8, dayChangePct: -0.25, fiftyTwoWeekLow: 27.3, fiftyTwoWeekHigh: 36.4, currency: 'USD' },
            history: [
              { date: '2016-12-16', close: 15.0 },
              { date: '2020-01-02', close: 20.0 },
              { date: '2025-12-15', close: 30.0 },
              { date: '2026-06-15', close: 31.5 },
              { date: '2026-12-15', close: 33.8 },
            ],
            fundamentals: {
              merPct: 0.06,
              dividendYieldPct: 3.62,
              aumLabel: '$66B USD',
              trailingPE: 16.8,
            },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          symbol: 'VOO',
          liveAvailable: true,
          fundamentalsLive: true,
          quote: { price: 633.0, previousClose: 628.0, dayChangePct: 0.8, fiftyTwoWeekLow: 578.5, fiftyTwoWeekHigh: 718.5, currency: 'USD' },
          history: [
            { date: '2016-12-16', close: 210.0 },
            { date: '2020-01-02', close: 300.0 },
            { date: '2024-12-15', close: 520.0 },
            { date: '2025-12-15', close: 560.0 },
            { date: '2026-06-15', close: 590.0 },
            { date: '2026-12-15', close: 633.0 },
          ],
          intradayHistory: [
            { timestamp: '2026-12-15T14:30:00.000Z', close: 629.0 },
            { timestamp: '2026-12-15T17:30:00.000Z', close: 631.0 },
            { timestamp: '2026-12-15T20:55:00.000Z', close: 633.0 },
          ],
          fundamentals: {
            merPct: 0.03,
            dividendYieldPct: 1.26,
            aumLabel: '$590B USD',
            trailingPE: 26.4,
            topHoldings: VOO_TOP,
            sectorAllocation: VOO_SECTORS,
          },
        }),
      };
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('aligns overlapping histories, forward-fills holidays, and computes normalized return, $10k growth, CAGR, and max drawdown', () => {
    const aligned = buildAlignedComparisonSeries(
      [
        {
          symbol: 'XEQT.TO',
          history: [
            { date: '2024-01-02', close: 25 },
            { date: '2025-01-02', close: 35 },
            { date: '2025-07-01', close: 28 }, // -20% drawdown from 35
            { date: '2026-01-02', close: 50 }, // +100% over 2y
          ],
        },
        {
          symbol: 'VOO',
          history: [
            { date: '2018-01-02', close: 240 }, // earlier history before XEQT started
            { date: '2024-01-02', close: 400 },
            // intentionally missing 2025-01-02 (holiday forward-fill check)
            { date: '2025-07-01', close: 440 },
            { date: '2026-01-02', close: 500 }, // +25%
          ],
        },
      ],
      '5Y'
    );

    expect(aligned.commonStartDate).toBe('2024-01-02');
    expect(aligned.commonEndDate).toBe('2026-01-02');
    expect(aligned.series).toHaveLength(2);

    const xeqt = aligned.series[0];
    const voo = aligned.series[1];
    expect(xeqt.returnPct).toBeCloseTo(100, 1);
    expect(xeqt.endValue10k).toBeCloseTo(20000, 0);
    expect(xeqt.maxDrawdownPct).toBeCloseTo(-20, 1);
    expect(xeqt.cagrPct).toBeGreaterThan(40);

    // Holiday forward-filled smoothly on VOO at 2025-01-02
    expect(voo.points).toHaveLength(aligned.dates.length);
    expect(voo.points[1].close).toBe(400);
    expect(voo.returnPct).toBeCloseTo(25, 1);
    expect(voo.endValue10k).toBeCloseTo(12500, 0);
  });

  it('detects underlying holdings overlap and side-by-side sector comparison across ETFs', () => {
    const xeqt = { symbol: 'XEQT.TO', topHoldings: XEQT_TOP, sectorAllocation: XEQT_SECTORS };
    const voo = { symbol: 'VOO', topHoldings: VOO_TOP, sectorAllocation: VOO_SECTORS };

    const { etfCount, overlaps } = computeHoldingsOverlap([xeqt, voo]);
    expect(etfCount).toBe(2);
    const sharedSymbols = overlaps.map((o) => o.symbol);
    expect(sharedSymbols).toEqual(expect.arrayContaining(['NVDA', 'AAPL', 'MSFT', 'AMZN']));

    const sectors = buildSectorComparison([xeqt, voo]);
    expect(sectors.length).toBeGreaterThan(3);
    expect(sectors[0].name).toBe('Information Technology');
    expect(sectors[0].weightsByInstrument['XEQT.TO']).toBe(23.4);
    expect(sectors[0].weightsByInstrument.VOO).toBe(31.8);
  });

  it('renders StockAnalyseClient, switches chart modes/ranges, and lets user add/remove tickers', async () => {
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <StockAnalyseClient
          holdings={SAMPLE_HOLDINGS}
          accounts={SAMPLE_ACCOUNTS}
          fxRate={SAMPLE_FX_RATE}
          isSample
        />
      </PreferencesProvider>
    );

    expect(screen.getByRole('heading', { name: 'Analyse' })).toBeInTheDocument();

    await waitFor(() => {
      expect(
        screen.getByRole('img', { name: 'Price comparison chart' })
      ).toBeInTheDocument();
    });

    // Switch to $10k Growth and 1D / 5Y / 10Y ranges
    fireEvent.click(screen.getByRole('button', { name: '$10k Growth' }));
    expect(screen.getByRole('button', { name: '$10k Growth' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: '1D' }));
    expect(screen.getByText('Return (1D)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '5Y' }));
    // XEQT.TO only has ~7 years of common history, so 10Y (which VOO has) is turned off, saying
    // why in its tooltip, and MAX covers the full ~7Y overlap
    expect(screen.getByRole('button', { name: '10Y' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '10Y' })).toHaveAttribute(
      'title',
      '10Y needs prices for every ticker compared: XEQT has them only since Jan 2020.'
    );
    expect(
      screen.queryByText('10Y needs prices for every ticker compared: XEQT has them only since Jan 2020.')
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'MAX' })).toBeInTheDocument();

    // Add 3rd ticker SCHD via input + submit
    const input = screen.getByLabelText('Add ticker to compare');
    fireEvent.change(input, { target: { value: 'SCHD' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Remove SCHD')).toBeInTheDocument();
    });
    expect(screen.getByText('3.62%')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Stocks they share/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sectors' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Each one' }));
    for (const symbol of ['XEQT', 'VOO']) {
      expect(
        screen.getByRole('img', { name: `Sector breakdown pie chart for ${symbol}` })
      ).toBeInTheDocument();
    }

    // Removing the first security leaves the colours of the others alone
    const lineColors = () =>
      [...document.querySelectorAll('path[stroke^="var(--slice"]')].map((p) => p.getAttribute('stroke'));
    const before = lineColors();
    fireEvent.click(screen.getByRole('button', { name: 'Remove VOO' }));
    expect(lineColors()).toEqual(before.slice(1));

    // Remove SCHD
    fireEvent.click(screen.getByLabelText('Remove SCHD'));
    expect(screen.queryByLabelText('Remove SCHD')).toBeNull();
  });

  it('aligns 1D intraday 5m timestamps against previousClose', () => {
    const intraday = buildAlignedComparisonSeries(
      [
        {
          symbol: 'XEQT.TO',
          previousClose: 40.0,
          intradayHistory: [
            { timestamp: '2026-12-15T14:30:00.000Z', close: 41.0 },
            { timestamp: '2026-12-15T20:55:00.000Z', close: 44.0 }, // +10% vs prevClose 40
          ],
        },
        {
          symbol: 'VOO',
          previousClose: 500.0,
          intradayHistory: [
            { timestamp: '2026-12-15T14:30:00.000Z', close: 505.0 },
            { timestamp: '2026-12-15T20:55:00.000Z', close: 510.0 }, // +2% vs prevClose 500
          ],
        },
      ],
      '1D'
    );

    const maxAligned = buildAlignedComparisonSeries(
      [
        {
          symbol: 'VOO',
          history: [
            { date: '2010-10-01', close: 100 },
            { date: '2026-12-15', close: 600 },
          ],
        },
        {
          symbol: 'AAPL',
          history: [
            { date: '1990-01-02', close: 1 },
            { date: '2010-10-01', close: 10 },
            { date: '2026-12-15', close: 300 },
          ],
        },
      ],
      'MAX'
    );
    expect(maxAligned.commonStartDate).toBe('2010-10-01');
    expect(maxAligned.series[0].returnPct).toBeCloseTo(500, 1);

    expect(intraday.isIntraday).toBe(true);
    expect(intraday.series[0].returnPct).toBeCloseTo(10, 1);
    expect(intraday.series[1].returnPct).toBeCloseTo(2, 1);
    expect(intraday.series[0].cagrPct).toBeNull();
  });

  it('retains all in-flight ticker responses under React.StrictMode when adding a 3rd ticker', async () => {
    const resolvers = {};
    global.fetch = vi.fn(
      (url) =>
        new Promise((resolve) => {
          const urlStr = String(url);
          const key = urlStr.includes('XEQT')
            ? 'XEQT'
            : urlStr.includes('SCHD')
              ? 'SCHD'
              : 'VOO';
          resolvers[key] = () =>
            resolve({
              ok: true,
              json: async () => ({
                symbol: key,
                liveAvailable: true,
                fundamentalsLive: false,
                quote: { price: 50, previousClose: 49, dayChangePct: 2.04, currency: 'USD' },
                history: [
                  { date: '2025-12-15', close: 40 },
                  { date: '2026-12-15', close: key === 'XEQT' ? 48 : key === 'SCHD' ? 44 : 50 },
                ],
                intradayHistory: [],
                fundamentals: null,
              }),
            });
        })
    );

    render(
      <React.StrictMode>
        <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
          <StockAnalyseClient
            holdings={SAMPLE_HOLDINGS}
            accounts={SAMPLE_ACCOUNTS}
            fxRate={SAMPLE_FX_RATE}
            isSample
          />
        </PreferencesProvider>
      </React.StrictMode>
    );

    const tileOf = (symbol) => screen.getByRole('button', { name: `Remove ${symbol}` }).closest('li');

    // Add 3rd ticker while initial XEQT & VOO fetches are still in-flight
    const input = screen.getByLabelText('Add ticker to compare');
    fireEvent.change(input, { target: { value: 'SCHD' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    // Resolve all deferred requests
    resolvers.XEQT?.();
    resolvers.VOO?.();
    resolvers.SCHD?.();

    await waitFor(() => {
      expect(tileOf('XEQT')).toHaveTextContent('$10k →');
      expect(tileOf('VOO')).toHaveTextContent('$10k →');
      expect(tileOf('SCHD')).toHaveTextContent('$10k →');
    });
  });

  it('finds any stock or fund with the app search, and adds nothing for a name it cannot find', async () => {
    const marketFetch = global.fetch;
    global.fetch = vi.fn(async (url) => {
      const u = String(url);
      if (u.startsWith('/api/instruments/search')) {
        const q = new URL(u, 'http://x').searchParams.get('q');
        return {
          ok: true,
          json: async () => ({
            results:
              q === 'maple fund'
                ? [{ symbol: 'MPLF.TO', name: 'Maple Test Index Fund', exchange: 'Toronto', type: 'ETF' }]
                : [],
          }),
        };
      }
      return marketFetch(url);
    });
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <StockAnalyseClient holdings={SAMPLE_HOLDINGS} accounts={SAMPLE_ACCOUNTS} fxRate={SAMPLE_FX_RATE} isSample />
      </PreferencesProvider>
    );
    const input = screen.getByLabelText('Add ticker to compare');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'maple fund' } });
    expect(await screen.findByText('Stocks and funds')).toBeInTheDocument();
    expect(screen.getByText('Maple Test Index Fund')).toBeInTheDocument();

    // A name nothing matches: said so, and Add puts nothing in
    fireEvent.change(input, { target: { value: 'zzqqxx' } });
    expect(await screen.findByText(/No stock or fund found for “zzqqxx”/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.queryByLabelText('Remove ZZQQXX')).not.toBeInTheDocument();

    // Picking the found fund adds it by its full symbol
    fireEvent.change(input, { target: { value: 'maple fund' } });
    fireEvent.click(await screen.findByRole('option', { name: /Maple Test Index Fund/ }));
    await waitFor(() => expect(screen.getByLabelText('Remove MPLF')).toBeInTheDocument());
  });

  it('opens on the securities picked on another page', async () => {
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <StockAnalyseClient
          holdings={SAMPLE_HOLDINGS}
          accounts={SAMPLE_ACCOUNTS}
          fxRate={SAMPLE_FX_RATE}
          startTickers={['SCHD', 'XEQT.TO']}
          isSample
        />
      </PreferencesProvider>
    );
    expect(screen.getByLabelText('Remove SCHD')).toBeInTheDocument();
    expect(screen.getByLabelText('Remove XEQT')).toBeInTheDocument();
    expect(screen.queryByLabelText('Remove VOO')).not.toBeInTheDocument();
  });

  it('opens with the picks hidden in the summary still hidden', async () => {
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <StockAnalyseClient
          holdings={SAMPLE_HOLDINGS}
          accounts={SAMPLE_ACCOUNTS}
          fxRate={SAMPLE_FX_RATE}
          startTickers={['SCHD', 'XEQT.TO', 'VOO']}
          startHidden={['VOO']}
          isSample
        />
      </PreferencesProvider>
    );
    expect(await screen.findByRole('checkbox', { name: 'VOO: hidden' })).toBeInTheDocument();
    expect(screen.getByRole('table')).not.toHaveTextContent('VOO');
  });

  it('opens on the period and the view the summary was on', async () => {
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <StockAnalyseClient
          holdings={SAMPLE_HOLDINGS}
          accounts={SAMPLE_ACCOUNTS}
          fxRate={SAMPLE_FX_RATE}
          startTickers={['SCHD', 'XEQT.TO']}
          startPeriod="6M"
          startMode="growth"
          isSample
        />
      </PreferencesProvider>
    );
    const timeframe = await screen.findByRole('group', { name: 'Comparison timeframe' });
    await waitFor(() =>
      expect(within(timeframe).getByRole('button', { name: '6M' })).toHaveAttribute('aria-pressed', 'true')
    );
    expect(screen.getByRole('button', { name: '$10k Growth' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('hides a pick from the chart and the table by tapping its figure, and shows it again', async () => {
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <StockAnalyseClient
          holdings={SAMPLE_HOLDINGS}
          accounts={SAMPLE_ACCOUNTS}
          fxRate={SAMPLE_FX_RATE}
          startTickers={['SCHD', 'XEQT.TO', 'VOO']}
          isSample
        />
      </PreferencesProvider>
    );
    const table = () => screen.getByRole('table');
    const voo = await screen.findByRole('checkbox', { name: 'VOO: shown' });
    expect(table()).toHaveTextContent('VOO');
    fireEvent.click(voo);
    // Its figure stays, faded, to show it again; its column goes
    expect(screen.getByRole('checkbox', { name: 'VOO: hidden' })).toBeInTheDocument();
    expect(table()).not.toHaveTextContent('VOO');
    // Two left: neither can be hidden, and removing is still the cross
    expect(screen.getByRole('checkbox', { name: 'SCHD: shown' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByLabelText('Remove SCHD')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'VOO: hidden' }));
    expect(table()).toHaveTextContent('VOO');
  });
});
