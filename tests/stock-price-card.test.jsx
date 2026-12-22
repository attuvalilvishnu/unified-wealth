import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allTimeChange, gainSinceBought, StockPriceCard } from '@/components/dashboard/SmallCards';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { optionsOf, readDashboardLayout } from '@/lib/portfolio/dashboardLayout';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push() {}, refresh() {}, prefetch() {} }),
  usePathname: () => '/dashboard',
  useSearchParams: () => new URLSearchParams(),
}));

// Made-up closes: 40 at the first, 60 now.
const HISTORY = [
  { date: '2025-05-01', close: 40 },
  { date: '2025-06-13', close: 50 },
  { date: '2025-06-16', close: 52 },
  { date: '2026-06-12', close: 60 },
];
const HELD = [
  { ticker: 'ABC', quantity: 2, marketValueDisplay: 120, unrealizedGainDisplay: 20, costBasisReliable: true },
  { ticker: 'ABC', quantity: 1, marketValueDisplay: 60, unrealizedGainDisplay: 10, costBasisReliable: true },
];

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) =>
      String(url).startsWith('/api/instruments/quotes')
        ? Response.json({ quotes: { XYZ: { price: 60, currency: 'USD', dayChangePct: 1.5 } } })
        : Response.json({ history: HISTORY.map((p) => ({ ...p, date: p.date })) })
    )
  );
});
afterEach(() => vi.unstubAllGlobals());

const show = (props) =>
  render(
    <PreferencesProvider initialUser={{ id: 'u' }}>
      <StockPriceCard {...props} />
    </PreferencesProvider>
  );

describe('the stock price card change', () => {
  it('works out the change since the first price there is', () => {
    expect(allTimeChange(HISTORY)).toEqual({ pct: 50, since: '2025' });
    expect(allTimeChange([{ date: '2025-01-02', close: 0 }, ...HISTORY.slice(1)]).pct).toBeCloseTo(20);
    expect(allTimeChange(HISTORY.slice(3))).toBeNull();
    expect(allTimeChange()).toBeNull();
  });

  it('works out the gain since bought over every holding of the stock', () => {
    const result = gainSinceBought(HELD);
    expect(result.gain).toBe(30);
    expect(result.pct).toBeCloseTo(20);
    expect(gainSinceBought([{ ...HELD[0], costBasisReliable: false }])).toBeNull();
    expect(gainSinceBought([])).toBeNull();
  });

  it('is a setting of the card, today unless picked', () => {
    const id = 'price~ab1';
    const read = (change) => readDashboardLayout({ isMine: true, order: [id], options: { [id]: { change } } });
    expect(optionsOf(read('both'), id).change).toBe('both');
    expect(optionsOf(read(undefined), id).change).toBe('today');
    expect(optionsOf(read('x'), id).change).toBe('today');
  });

  it('shows today only by default', async () => {
    show({ symbol: 'XYZ' });
    expect(await screen.findByText('today', { exact: false })).toBeInTheDocument();
    expect(screen.queryByText(/since/)).toBeNull();
    expect(fetch).not.toHaveBeenCalledWith('/api/instruments/XYZ');
  });

  it('shows the gain since bought for a stock that is held', () => {
    show({ symbol: 'ABC', change: 'all', holdings: HELD });
    expect(screen.getByText(/since you bought/)).toBeInTheDocument();
    expect(screen.getByText('+20.00%')).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalledWith('/api/instruments/ABC');
  });

  it('shows the change since its first price for a stock that is not held, with today too when both', async () => {
    show({ symbol: 'XYZ', change: 'both' });
    expect(await screen.findByText(/since 2025/)).toBeInTheDocument();
    expect(screen.getByText('+50.00%')).toBeInTheDocument();
    expect(screen.getByText('+1.50%')).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith('/api/instruments/XYZ');
  });
});
