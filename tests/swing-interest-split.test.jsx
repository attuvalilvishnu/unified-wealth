import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { InterestSplit } from '@/components/trading/SwingView';
import { RULES, alignSeries, simulate, summarize } from '@/lib/swing/strategy';

// A made-up stock rising steadily: no buy signals, so every day is all cash
const rising = (n) => {
  const start = Date.UTC(2020, 0, 1);
  return Array.from({ length: n }, (_, i) => ({
    date: new Date(start + i * 86400000).toISOString().slice(0, 10),
    close: 100 + i * 0.1,
  }));
};

it('counts the assumed interest apart: the whole gain on days all in cash', () => {
  const aligned = alignSeries({ AAA: rising(260) }, ['AAA']);
  const run = simulate(aligned, { slots: 3, start: aligned.days[250] });
  expect(run.open).toEqual([]);
  const sum = summarize(run);
  const day = (1 + RULES.cashRate) ** (1 / 252) - 1;
  expect(sum.interestPct).toBeCloseTo(sum.returnPct, 10);
  expect(sum.returnPct).toBeCloseTo(((1 + day) ** 9 - 1) * 100, 10);
});

it('shows trades and the so-called interest apart', () => {
  render(
    <InterestSplit sum={{ returnPct: 0.01, interestPct: 0.01 }} amount={2000} cashRate={0.025} />,
  );
  expect(screen.getByText(/so-called interest \+\$0\.20/)).toBeTruthy();
  expect(screen.getByText(/Trades \+\$0\.00/)).toBeTruthy();
  expect(screen.getByText(/2\.5% a year/)).toBeTruthy();
});

it('shows nothing without interest', () => {
  const { container } = render(
    <InterestSplit sum={{ returnPct: 1, interestPct: 0 }} amount={2000} cashRate={0.025} />,
  );
  expect(container.textContent).toBe('');
});
