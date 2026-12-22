import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { calculateCanadianTax } from '@/lib/tax/canadianTax';
import { TaxCalculatorClient } from '@/components/tax/TaxCalculatorClient';

const base = { province: 'ON', employmentIncome: 90000, taxDeducted: 20000, cppPaid: 4034.1, eiPaid: 1077.48 };

describe('tax rules by year', () => {
  it('uses 14.5% for 2025 and 14% for 2026 on the first bracket', () => {
    const lowIncome = { province: 'AB', employmentIncome: 30000 };
    const y25 = calculateCanadianTax({ ...lowIncome, taxYear: 2025 });
    const y26 = calculateCanadianTax({ ...lowIncome, taxYear: 2026 });
    expect(y26.federalTax).toBeLessThan(y25.federalTax);
    // 2025: (30,000 - 16,129 - 1,471) x 14.5%
    expect(y25.federalTax).toBeCloseTo((30000 - 16129 - 1471) * 0.145, 0);
  });

  it('has the 2024 rules: 15% first bracket and its own CPP, EI and Ontario figures', () => {
    const r = calculateCanadianTax({ province: 'AB', employmentIncome: 30000, taxYear: 2024 });
    expect(r.federalTax).toBeCloseTo((30000 - 15705 - 1433) * 0.15, 0);
    const over = calculateCanadianTax({ ...base, taxYear: 2024, cppPaid: 3867.5 + 188 + 500, eiPaid: 1049.12 + 100 });
    expect(over.cppOverpayment).toBe(500);
    expect(over.eiOverpayment).toBeCloseTo(100, 2);
    expect(over.taxYear).toBe(2024);
  });

  it('gives back CPP, CPP2 and EI paid over the year maximum, and deducts the enhanced CPP', () => {
    const r = calculateCanadianTax({ ...base, taxYear: 2025, cppPaid: 4034.1 + 396 + 1000, eiPaid: 1077.48 + 300 });
    expect(r.cppOverpayment).toBe(1000);
    expect(r.eiOverpayment).toBe(300);
    expect(r.cppDeduction).toBeCloseTo(4034.1 / 5.95 + 396, 2);
    expect(r.totalCredits).toBeCloseTo(20000 + 1300, 2);
    expect(r.refundOrOwing).toBeCloseTo(r.totalCredits - r.totalTax, 2);
  });

  it('adds the Ontario health premium and the spouse amount', () => {
    const r = calculateCanadianTax({ ...base, taxYear: 2025 });
    expect(r.healthPremium).toBe(750);
    const withSpouse = calculateCanadianTax({ ...base, taxYear: 2025, claimSpouse: true, spouseNetIncome: 0 });
    expect(withSpouse.federalCredits - r.federalCredits).toBeCloseTo(16129 * 0.145, 1);
    expect(withSpouse.provincialCredits - r.provincialCredits).toBeCloseTo(10823 * 0.0505, 1);
    const partial = calculateCanadianTax({ ...base, taxYear: 2025, claimSpouse: true, spouseNetIncome: 6000 });
    expect(partial.federalCredits - r.federalCredits).toBeCloseTo((16129 - 6000) * 0.145, 1);
  });
});

describe('the notice-style summary', () => {
  it('lists the lines of a notice of assessment with the refund marked CR', () => {
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[]}
        initialSavedDrafts={{
          [new Date().getFullYear()]: { employmentIncome: '90000', taxDeducted: '30000', cppPaid: '5434.10', eiPaid: '1077.48', updatedAt: 1 },
        }}
      />
    );
    for (const line of ['15000', '23600', '26000', '35000', '61500', '42000', '42800', '43500', '43700', '44800', '48200']) {
      expect(screen.getByText(line)).toBeTruthy();
    }
    expect(screen.getByText('Net Ontario tax')).toBeTruthy();
    expect(screen.getByText('CR')).toBeTruthy();
    expect(screen.queryByText('45000')).toBeNull(); // no EI overpaid
  });
});
