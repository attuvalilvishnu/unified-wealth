import { describe, expect, it } from 'vitest';
import { childrenUnder18, ontarioBenefits } from '@/lib/tax/ontarioBenefits';
import { CREDIT_GROUPS } from '@/lib/tax/credits';

// Figures from CRA's 2026 calculation sheets (the 2025 return), worked by hand
describe('Ontario benefits', () => {
  it('works out the Ontario Child Benefit: $146.66 a month a child, less 8% over $26,865', () => {
    const low = ontarioBenefits({ baseYear: 2025, afni: 20000, childrenUnder18: 2 });
    expect(low.ocb).toBeCloseTo(146.66 * 12 * 2, 2);
    const mid = ontarioBenefits({ baseYear: 2025, afni: 36865, childrenUnder18: 2 });
    expect(mid.ocb).toBeCloseTo(146.66 * 24 - 800, 2);
    expect(ontarioBenefits({ baseYear: 2025, afni: 80000, childrenUnder18: 1 }).ocb).toBe(0);
  });

  it('works out the sales tax credit: $378 a person, less 4% over $29,047 single or $36,309 family', () => {
    expect(ontarioBenefits({ baseYear: 2025, afni: 20000 }).ostc).toBe(378);
    expect(ontarioBenefits({ baseYear: 2025, afni: 34047 }).ostc).toBeCloseTo(378 - 200, 2);
    // A couple with two children: four people
    expect(ontarioBenefits({ baseYear: 2025, afni: 40309, partner: true, childrenUnder18: 2 }).ostc).toBeCloseTo(378 * 4 - 160, 2);
  });

  it('works out the energy and property tax credit from rent, and a senior’s larger property part', () => {
    // Rent $12,000: occupancy $2,400; energy $290; property 10% = $240 + $73 = $313
    const renter = ontarioBenefits({ baseYear: 2025, afni: 25000, rent: 12000 });
    expect(renter.oeptc).toBeCloseTo(290 + 313, 2);
    // Over $29,047, 2% comes off
    expect(ontarioBenefits({ baseYear: 2025, afni: 34047, rent: 12000 }).oeptc).toBeCloseTo(603 - 100, 2);
    // A senior: 10% = $240 (up to $581) + $617
    expect(ontarioBenefits({ baseYear: 2025, afni: 25000, rent: 12000, senior: true }).oeptc).toBeCloseTo(290 + 857, 2);
    // No rent or property tax: none
    expect(ontarioBenefits({ baseYear: 2025, afni: 25000 }).oeptc).toBe(0);
  });

  it('adds the Northern Ontario energy credit there: $189 single, less 1% over $50,833', () => {
    expect(ontarioBenefits({ baseYear: 2025, afni: 40000, rent: 9000, northern: true }).noec).toBe(189);
    expect(ontarioBenefits({ baseYear: 2025, afni: 60833, rent: 9000, northern: true }).noec).toBeCloseTo(89, 2);
    expect(ontarioBenefits({ baseYear: 2025, afni: 40000, rent: 9000 }).noec).toBe(0);
  });

  it('uses each year’s own amounts, and the latest while a year’s aren’t out', () => {
    expect(ontarioBenefits({ baseYear: 2023, afni: 10000 }).ostc).toBe(360);
    expect(ontarioBenefits({ baseYear: 2024, afni: 10000, childrenUnder18: 1 }).ocb).toBeCloseTo(143.91 * 12, 2);
    const later = ontarioBenefits({ baseYear: 2026, afni: 10000 });
    expect(later.estimate).toBe(true);
    expect(later.tableYear).toBe(2025);
  });

  it('counts children under 18 in July after the year', () => {
    expect(childrenUnder18([{ birth: '2008-08' }, { birth: '2008-06' }, { birth: '2020-01' }], 2025)).toBe(2);
  });

  it('asks for rent and property tax in Ontario only', () => {
    const group = CREDIT_GROUPS.find(([title]) => title.startsWith('Ontario Trillium'));
    expect(group[3]).toBe('ON');
  });
});
