import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TaxCalculatorClient } from '@/components/tax/TaxCalculatorClient';
import { albertaChildFamilyBenefit, bcFamilyBenefit } from '@/lib/tax/provincialBenefits';

describe('BC family benefit', () => {
  it('takes 4% of income over the threshold, down to the minimum', () => {
    // (145.83 + 91.66) × 12 = 2,849.88, less 4% of (50,000 − 30,176) = 792.96
    expect(bcFamilyBenefit({ baseYear: 2025, afni: 50000, children: 2 })).toMatchObject({ yearly: 2056.92, monthly: 171.41 });
    // At 70,000 (2,849.88 − 1,592.96 = 1,256.92) the minimum, (64.58 + 62.50) × 12 = 1,524.96, is more
    expect(bcFamilyBenefit({ baseYear: 2025, afni: 70000, children: 2 }).yearly).toBe(1524.96);
  });

  it('adds the single parent’s amount, and reduces the minimum over the upper threshold', () => {
    // (145.83 + 41.66) × 12
    expect(bcFamilyBenefit({ baseYear: 2025, afni: 20000, children: 1, singleParent: true }).yearly).toBe(2249.88);
    // 64.58 × 12 = 774.96, less 4% of (100,000 − 96,562) = 137.52
    expect(bcFamilyBenefit({ baseYear: 2025, afni: 100000, children: 1 }).yearly).toBe(637.44);
    expect(bcFamilyBenefit({ baseYear: 2025, afni: 200000, children: 1 }).yearly).toBe(0);
  });

  it('uses each base year’s table, and the last one after', () => {
    // 2023: 182.33 × 12 with the bonus
    expect(bcFamilyBenefit({ baseYear: 2023, afni: 20000, children: 1 }).yearly).toBe(2187.96);
    expect(bcFamilyBenefit({ baseYear: 2026, afni: 20000, children: 1 })).toMatchObject({ estimate: true, tableYear: 2025 });
  });
});

describe('Alberta child and family benefit', () => {
  it('reduces the base component in a straight line between the thresholds, plus the working component', () => {
    // Base: 2,293 × (1 − 6,884 / 18,999) = 1,462.17; working: 15% of 17,240, at most 782 + 712
    const ab = albertaChildFamilyBenefit({ baseYear: 2025, afni: 35000, children: 2, workingIncome: 20000 });
    expect(ab).toMatchObject({ base: 1462.17, working: 1494, yearly: 2956.17, quarterly: 739.04, workingReduced: false });
  });

  it('phases the working component in at 15% over $2,760', () => {
    expect(albertaChildFamilyBenefit({ baseYear: 2025, afni: 10000, children: 1, workingIncome: 5760 }).working).toBe(450);
  });

  it('pays no base component at the upper threshold, and leaves out the working component over it', () => {
    expect(albertaChildFamilyBenefit({ baseYear: 2025, afni: 47115, children: 1, workingIncome: 47115 })).toMatchObject({ base: 0, working: 782 });
    expect(albertaChildFamilyBenefit({ baseYear: 2025, afni: 50000, children: 1, workingIncome: 50000 })).toMatchObject({ yearly: 0, workingReduced: true });
  });

  it('counts at most 4 children', () => {
    const four = albertaChildFamilyBenefit({ baseYear: 2024, afni: 20000, children: 4 });
    expect(albertaChildFamilyBenefit({ baseYear: 2024, afni: 20000, children: 6 }).base).toBe(four.base);
    expect(four.base).toBe(3746);
  });
});

describe('on the Tax page', () => {
  beforeEach(() => window.localStorage.clear());
  const year = new Date().getFullYear();
  const open = (province) =>
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[]}
        initialSavedDrafts={{
          [String(year)]: {
            province,
            employmentIncome: '24000',
            family: { children: [{ id: 'c1', name: 'Maya', birth: '2021-05' }] },
            updatedAt: 1,
          },
        }}
      />
    );

  it('shows the BC family benefit in BC', () => {
    open('BC');
    expect(screen.getByText(/BC family benefit from July/)).toBeInTheDocument();
    expect(screen.queryByText(/Alberta child and family benefit/)).toBeNull();
  });

  it('shows the Alberta child and family benefit in Alberta', () => {
    open('AB');
    expect(screen.getByText(/Alberta child and family benefit from July/)).toBeInTheDocument();
    expect(screen.queryByText(/BC family benefit/)).toBeNull();
  });
});
