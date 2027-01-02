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
  source: i === 0 ? 'Vanguard' : i === 1 ? 'Yahoo Finance (top 10)' : null,
  ...(i === 1 ? { topOnly: true } : {}),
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
    expect(String(global.fetch.mock.calls[0][0])).toBe('/api/instruments/NVDA/held-by?v=3');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(10);
    expect(rows[0]).toHaveTextContent('VFVFund 020.00%Sep 30, 2026Vanguard');
    expect(within(rows[0]).getByRole('link')).toHaveAttribute('href', '/positions/VFV.TO');
    expect(rows[1]).toHaveTextContent('Latest top 10Yahoo Finance');
    expect(rows[2]).toHaveTextContent(/Latest$/);
    fireEvent.click(screen.getByRole('button', { name: 'Show 2 more' }));
    expect(within(table).getAllByRole('row')).toHaveLength(13);
    expect(screen.queryByRole('button', { name: /more/ })).toBeNull();
    // Only the ETFs listed in Canada (VFV), or in the US
    fireEvent.click(screen.getByRole('tab', { name: 'Canada 1' }));
    expect(within(table).getAllByRole('row').slice(1)).toHaveLength(1);
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent('VFV');
    fireEvent.click(screen.getByRole('tab', { name: 'US 11' }));
    expect(within(table).getAllByRole('row').slice(1)).toHaveLength(10);
    expect(screen.getByRole('tab', { name: 'US 11' })).toHaveAttribute('aria-selected', 'true');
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
