import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PortfolioValueChart } from '@/components/dashboard/PortfolioValueChart';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { intradayValuePoints, timeLabel, torontoMoment } from '@/lib/portfolio/intradayValue';

// Made-up prices. December: Toronto is UTC-5, so 9:30 AM is 14:30Z.
const INTRADAY = {
  'AAA.TO': {
    previousClose: 10,
    points: [
      { timestamp: '2026-12-23T14:30:00.000Z', close: 10.5 },
      { timestamp: '2026-12-23T14:35:00.000Z', close: 11 },
      { timestamp: '2026-12-23T20:55:00.000Z', close: 12 },
      // After the close: left out
      { timestamp: '2026-12-23T21:30:00.000Z', close: 50 },
    ],
  },
  BBB: { previousClose: 100, points: [{ timestamp: '2026-12-23T14:35:00.000Z', close: 90 }] },
};
const HOLDINGS = [
  { ticker: 'AAA.TO', quantity: 10, currency: 'CAD', currentPrice: 12 },
  { ticker: 'BBB', quantity: 1, currency: 'USD', currentPrice: 90 },
  { ticker: 'CAD', quantity: 300, currency: 'CAD', assetType: 'cash', currentPrice: 1 },
];

describe('the portfolio through the market day', () => {
  it('reads Toronto time and labels it', () => {
    expect(torontoMoment('2026-12-23T14:30:00.000Z')).toEqual({ day: '2026-12-23', minutes: 570 });
    expect(timeLabel(570)).toBe('9:30 AM');
    expect(timeLabel(960)).toBe('4:00 PM');
  });

  it("starts at yesterday's close and values today's holdings at each 5-minute price", () => {
    const result = intradayValuePoints({ holdings: HOLDINGS, intraday: INTRADAY, currency: 'CAD', usdToCad: 1.5 });
    expect(result.day).toBe('2026-12-23');
    expect(result.points).toEqual([
      // 9:30: yesterday's closes. 100 + 150 + 300
      { minutes: 570, value: 550 },
      // The 9:30 bar closes at 9:35; BBB's only bar is its last, so it stays at 9:35
      { minutes: 575, value: 105 + 135 + 300 },
      { minutes: 580, value: 110 + 135 + 300 },
      { minutes: 960, value: 120 + 135 + 300 },
    ]);
  });

  it('adds a live point at the time now while the day is under way', () => {
    const intraday = { 'AAA.TO': { previousClose: 10, points: INTRADAY['AAA.TO'].points.slice(0, 2) }, BBB: INTRADAY.BBB };
    const result = intradayValuePoints({
      holdings: HOLDINGS,
      intraday,
      currency: 'CAD',
      usdToCad: 1.5,
      // 11:00 AM Toronto; AAA at 11.5 live, BBB's quote in the wrong currency is left out
      liveQuotes: { 'AAA.TO': { price: 11.5, currency: 'CAD' }, BBB: { price: 95, currency: 'CAD' } },
      now: new Date('2026-12-23T16:00:00.000Z'),
    });
    expect(result.points.at(-1)).toEqual({ minutes: 660, value: 115 + 135 + 300, live: true });
    expect(result.moves.total).toBeCloseTo(15 - 15);
  });

  it('adds no live point after the close or on another day', () => {
    const base = { holdings: HOLDINGS, intraday: INTRADAY, currency: 'CAD', usdToCad: 1.5, liveQuotes: { 'AAA.TO': { price: 13, currency: 'CAD' } } };
    expect(intradayValuePoints({ ...base, now: new Date('2026-12-23T21:30:00.000Z') }).points.some((p) => p.live)).toBe(false);
    expect(intradayValuePoints({ ...base, now: new Date('2026-12-24T16:00:00.000Z') }).points.some((p) => p.live)).toBe(false);
  });

  it('takes the exchanges’ last day, not a crypto price from the weekend', () => {
    const result = intradayValuePoints({
      holdings: [...HOLDINGS, { ticker: 'BTC', quantity: 1, currency: 'CAD', assetType: 'crypto', currentPrice: 100 }],
      intraday: {
        ...INTRADAY,
        // Saturday Dec 26
        'BTC-CAD': { previousClose: 100, points: [{ timestamp: '2026-12-26T15:00:00.000Z', close: 90 }] },
      },
      currency: 'CAD',
      usdToCad: 1.5,
    });
    expect(result.day).toBe('2026-12-23');
  });

  it('keeps the closing price at the close on an early-close day: 1:00 PM, not 1:05', () => {
    const result = intradayValuePoints({
      holdings: [HOLDINGS[0]],
      intraday: {
        'AAA.TO': {
          previousClose: 10,
          points: [
            { timestamp: '2026-12-24T17:50:00.000Z', close: 11 },
            { timestamp: '2026-12-24T17:55:00.000Z', close: 11.5 },
            // The closing price, at 1:00 PM
            { timestamp: '2026-12-24T18:00:00.000Z', close: 11.6 },
          ],
        },
      },
    });
    expect(result.points.map((p) => timeLabel(p.minutes))).toEqual(['9:30 AM', '12:55 PM', '1:00 PM']);
    expect(result.points.at(-1).value).toBeCloseTo(116);
  });

  it('needs prices from the day', () => {
    expect(intradayValuePoints({ holdings: HOLDINGS, intraday: {} })).toBeNull();
  });
});

describe('1D on the chart', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const symbol = decodeURIComponent(String(url).split('/api/instruments/')[1] || '');
        const data = INTRADAY[symbol];
        return Response.json({ history: [], intradayHistory: data?.points || [], quote: { previousClose: data?.previousClose } });
      })
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('offers 1D once the day’s prices are in, from 9:30 AM to 4 PM', async () => {
    render(
      <PreferencesProvider>
        <PortfolioValueChart
          snapshots={[
            { snapshotDate: '2026-12-16', snapshotSource: 'daily', totalValueCad: 1000, netDepositsCad: 900 },
            { snapshotDate: '2026-12-23', snapshotSource: 'daily', totalValueCad: 1100, netDepositsCad: 950 },
          ]}
          transactions={[]}
          holdings={HOLDINGS}
          fxRate={{ rate: 1.5 }}
        />
      </PreferencesProvider>
    );
    const ranges = await screen.findByRole('group', { name: 'Chart range' });
    fireEvent.click(within(ranges).getByRole('button', { name: '1D' }));
    const card = screen.getByRole('heading', { name: 'Portfolio value' }).closest('section');
    await waitFor(() => expect(card).toHaveTextContent("Change since yesterday's close+$5.00 (+0.91%)"));
    expect(card).toHaveTextContent('Dec 23, 2026, 9:30 AM to 4:00 PM Toronto time, from live prices');
    // A finished day: the line spans what was traded, to its last price at 4:00 PM
    expect(card).toHaveTextContent('9:30 AM4:00 PM');
    expect(card).not.toHaveTextContent('Net deposits');
    // The change opens what moved it: AAA +$20, BBB -$15
    fireEvent.click(within(card).getByRole('button', { name: /see what moved it/ }));
    const dialog = within(screen.getByRole('dialog', { name: 'What moved it · last market day' }));
    const list = within(dialog.getByRole('list', { name: 'By holding' }));
    expect(list.getByText('+$20.00')).toBeInTheDocument();
    expect(list.getByText('-$15.00')).toBeInTheDocument();
    expect(list.getByText('Together').closest('li')).toHaveTextContent('+$5.00');
  });
});
