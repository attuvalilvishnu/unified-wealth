import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ComparePreview } from '@/components/common/ComparePreview';

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

// Made-up funds: one cheaper, one that paid more and grew more
const history = (start, end) =>
  Array.from({ length: 300 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
    close: start + ((end - start) * i) / 299,
  }));
const DATA = {
  'AAAA.TO': {
    quote: { price: 20, currency: 'CAD', dayChangePct: -1, longName: 'Alpha Test Fund' },
    fundamentals: { merPct: 0.1, dividendYieldPct: 1.5, category: 'Test equity' },
    history: history(10, 11),
  },
  'BBBB.TO': {
    quote: { price: 40, currency: 'CAD', dayChangePct: 0.5, longName: 'Beta Test Fund' },
    fundamentals: { merPct: 0.6, dividendYieldPct: 3, category: 'Test income' },
    history: history(10, 13),
  },
};

afterEach(() => vi.unstubAllGlobals());

describe('ComparePreview', () => {
  it('shows the picked funds side by side, with the best of each marked', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const symbol = decodeURIComponent(String(url).split('/').pop());
        return { ok: true, json: async () => DATA[symbol] };
      }),
    );
    render(<ComparePreview open symbols={['AAAA.TO', 'BBBB.TO']} onClose={() => {}} />);
    const panel = screen.getByRole('dialog', { name: 'Compare' });
    await waitFor(() => expect(within(panel).getByText('0.10%')).toBeInTheDocument());

    const rowOf = (label) => within(panel).getByRole('row', { name: new RegExp(label) });
    expect(within(rowOf('Yearly fee')).getByText('Lowest').closest('td')).toHaveTextContent(
      '0.10%',
    );
    expect(within(rowOf('Dividend yield')).getByText('Highest').closest('td')).toHaveTextContent(
      '3.00%',
    );
    // 300 days of prices: a year is not offered, so it shows the longest period they share
    const best = within(rowOf('^Return \\(6M\\)')).getAllByRole('cell');
    expect(best[1]).toHaveTextContent('Best');
    expect(best[0]).not.toHaveTextContent('Best');
    // Another period redraws it, and the rows follow
    fireEvent.click(within(panel).getByRole('button', { name: '1M' }));
    expect(rowOf('^Return \\(1M\\)')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: '1M' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // The full comparison opens on the same period, and on $10k growth once that is picked
    const full = () => within(panel).getByRole('link', { name: 'See full comparison' });
    expect(full()).toHaveAttribute(
      'href',
      '/plan?tab=securities&compare=AAAA.TO,BBBB.TO&period=1M',
    );
    fireEvent.click(within(panel).getByRole('button', { name: '$10k Growth' }));
    expect(full()).toHaveAttribute(
      'href',
      '/plan?tab=securities&compare=AAAA.TO,BBBB.TO&period=1M&view=growth',
    );
  });
});

describe('ComparePreview 1D', () => {
  it("offers 1D from the day's prices, with times under the chart", async () => {
    // Made-up 5-minute prices for the latest day, 9:30 to 10:30 in New York
    const day = (start, step) =>
      Array.from({ length: 13 }, (_, i) => ({
        timestamp: new Date(Date.UTC(2026, 9, 27, 13, 30 + i * 5)).toISOString(),
        close: start + step * i,
      }));
    // New symbols: the panel keeps what it loaded for the ones above
    const withDay = {
      'CCCC.TO': {
        ...DATA['AAAA.TO'],
        quote: { ...DATA['AAAA.TO'].quote, previousClose: 20 },
        intradayHistory: day(20, 0.01),
      },
      'DDDD.TO': {
        ...DATA['BBBB.TO'],
        quote: { ...DATA['BBBB.TO'].quote, previousClose: 40 },
        intradayHistory: day(40, 0.05),
      },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const symbol = decodeURIComponent(String(url).split('/').pop());
        return { ok: true, json: async () => withDay[symbol] };
      }),
    );
    render(<ComparePreview open symbols={['CCCC.TO', 'DDDD.TO']} onClose={() => {}} />);
    const panel = screen.getByRole('dialog', { name: 'Compare' });
    await waitFor(() =>
      expect(within(panel).getByRole('button', { name: '1D' })).toBeInTheDocument(),
    );
    fireEvent.click(within(panel).getByRole('button', { name: '1D' }));
    expect(within(panel).getByRole('button', { name: '1D' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(panel).getByRole('row', { name: /^Return \(1D\)/ })).toBeInTheDocument();
    const cells = within(within(panel).getByRole('row', { name: /^Return \(1D\)/ })).getAllByRole(
      'cell',
    );
    // From yesterday's close: CCCC 20 to 20.12, DDDD 40 to 40.60
    expect(cells[0]).toHaveTextContent('+0.60%');
    expect(cells[1]).toHaveTextContent('+1.50%');
    expect(cells[1]).toHaveTextContent('Best');
  });
});

describe('ComparePreview opening period', () => {
  it('opens on 1D when the list asks for today, as the Dashboard does', async () => {
    const day = Array.from({ length: 13 }, (_, i) => ({
      timestamp: new Date(Date.UTC(2026, 9, 27, 13, 30 + i * 5)).toISOString(),
      close: 30 + i * 0.01,
    }));
    const data = { ...DATA['AAAA.TO'], intradayHistory: day };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => data })),
    );
    render(
      <ComparePreview
        open
        symbols={['EEEE.TO', 'FFFF.TO']}
        initialPeriod="1D"
        onClose={() => {}}
      />,
    );
    const panel = screen.getByRole('dialog', { name: 'Compare' });
    await waitFor(() =>
      expect(within(panel).getByRole('button', { name: '1D' })).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    );
    // The handle between the chart and the details moves with the arrow keys, within its limits
    const handle = within(panel).getByRole('separator', {
      name: 'Resize the chart and the details',
    });
    const before = Number(handle.getAttribute('aria-valuenow'));
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(Number(handle.getAttribute('aria-valuenow'))).toBe(before + 2);
    fireEvent.keyDown(handle, { key: 'End' });
    expect(handle).toHaveAttribute('aria-valuenow', '70');
    fireEvent.doubleClick(handle);
    expect(handle).toHaveAttribute('aria-valuenow', '52');
  });
});

describe('ComparePreview loading', () => {
  it('shows the prices when they arrive, though its first load was started and dropped', async () => {
    // Strict mode runs the load twice, dropping the first: as closing and opening again does
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const symbol = decodeURIComponent(String(url).split('/').pop());
        await new Promise((resolve) => setTimeout(resolve, 20));
        return {
          ok: true,
          json: async () => DATA[symbol.replace(/^GGGG/, 'AAAA').replace(/^HHHH/, 'BBBB')],
        };
      }),
    );
    render(
      <StrictMode>
        <ComparePreview open symbols={['GGGG.TO', 'HHHH.TO']} onClose={() => {}} />
      </StrictMode>,
    );
    const panel = screen.getByRole('dialog', { name: 'Compare' });
    await waitFor(() => expect(within(panel).getByText('0.10%')).toBeInTheDocument());
    expect(within(panel).queryByText('Loading prices…')).not.toBeInTheDocument();
  });
});

describe('ComparePreview hide and show', () => {
  it('hides a pick from the chart and the details by tapping its figure, keeping two', async () => {
    const funds = {
      'JJJJ.TO': DATA['AAAA.TO'],
      'KKKK.TO': DATA['BBBB.TO'],
      'LLLL.TO': {
        ...DATA['AAAA.TO'],
        fundamentals: { merPct: 0.05, dividendYieldPct: 2, category: 'Test bonds' },
      },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const symbol = decodeURIComponent(String(url).split('/').pop());
        return { ok: true, json: async () => funds[symbol] };
      }),
    );
    render(<ComparePreview open symbols={['JJJJ.TO', 'KKKK.TO', 'LLLL.TO']} onClose={() => {}} />);
    const panel = screen.getByRole('dialog', { name: 'Compare' });
    await waitFor(() => expect(within(panel).getByText('0.05%')).toBeInTheDocument());
    const fee = () => within(panel).getByRole('row', { name: /Yearly fee/ });
    expect(within(fee()).getByText('Lowest').closest('td')).toHaveTextContent('0.05%');

    // Hidden: its column goes, the best is worked out again, and the full comparison opens it hidden
    fireEvent.click(within(panel).getByRole('checkbox', { name: 'LLLL: shown' }));
    expect(within(panel).queryByText('0.05%')).not.toBeInTheDocument();
    expect(within(fee()).getByText('Lowest').closest('td')).toHaveTextContent('0.10%');
    expect(within(panel).getByRole('link', { name: 'See full comparison' })).toHaveAttribute(
      'href',
      '/plan?tab=securities&compare=JJJJ.TO,KKKK.TO,LLLL.TO&hide=LLLL.TO&period=6M',
    );
    // Two left: neither can be hidden
    const jjjj = within(panel).getByRole('checkbox', { name: 'JJJJ: shown' });
    expect(jjjj).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(jjjj);
    expect(within(panel).getByRole('checkbox', { name: 'JJJJ: shown' })).toBeInTheDocument();
    // Shown again
    fireEvent.click(within(panel).getByRole('checkbox', { name: 'LLLL: hidden' }));
    expect(within(panel).getByText('0.05%')).toBeInTheDocument();
  });
});

describe('bestOf', () => {
  it('marks no one when the best is shared, as shown to two decimals', async () => {
    const { bestOf } = await import('@/components/common/ComparePreview');
    const fee = (item) => item.fee;
    expect(
      bestOf(
        [
          { symbol: 'A', fee: 0.21 },
          { symbol: 'B', fee: 0.2104 },
        ],
        fee,
        true,
      ),
    ).toBeNull();
    expect(
      bestOf(
        [
          { symbol: 'A', fee: 0.2 },
          { symbol: 'B', fee: 0.21 },
        ],
        fee,
        true,
      ),
    ).toBe('A');
    expect(
      bestOf(
        [
          { symbol: 'A', fee: 0.2 },
          { symbol: 'B', fee: null },
        ],
        fee,
        true,
      ),
    ).toBeNull();
  });
});
