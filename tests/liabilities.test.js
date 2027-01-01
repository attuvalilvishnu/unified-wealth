import { describe, expect, it } from 'vitest';
import {
  loanHistory,
  loanPayoff,
  loanSchedule,
  loanTargetPlan,
  threePaydayDates,
  buildTarget,
  targetProgress,
  extraPaidSoFar,
  loanToday,
  mapLiabilityRow,
  parseLoanText,
  termEndOf,
  totalOwed,
} from '@/lib/portfolio/liabilities';

// Made-up loan figures
const loan = {
  balance: 20000,
  payment: 500,
  paymentFrequency: 'monthly',
  interestRate: 6,
  nextPaymentDate: '2027-01-01',
  asOf: '2026-12-15',
  endDate: '2030-12-01',
  termMonths: 60,
};

describe('parseLoanText', () => {
  it('reads a lender app screen, without the account number', () => {
    const text = [
      'Scotia Plan Loan',
      '1234 5678 9012',
      'Principal balance',
      '$20,000.00',
      'Next payment',
      '$500.00',
      'Payment date',
      'Jan 01, 2027',
      'Payment frequency',
      'Monthly',
      'Interest rate',
      '6.00% Fixed',
      'Current term',
      '5 yrs',
      'Maturity date',
      'Dec 01, 2030',
    ].join('\n');
    const read = parseLoanText(text);
    expect(read).toMatchObject({
      name: 'Scotia Plan Loan',
      lender: 'Scotiabank',
      balance: 20000,
      payment: 500,
      paymentFrequency: 'monthly',
      interestRate: 6,
      termMonths: 60,
      nextPaymentDate: '2027-01-01',
      endDate: '2030-12-01',
    });
    expect(JSON.stringify(read)).not.toContain('5678');
  });
});

describe('loanSchedule', () => {
  it('splits each payment into interest and what pays the loan down', () => {
    const rows = loanSchedule(loan, '2026-12-15');
    expect(rows[0]).toEqual({
      date: '2027-01-01',
      payment: 500,
      interest: 100,
      principal: 400,
      balance: 19600,
      lump: 0,
      regular: 500,
      extra: 0,
    });
    expect(rows[1].interest).toBe(98);
    expect(rows.at(-1).balance).toBe(0);
    expect(rows.at(-1).payment).toBeLessThanOrEqual(500);
  });

  it('takes a lump sum off before the first payment', () => {
    const rows = loanSchedule(loan, '2026-12-15', { extraNow: 2000 });
    expect(rows[0].interest).toBe(90);
  });

  it('gives nothing when the payment does not cover the interest', () => {
    expect(loanSchedule({ ...loan, payment: 50 }, '2026-12-15')).toEqual([]);
  });
});

describe('loanPayoff', () => {
  it('says when the loan is paid off and how much sooner with extra', () => {
    const plan = loanPayoff(loan, '2026-12-15', { extraEach: 100 });
    expect(plan.payments).toBe(loanSchedule(loan, '2026-12-15').length);
    expect(plan.next.interest).toBe(100);
    expect(plan.monthsBeforeTermEnd).toBeGreaterThan(0);
    expect(plan.withExtra.paymentsSooner).toBeGreaterThan(0);
    expect(plan.withExtra.interestSaved).toBeGreaterThan(0);
    expect(plan.withExtra.payments + plan.withExtra.paymentsSooner).toBe(plan.payments);
  });

  it('has no "what if" without extra', () => {
    expect(loanPayoff(loan, '2026-12-15').withExtra).toBeUndefined();
  });
});

describe('loanToday', () => {
  it('keeps the balance current from the payments made since', () => {
    const now = loanToday(loan, '2027-02-10');
    expect(now.paymentsSinceUpdate).toBe(2);
    expect(now.estimated).toBe(true);
    expect(now.balance).toBeCloseTo(19198, 0);
    expect(totalOwed([loan], '2027-02-10')).toBeCloseTo(now.balance, 2);
  });
});

describe('termEndOf', () => {
  it('ends the term its months after the start', () => {
    expect(termEndOf('2025-08-01', 72)).toBe('2031-08-01');
    expect(termEndOf('2024-01-31', 1)).toBe('2024-02-29');
    expect(termEndOf('2024-11-15', 14)).toBe('2026-01-15');
    expect(termEndOf('2025-07-28', 72, '2027-01-01')).toBe('2031-07-01');
    expect(termEndOf('2024-01-15', 1, '2027-01-31')).toBe('2024-02-29');
    expect(termEndOf('', 72)).toBeNull();
    expect(termEndOf('2025-08-01', null)).toBeNull();
  });

  it("fills a saved loan's end from its start and term when none was given", () => {
    const row = {
      id: 'x',
      name: 'Car loan',
      balance: '100',
      start_date: '2025-08-01',
      term_months: 72,
    };
    expect(mapLiabilityRow(row)).toMatchObject({ endDate: '2031-08-01', endEstimated: true });
    expect(mapLiabilityRow({ ...row, end_date: '2031-07-01' })).toMatchObject({
      endDate: '2031-07-01',
      endEstimated: false,
    });
  });
});

describe('extraPaidSoFar', () => {
  it('finds the extra paid from what the schedule says would be owed', () => {
    // Made-up: 24 monthly payments of 500 at 0%, 12 made, owing 4,000 instead of 6,000
    const made = {
      balance: 4000,
      payment: 500,
      paymentFrequency: 'monthly',
      interestRate: 0,
      termMonths: 24,
      nextPaymentDate: '2027-01-01',
      endDate: '2027-12-01',
      asOf: '2026-12-20',
    };
    expect(extraPaidSoFar(made, '2026-12-20')).toEqual({
      amount: 2000,
      paymentsMade: 12,
      interestPaid: 0,
    });
    expect(extraPaidSoFar({ ...made, endDate: null }, '2026-12-20')).toBeNull();
  });
});

describe('loanTargetPlan', () => {
  it('finds the extra each payment, or the lump sum, that closes the loan by a day', () => {
    const goal = loanTargetPlan(loan, '2026-12-15', '2029-12-01');
    expect(goal.payments).toBe(36);
    expect(goal.extraPerYear).toBeCloseTo(goal.extraEach * 12, 2);
    const each = loanSchedule(loan, '2026-12-15', { extraEach: goal.extraEach });
    const lump = loanSchedule(loan, '2026-12-15', { extraNow: goal.lumpNow });
    expect(each.at(-1).date).toBe('2029-12-01');
    expect(lump.at(-1).date).toBe('2029-12-01');
    expect(goal.interestSavedEach).toBeGreaterThan(0);
    expect(goal.interestSavedLump).toBeGreaterThan(goal.interestSavedEach);
  });

  it('needs no extra when the regular payments get there first', () => {
    expect(loanTargetPlan(loan, '2026-12-15', '2040-01-01')).toMatchObject({
      alreadyBy: loanSchedule(loan, '2026-12-15').at(-1).date,
    });
  });

  it('cannot be worked out before the next payment', () => {
    expect(loanTargetPlan(loan, '2026-12-15', '2026-12-20')).toBeNull();
  });
});

describe('payoff targets', () => {
  const goal = loanTargetPlan(loan, '2026-12-15', '2029-12-01');
  const target = buildTarget(loan, '2026-12-15', '2029-12-01', 'each', goal);

  it('splits the extra the plan pays into years, ending at nothing owed', () => {
    expect(target.years.map((y) => y.year)).toEqual([2027, 2028, 2029]);
    expect(target.years[0].extra).toBeCloseTo(goal.extraEach * 12, 2);
    expect(target.years.at(-1).endBalance).toBe(0);
  });

  it('puts a lump sum in the year it is paid', () => {
    const lump = buildTarget(loan, '2026-12-15', '2029-12-01', 'lump', goal);
    expect(lump.years[0]).toMatchObject({ year: 2026, extra: goal.lumpNow });
    expect(lump.years.slice(1).every((y) => y.extra === 0)).toBe(true);
  });

  it('tracks the extra paid each year and whether the loan is ahead or behind', () => {
    // Two regular payments later, the balance kept up without any extra: behind the plan
    const later = { ...loan, target, extraPayments: [] };
    const behind = targetProgress(later, '2027-02-15');
    expect(behind.ahead).toBeLessThan(0);
    expect(behind.years[0]).toMatchObject({ year: 2027, paid: 0, current: true });

    // The extra recorded and taken off the balance: back on the plan
    const paidExtra = round(goal.extraEach * 2);
    const onPlan = {
      ...later,
      balance: round(loanToday(later, '2027-02-15').balance - paidExtra),
      asOf: '2027-02-15',
      extraPayments: [
        { amount: goal.extraEach, paidOn: '2027-01-01' },
        { amount: goal.extraEach, paidOn: '2027-02-01' },
        { amount: 999, paidOn: '2026-11-01' }, // before the target was set: not counted
      ],
    };
    const progress = targetProgress(onPlan, '2027-02-15');
    expect(progress.years[0].paid).toBeCloseTo(paidExtra, 2);
    expect(progress.totalPaid).toBeCloseTo(paidExtra, 2);
    expect(Math.abs(progress.ahead)).toBeLessThan(15);
  });
});

function round(n) {
  return Math.round(n * 100) / 100;
}

describe('equal yearly lump sums', () => {
  it('splits the lump sum into the same amount each year, closing the loan by the day', () => {
    const goal = loanTargetPlan(loan, '2026-12-15', '2029-06-01');
    // One a year, with the first payment of each year; none in what is left of this year
    expect(goal.lumpDates).toEqual(['2027-01-01', '2028-01-01', '2029-01-01']);
    const lumps = goal.lumpDates.map((date) => ({ date, amount: goal.yearlyLump }));
    expect(loanSchedule(loan, '2026-12-15', { lumps }).at(-1).date <= '2029-06-01').toBe(true);
    expect(goal.yearlyLump).toBeLessThan(goal.lumpNow);

    const target = buildTarget(loan, '2026-12-15', '2029-06-01', { lumps });
    expect(target.mode).toBe('yearly');
    expect(target.years.filter((y) => y.extra > 0).map((y) => y.extra)).toEqual([
      goal.yearlyLump,
      goal.yearlyLump,
      goal.yearlyLump,
    ]);
  });

  it('does not count a planned lump sum as late until 30 days after its day', () => {
    const goal = loanTargetPlan(loan, '2026-12-15', '2029-06-01');
    const target = buildTarget(loan, '2026-12-15', '2029-06-01', 'lump', goal);
    const set = { ...loan, target, extraPayments: [] };
    expect(targetProgress(set, '2026-12-15').ahead).toBe(0);
    expect(targetProgress(set, '2027-02-15').ahead).toBeLessThan(-goal.lumpNow + 1);
  });
});

describe('months with three paydays', () => {
  it('finds the third payday of each month that has three, paid every two weeks', () => {
    // Made-up payday: every second Friday from Jan 1, 2027
    expect(threePaydayDates('2027-01-01', '2026-12-28', '2028-12-31')).toEqual([
      '2027-01-29',
      '2027-07-30',
      '2027-12-31',
      '2028-06-30',
      '2028-12-29',
    ]);
    expect(threePaydayDates('', '2026-12-28', '2028-12-31')).toEqual([]);
  });

  it('pays the loan off sooner with an amount in those months, and saves it as a target', () => {
    const lumps = threePaydayDates('2027-01-01', '2026-12-15', '2030-12-31').map((date) => ({
      date,
      amount: 1000,
    }));
    const faster = loanPayoff(loan, '2026-12-15', { lumps }).withExtra;
    expect(faster.paymentsSooner).toBeGreaterThan(0);
    const target = buildTarget(loan, '2026-12-15', faster.paidOffOn, {
      lumps,
      mode: 'paycheque',
      payday: '2027-01-01',
    });
    expect(target).toMatchObject({ mode: 'paycheque', payday: '2027-01-01' });
    expect(target.lumps.every((l) => l.date <= faster.paidOffOn)).toBe(true);
    const progress = targetProgress({ ...loan, target, extraPayments: [] }, '2026-12-15');
    expect(progress.years.find((y) => y.year === 2027).dates).toEqual([
      '2027-01-29',
      '2027-07-30',
      '2027-12-31',
    ]);
  });
});

describe('loanHistory', () => {
  // Made-up loan: $10,000 at 6% a year, $500 a month from Feb 1, with $1,000 extra on Mar 15,
  // saved after it: $10,000 → $9,550 (Feb) → $9,097.75 (Mar) → $8,097.75
  const loan = {
    balance: 8097.75,
    asOf: '2026-03-15',
    startDate: '2026-01-01',
    interestRate: 6,
    payment: 500,
    paymentFrequency: 'monthly',
    nextPaymentDate: '2026-02-01',
    extraPayments: [{ amount: 1000, paidOn: '2026-03-15' }],
  };

  it('lists the payments so far, newest first, ending on what is owed today', () => {
    const { rows, needsStart } = loanHistory(loan, '2026-04-10');
    expect(needsStart).toBe(false);
    expect(rows.map((r) => [r.date, r.kind])).toEqual([
      ['2026-04-01', 'regular'],
      ['2026-03-15', 'extra'],
      ['2026-03-01', 'regular'],
      ['2026-02-01', 'regular'],
    ]);
    // The latest row leaves what is owed today
    expect(rows[0].balance).toBeCloseTo(loanToday(loan, '2026-04-10').balance, 2);
    // Each regular payment: its interest and what it paid down make the payment
    for (const r of rows) expect(r.interest + r.principal).toBeCloseTo(r.payment, 2);
    // The extra payment is all off the loan
    expect(rows[1]).toMatchObject({ payment: 1000, interest: 0, principal: 1000 });
    // The first payment: a month's interest on the $10,000
    expect(rows[3].interest).toBeCloseTo(50, 0);
  });

  it('lists only the recorded extra payments without a start day', () => {
    const { rows, needsStart } = loanHistory({ ...loan, startDate: null }, '2026-04-10');
    expect(needsStart).toBe(true);
    expect(rows).toEqual([
      { date: '2026-03-15', kind: 'extra', payment: 1000, interest: 0, principal: 1000, balance: null },
    ]);
  });
});
