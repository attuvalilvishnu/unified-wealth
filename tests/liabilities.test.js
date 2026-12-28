import { describe, expect, it } from 'vitest';
import {
  loanPayoff,
  loanSchedule,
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
