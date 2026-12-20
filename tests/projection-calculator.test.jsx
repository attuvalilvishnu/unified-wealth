import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import {
  buildReturnProjection,
  deriveCalculatorDefaults,
  monthlyNeededForGoal,
  yearGoalReached,
} from '@/lib/portfolio/projectionCalculator';
import { computeYearlyReturnPct } from '@/lib/portfolio/calculator';
import { CalculatorView } from '@/components/calculator/CalculatorView';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';

describe('Portfolio Return Projection Calculator', () => {
  it('computes 5, 10, 20, 30, and 40-year compounded milestones accurately', () => {
    const result = buildReturnProjection({
      startingBalance: 10000,
      annualContribution: 6000,
      annualReturnPct: 10,
      compounding: 'annual',
    });

    expect(result.milestones.map((m) => m.year)).toEqual([5, 10, 20, 30, 40]);
    const y10 = result.milestones.find((m) => m.year === 10);
    expect(y10.cumulativeContributions).toBeCloseTo(70000, 2);
    expect(y10.endingBalance).toBeGreaterThan(120000);

    const y40 = result.milestones.find((m) => m.year === 40);
    expect(y40.endingBalance).toBeGreaterThan(y10.endingBalance);
  });

  it('includes expected dividend yield with DRIP on vs off and custom maxYears', () => {
    const dripOn = buildReturnProjection({
      startingBalance: 50000,
      annualContribution: 0,
      annualReturnPct: 6,
      dividendYieldPct: 3,
      reinvestDividends: true,
      maxYears: 15,
    });
    const dripOff = buildReturnProjection({
      startingBalance: 50000,
      annualContribution: 0,
      annualReturnPct: 6,
      dividendYieldPct: 3,
      reinvestDividends: false,
      maxYears: 15,
    });

    expect(dripOn.milestones.map((m) => m.year)).toEqual([5, 10, 15]);
    const y15On = dripOn.milestones.find((m) => m.year === 15);
    const y15Off = dripOff.milestones.find((m) => m.year === 15);
    expect(y15On.endingBalance).toBeGreaterThan(y15Off.endingBalance);
    expect(y15On.yearlyDividend).toBeGreaterThan(0);
    expect(y15Off.yearlyDividend).toBeGreaterThan(0);
  });

  it('supports inflation adjustment (real terms)', () => {
    const nominal = buildReturnProjection({
      startingBalance: 50000,
      annualContribution: 10000,
      annualReturnPct: 8,
      adjustForInflation: false,
    });
    const real = buildReturnProjection({
      startingBalance: 50000,
      annualContribution: 10000,
      annualReturnPct: 8,
      inflationPct: 2,
      adjustForInflation: true,
    });

    const nom20 = nominal.milestones.find((m) => m.year === 20);
    const real20 = real.milestones.find((m) => m.year === 20);
    expect(real20.endingBalance).toBeLessThan(nom20.endingBalance);
  });

  it('derives defaults from live summary, snapshots, dividends, and recurring purchases', () => {
    const defaults = deriveCalculatorDefaults({
      summary: {
        totals: {
          totalPortfolioDisplay: 65000,
          unrealizedGainPct: 12.5,
        },
      },
      snapshots: [],
      recurring: {
        allItems: [{ isActive: true, estimatedMonthly: 1000 }],
      },
      contributions: null,
      dividends: {
        totals: {
          portfolioForwardYieldPct: 2.85,
          expectedNextYear: 1852.5,
        },
      },
    });

    expect(defaults.startingBalance).toBe(65000);
    expect(defaults.defaultAnnualReturnPct).toBe(12.5);
    expect(defaults.defaultAnnualContribution).toBe(12000);
    expect(defaults.defaultDividendYieldPct).toBe(2.85);
    expect(defaults.liveExpectedAnnualDividend).toBe(1852.5);
  });

  it('finds the year a goal is reached and what to add each month to reach it sooner', () => {
    const plan = { startingBalance: 10000, annualReturnPct: 7, compounding: 'annual' };
    const { schedule } = buildReturnProjection({ ...plan, annualContribution: 12000, maxYears: 50 });
    const year = yearGoalReached(schedule, 500000);
    expect(schedule[year].endingBalance).toBeGreaterThanOrEqual(500000);
    expect(schedule[year - 1].endingBalance).toBeLessThan(500000);
    expect(yearGoalReached(schedule, 0)).toBeNull();

    const monthly = monthlyNeededForGoal({ ...plan, goal: 500000, years: 15 });
    const reached = (m) =>
      buildReturnProjection({ ...plan, annualContribution: m * 12, maxYears: 15 }).schedule[15].endingBalance;
    expect(reached(monthly)).toBeGreaterThanOrEqual(500000);
    expect(reached(monthly - 2)).toBeLessThan(500000);
    expect(monthlyNeededForGoal({ ...plan, goal: 5000, years: 15 })).toBe(0);
  });

  it('works out the yearly return from dated deposits, counting each for its own time', () => {
    const now = Date.parse('2026-12-20T00:00:00Z');
    const deposit = (date, totalAmount) => ({ transactionType: 'CONTRIBUTION', totalAmount, currency: 'CAD', transactionDate: date });
    // 1,000 two years ago at 10% a year is 1,210; 1,000 one year ago is 1,100
    const pct = computeYearlyReturnPct({
      transactions: [deposit('2024-12-20', 1000), deposit('2025-12-20', 1000)],
      currentValue: 2310,
      now,
    });
    expect(pct).toBeCloseTo(10, 1);
    expect(computeYearlyReturnPct({ transactions: [deposit('2026-06-01', 1000)], currentValue: 1300, now })).toBeNull();
  });

  const account = {
    id: 'acc-1', brokerageName: 'Wealthsimple', accountName: 'TFSA', accountType: 'TFSA',
    currency: 'CAD', cashBalance: 1000, totalBalance: 21000,
  };
  const holding = {
    id: 'h-1', accountId: 'acc-1', brokerageName: 'Wealthsimple', accountName: 'TFSA', accountType: 'TFSA',
    ticker: 'XEQT.TO', quantity: 500, averageCost: 36, currentPrice: 40, currency: 'CAD', marketValue: 20000,
  };
  const renderCalculator = () =>
    render(
      <PreferencesProvider>
        <CalculatorView accounts={[account]} holdings={[holding]} transactions={[]} contributionEntries={[]} fxRate={{ rate: 1.4 }} />
      </PreferencesProvider>
    );

  it('starts from today’s portfolio and answers first: the value in 20 years', () => {
    renderCalculator();
    expect(screen.getByRole('heading', { name: 'Calculator', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('In 20 years')).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Start with' })).toHaveValue(21000);
    expect(screen.getByText('Your portfolio today is $21,000')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /7%\s*Balanced/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('updates the answer, the goal and the table as the plan changes', () => {
    renderCalculator();
    const value = () => screen.getByText('In 20 years').nextSibling.textContent;
    const before = value();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Add each month' }), { target: { value: '2000' } });
    expect(value()).not.toBe(before);

    fireEvent.click(screen.getByRole('button', { name: /^10$/ }));
    expect(screen.getByText('In 10 years')).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(3); // the header, year 5 and year 10
    fireEvent.click(screen.getByRole('button', { name: 'Show every year (10)' }));
    expect(screen.getAllByRole('row')).toHaveLength(11);

    fireEvent.change(screen.getByRole('spinbutton', { name: /Goal/ }), { target: { value: '5000000' } });
    expect(screen.getByText(/^Add \$[\d,]+ a month to reach it in 10 years$/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Use my numbers' }));
    expect(screen.getByText('In 20 years')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use my numbers' })).toBeNull();
  });

  it('keeps the extra settings folded away until asked', () => {
    renderCalculator();
    expect(screen.queryByRole('spinbutton', { name: 'Dividend yield' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    expect(screen.getByRole('spinbutton', { name: 'Dividend yield' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /today’s dollars/ }));
    expect(screen.getByText('In 20 years, in today’s dollars')).toBeInTheDocument();
  });
});
