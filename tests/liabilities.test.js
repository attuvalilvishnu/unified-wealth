import { describe, expect, it } from 'vitest';
import {
  loanPayoff,
  loanSchedule,
  loanToday,
  parseLoanText,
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
