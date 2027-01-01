import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DividendForecast, forecastSlices } from '@/components/dividends/DividendForecast';

const fmt = (v) => `$${v.toFixed(2)}`;
const SYMBOLS = [
  { symbol: 'AAA', expectedAnnual: 2000, cadence: 'Monthly' },
  { symbol: 'BBB', expectedAnnual: 1387, cadence: 'Quarterly' },
  { symbol: 'NOPE', expectedAnnual: 0 },
];

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('forecastSlices', () => {
  it('gives every paying holding its own slice, biggest first', () => {
    const many = Array.from({ length: 7 }, (_, i) => ({
      symbol: `S${i}`,
      expectedAnnual: 10 + i * 10,
    }));
    const { slices, total } = forecastSlices(many);
    expect(total).toBe(280);
    expect(slices.map((s) => s.label)).toEqual(['S6', 'S5', 'S4', 'S3', 'S2', 'S1', 'S0']);
    expect(slices.reduce((sum, s) => sum + s.share, 0)).toBeCloseTo(1);
  });

  it('is empty when nothing pays', () => {
    expect(forecastSlices([{ symbol: 'X', expectedAnnual: 0 }]).slices).toEqual([]);
  });
});

describe('DividendForecast', () => {
  it('shows a month on average by default, and switches period', () => {
    window.localStorage.setItem('uw_dividend_forecast_period', 'day');
    render(<DividendForecast symbols={SYMBOLS} formatAmount={fmt} />);
    // 3387 a year / 12 (a period saved before Monthly was the default is not used)
    expect(screen.getByText('$282.25')).toBeTruthy();
    expect(screen.getByText('on average')).toBeTruthy();
    expect(screen.getByText('Based on what you hold today')).toBeTruthy();
    expect(screen.queryByText('NOPE')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Forecast period/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Daily' }));
    // 3387 / 365
    expect(screen.getByText('$9.28')).toBeTruthy();
    expect(window.localStorage.getItem('uw_dividend_forecast_period_v2')).toBe('day');

    fireEvent.click(screen.getByRole('button', { name: /Forecast period/i }));
    fireEvent.click(screen.getByRole('option', { name: 'Yearly' }));
    expect(screen.queryByText('on average')).toBeNull();
    const row = screen.getAllByRole('link')[0];
    expect(row.getAttribute('href')).toBe('/positions/AAA');
    expect(within(row).getByText('$2000.00')).toBeTruthy();
  });

  it('remembers the chosen period', () => {
    window.localStorage.setItem('uw_dividend_forecast_period_v2', 'week');
    render(<DividendForecast symbols={SYMBOLS} formatAmount={fmt} />);
    expect(screen.getByText('$65.13')).toBeTruthy();
  });

  it('shows nothing when no holding pays', () => {
    const { container } = render(<DividendForecast symbols={[]} formatAmount={fmt} />);
    expect(container.innerHTML).toBe('');
  });

  it('lists five, then shows all, and goes back to the ring on Show less', () => {
    const many = Array.from({ length: 7 }, (_, i) => ({
      symbol: `S${i}`,
      securityName: `Fund ${i}`,
      expectedAnnual: 700 - i * 100,
    }));
    const scrolled = vi.fn();
    window.scrollTo = scrolled;
    render(<DividendForecast symbols={many} formatAmount={fmt} />);
    expect(screen.getByText('Fund 4')).toBeTruthy();
    expect(screen.queryByText('Fund 5')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all (7)' }));
    expect(screen.getByText('Fund 6')).toBeTruthy();

    // Scrolled down: the card's top is above the screen
    const card = screen
      .getByRole('img', { name: 'Dividend forecast by holding' })
      .closest('div[class]').parentElement.parentElement;
    card.getBoundingClientRect = () => ({ top: -300 });
    fireEvent.click(screen.getByRole('button', { name: 'Show less' }));
    expect(screen.queryByText('Fund 6')).toBeNull();
    expect(scrolled).toHaveBeenCalled();
  });

  it('leaves out a label that would sit on a bigger one', () => {
    const { slices } = forecastSlices([
      { symbol: 'BIG', expectedAnnual: 900 },
      { symbol: 'A', expectedAnnual: 40 },
      { symbol: 'B', expectedAnnual: 35 },
      { symbol: 'C', expectedAnnual: 25 },
    ]);
    const labelled = slices.filter((s) => s.labelled).map((s) => s.label);
    expect(labelled).toContain('BIG');
    expect(labelled).toContain('A');
    expect(labelled).not.toContain('B');
  });
});
