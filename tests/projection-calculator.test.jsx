import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import {
  buildReturnProjection,
  deriveCalculatorDefaults,
} from '@/lib/portfolio/projectionCalculator';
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

  it('renders CalculatorView with adjustable years, dividend yield, and year-by-year table', () => {
    render(
      <PreferencesProvider>
        <CalculatorView
          accounts={[
            {
              id: 'acc-1',
              brokerageName: 'Wealthsimple',
              accountName: 'TFSA',
              accountType: 'TFSA',
              currency: 'CAD',
              cashBalance: 1000,
              totalBalance: 21000,
            },
          ]}
          holdings={[
            {
              id: 'h-1',
              accountId: 'acc-1',
              brokerageName: 'Wealthsimple',
              accountName: 'TFSA',
              accountType: 'TFSA',
              ticker: 'XEQT.TO',
              quantity: 500,
              averageCost: 36,
              currentPrice: 40,
              currency: 'CAD',
              marketValue: 20000,
            },
          ]}
          transactions={[]}
          snapshots={[]}
          contributionEntries={[]}
          fxRate={{ rate: 1.4 }}
        />
      </PreferencesProvider>
    );

    expect(screen.getByText('Portfolio Return Calculator')).toBeInTheDocument();
    expect(screen.getByText('5 Years')).toBeInTheDocument();
    expect(screen.getAllByText('40 Years').length).toBeGreaterThanOrEqual(1);

    const yearsInput = screen.getByLabelText('Projection Horizon Years');
    fireEvent.change(yearsInput, { target: { value: '15' } });
    expect(yearsInput).toHaveValue(15);
    expect(screen.getAllByText('15 Years').length).toBeGreaterThanOrEqual(1);

    const divInput = screen.getByLabelText('Expected Dividend Yield Percentage');
    fireEvent.change(divInput, { target: { value: '3.5' } });
    expect(divInput).toHaveValue(3.5);

    fireEvent.click(screen.getByRole('button', { name: 'Year by Year (1–15Y)' }));
    expect(screen.getByText('Year 1')).toBeInTheDocument();
    expect(screen.getAllByText('Year 15').length).toBeGreaterThanOrEqual(2);
  });
});
