import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import HeldByFunds from '@/components/holdings/HeldByFunds';

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
});

const fundRow = (i) => ({
  fund: i === 0 ? 'VFV.TO' : `F${i}`,
  name: `Fund ${i}`,
  weightPct: 20 - i,
  asOf: i === 0 ? '2026-09-30' : null,
  ...(i === 0 ? { sameAs: 'VOO' } : {}),
});

describe('ETFs that hold a stock', () => {
  it('lists the funds by weight, 10 at a time, each opening its page', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ funds: Array.from({ length: 12 }, (_, i) => fundRow(i)), checked: 40 }),
    });
    render(<HeldByFunds symbol="NVDA" displaySymbol="NVDA" />);
    expect(screen.getByRole('status')).toHaveTextContent(/Looking through major ETFs/);
    const table = await screen.findByRole('table');
    expect(screen.getByRole('heading', { name: 'ETFs that hold NVDA (12)' })).toBeInTheDocument();
    expect(String(global.fetch.mock.calls[0][0])).toBe('/api/instruments/NVDA/held-by');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(10);
    expect(rows[0]).toHaveTextContent('VFVFund 020.00%Sep 30, 2026 (as VOO)');
    expect(within(rows[0]).getByRole('link')).toHaveAttribute('href', '/positions/VFV.TO');
    expect(rows[1]).toHaveTextContent('Latest');
    fireEvent.click(screen.getByRole('button', { name: 'Show 2 more' }));
    expect(within(table).getAllByRole('row')).toHaveLength(13);
    expect(screen.queryByRole('button', { name: /more/ })).toBeNull();
  });

  it('says so when none of the funds checked hold it', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ funds: [], checked: 40 }),
    });
    render(<HeldByFunds symbol="TINY" displaySymbol="TINY" />);
    expect(
      await screen.findByText('None of the 40 major ETFs checked here hold TINY.'),
    ).toBeInTheDocument();
  });
});
