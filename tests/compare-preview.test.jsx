import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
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
      })
    );
    render(<ComparePreview open symbols={['AAAA.TO', 'BBBB.TO']} onClose={() => {}} />);
    const panel = screen.getByRole('dialog', { name: 'Compare' });
    await waitFor(() => expect(within(panel).getByText('0.10%')).toBeInTheDocument());

    const rowOf = (label) => within(panel).getByRole('row', { name: new RegExp(label) });
    expect(within(rowOf('Yearly fee')).getByText('Lowest').closest('td')).toHaveTextContent('0.10%');
    expect(within(rowOf('Dividend yield')).getByText('Highest').closest('td')).toHaveTextContent(
      '3.00%'
    );
    // 300 days of prices: a year is not offered, so it shows the longest period they share
    const best = within(rowOf('^Return \\(6M\\)')).getAllByRole('cell');
    expect(best[1]).toHaveTextContent('Best');
    expect(best[0]).not.toHaveTextContent('Best');
    // Another period redraws it, and the rows follow
    fireEvent.click(within(panel).getByRole('button', { name: '1M' }));
    expect(rowOf('^Return \\(1M\\)')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: '1M' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(panel).getByRole('link', { name: 'See full comparison' })).toHaveAttribute(
      'href',
      '/plan?tab=securities&compare=AAAA.TO,BBBB.TO'
    );
  });
});

describe('bestOf', () => {
  it('marks no one when the best is shared, as shown to two decimals', async () => {
    const { bestOf } = await import('@/components/common/ComparePreview');
    const fee = (item) => item.fee;
    expect(bestOf([{ symbol: 'A', fee: 0.21 }, { symbol: 'B', fee: 0.2104 }], fee, true)).toBeNull();
    expect(bestOf([{ symbol: 'A', fee: 0.2 }, { symbol: 'B', fee: 0.21 }], fee, true)).toBe('A');
    expect(bestOf([{ symbol: 'A', fee: 0.2 }, { symbol: 'B', fee: null }], fee, true)).toBeNull();
  });
});
