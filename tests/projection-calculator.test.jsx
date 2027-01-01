import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import {
  allocateByAccount,
  buildReturnProjection,
  buildSplitProjection,
  deriveCalculatorDefaults,
  respGrantsByYear,
  monthlyNeededForGoal,
  yearGoalReached,
} from '@/lib/portfolio/projectionCalculator';
import { computeYearlyReturnPct } from '@/lib/portfolio/calculator';
import { CalculatorView } from '@/components/calculator/CalculatorView';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { getTfsaAnnualLimit } from '@/lib/portfolio/contributionLimits';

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

  it('grows at exactly the yearly return, adding money each month', () => {
    // 7% a year is 7% a year, not 7% split twelve ways (7.23%)
    const lump = buildReturnProjection({ startingBalance: 10000, annualReturnPct: 7, maxYears: 10 });
    expect(lump.schedule[1].endingBalance).toBeCloseTo(10700, 6);
    expect(lump.schedule[10].endingBalance).toBeCloseTo(10000 * 1.07 ** 10, 6);
    // Money added through the year grows for less than a year
    const monthly = buildReturnProjection({ annualContribution: 1200, annualReturnPct: 7, maxYears: 1 });
    expect(monthly.schedule[1].endingBalance).toBeGreaterThan(1200);
    expect(monthly.schedule[1].endingBalance).toBeLessThan(1200 * 1.07);
  });

  it('puts a yearly amount in at the start of each year, so it grows the whole year', () => {
    const atStart = buildReturnProjection({ annualContribution: 1200, annualReturnPct: 7, contributionTiming: 'yearStart', maxYears: 1 });
    expect(atStart.schedule[1].endingBalance).toBeCloseTo(1284, 6);
    const spread = buildReturnProjection({ annualContribution: 1200, annualReturnPct: 7, maxYears: 1 });
    expect(atStart.schedule[1].endingBalance).toBeGreaterThan(spread.schedule[1].endingBalance);
    // What to add each year for a goal, with the money in at the start of each year
    const perYear = monthlyNeededForGoal({ goal: 100000, years: 10, annualReturnPct: 7, every: 'year' });
    expect(buildReturnProjection({ annualContribution: perYear, annualReturnPct: 7, contributionTiming: 'yearStart', maxYears: 10 }).schedule[10].endingBalance).toBeGreaterThanOrEqual(100000);
    expect(perYear).toBeLessThan(monthlyNeededForGoal({ goal: 100000, years: 10, annualReturnPct: 7 }) * 12);
  });

  it('turns the CAD account limits into USD when the amounts are in USD', () => {
    const limit = getTfsaAnnualLimit(new Date().getFullYear());
    // $20,000 USD a year with no room known: FHSA gets its $8,000 CAD, TFSA the TFSA limit in CAD
    const split = allocateByAccount({ totals: [20000], fhsaPlan: 20000, usdToCad: 1.6 });
    expect(split.FHSA[0]).toBeCloseTo(8000 / 1.6, 6);
    expect(split.TFSA[0]).toBeCloseTo(limit / 1.6, 6);
    expect(split.Other[0]).toBeCloseTo(20000 - 8000 / 1.6 - limit / 1.6, 6);
  });

  it('splits each year’s money: FHSA until it is full, RRSP, the rest to TFSA, then a regular account', () => {
    const split = allocateByAccount({
      totals: Array(5).fill(30000),
      fhsaPlan: 8000,
      rrspPlan: 15000,
      room: { tfsa: 7000, rrsp: 10000, fhsa: 8000, fhsaLifetime: 16000 },
    });
    // RRSP room this year is $10,000, so $5,000 more moves on; TFSA takes this year's room, then
    // the latest CRA limit a year, with what went unused in year 2 carried into year 3
    const limit = getTfsaAnnualLimit(new Date().getFullYear());
    const unused = limit - 7000;
    expect(split.RRSP).toEqual([10000, 15000, 15000, 15000, 15000]);
    // FHSA stops after the last $16,000 of its lifetime limit
    expect(split.FHSA).toEqual([8000, 8000, 0, 0, 0]);
    expect(split.TFSA).toEqual([7000, 7000, limit + unused, limit, limit]);
    expect(split.Other).toEqual([5000, 0, 15000 - limit - unused, 15000 - limit, 15000 - limit]);
    split.TFSA.forEach((_, i) => {
      expect(split.TFSA[i] + split.RRSP[i] + split.FHSA[i] + split.Other[i]).toBe(30000);
    });
    // Unused TFSA room carries over to the next year
    expect(allocateByAccount({ totals: [3000, 12000], room: { tfsa: 7000 } }).TFSA).toEqual([3000, 4000 + getTfsaAnnualLimit(new Date().getFullYear())]);
  });

  it('gives the first 12 months next year’s new room when they reach mostly into next year', () => {
    const room = { tfsa: 2000, rrsp: 3000, fhsa: 0, fhsaLifetime: 24000 };
    const plan = { totals: [30000], fhsaPlan: 8000, rrspPlan: 15000, room };
    // Only this year's room: FHSA is full, RRSP is held to $3,000, TFSA to $2,000
    expect(allocateByAccount(plan)).toEqual({ FHSA: [0], RESP: [0], RRSP: [3000], TFSA: [2000], Other: [25000] });
    // With next year: FHSA gets $8,000, RRSP the plan, TFSA $2,000 + $7,000
    const later = allocateByAccount({ ...plan, withNextYear: true });
    expect(later).toEqual({ FHSA: [8000], RESP: [0], RRSP: [15000], TFSA: [7000], Other: [0] });
    // More to RRSP now takes from TFSA
    expect(allocateByAccount({ ...plan, rrspPlan: 20000, withNextYear: true }).TFSA).toEqual([2000]);
  });

  it('puts RESP money in after the FHSA, up to the $50,000 lifetime limit, with the 20% grant', () => {
    const split = allocateByAccount({
      totals: [20000, 20000, 20000],
      fhsaPlan: 8000,
      respPlan: 5000,
      rrspPlan: 4000,
      room: { tfsa: 7000, fhsa: 8000, fhsaLifetime: 40000, respLifetime: 7000 },
    });
    // $7,000 of lifetime room left: $5,000, then the last $2,000
    expect(split.RESP).toEqual([5000, 2000, 0]);
    expect(split.RRSP).toEqual([4000, 4000, 4000]);
    expect(split.TFSA).toEqual([3000, 6000, 8000]);

    // 20% of what goes in, at most $500 a year and what is left of the $7,200
    expect(respGrantsByYear([2500, 5000, 1000, 2500], 1100)).toEqual([500, 500, 100, 0]);

    // The grant grows in the RESP, but is not money put in
    const plan = buildSplitProjection({
      annualContribution: 2500,
      respPlan: 2500,
      annualReturnPct: 0,
      maxYears: 2,
      contributionTiming: 'yearStart',
    });
    const resp = plan.byAccount.RESP[2];
    expect(resp.cumulativeContributions).toBe(5000);
    expect(resp.cumulativeGrants).toBe(1000);
    expect(resp.endingBalance).toBe(6000);
    expect(plan.schedule[2].endingBalance).toBe(6000);
  });

  it('starts each account’s dividends from its own yield, adding up to today’s total', () => {
    const split = buildSplitProjection({
      starts: { TFSA: 60000, RRSP: 40000, FHSA: 0, Other: 0 },
      perAccount: { TFSA: { dividendYieldPct: 2 }, RRSP: { dividendYieldPct: 0.5 } },
      annualContribution: 0,
      annualReturnPct: 5,
      maxYears: 5,
    });
    expect(split.byAccount.TFSA[0].yearlyDividend).toBeCloseTo(1200, 6);
    expect(split.byAccount.RRSP[0].yearlyDividend).toBeCloseTo(200, 6);
    expect(split.schedule[0].yearlyDividend).toBeCloseTo(1400, 6);
  });

  it('grows each account at its own return, adding up to the total', () => {
    const plan = { starts: { TFSA: 50000, RRSP: 30000, FHSA: 0, Other: 0 }, rrspPlan: 6000, annualContribution: 12000, annualReturnPct: 7, maxYears: 10 };
    const same = buildSplitProjection(plan);
    const single = buildReturnProjection({ startingBalance: 80000, annualContribution: 12000, annualReturnPct: 7, maxYears: 10 });
    expect(same.schedule[10].endingBalance).toBeCloseTo(single.schedule[10].endingBalance, 6);
    const faster = buildSplitProjection({ ...plan, perAccount: { TFSA: { annualReturnPct: 9 } } });
    expect(faster.byAccount.TFSA[10].endingBalance).toBeGreaterThan(same.byAccount.TFSA[10].endingBalance);
    expect(faster.byAccount.RRSP[10].endingBalance).toBeCloseTo(same.byAccount.RRSP[10].endingBalance, 6);
    const sum = ['TFSA', 'RRSP', 'FHSA', 'Other'].reduce((acc, name) => acc + faster.byAccount[name][10].endingBalance, 0);
    expect(faster.schedule[10].endingBalance).toBeCloseTo(sum, 6);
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

  const result = () => within(screen.getByRole('region', { name: 'Where it could be' }));
  const openPlan = () => {
    fireEvent.click(screen.getByRole('button', { name: /Edit plan/ }));
    return within(screen.getByRole('dialog', { name: 'Your plan' }));
  };

  it('adds nothing until an amount is typed or the suggestion is picked, with nothing to go by', () => {
    renderCalculator();
    const plan = openPlan();
    const add = () => plan.getByRole('spinbutton', { name: 'Add each year' });
    expect(add()).toHaveValue(0);
    expect(plan.getByText(/Nothing added yet/)).toBeInTheDocument();
    fireEvent.click(plan.getByRole('button', { name: 'Use a suggested $12,000 a year' }));
    expect(add()).toHaveValue(12000);
    expect(plan.queryByText(/Nothing added yet/)).toBeNull();
    // A month at a time it is offered as a month.
    fireEvent.change(add(), { target: { value: '0' } });
    fireEvent.click(plan.getByRole('button', { name: 'Each month' }));
    fireEvent.click(plan.getByRole('button', { name: 'Use a suggested $1,000 a month' }));
    expect(plan.getByRole('spinbutton', { name: 'Add each month' })).toHaveValue(1000);
  });

  it('starts from today’s portfolio and answers first: the value in 20 years', () => {
    renderCalculator();
    expect(screen.getByRole('heading', { name: 'Calculator', level: 1 })).toBeInTheDocument();
    expect(result().getByText('In 20 years')).toBeInTheDocument();
    // The plan in one line, with the inputs out of the way until asked for
    expect(screen.getByRole('button', { name: /\$21,000 today.*7%.*20 years.*Edit plan/ })).toBeInTheDocument();
    expect(screen.queryByRole('spinbutton', { name: 'Start with' })).toBeNull();

    const plan = openPlan();
    expect(plan.getByRole('spinbutton', { name: 'Start with' })).toHaveValue(21000);
    expect(plan.getByText(/^Your portfolio today is \$21,000\. From your portfolio/)).toBeInTheDocument();
    expect(plan.getByRole('button', { name: /7%\s*Balanced/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('updates the answer, the goal and the table as the plan changes', async () => {
    renderCalculator();
    const value = () => result().getByText(/^In \d+ years$/).parentElement.nextSibling.textContent;
    const before = value();
    const plan = openPlan();
    const live = () => plan.getByText(/^In \d+ years$/).nextSibling.textContent;
    expect(live()).toBe(before);
    fireEvent.change(plan.getByRole('spinbutton', { name: 'Add each year' }), { target: { value: '2000' } });
    expect(value()).not.toBe(before);
    expect(live()).toBe(value());

    fireEvent.click(plan.getByRole('button', { name: /^10$/ }));
    expect(result().getByText('In 10 years')).toBeInTheDocument();
    expect(within(result().getAllByRole('table')[0]).getAllByRole('row')).toHaveLength(3); // the header, year 5 and year 10
    fireEvent.click(result().getByRole('button', { name: 'Show every year (10)' }));
    expect(within(result().getAllByRole('table')[0]).getAllByRole('row')).toHaveLength(11);

    // A goal from the choices, or any amount typed
    fireEvent.click(plan.getByRole('button', { name: 'Goal 5M' }));
    expect(plan.getByRole('spinbutton', { name: 'Goal' })).toHaveValue(5000000);
    expect(result().getByText(/^Add \$[\d,.]+[KM]? a year to reach it in 10 years$/)).toBeInTheDocument();
    expect(result().getByText('Goal of $5M')).toBeInTheDocument();
    fireEvent.change(plan.getByRole('spinbutton', { name: 'Goal' }), { target: { value: '750000' } });
    expect(plan.getByRole('button', { name: 'Goal 5M' })).toHaveAttribute('aria-pressed', 'false');
    expect(result().getByText('Goal of $750K')).toBeInTheDocument();
    fireEvent.click(plan.getByRole('button', { name: 'Goal 1M' }));
    fireEvent.click(plan.getByRole('button', { name: 'Goal 1M' }));
    expect(result().queryByText(/^Goal of/)).toBeNull();
    fireEvent.click(plan.getByRole('button', { name: 'Goal 5M' }));

    fireEvent.click(plan.getByRole('button', { name: 'Reset' }));
    expect(result().getByText('In 20 years')).toBeInTheDocument();
  });

  it('adds money each month or each year, carrying the amount over', () => {
    renderCalculator();
    fireEvent.click(result().getByRole('button', { name: 'Exact amounts' }));
    const plan = openPlan();
    // Each year is the default
    expect(plan.getByRole('button', { name: 'Each year' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(plan.getByRole('button', { name: 'Each month' }));
    fireEvent.change(plan.getByRole('spinbutton', { name: 'Add each month' }), { target: { value: '500' } });
    const monthlyValue = result().getByText('In 20 years').parentElement.nextSibling.textContent;
    fireEvent.click(plan.getByRole('button', { name: 'Each year' }));
    expect(plan.getByRole('spinbutton', { name: 'Add each year' })).toHaveValue(6000);
    expect(plan.getByText(/start of each year/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /\$6,000 a year/ })).toBeInTheDocument();
    // The same $6,000, all in January, grows a little more
    const toNumber = (text) => Number(text.replace(/[^\d.]/g, ''));
    expect(toNumber(result().getByText('In 20 years').parentElement.nextSibling.textContent)).toBeGreaterThan(toNumber(monthlyValue));
    fireEvent.change(plan.getByRole('spinbutton', { name: 'Goal' }), { target: { value: '5000000' } });
    expect(result().getByText(/^Add \$[\d,]+ a year to reach it in 20 years$/)).toBeInTheDocument();
    fireEvent.click(plan.getByRole('button', { name: 'Each month' }));
    expect(plan.getByRole('spinbutton', { name: 'Add each month' })).toHaveValue(500);
  });

  it('splits the plan by account, with each account’s own return and value', () => {
    renderCalculator();
    fireEvent.click(result().getByRole('button', { name: 'Exact amounts' }));
    const plan = openPlan();
    expect(result().queryByRole('region', { name: 'By account' })).toBeNull();
    fireEvent.click(plan.getByRole('checkbox', { name: 'Split by account' }));
    expect(plan.getByRole('spinbutton', { name: 'FHSA each year' })).toBeInTheDocument();
    expect(plan.getByRole('spinbutton', { name: 'RRSP each year' })).toBeInTheDocument();
    expect(plan.getByText(/Stops when it’s full/)).toBeInTheDocument();
    // More to RRSP leaves less over the limits, shown as it changes
    const over = () => plan.getByText('Over the limits, to a regular account').nextSibling.textContent;
    fireEvent.change(plan.getByRole('spinbutton', { name: 'Add each year' }), { target: { value: '24000' } });
    const overBefore = over();
    fireEvent.change(plan.getByRole('spinbutton', { name: 'RRSP each year' }), { target: { value: '5000' } });
    expect(over()).not.toBe(overBefore);
    const byAccount = () => within(result().getByRole('region', { name: 'By account' }));
    const tfsaRow = () => byAccount().getByText('TFSA').closest('li');
    const tfsaValue = () => tfsaRow().querySelector('strong').textContent;
    const before = tfsaValue();
    const total = result().getByText('In 20 years').parentElement.nextSibling.textContent;
    fireEvent.change(plan.getByRole('spinbutton', { name: 'TFSA expected return a year' }), { target: { value: '9' } });
    expect(tfsaValue()).not.toBe(before);
    expect(result().getByText('In 20 years').parentElement.nextSibling.textContent).not.toBe(total);
    expect(byAccount().getByText(/RRSP withdrawals are taxed/)).toBeInTheDocument();
    // Put in counts money contributed, never growth already made
    expect(within(tfsaRow()).getByText(/^\$[\d,]+ put in$/)).toBeInTheDocument();
    // How much each account grew over what went in
    expect(within(tfsaRow()).getByText(/^\+[\d,]+%$/)).toBeInTheDocument();
    // Dividends for each account, adding up to the total
    expect(within(tfsaRow()).getByText(/^\$[\d,]+ a year$/)).toBeInTheDocument();
    expect(within(tfsaRow()).getByText(/^\$[\d,]+ a month$/)).toBeInTheDocument();
    const amount = (text) => Number(text.replace(/[^\d.]/g, ''));
    const perAccount = byAccount()
      .getAllByText(/^\$[\d,]+ a year$/)
      .reduce((sum, el) => sum + amount(el.textContent), 0);
    const totalDividends = amount(result().getByText('Dividends a year then').nextSibling.textContent);
    expect(Math.abs(perAccount - totalDividends)).toBeLessThanOrEqual(4);
    expect(result().getByText(/put in · \+.* growth \(\+[\d,]+%\)/)).toBeInTheDocument();
  });

  it('rounds amounts years from now, with exact ones on request', () => {
    renderCalculator();
    const value = () => result().getByText('In 20 years').parentElement.nextSibling.textContent;
    expect(value()).toMatch(/^\$\d+(\.\d+)?[KM]$/);
    fireEvent.click(result().getByRole('button', { name: 'Exact amounts' }));
    expect(value()).toMatch(/^\$\d{1,3}(,\d{3})+$/);
    expect(result().getByRole('button', { name: 'Rounded' })).toHaveAttribute('aria-pressed', 'true');
    // Today's value stays exact either way
    expect(screen.getByRole('button', { name: /\$21,000 today/ })).toBeInTheDocument();
  });

  it('blocks saving when an account is over its room, and warns when money goes past all limits', () => {
    renderCalculator();
    const plan = openPlan();
    fireEvent.click(plan.getByRole('checkbox', { name: 'Split by account' }));
    const fhsa = plan.getByRole('spinbutton', { name: 'FHSA each year' });
    // FHSA can take at most $16,000 in the next 12 months here (this year's $8,000 + next year's)
    fireEvent.change(fhsa, { target: { value: '20000' } });
    expect(fhsa).toHaveAttribute('aria-invalid', 'true');
    expect(plan.getByRole('alert')).toHaveTextContent(/Over your FHSA room: up to \$16,000/);
    expect(plan.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(plan.getByText(/FHSA is over the room\. Lower it to save/)).toBeInTheDocument();

    fireEvent.change(fhsa, { target: { value: '8000' } });
    expect(plan.queryByRole('alert')).toBeNull();
    expect(plan.getByRole('button', { name: 'Save' })).toBeEnabled();

    // More than all the accounts can take is allowed, with a warning
    fireEvent.change(plan.getByRole('spinbutton', { name: 'Add each year' }), { target: { value: '90000' } });
    expect(plan.getByText(/More than your TFSA, RRSP, FHSA and RESP can take\. You can still save/)).toBeInTheDocument();
    expect(plan.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('takes the return from a saved mix, for the plan or one account, and says how short its past is', () => {
    const mixes = [
      { id: 'mix-g', name: 'Growth', rows: [], returnPct: 14.3, yieldPct: 1, months: 73, from: '2020-11', to: '2026-11', account: 'TFSA' },
      { id: 'mix-r', name: 'For school', rows: [], returnPct: 6.2, yieldPct: 2, months: 240, account: 'RESP' },
    ];
    render(
      <PreferencesProvider>
        <CalculatorView accounts={[account]} holdings={[holding]} transactions={[]} contributionEntries={[]} fxRate={{ rate: 1.4 }} savedMixes={mixes} />
      </PreferencesProvider>
    );
    const plan = openPlan();
    fireEvent.click(plan.getByRole('button', { name: /14\.3%\s*Growth/ }));
    expect(plan.getByRole('spinbutton', { name: 'Expected return a year' })).toHaveValue(14.3);
    expect(plan.getByRole('button', { name: /14\.3%\s*Growth/ })).toHaveAttribute('aria-pressed', 'true');
    expect(plan.getByRole('note')).toHaveTextContent(/Growth: what it made a year over 6 years 1 month \(Nov 2020 to Nov 2026\).*short stretch/);
    // A preset again: the mix is no longer the source
    fireEvent.click(plan.getByRole('button', { name: /7%\s*Balanced/ }));
    expect(plan.queryByRole('note')).toBeNull();

    // One account: the RESP takes the mix made for it
    fireEvent.click(plan.getByRole('checkbox', { name: 'Split by account' }));
    fireEvent.change(plan.getByRole('spinbutton', { name: 'Add each year' }), { target: { value: '12000' } });
    fireEvent.click(plan.getByRole('button', { name: 'Saving for a child? Add an RESP' }));
    const pickResp = plan.getByRole('combobox', { name: 'RESP return from a saved mix' });
    // Made for an RESP first
    expect(within(pickResp).getAllByRole('option')[1]).toHaveTextContent('For school · 6.2%');
    fireEvent.change(pickResp, { target: { value: 'mix-r' } });
    expect(plan.getByRole('spinbutton', { name: 'RESP expected return a year' })).toHaveValue(6.2);
    expect(plan.getByRole('note')).toHaveTextContent(/For school: what it made a year over 20 years/);
    // The plan's 7% for the TFSA, 6.2% for the RESP: together a little under 7%
    const together = plan
      .getAllByRole('status')
      .find((el) => /Together, your accounts make about/.test(el.textContent));
    expect(together).toHaveTextContent(/RESP has its own return, the rest 7%, RESP grants included\./);
    const blended = Number(together.querySelector('strong').textContent.match(/[\d.]+/)[0]);
    expect(blended).not.toBe(7);
  });

  it('plans an RESP in the split, with its grant, when asked', () => {
    renderCalculator();
    const plan = openPlan();
    fireEvent.click(plan.getByRole('checkbox', { name: 'Split by account' }));
    // No RESP account here: offered, not shown
    expect(plan.queryByRole('spinbutton', { name: 'RESP each year' })).toBeNull();
    fireEvent.change(plan.getByRole('spinbutton', { name: 'Add each year' }), { target: { value: '12000' } });
    fireEvent.click(plan.getByRole('button', { name: 'Saving for a child? Add an RESP' }));
    expect(plan.getByRole('spinbutton', { name: 'RESP each year' })).toHaveValue(2500);
    expect(plan.getByText(/Grant: \+\$500 a year on top \(20%, up to \$500 on \$2,500\)/)).toBeInTheDocument();
    const byAccount = within(screen.getByRole('region', { name: 'By account' }));
    expect(byAccount.getByText('RESP')).toBeInTheDocument();
    expect(byAccount.getByText(/in grants/)).toBeInTheDocument();
  });

  it('gives the same dividends split or not', () => {
    renderCalculator();
    fireEvent.click(result().getByRole('button', { name: 'Exact amounts' }));
    const dividends = () => result().getByText('Dividends a year then').nextSibling.textContent;
    const whole = dividends();
    const plan = openPlan();
    fireEvent.click(plan.getByRole('checkbox', { name: 'Split by account' }));
    expect(dividends()).toBe(whole);
  });

  it('keeps the extra settings folded away until asked', () => {
    renderCalculator();
    const plan = openPlan();
    expect(plan.queryByRole('spinbutton', { name: 'Dividend yield' })).toBeNull();
    fireEvent.click(plan.getByRole('button', { name: 'More options' }));
    expect(plan.getByRole('spinbutton', { name: 'Dividend yield' })).toBeInTheDocument();
    expect(plan.queryByText('Growth added')).toBeNull();
    fireEvent.click(plan.getByRole('checkbox', { name: /today’s dollars/ }));
    expect(result().getByText('In 20 years, in today’s dollars')).toBeInTheDocument();
  });

  it('closes the plan with the close button, the backdrop or Escape, keeping the changes', async () => {
    renderCalculator();
    const plan = openPlan();
    fireEvent.change(plan.getByRole('spinbutton', { name: 'Add each year' }), { target: { value: '900' } });
    fireEvent.click(plan.getByRole('button', { name: 'Close plan' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('button', { name: /\$900 a year.*Not saved/ })).toBeInTheDocument();

    openPlan();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('saves the chosen plan, never today’s value or dividend yield, and resets back to it', async () => {
    const fetchMock = vi.fn(async (url, init) => ({
      ok: true,
      json: async () => ({ calculatorPlan: { yearly: 1500, years: 25 } }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      renderCalculator();
      const plan = openPlan();
      expect(plan.getByRole('button', { name: 'Save' })).toBeDisabled();
      // Today's value can be tried but not saved
      fireEvent.change(plan.getByRole('spinbutton', { name: 'Start with' }), { target: { value: '50000' } });
      expect(plan.getByText('Not saved')).toBeInTheDocument();
      expect(plan.getByRole('button', { name: 'Save' })).toBeDisabled();

      fireEvent.change(plan.getByRole('spinbutton', { name: 'Add each year' }), { target: { value: '1500' } });
      fireEvent.change(plan.getByRole('slider', { name: 'Years' }), { target: { value: '25' } });
      fireEvent.click(plan.getByRole('button', { name: 'Save' }));
      // Saving closes the panel; the plan line then says it is saved
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(screen.getByRole('button', { name: /Not saved/ })).toBeInTheDocument();

      const body = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(body.calculatorPlan.plan).toEqual({ yearly: 1500, years: 25 });
      expect(body.calculatorPlan.plan).not.toHaveProperty('startingBalance');
      expect(body.calculatorPlan.plan).not.toHaveProperty('dividendYieldPct');

      // Today's value is still only for now (so the plan line still says Not saved); Reset closes
      // the panel and brings back the portfolio's value, keeping the saved plan
      let again = openPlan();
      expect(again.getByRole('spinbutton', { name: 'Start with' })).toHaveValue(50000);
      fireEvent.click(again.getByRole('button', { name: 'Reset' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(screen.getByRole('button', { name: /Saved/ })).toBeInTheDocument();
      again = openPlan();
      expect(again.getByRole('spinbutton', { name: 'Start with' })).toHaveValue(21000);
      expect(again.getByRole('spinbutton', { name: 'Add each year' })).toHaveValue(1500);
      expect(result().getByText('In 25 years')).toBeInTheDocument();
      expect(again.getByText('Saved plan')).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('only counts a value as changed when it differs, so typing it back turns Save off', () => {
    renderCalculator();
    const plan = openPlan();
    const yearly = plan.getByRole('spinbutton', { name: 'Add each year' });
    const original = yearly.value;
    fireEvent.change(yearly, { target: { value: '9999' } });
    expect(plan.getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(plan.getByText('Not saved')).toBeInTheDocument();
    fireEvent.change(yearly, { target: { value: original } });
    expect(plan.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(plan.getByRole('button', { name: 'Reset' })).toBeDisabled();
    expect(plan.queryByText('Not saved')).toBeNull();
    // Picking the chosen return again, or switching a box off and on, is no change either
    fireEvent.click(plan.getByRole('button', { name: /9%\s*Growth/ }));
    fireEvent.click(plan.getByRole('button', { name: /7%\s*Balanced/ }));
    fireEvent.click(plan.getByRole('checkbox', { name: 'Split by account' }));
    fireEvent.click(plan.getByRole('checkbox', { name: 'Split by account' }));
    expect(plan.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('starts from a saved plan and can clear it', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ calculatorPlan: null }) }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      render(
        <PreferencesProvider>
          <CalculatorView
            accounts={[account]}
            holdings={[holding]}
            transactions={[]}
            contributionEntries={[]}
            fxRate={{ rate: 1.4 }}
            savedPlans={{ 'ALL:CAD': { returnPct: 9, years: 30 } }}
          />
        </PreferencesProvider>
      );
      expect(result().getByText('In 30 years')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /9%.*Saved/ })).toBeInTheDocument();
      const plan = openPlan();
      fireEvent.click(plan.getByRole('button', { name: 'Clear saved plan' }));
      await waitFor(() => expect(result().getByText('In 20 years')).toBeInTheDocument());
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ calculatorPlan: { key: 'ALL:CAD', plan: null } });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('value milestones', () => {
  it('says which values are reached, the year the plan gets to the next ones, and stops at one past', async () => {
    const { valueMilestones } = await import('@/components/calculator/CalculatorView');
    const schedule = [0, 1, 2, 3].map((year) => ({ year, endingBalance: [120000, 260000, 600000, 900000][year] }));
    expect(valueMilestones(schedule, 3)).toEqual([
      { value: 100000, reached: true },
      { value: 250000, year: 1 },
      { value: 500000, year: 2 },
      { value: 1000000, year: null },
    ]);
  });
});
