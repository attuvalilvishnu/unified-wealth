import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import {
  PortfolioMixCompare,
  clearMarketCache,
  fitTags,
  readLabels,
} from '@/components/analyse/PortfolioMixCompare';
import { StockAnalyseClient } from '@/components/analyse/StockAnalyseClient';
import {
  depositsByMonth,
  pastByYear,
  reachMonths,
  realDeposits,
  spreadMixReturns,
  wholeYears,
  withStandIn,
} from '@/lib/market/portfolioMix';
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
  'ZAG.TO': {
    currency: 'CAD',
    history: series(15, 0.002, -0.005),
    dividends: months.map((date) => ({ date, amount: 0.04 })),
    merPct: 0.09,
    type: 'ETF',
  },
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
  // A young fund: only the last 20 months
  'NEWF.TO': {
    currency: 'CAD',
    history: series(10, 0.01, -0.01).slice(-20),
    dividends: [],
    merPct: 0.2,
    type: 'ETF',
  },
  // A young fund with an older one on the same index to stand in for it
  'QQC.TO': {
    currency: 'CAD',
    history: series(20, 0.012, -0.01).slice(-20),
    dividends: [],
    merPct: 0.2,
    type: 'ETF',
  },
  QQQ: {
    currency: 'USD',
    history: series(300, 0.013, -0.04),
    dividends: quarterly(0.5),
    merPct: 0.2,
    type: 'ETF',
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
  clearMarketCache();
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
    // The years ahead come first: the typical amount for each, year by year up to the years picked
    expect(screen.getByRole('button', { name: 'Years ahead' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const ahead = screen.getByRole('img', {
      name: 'Typical gain over the money put in, year by year',
    });
    expect(ahead.parentElement).toHaveTextContent('In 10 years, typical');
    expect(ahead).toHaveTextContent('Now');
    expect(ahead).toHaveTextContent('10y');
    // What each mix pays in each year between now and then, and the total
    const byYear = screen.getByRole('table', { name: /each year ahead/ });
    const yearRows = within(byYear)
      .getAllByRole('row')
      .map((r) => r.textContent);
    // 10 years: each of the first 5, then the 10th, then the total
    expect(
      yearRows
        .slice(1)
        .map((r) => r.match(/^(Year \d+ \(\d{4}\)|Total dividends over \d+ years)/)[0]),
    ).toEqual([
      ...[1, 2, 3, 4, 5, 10].map((y) => `Year ${y} (${new Date().getFullYear() + y})`),
      'Total dividends over 10 years',
    ]);
    // Each year: the money in by then, and for each mix its value, gain and dividends
    expect(yearRows[1]).toMatch(
      // The money in twice: under the year for a phone, and in its own column
      /^Year 1 \(\d{4}\)\$[\d,]+ in\$[\d,]+\$[\d,]+[+-]?\$[\d,]+ gain\$[\d,]+ a year in dividends · \$[\d,]+ a month/,
    );
    expect(screen.queryByRole('table', { name: 'The mixes side by side' })).toBeNull();

    // The result cards round the amounts to read at a glance ($23.4K), exact on hover; they stay
    // above the tabs
    const card = screen.getByRole('article', { name: 'Mix A' });
    expect(card).toHaveTextContent(/Typical in 10 years\$\d+(\.\d+)?[KM]/);
    expect(within(card).getByTitle(/^\$[\d,]+$/)).toBeInTheDocument();

    // The past tab: the past run shows the gain over the money put in first, as the deposits, the
    // same for every mix, would hide what sets them apart; the value is one click away
    fireEvent.click(screen.getByRole('button', { name: 'The past' }));
    const gainChart = screen.getByRole('img', {
      name: 'What each mix gained over the money put in',
    });
    expect(gainChart.parentElement).toHaveTextContent(/Mix A [+-]?\$[\d,]+/);
    fireEvent.click(screen.getByRole('button', { name: 'Value' }));
    expect(
      screen.getByRole('img', { name: 'What each mix would have grown to' }),
    ).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'The mixes side by side' });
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
    // The account picked is a TFSA: the portfolio is the TFSA's holdings
    fireEvent.click(within(mixA).getByRole('button', { name: 'Use my TFSA' }));
    expect(within(mixA).getByRole('button', { name: 'Your TFSA' })).toBeDisabled();
    // The mix that is the holdings goes by their name, easier to read than Mix A
    expect(screen.getByRole('group', { name: 'Your TFSA' })).toBe(mixA);
    expect(screen.getByRole('group', { name: 'Mix B' })).toBeInTheDocument();
    // Changing a weight makes it a mix of its own again
    fireEvent.change(within(mixA).getByLabelText(/ weight 1 in percent$/), {
      target: { value: '1' },
    });
    expect(within(mixA).getByRole('button', { name: 'Use my TFSA' })).toBeEnabled();
    expect(screen.getByRole('group', { name: 'Mix A' })).toBe(mixA);

    fireEvent.click(screen.getByRole('button', { name: 'Add a mix' }));
    const mixC = screen.getByRole('group', { name: 'Mix C' });
    // The mix's own remove button is in its header, apart from the rows' buttons
    expect(within(mixC).getByRole('button', { name: 'Remove Mix C' })).toHaveAttribute(
      'title',
      'Remove Mix C',
    );
    fireEvent.click(within(mixC).getByRole('button', { name: 'Remove Mix C' }));
    expect(screen.queryByRole('group', { name: 'Mix C' })).toBeNull();
    // Down to one mix, which still shows its results; the last one is emptied to fill again
    fireEvent.click(screen.getByRole('button', { name: 'Remove Mix B' }));
    expect(screen.queryByRole('group', { name: 'Mix B' })).toBeNull();
    const lastMix = screen.getByRole('group', { name: 'Mix A' });
    expect(within(lastMix).queryByRole('button', { name: 'Remove Mix A' })).toBeNull();
    fireEvent.click(within(lastMix).getByRole('button', { name: 'Clear Mix A' }));
    expect(within(lastMix).getByLabelText('Mix A ticker 1')).toHaveValue('');
    expect(within(lastMix).getByLabelText('Mix A weight 1 in percent')).toHaveValue('100');
    expect(within(lastMix).queryByLabelText('Mix A ticker 2')).toBeNull();
    expect(within(lastMix).getByRole('button', { name: 'Clear Mix A' })).toBeDisabled();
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
    // A whole portfolio, past 8 holdings: every one is kept, in tenths when a small one would
    // round to 0%
    const many = weightsFromHoldings(
      [4600, 1600, 1400, 700, 500, 500, 400, 300, 200, 100, 40, 20].map((v, i) => ({
        bare: `H${i}`,
        marketValueDisplay: v,
      })),
    );
    expect(many).toHaveLength(12);
    expect(many.map((r) => r.weight).slice(0, 2)).toEqual(['44.4', '15.4']);
    expect(many.at(-1)).toEqual({ symbol: 'H11', weight: '0.2' });
    expect(Math.round(many.reduce((s, r) => s + Number(r.weight), 0) * 10)).toBe(1000);
  });

  it('starts the chart at or below the smallest amount, so no line runs under the box', () => {
    // $10,000 and $2,500 a month grows to about $284K: the gridlines start at $0, not at $100K
    const ticks = niceTicks(10000, 284092);
    expect(ticks[0]).toBeLessThanOrEqual(10000);
    expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(284092);
    expect(niceTicks(10000, 27352)).toEqual([10000, 15000, 20000, 25000, 30000]);
  });

  it('dashes a past line that lies on top of another, and says so, so neither goes missing', async () => {
    window.localStorage.setItem(
      'uw_analyse_mixes_v1',
      JSON.stringify({
        mixes: [
          [{ symbol: 'VFV', weight: '100' }],
          [
            { symbol: 'VFV', weight: '99' },
            { symbol: 'XEQT', weight: '1' },
          ],
        ],
        years: 10,
        start: '10000',
        monthly: '0',
        account: 'TFSA',
      }),
    );
    open();
    await waitFor(() => expect(screen.getByText(/ended highest in/)).toBeInTheDocument(), {
      timeout: 3000,
    });
    fireEvent.click(screen.getByRole('button', { name: 'The past' }));
    fireEvent.click(screen.getByRole('button', { name: 'Value' }));
    expect(
      screen.getAllByText(/Mix B lies on top of Mix A: they grew almost the same/)[0],
    ).toBeInTheDocument();
    const paths = screen
      .getByRole('img', { name: 'What each mix would have grown to' })
      .querySelectorAll('path');
    expect([...paths].map((el) => el.getAttribute('stroke-dasharray'))).toEqual([null, '6 6']);
  });

  it('leaves out a small holding with no prices and scales the rest up, but not a big one', async () => {
    const save = (weight) =>
      window.localStorage.setItem(
        'uw_analyse_mixes_v1',
        JSON.stringify({
          mixes: [
            [
              { symbol: 'VFV', weight: String(100 - weight) },
              { symbol: 'NOPE', weight: String(weight) },
            ],
            [{ symbol: 'XEQT', weight: '100' }],
          ],
          years: 10,
          start: '10000',
          monthly: '0',
          account: 'TFSA',
        }),
      );
    save(5);
    open();
    await waitFor(() => expect(screen.getByText(/ended highest in/)).toBeInTheDocument(), {
      timeout: 3000,
    });
    expect(screen.getByRole('status')).toHaveTextContent(
      'Left out: NOPE (no prices found). The rest of each mix is scaled up to make 100%.',
    );
    // Half the mix can't be left out: that would be another mix, so the ticker is asked about
    cleanup();
    save(50);
    open();
    expect(await screen.findByText(/No prices found for NOPE/)).toBeInTheDocument();
    expect(screen.queryByText(/ended highest in/)).toBeNull();
  });

  it('shows what has loaded, says what is still loading, and works it out again when it arrives', async () => {
    // QQQM answers only when let through; the rest answer at once
    let letThrough;
    const gate = new Promise((resolve) => {
      letThrough = resolve;
    });
    const plain = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        if (decodeURIComponent(String(url)).endsWith('/QQQM')) await gate;
        return plain(url);
      }),
    );
    open();
    await waitFor(() => expect(screen.getByText(/ended highest in/)).toBeInTheDocument(), {
      timeout: 3000,
    });
    // AAPL waits for the exchange rates a moment too; then only QQQM is left
    await waitFor(
      () =>
        expect(
          screen.getByText(/Still loading QQQM: shown without it for now/),
        ).toBeInTheDocument(),
      { timeout: 3000 },
    );
    letThrough();
    await waitFor(() => expect(screen.queryByText(/Still loading/)).toBeNull(), { timeout: 3000 });
    expect(screen.getByText(/ended highest in/)).toBeInTheDocument();
  });

  it('moves a mix earlier, and everything follows the new order with its name and colour', async () => {
    open();
    await waitFor(() => expect(screen.getByText(/ended highest in/)).toBeInTheDocument(), {
      timeout: 3000,
    });
    const cardNames = () => screen.getAllByRole('article').map((a) => a.getAttribute('aria-label'));
    expect(cardNames()).toEqual(['Mix A', 'Mix B']);
    const colourOf = (name) => screen.getByRole('article', { name }).getAttribute('style');
    const colourB = colourOf('Mix B');

    fireEvent.click(screen.getByRole('button', { name: /Edit mixes/ }));
    expect(screen.getByRole('button', { name: 'Move Mix A earlier' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Move Mix B earlier' }));
    // The cards, the summary and the sheet: Mix B first, still called Mix B, in its own colour
    expect(cardNames()).toEqual(['Mix B', 'Mix A']);
    expect(colourOf('Mix B')).toBe(colourB);
    expect(screen.getByRole('button', { name: /Edit mixes/ }).textContent).toMatch(/^Mix B.*Mix A/);
    expect(JSON.parse(window.localStorage.getItem('uw_analyse_mixes_v1')).tags).toEqual([1, 0]);

    // The result cards can be dragged too: Mix A dropped on the first card goes back to first
    const dataTransfer = { setData: () => {}, effectAllowed: '' };
    fireEvent.dragStart(screen.getByRole('article', { name: 'Mix A' }), { dataTransfer });
    fireEvent.dragOver(screen.getByRole('article', { name: 'Mix B' }), { dataTransfer });
    fireEvent.drop(screen.getByRole('article', { name: 'Mix B' }), { dataTransfer });
    expect(cardNames()).toEqual(['Mix A', 'Mix B']);
  });

  it('renames a mix: the name shows everywhere, stays with the mix when moved, and is kept', async () => {
    open();
    await waitFor(() => expect(screen.getByText(/ended highest in/)).toBeInTheDocument(), {
      timeout: 3000,
    });
    fireEvent.click(screen.getByRole('button', { name: /Edit mixes/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Rename Mix B' }));
    const box = screen.getByRole('textbox', { name: 'Name of Mix B' });
    fireEvent.change(box, { target: { value: '  Growth tilt  ' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.getByRole('article', { name: 'Growth tilt' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Edit mixes/ }).textContent).toMatch(/Growth tilt/);
    expect(JSON.parse(window.localStorage.getItem('uw_analyse_mixes_v1')).labels).toEqual({
      1: 'Growth tilt',
    });

    // Moved, the name goes with it
    fireEvent.click(screen.getByRole('button', { name: 'Move Growth tilt earlier' }));
    expect(screen.getAllByRole('article').map((x) => x.getAttribute('aria-label'))).toEqual([
      'Growth tilt',
      'Mix A',
    ]);

    // Escape keeps the name; an empty one goes back to the letter
    fireEvent.click(screen.getByRole('button', { name: 'Rename Growth tilt' }));
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Name of Growth tilt' }), {
      key: 'Escape',
    });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Growth tilt' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Rename Growth tilt' }));
    const again = screen.getByRole('textbox', { name: 'Name of Growth tilt' });
    fireEvent.change(again, { target: { value: '' } });
    fireEvent.blur(again);
    expect(screen.getByRole('article', { name: 'Mix B' })).toBeInTheDocument();
  });

  it('saves a mix for My plan, with its return and history, and compares a saved one again', async () => {
    const onSavedMix = vi.fn().mockResolvedValue(true);
    const saved = [
      {
        id: 'mix-old',
        name: 'Bonds tilt',
        rows: [{ symbol: 'ZAG.TO', weight: 100 }],
        returnPct: 3.1,
        yieldPct: 3,
        months: 120,
        account: 'RESP',
      },
    ];
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <PortfolioMixCompare
          holdingOptions={[]}
          catalog={[]}
          savedMixes={saved}
          onSavedMix={onSavedMix}
        />
      </PreferencesProvider>,
    );
    await waitFor(() => expect(screen.getByText(/ended highest in/)).toBeInTheDocument(), {
      timeout: 3000,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Mix B for My plan' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save Mix B for My plan' })).toHaveTextContent(
        'Saved',
      ),
    );
    const { mix } = onSavedMix.mock.calls[0][0];
    // Not given a name, it is named for what it holds; made for the account picked
    expect(mix).toMatchObject({
      name: 'VFV 80 · QQQM 20',
      rows: [
        { symbol: 'VFV.TO', weight: 80 },
        { symbol: 'QQQM', weight: 20 },
      ],
      account: 'TFSA',
    });
    expect(mix.id).toMatch(/^mix-/);
    expect(Number.isFinite(mix.returnPct)).toBe(true);
    expect(mix.months).toBeGreaterThan(12);
    expect(mix.from).toMatch(/^\d{4}-\d{2}$/);

    // A saved mix comes back as a third mix, under its own name
    fireEvent.click(screen.getByRole('button', { name: /Edit mixes/ }));
    // The sheet has Save too, on each mix's header
    expect(screen.getByRole('button', { name: 'Save Mix B' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Save Mix A' }));
    await waitFor(() => expect(onSavedMix).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: 'Compare Bonds tilt' }));
    expect(screen.getByRole('group', { name: /Bonds tilt/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Compare Bonds tilt' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // Tapped again it goes, rather than coming twice; and back
    fireEvent.click(screen.getByRole('button', { name: 'Compare Bonds tilt' }));
    expect(screen.queryByRole('group', { name: /Bonds tilt/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Compare Bonds tilt' }));
    expect(screen.getAllByRole('group', { name: /Bonds tilt/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Delete saved mix Bonds tilt' }));
    expect(onSavedMix).toHaveBeenLastCalledWith({ removeId: 'mix-old' });
  });

  it('shows the first 6 holdings of a long mix, all on request, and up to 5 mixes', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ symbol: `S${i}`, weight: '10' }));
    window.localStorage.setItem(
      'uw_analyse_mixes_v1',
      JSON.stringify({ mixes: [rows, [{ symbol: 'VFV', weight: '100' }]] }),
    );
    open();
    fireEvent.click(screen.getByRole('button', { name: /Edit mixes/ }));
    const mixA = screen.getByRole('group', { name: 'Mix A' });
    expect(within(mixA).getByLabelText('Mix A ticker 6')).toBeInTheDocument();
    expect(within(mixA).queryByLabelText('Mix A ticker 7')).toBeNull();
    fireEvent.click(within(mixA).getByRole('button', { name: 'Show all 10 (4 more)' }));
    expect(within(mixA).getByLabelText('Mix A ticker 10')).toBeInTheDocument();
    fireEvent.click(within(mixA).getByRole('button', { name: 'Show fewer' }));
    expect(within(mixA).queryByLabelText('Mix A ticker 10')).toBeNull();
    // A security added to a folded mix goes last, and the mix opens to show it
    fireEvent.click(within(mixA).getByRole('button', { name: 'Add a security' }));
    expect(within(mixA).getByLabelText('Mix A ticker 11')).toHaveFocus();

    for (let i = 0; i < 3; i += 1)
      fireEvent.click(screen.getByRole('button', { name: /Add a mix/ }));
    expect(screen.getByRole('group', { name: 'Mix E' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add a mix/ })).toBeNull();
  });

  it('shows the past a year at a time, with each year’s return and dividends', async () => {
    open();
    await waitFor(() => expect(screen.getByText(/ended highest in/)).toBeInTheDocument(), {
      timeout: 3000,
    });
    fireEvent.click(screen.getByRole('button', { name: 'The past' }));
    const table = screen.getByRole('table', { name: 'The past run, a year at a time' });
    const rows = within(table).getAllByRole('row');
    // A header and a row for each year of the 4 years of made-up prices
    expect(rows.length).toBeGreaterThanOrEqual(5);
    expect(rows.at(-1)).toHaveTextContent(/[+-]\d+(\.\d)?% that year/);
    expect(rows.at(-1)).toHaveTextContent(/in dividends/);
  });

  it('looks back over the years picked, from January, with the amounts in Edit mixes', async () => {
    window.localStorage.setItem(
      'uw_analyse_mixes_v1',
      JSON.stringify({ mixes: [[{ symbol: 'VFV', weight: '100' }]], years: 2 }),
    );
    open();
    await waitFor(() => expect(screen.getByText(/Based on/)).toBeInTheDocument(), {
      timeout: 3000,
    });
    fireEvent.click(screen.getByRole('button', { name: 'The past' }));
    expect(
      screen.getByRole('heading', { name: /would have done, 2025 to 2026$/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Jan 2025 to Dec 2026, the last 2 whole years/)).toBeInTheDocument();
    const rows = within(
      screen.getByRole('table', { name: 'The past run, a year at a time' }),
    ).getAllByRole('row');
    expect(rows.slice(1).map((r) => r.querySelector('th').firstChild.textContent)).toEqual(['2025', '2026']);
  });

  it('looks back past a young fund, its share spread over the rest of its mix until it lists', async () => {
    window.localStorage.setItem(
      'uw_analyse_mixes_v1',
      JSON.stringify({
        mixes: [
          [
            { symbol: 'VFV', weight: '70' },
            { symbol: 'NEWF.TO', weight: '30' },
          ],
          [{ symbol: 'XEQT', weight: '100' }],
        ],
        pastMoney: 'typed',
      }),
    );
    open();
    await screen.findByText(/These mixes go back only to/, {}, { timeout: 3000 });
    fireEvent.click(screen.getByRole('button', { name: 'The past' }));
    expect(screen.getByText(/Prices only from: NEWF \w{3} \d{4}/)).toBeInTheDocument();
    const rows = within(
      screen.getByRole('table', { name: 'The past run, a year at a time' }),
    ).getAllByRole('row');
    // Whole years only, as far back as VFV and XEQT go, not only NEWF's 20 months
    expect(rows.slice(1).map((r) => r.querySelector('th').firstChild.textContent)).toEqual([
      '2023',
      '2024',
      '2025',
      '2026',
    ]);
  });

  it('looks back with a stand-in on the same index before a young fund began', async () => {
    window.localStorage.setItem(
      'uw_analyse_mixes_v1',
      JSON.stringify({
        mixes: [
          [
            { symbol: 'VFV', weight: '70' },
            { symbol: 'QQC.TO', weight: '30' },
          ],
          [{ symbol: 'XEQT', weight: '100' }],
        ],
        pastMoney: 'typed',
      }),
    );
    open();
    await screen.findByText(/These mixes go back only to/, {}, { timeout: 3000 });
    fireEvent.click(screen.getByRole('button', { name: 'The past' }));
    await screen.findByText(
      /Stand-ins for the years before a fund began: QQQ for QQC until/,
      {},
      {
        timeout: 3000,
      },
    );
    // Its share isn't spread: QQQ stands in for it
    expect(screen.queryByText(/Prices only from: .*QQC/)).toBeNull();
    const rows = within(
      screen.getByRole('table', { name: 'The past run, a year at a time' }),
    ).getAllByRole('row');
    expect(rows.slice(1).map((r) => r.querySelector('th').firstChild.textContent)).toEqual([
      '2023',
      '2024',
      '2025',
      '2026',
    ]);
  });

  it('lengthens a young fund with its stand-in, its own months kept', () => {
    const r = (total) => ({ total, price: total });
    const own = new Map([['2024-03', r(0.2)]]);
    const a = new Map([
      ['2024-01', r(0.1)],
      ['2024-02', r(0.1)],
      ['2024-03', r(0)],
    ]);
    const b = new Map([['2024-02', r(0.3)]]);
    const out = withStandIn(own, [
      { returns: a, share: 0.5 },
      { returns: b, share: 0.5 },
    ]);
    // Jan has only one part: not filled; Feb takes both parts; Mar is its own
    expect([...out.keys()].sort()).toEqual(['2024-02', '2024-03']);
    expect(out.get('2024-02').total).toBeCloseTo(0.2, 10);
    expect(out.get('2024-03').total).toBe(0.2);
    expect(withStandIn(own, [{ returns: new Map(), share: 1 }])).toBe(own);
  });

  it('spreads a missing share over the rest, and keeps whole calendar years', () => {
    const r = (total) => ({ total, price: total });
    const returns = {
      A: new Map([
        ['2024-01', r(0.1)],
        ['2024-02', r(0.1)],
      ]),
      B: new Map([['2024-02', r(0)]]),
    };
    const weights = [
      { symbol: 'A', share: 0.5 },
      { symbol: 'B', share: 0.5 },
    ];
    const out = spreadMixReturns(weights, returns, ['2024-01', '2024-02']);
    expect(out[0].total).toBeCloseTo(0.1, 10);
    expect(out[1].total).toBeCloseTo(0.05, 10);
    expect(reachMonths(returns, [weights], '2024-02')).toEqual(['2024-01', '2024-02']);
    expect(reachMonths(returns, [[weights[1]]], '2024-02')).toEqual(['2024-02']);
    const months = Array.from({ length: 30 }, (_, i) => {
      const n = 2023 * 12 + 1 + i; // Feb 2023 to Jul 2025
      return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
    });
    const whole = wholeYears(months, 10);
    expect([whole[0], whole.at(-1), whole.length]).toEqual(['2024-01', '2024-12', 12]);
    expect(wholeYears(months.slice(0, 10), 10)).toEqual([]);
  });

  it('shows the years picked by the label while the slider moves, with 15 as a choice', async () => {
    open();
    await waitFor(() => expect(screen.getByText(/ended highest in/)).toBeInTheDocument(), {
      timeout: 3000,
    });
    fireEvent.click(screen.getByRole('button', { name: /Edit mixes/ }));
    const label = () => document.getElementById('mix-years-label');
    fireEvent.change(screen.getByRole('slider', { name: 'Years' }), { target: { value: '12' } });
    expect(label()).toHaveTextContent('Years12 years');
    fireEvent.click(screen.getByRole('button', { name: '15' }));
    expect(label()).toHaveTextContent('Years15 years');
    expect(screen.getByRole('button', { name: '15' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('says when the prices go back less far than the years picked', async () => {
    open();
    await waitFor(() => expect(screen.getByText(/ended highest in/)).toBeInTheDocument(), {
      timeout: 3000,
    });
    fireEvent.click(screen.getByRole('button', { name: 'The past' }));
    expect(
      screen.getByText(/go back only this far, 4 years, not the 10 years picked/),
    ).toBeInTheDocument();
  });

  it('splits the past run into calendar years, each with its own return', () => {
    const r = (total, price = total) => ({ total, price });
    // 20 months, May 2024 to Dec 2025: 8 in 2024, then 12; 1% a month of price, and 0.5% more
    // in dividends in 2025
    const first = [r(0.1), r(-0.1), r(0), r(0), r(0), r(0), r(0), r(0)];
    const series = [...first, ...Array.from({ length: 12 }, () => r(0.015, 0.01))];
    const month = (i, from = 2024 * 12 + 4) =>
      `${Math.floor((from + i) / 12)}-${String(((from + i) % 12) + 1).padStart(2, '0')}`;
    const months = Array.from({ length: 20 }, (_, i) => month(i));
    const years = pastByYear(series, months, { start: 1000, monthly: 100 });
    expect(years.map((y) => [y.year, y.from, y.to])).toEqual([
      ['2024', '2024-05', '2024-12'],
      ['2025', '2025-01', '2025-12'],
    ]);
    expect(years.map((y) => y.months)).toEqual([8, 12]);
    expect(years[0].returnRate).toBeCloseTo(1.1 * 0.9 - 1, 10);
    expect(years[0].putIn).toBe(1800);
    expect(years[1].returnRate).toBeCloseTo(1.015 ** 12 - 1, 10);
    expect(years[1].putIn).toBe(3000);
    // Part years at both ends, Nov 2024 to Feb 2026
    const later = Array.from({ length: 16 }, (_, i) => month(i, 2024 * 12 + 10));
    expect(pastByYear(series.slice(0, 16), later).map((y) => y.months)).toEqual([2, 12, 2]);
    expect(years[1].dividends).toBeGreaterThan(0);
    expect(years[0].dividends).toBe(0);
  });

  it('says which young fund sets the start, and leaves it out on request to look further back', async () => {
    window.localStorage.setItem(
      'uw_analyse_mixes_v1',
      JSON.stringify({
        mixes: [
          [
            { symbol: 'VFV', weight: '70' },
            { symbol: 'NEWF.TO', weight: '30' },
          ],
          [{ symbol: 'XEQT', weight: '100' }],
        ],
      }),
    );
    open();
    const notice = await screen.findByText(/These mixes go back only to/, {}, { timeout: 3000 });
    expect(notice).toHaveTextContent(/NEWF \(30% of Mix A\) has prices only from then/);
    expect(screen.getByText(/Based on/)).toHaveTextContent(/1 year 7 months/);
    fireEvent.click(screen.getByRole('button', { name: /Leave it out to look back to/ }));
    expect(screen.queryByText(/These mixes go back only to/)).toBeNull();
    expect(screen.getByText(/Left out by you, to look further back/)).toHaveTextContent(/NEWF/);
    expect(screen.getByText(/Based on/)).toHaveTextContent(/4 years/);
    expect(JSON.parse(window.localStorage.getItem('uw_analyse_mixes_v1')).skip).toEqual([
      'NEWF.TO',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Put back' }));
    expect(screen.getByText(/These mixes go back only to/)).toBeInTheDocument();
  });

  it('adds up real money in and out by month and kind of account, and lines it up', () => {
    const accounts = [
      { id: 't', accountType: 'TFSA' },
      { id: 'r', accountType: 'RRIF' },
    ];
    const tx = (accountId, transactionDate, amount) => ({ accountId, transactionDate, amount });
    const by = depositsByMonth(
      [
        tx('t', '2023-05-02', 5000),
        tx('t', '2024-01-10', 1000),
        tx('t', '2024-01-20', -300),
        tx('r', '2024-02-01', 2000),
        tx('t', '2024-02-03', null),
      ],
      accounts,
      (t) => t.amount,
    );
    expect(by.TFSA.get('2024-01')).toBe(700);
    expect(by.RRSP.get('2024-02')).toBe(2000);
    expect(by.ALL.get('2024-02')).toBe(2000);
    // What went in before the months compared is the start
    expect(realDeposits(by.TFSA, ['2024-01', '2024-02'])).toEqual({ start: 5000, each: [700, 0] });
    expect(realDeposits(by.FHSA, ['2024-01'])).toBeNull();
    // Withdrawals never take the value below nothing
    const years = pastByYear(
      Array.from({ length: 12 }, () => ({ total: 0, price: 0 })),
      Array.from({ length: 12 }, (_, i) => `2024-${String(i + 1).padStart(2, '0')}`),
      { start: 100, deposits: [-500, ...Array(11).fill(10)] },
    );
    expect(years[0].value).toBe(110);
  });

  it('shows the past with your real deposits, or with the amounts in Edit mixes', async () => {
    const deposits = depositsByMonth(
      [
        { accountId: 't', transactionDate: months[5].slice(0, 7) + '-05', amount: 1000 },
        { accountId: 't', transactionDate: months[10].slice(0, 7) + '-05', amount: 2000 },
        // After the last month compared: not in the past yet
        { accountId: 't', transactionDate: '2027-01-05', amount: 400 },
      ],
      [{ id: 't', accountType: 'TFSA' }],
      (t) => t.amount,
    );
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <PortfolioMixCompare holdingOptions={[]} catalog={[]} deposits={deposits} />
      </PreferencesProvider>,
    );
    await waitFor(() => expect(screen.getByText(/ended highest in/)).toBeInTheDocument(), {
      timeout: 3000,
    });
    fireEvent.click(screen.getByRole('button', { name: 'The past' }));
    expect(
      screen.getByRole('heading', { name: 'What your real deposits to your TFSA would have done' }),
    ).toBeInTheDocument();
    const rows = within(
      screen.getByRole('table', { name: 'The past run, a year at a time' }),
    ).getAllByRole('row');
    // Money in: the $3,000 of real deposits, never the amounts typed
    expect(rows.at(-1)).toHaveTextContent('$3,000');
    // It starts at the first deposit: no row of months with nothing in
    expect(rows[1]).not.toHaveTextContent(/^\S+ \d{4} – \S+ \d{4}(\d+ months)?\$0/);
    expect(screen.getByText(/from your first deposit, in/)).toBeInTheDocument();
    // Each year's own deposits under the running total
    expect(rows[1]).toHaveTextContent('+$3,000 in these months');
    expect(rows.at(-1)).toHaveTextContent('$0 that year');
    expect(screen.getByText(/Not in yet: \+\$400 put in since Dec 2026/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Last 10 years' }));
    expect(screen.getByRole('heading', { name: /^What \$10,000/ })).toBeInTheDocument();
  });

  it('reads back only short names for known mixes', () => {
    expect(readLabels({ 0: 'Safe', 1: '   ', 2: 'x'.repeat(40), 7: 'Gone' })).toEqual({
      0: 'Safe',
      2: 'x'.repeat(24),
    });
    expect(readLabels(['A'])).toEqual({});
  });

  it('takes the start, the monthly amount and the years from the plan, until typed over', () => {
    const holdingOptions = [
      {
        symbol: 'VFV.TO',
        bare: 'VFV',
        marketValueDisplay: 22000,
        byAccount: { TFSA: 10000, RRSP: 12000 },
        byAccountCad: { TFSA: 10000, RRSP: 12000 },
      },
    ];
    // The plan: $24,000 a year over 25 years, $7,000 of it to the TFSA and $5,000 to the RRSP
    const plan = {
      years: 25,
      yearly: 24000,
      byAccount: { TFSA: 7000, RRSP: 5000, FHSA: 8000, TAXABLE: 4000 },
    };
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <PortfolioMixCompare holdingOptions={holdingOptions} catalog={[]} plan={plan} />
      </PreferencesProvider>,
    );
    expect(screen.getByRole('button', { name: /Edit mixes/ })).toHaveTextContent(
      '$10,000 to start · $583 a month · 25 years · TFSA',
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit mixes/ }));
    expect(screen.getByLabelText('Start with')).toHaveValue('10,000');
    expect(screen.getByLabelText('Add each month')).toHaveValue('583');
    // 25 isn't one of the presets: the slider shows it, and no preset is pressed
    expect(screen.getByRole('slider', { name: 'Years' })).toHaveValue('25');
    // The number picked shows by the label, so dragging the slider shows where it is
    expect(document.getElementById('mix-years-label')).toHaveTextContent('Years25 years');
    expect(screen.getByRole('button', { name: '20' })).toHaveAttribute('aria-pressed', 'false');
    expect(
      screen.getByText(/From your plan: the start is what your TFSA holds today; \$583 a month/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back to plan amounts' })).toBeNull();

    // Another account: what the plan adds there, and what it holds
    fireEvent.click(screen.getByRole('button', { name: 'RRSP or RRIF' }));
    expect(screen.getByLabelText('Add each month')).toHaveValue('417');
    expect(screen.getByLabelText('Start with')).toHaveValue('12,000');

    // Typed over, an amount stays; back to the plan in one click
    fireEvent.change(screen.getByLabelText('Add each month'), { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('button', { name: 'TFSA' }));
    expect(screen.getByLabelText('Add each month')).toHaveValue('1,000');
    fireEvent.click(screen.getByRole('button', { name: 'Back to plan amounts' }));
    expect(screen.getByLabelText('Add each month')).toHaveValue('583');
    // A year at a time, as on My plan: the plan's own $7,000, not $583 × 12
    fireEvent.click(screen.getByRole('button', { name: 'Each year' }));
    expect(screen.getByLabelText('Add each year')).toHaveValue('7,000');
    expect(screen.getByRole('button', { name: /Edit mixes/ })).toHaveTextContent('$7,000 a year');
    fireEvent.click(screen.getByRole('button', { name: 'Back to plan amounts' }));

    // All the accounts together: all the plan adds
    fireEvent.click(screen.getByRole('button', { name: 'All my accounts' }));
    expect(screen.getByLabelText('Add each month')).toHaveValue('2,000');
    expect(screen.getByLabelText('Start with')).toHaveValue('22,000');
  });

  it('shows the amounts in US dollars with the page in USD, and keeps what is typed in CAD', () => {
    const holdingOptions = [
      {
        symbol: 'VFV.TO',
        bare: 'VFV',
        marketValueDisplay: 8000,
        byAccount: { TFSA: 8000 },
        byAccountCad: { TFSA: 10000 },
      },
    ];
    const plan = { years: 25, yearly: 24000, byAccount: { TFSA: 7000 } };
    render(
      <PreferencesProvider initialCurrency="USD" initialTheme="dark">
        <PortfolioMixCompare holdingOptions={holdingOptions} catalog={[]} plan={plan} usdToCad={1.25} />
      </PreferencesProvider>,
    );
    // $10,000 CAD is $8,000 US; $583 CAD a month is $466 US
    expect(screen.getByRole('button', { name: /Edit mixes/ })).toHaveTextContent(
      '$8,000 to start · $466 a month · 25 years · TFSA',
    );
    expect(screen.getByRole('button', { name: /Edit mixes/ })).not.toHaveTextContent('CAD');
    fireEvent.click(screen.getByRole('button', { name: /Edit mixes/ }));
    expect(screen.getByLabelText('Start with')).toHaveValue('8,000');
    fireEvent.change(screen.getByLabelText('Start with'), { target: { value: '4,000' } });
    expect(screen.getByLabelText('Start with')).toHaveValue('4,000');
    // Kept in CAD for the next visit: $4,000 US is $5,000 CAD
    fireEvent.click(screen.getByRole('button', { name: 'Show the comparison' }));
    expect(JSON.parse(window.localStorage.getItem(Object.keys(window.localStorage).find((k) => k.includes('mix')))).start).toBe('5000');
  });

  it('keeps each mix its letter, dropping unknown or repeated ones and filling the gaps', () => {
    expect(fitTags([1, 0], 2)).toEqual([1, 0]);
    expect(fitTags([2, 2, 'x'], 3)).toEqual([2, 0, 1]);
    expect(fitTags(null, 2)).toEqual([0, 1]);
    expect(fitTags([0, 1, 2], 2)).toEqual([0, 1]);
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

  it('takes the portfolio and its value from the account picked, and follows another account', () => {
    // VFV and XEQT in the TFSA, AAPL and VFV in the RRSP
    const holdingOptions = [
      {
        symbol: 'VFV.TO',
        bare: 'VFV',
        marketValueDisplay: 9000,
        byAccount: { TFSA: 6000, RRSP: 3000 },
        byAccountCad: { TFSA: 6000, RRSP: 3000 },
      },
      {
        symbol: 'XEQT.TO',
        bare: 'XEQT',
        marketValueDisplay: 4000,
        byAccount: { TFSA: 4000 },
        byAccountCad: { TFSA: 4000 },
      },
      {
        symbol: 'AAPL',
        bare: 'AAPL',
        marketValueDisplay: 9000,
        byAccount: { RRSP: 9000 },
        byAccountCad: { RRSP: 9000 },
      },
    ];
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <PortfolioMixCompare holdingOptions={holdingOptions} catalog={[]} />
      </PreferencesProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit mixes/ }));
    const mixA = screen.getByRole('group', { name: 'Mix A' });
    fireEvent.click(within(mixA).getByRole('button', { name: 'Use my TFSA' }));
    expect(within(mixA).getByLabelText(/ ticker 1$/)).toHaveValue('VFV');
    expect(within(mixA).getByLabelText(/ weight 1 in percent$/)).toHaveValue('60');
    expect(within(mixA).getByLabelText(/ ticker 2$/)).toHaveValue('XEQT');
    // The start amount is what the TFSA's holdings are worth
    expect(screen.getByLabelText('Start with')).toHaveValue('10,000');

    // Picking the RRSP moves the mix and the start amount to the RRSP's holdings
    fireEvent.click(screen.getByRole('button', { name: 'RRSP or RRIF' }));
    expect(within(mixA).getByLabelText(/ ticker 1$/)).toHaveValue('AAPL');
    expect(within(mixA).getByLabelText(/ weight 1 in percent$/)).toHaveValue('75');
    expect(screen.getByLabelText('Start with')).toHaveValue('12,000');
    expect(within(mixA).getByRole('button', { name: 'Your RRSP or RRIF' })).toBeDisabled();

    // An amount typed in stays when the account changes
    fireEvent.change(screen.getByLabelText('Start with'), { target: { value: '5000' } });
    fireEvent.click(screen.getByRole('button', { name: 'TFSA' }));
    expect(screen.getByLabelText('Start with')).toHaveValue('5,000');
    expect(within(mixA).getByLabelText(/ ticker 1$/)).toHaveValue('VFV');

    // A mix of all the accounts together (as the button took it before) follows an account too
    fireEvent.change(within(mixA).getByLabelText(/ ticker 1$/), { target: { value: 'VFV' } });
    fireEvent.change(within(mixA).getByLabelText(/ weight 1 in percent$/), {
      target: { value: '41' },
    });
    fireEvent.change(within(mixA).getByLabelText(/ ticker 2$/), { target: { value: 'AAPL' } });
    fireEvent.change(within(mixA).getByLabelText(/ weight 2 in percent$/), {
      target: { value: '41' },
    });
    // Add a security is at the top of the mix: the new row goes last, with the cursor in it
    fireEvent.click(within(mixA).getByRole('button', { name: 'Add a security' }));
    expect(within(mixA).getByLabelText(/ ticker 3$/)).toHaveValue('');
    expect(within(mixA).getByLabelText(/ ticker 3$/)).toHaveFocus();
    expect(within(mixA).getByLabelText(/ ticker 1$/)).toHaveValue('VFV');
    fireEvent.change(within(mixA).getByLabelText(/ ticker 3$/), { target: { value: 'XEQT' } });
    fireEvent.change(within(mixA).getByLabelText(/ weight 3 in percent$/), {
      target: { value: '18' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'RRSP or RRIF' }));
    expect(within(mixA).getByLabelText(/ ticker 1$/)).toHaveValue('AAPL');
    expect(within(mixA).queryByLabelText(/ ticker 3$/)).toBeNull();

    // An account with nothing in it says so
    fireEvent.click(screen.getByRole('button', { name: 'FHSA' }));
    expect(within(mixA).getByRole('button', { name: 'No holdings in your FHSA' })).toBeDisabled();

    // My portfolio can be every holding in every account, worth $22,000 together
    fireEvent.click(screen.getByRole('button', { name: 'All my accounts' }));
    // They sit in several kinds of account, so the US tax withheld goes by where each is held
    expect(screen.getByRole('button', { name: 'As I hold them' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(within(mixA).getByRole('button', { name: 'Use my portfolio' }));
    expect(within(mixA).getByLabelText(/ ticker 1$/)).toHaveValue('VFV');
    expect(within(mixA).getByLabelText(/ weight 1 in percent$/)).toHaveValue('41');
    expect(within(mixA).getByLabelText(/ ticker 3$/)).toHaveValue('XEQT');
    expect(screen.getByLabelText('Start with')).toHaveValue('22,000');
    expect(within(mixA).getByRole('button', { name: 'Your portfolio' })).toBeDisabled();
    // The account then only decides the US tax on dividends: the mix and amount stay
    fireEvent.click(screen.getByRole('button', { name: 'RRSP or RRIF' }));
    expect(within(mixA).getByLabelText(/ ticker 3$/)).toHaveValue('XEQT');
    expect(screen.getByLabelText('Start with')).toHaveValue('22,000');
    // Back to this account type: the mix and amount follow the RRSP's holdings
    fireEvent.click(screen.getByRole('button', { name: 'This account type' }));
    expect(within(mixA).getByLabelText(/ ticker 1$/)).toHaveValue('AAPL');
    expect(screen.getByLabelText('Start with')).toHaveValue('12,000');
    expect(screen.queryByRole('button', { name: 'As I hold them' })).toBeNull();
    // From as held, back to one kind of account starts at the TFSA
    fireEvent.click(screen.getByRole('button', { name: 'All my accounts' }));
    fireEvent.click(screen.getByRole('button', { name: 'This account type' }));
    expect(screen.getByRole('button', { name: 'TFSA' })).toHaveAttribute('aria-pressed', 'true');
    expect(JSON.parse(window.localStorage.getItem('uw_analyse_mixes_v1'))).toMatchObject({
      scope: 'account',
      account: 'TFSA',
    });
  });

  it('suggests lower, medium and higher risk versions of the account, and compares them', async () => {
    const holdingOptions = [
      {
        symbol: 'VFV.TO',
        bare: 'VFV',
        marketValueDisplay: 5000,
        byAccount: { TFSA: 5000 },
        byAccountCad: { TFSA: 5000 },
      },
      {
        symbol: 'AAPL',
        bare: 'AAPL',
        marketValueDisplay: 5000,
        byAccount: { TFSA: 5000 },
        byAccountCad: { TFSA: 5000 },
      },
    ];
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <PortfolioMixCompare holdingOptions={holdingOptions} catalog={[]} />
      </PreferencesProvider>,
    );
    // Folded to one line until opened
    const fold = screen.getByRole('button', { name: 'Suggestions from your TFSA' });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('article', { name: 'Lower risk' })).toBeNull();
    fireEvent.click(fold);
    expect(fold).toHaveAttribute('aria-expanded', 'true');
    await waitFor(
      () => expect(screen.getByRole('article', { name: 'Lower risk' })).toBeInTheDocument(),
      {
        timeout: 3000,
      },
    );
    expect(screen.getByRole('heading', { name: 'Suggestions from your TFSA' })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Your TFSA' })).toHaveTextContent(
      '50% VFV · 50% AAPL',
    );
    expect(screen.getByRole('article', { name: 'Lower risk' })).toHaveTextContent('40% ZAG.TO');
    expect(screen.getByRole('article', { name: 'Medium risk' })).toHaveTextContent(
      '40% VFV · 40% AAPL · 20% ZAG.TO',
    );
    expect(screen.getByRole('article', { name: 'Higher risk' })).not.toHaveTextContent('ZAG');
    expect(screen.getByRole('article', { name: 'Lower risk' })).toHaveTextContent(
      /Ups and downs[\d.]+% a year/,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Compare medium risk with your TFSA' }));
    const summary = screen.getByRole('button', { name: /Edit mixes/ });
    expect(summary).toHaveTextContent('50% VFV · 50% AAPL');
    expect(summary).toHaveTextContent('40% VFV · 40% AAPL · 20% ZAG.TO');

    fireEvent.click(screen.getByRole('button', { name: 'Compare all three' }));
    expect(screen.getByRole('button', { name: /Edit mixes/ })).toHaveTextContent(/Mix C/);

    // The mixes from before the suggestions come back in one click, after any number of them
    fireEvent.click(screen.getByRole('button', { name: 'Back to your mixes' }));
    const back = screen.getByRole('button', { name: /Edit mixes/ });
    expect(back).toHaveTextContent('50% VFV · 30% XEQT · 20% AAPL');
    expect(back).toHaveTextContent('80% VFV · 20% QQQM');
    expect(screen.queryByRole('button', { name: 'Back to your mixes' })).toBeNull();
  });
});
