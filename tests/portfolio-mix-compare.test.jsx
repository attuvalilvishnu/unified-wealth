import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { StockAnalyseClient } from '@/components/analyse/StockAnalyseClient';
import {
  niceTicks,
  shownYears,
  weightsFromHoldings,
} from '@/components/analyse/PortfolioMixCompare';

// Made-up prices: four years of month-end closes, each security growing at its own pace
const months = Array.from({ length: 49 }, (_, i) => {
  const d = new Date(Date.UTC(2022, 11 + i + 1, 0));
  return d.toISOString().slice(0, 10);
});
const series = (start, monthly, wobble) =>
  months.map((date, i) => ({
    date,
    close: +(start * (1 + monthly) ** i * (1 + (i % 3 === 0 ? wobble : 0))).toFixed(4),
  }));
const quarterly = (amount) =>
  months.filter((_, i) => i % 3 === 1).map((date) => ({ date, amount }));
const DATA = {
  'VFV.TO': {
    currency: 'CAD',
    history: series(100, 0.01, -0.02),
    dividends: quarterly(0.4),
    merPct: 0.09,
    type: 'ETF',
  },
  'XEQT.TO': {
    currency: 'CAD',
    history: series(25, 0.008, -0.03),
    dividends: quarterly(0.15),
    merPct: 0.2,
    type: 'ETF',
  },
  AAPL: {
    currency: 'USD',
    history: series(150, 0.015, -0.05),
    dividends: quarterly(0.25),
    merPct: null,
    type: 'EQUITY',
  },
  QQQM: {
    currency: 'USD',
    history: series(130, 0.013, -0.04),
    dividends: quarterly(0.3),
    merPct: 0.15,
    type: 'ETF',
  },
};
const usdCad = Object.fromEntries(months.map((d, i) => [d.slice(0, 7), 1.3 + (i % 4) * 0.01]));

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) => {
      const u = decodeURIComponent(String(url));
      if (u.includes('/api/fx/usdcad')) return { ok: true, json: async () => ({ rates: usdCad }) };
      const symbol = u.split('/api/instruments/')[1];
      const d = DATA[symbol];
      if (!d)
        return {
          ok: true,
          json: async () => ({ symbol, history: [], dividends: [] }),
        };
      return {
        ok: true,
        json: async () => ({
          symbol,
          liveAvailable: true,
          quote: {
            price: d.history.at(-1).close,
            currency: d.currency,
            instrumentType: d.type,
          },
          history: d.history,
          dividends: d.dividends,
          intradayHistory: [],
          fundamentals: { merPct: d.merPct },
        }),
      };
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = () => {
  render(
    <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
      <StockAnalyseClient holdings={[]} accounts={[]} fxRate={null} />
    </PreferencesProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Portfolio mixes' }));
};

describe('comparing portfolio mixes', () => {
  it('compares 50% VFV + 30% XEQT + 20% AAPL with 80% VFV + 20% QQQM over the same months', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    open();
    expect(screen.getByRole('heading', { name: 'Compare portfolio mixes' })).toBeInTheDocument();
    // The page sums the mixes up; they are changed in the sheet that slides in
    const summary = screen.getByRole('button', { name: /Edit mixes/ });
    expect(summary).toHaveTextContent('50% VFV · 30% XEQT · 20% AAPL');
    expect(summary).toHaveTextContent('$10,000 to start · $0 a month · 10 years · TFSA');
    expect(screen.queryByLabelText('Mix A ticker 3')).toBeNull();
    fireEvent.click(summary);
    const sheet = screen.getByRole('dialog', { name: 'Your mixes' });
    expect(within(sheet).getByLabelText('Mix A ticker 3')).toHaveValue('AAPL');
    expect(within(sheet).getByLabelText('Mix B weight 1 in percent')).toHaveValue('80');
    expect(within(sheet).getByLabelText('Start with')).toHaveValue('10,000');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Show the comparison' }));

    await waitFor(() => expect(screen.getByText(/ended highest in/)).toBeInTheDocument(), {
      timeout: 3000,
    });
    // 49 month-ends give 48 months of returns, Jan 2023 to Dec 2026
    expect(screen.getByText(/Based on Jan 2023 to Dec 2026 \(4 years\)/)).toBeInTheDocument();
    expect(screen.getByText(/less than 5 years/)).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Range of amounts after 10 years' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'What each mix would have grown to' }),
    ).toBeInTheDocument();

    // The result cards round the amounts to read at a glance ($23.4K), exact on hover
    const card = screen.getByRole('article', { name: 'Mix A' });
    expect(card).toHaveTextContent(/Typical in 10 years\$\d+(\.\d+)?[KM]/);
    expect(within(card).getByTitle(/^\$[\d,]+$/)).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'The mixes side by side' });
    // What each mix pays in each year between now and then, and the total
    const byYear = screen.getByRole('table', { name: /each year ahead/ });
    const yearRows = within(byYear)
      .getAllByRole('row')
      .map((r) => r.textContent);
    // 10 years: each of the first 5, then the 10th, then the total
    expect(yearRows.slice(1).map((r) => r.match(/^(Year \d+|Total over \d+ years)/)[0])).toEqual([
      'Year 1',
      'Year 2',
      'Year 3',
      'Year 4',
      'Year 5',
      'Year 10',
      'Total over 10 years',
    ]);
    expect(yearRows[1]).toMatch(/\$[\d,]+ a year · \$[\d,]+ a month/);
    const row = (name) => within(table).getByRole('row', { name: new RegExp(`^${name}`) });
    // 0.5 × 0.09% + 0.3 × 0.20% + 0.2 × 0 (a stock) = 0.105%
    expect(row('Expense ratio')).toHaveTextContent('0.105%');
    expect(row('Expense ratio')).toHaveTextContent('0.102%'); // 0.8 × 0.09% + 0.2 × 0.15%
    expect(row('Ended highest')).toBeInTheDocument();
    // The dividends in dollars, a year and a month, past and in the years ahead
    expect(row('Past run: earned in its last 12 months')).toHaveTextContent(/\$[\d,]+.*\$[\d,]+/);
    // What the $10,000 start pays now: $10,000 times the mix's yield, the same on the card
    const yieldA = Number(row('Yield now').textContent.match(/([\d.]+)%/)[1]) / 100;
    const nowA = Math.round(10000 * yieldA);
    expect(row('A year now, on the start amount')).toHaveTextContent(`$${nowA}`);
    expect(card).toHaveTextContent('Dividends now on $10,000');
    expect(card).toHaveTextContent(`$${nowA}/yr`);
    expect(row('In year 10, typical')).toHaveTextContent(/\$[\d,]+/);
    expect(card).toHaveTextContent(/Dividends in year 10\$[\d.,]+K?\/mo · \$[\d.,]+K?\/yr/);

    // In a TFSA the US tax withheld on AAPL and QQQM's dividends is lost
    expect(
      screen.getByText(/15% US tax withheld on the dividends of AAPL, QQQM is lost/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Edit mixes/ }));
    fireEvent.click(screen.getByRole('button', { name: 'RRSP or RRIF' }));
    expect(
      screen.getByText(/In an RRSP or RRIF, US dividends have no US tax withheld/),
    ).toBeInTheDocument();
    // React says nothing about the page, such as two rows with the same key
    expect(errors.mock.calls.flat().join(' ')).not.toMatch(/same key|unique "key"/);
    errors.mockRestore();
  });

  it('asks for weights that add up to 100%', async () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: /Edit mixes/ }));
    fireEvent.change(screen.getByLabelText('Mix B weight 1 in percent'), {
      target: { value: '70' },
    });
    expect(screen.getByText('Total 90%: add 10%')).toBeInTheDocument();
    // Said in the sheet as the mixes are typed, and on the page behind it
    expect(screen.getAllByText(/weights need to add up to 100%/)).toHaveLength(2);
    expect(screen.getByRole('button', { name: /Edit mixes/, hidden: true })).toHaveTextContent(
      'adds up to 90%',
    );
  });

  it('says which ticker has no prices', async () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: /Edit mixes/ }));
    fireEvent.change(screen.getByLabelText('Mix B ticker 2'), {
      target: { value: 'ZZZZ' },
    });
    await waitFor(
      () => expect(screen.getByRole('alert')).toHaveTextContent('No prices found for ZZZZ'),
      { timeout: 3000 },
    );
  });

  it('marks a mix that is the portfolio already, and removes a third mix from its own header', async () => {
    const { SAMPLE_ACCOUNTS, SAMPLE_FX_RATE, SAMPLE_HOLDINGS } =
      await import('@/lib/sample/portfolioSample');
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <StockAnalyseClient
          holdings={SAMPLE_HOLDINGS}
          accounts={SAMPLE_ACCOUNTS}
          fxRate={SAMPLE_FX_RATE}
        />
      </PreferencesProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Portfolio mixes' }));
    fireEvent.click(screen.getByRole('button', { name: /Edit mixes/ }));
    const mixA = screen.getByRole('group', { name: 'Mix A' });
    fireEvent.click(within(mixA).getByRole('button', { name: 'Use my portfolio' }));
    expect(within(mixA).getByRole('button', { name: 'Your portfolio' })).toBeDisabled();
    // Changing a weight makes it a mix of its own again
    fireEvent.change(within(mixA).getByLabelText('Mix A weight 1 in percent'), {
      target: { value: '1' },
    });
    expect(within(mixA).getByRole('button', { name: 'Use my portfolio' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Add a mix' }));
    const mixC = screen.getByRole('group', { name: 'Mix C' });
    // The mix's own remove button is in its header, apart from the rows' buttons
    expect(within(mixC).getByRole('button', { name: 'Remove Mix C' })).toHaveTextContent('Remove');
    fireEvent.click(within(mixC).getByRole('button', { name: 'Remove Mix C' }));
    expect(screen.queryByRole('group', { name: 'Mix C' })).toBeNull();
  });

  it('takes a mix from the portfolio, in whole percents adding up to 100', () => {
    const w = weightsFromHoldings([
      { bare: 'XEQT', marketValueDisplay: 500 },
      { bare: 'VFV', marketValueDisplay: 250 },
      { bare: 'AAPL', marketValueDisplay: 250 },
      { bare: 'CASHX', marketValueDisplay: 0 },
    ]);
    expect(w).toEqual([
      { symbol: 'XEQT', weight: '50' },
      { symbol: 'VFV', weight: '25' },
      { symbol: 'AAPL', weight: '25' },
    ]);
    const thirds = weightsFromHoldings(
      [1, 1, 1].map((v, i) => ({ bare: `S${i}`, marketValueDisplay: v })),
    );
    expect(thirds.reduce((s, r) => s + Number(r.weight), 0)).toBe(100);
  });

  it('starts the chart at or below the smallest amount, so no line runs under the box', () => {
    // $10,000 and $2,500 a month grows to about $284K: the gridlines start at $0, not at $100K
    const ticks = niceTicks(10000, 284092);
    expect(ticks[0]).toBeLessThanOrEqual(10000);
    expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(284092);
    expect(niceTicks(10000, 27352)).toEqual([10000, 15000, 20000, 25000, 30000]);
  });

  it('remembers the mixes and amounts entered last, and ignores a saved value that does not read', () => {
    window.localStorage.setItem(
      'uw_analyse_mixes_v1',
      JSON.stringify({
        mixes: [
          [{ symbol: 'XEQT', weight: '100' }],
          [
            { symbol: 'VFV', weight: '60' },
            { symbol: 'QQQM', weight: '40' },
          ],
        ],
        years: 20,
        start: '25000',
        monthly: '500',
        account: 'NOT-AN-ACCOUNT',
      }),
    );
    open();
    const summary = screen.getByRole('button', { name: /Edit mixes/ });
    expect(summary).toHaveTextContent('100% XEQT');
    expect(summary).toHaveTextContent('60% VFV · 40% QQQM');
    expect(summary).toHaveTextContent('$25,000 to start · $500 a month · 20 years · TFSA');

    fireEvent.click(summary);
    fireEvent.click(screen.getByRole('button', { name: 'RRSP or RRIF' }));
    fireEvent.change(screen.getByLabelText('Add each month'), { target: { value: '750' } });
    const stored = JSON.parse(window.localStorage.getItem('uw_analyse_mixes_v1'));
    expect(stored).toMatchObject({ account: 'RRSP', monthly: '750', years: 20, start: '25000' });

    window.localStorage.setItem('uw_analyse_mixes_v1', '{not json');
    cleanup();
    open();
    expect(screen.getByRole('button', { name: /Edit mixes/ })).toHaveTextContent(
      '50% VFV · 30% XEQT · 20% AAPL',
    );
  });

  it('shows each of the first 5 years, then every 5th, and the last', () => {
    expect(shownYears(3)).toEqual([1, 2, 3]);
    expect(shownYears(15)).toEqual([1, 2, 3, 4, 5, 10, 15]);
    expect(shownYears(7)).toEqual([1, 2, 3, 4, 5, 7]);
  });
});
