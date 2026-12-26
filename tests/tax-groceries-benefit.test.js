import { describe, expect, it } from 'vitest';
import { childrenUnder19, groceriesBenefit } from '@/lib/tax/groceriesBenefit';

// Amounts from canada.ca (CGEB payment amounts); CRA's maximums: $679 single, $890 a couple,
// $234 a child, for July 2026 to June 2027 (2025 base year).
describe('Canada Groceries and Essentials Benefit (the GST/HST credit)', () => {
  it('gives the CRA maximums at a low income', () => {
    expect(groceriesBenefit({ baseYear: 2025, afni: 30000, partner: false }).amount).toBe(679);
    expect(groceriesBenefit({ baseYear: 2025, afni: 30000, partner: true }).amount).toBe(890);
    expect(groceriesBenefit({ baseYear: 2025, afni: 30000, partner: true, children: 2 }).amount).toBe(890 + 468);
  });

  it('phases in the single additional amount at 2% over the threshold, in full for a single parent', () => {
    expect(groceriesBenefit({ baseYear: 2025, afni: 12564, partner: false }).amount).toBe(445 + 20);
    // A single parent of one child: the child at the spouse rate, plus the additional amount.
    expect(groceriesBenefit({ baseYear: 2025, afni: 5000, partner: false, children: 1 }).amount).toBe(445 + 445 + 234);
  });

  it('takes 5% of family income over the phase-out threshold', () => {
    expect(groceriesBenefit({ baseYear: 2025, afni: 50432, partner: true }).amount).toBe(890 - 200);
    expect(groceriesBenefit({ baseYear: 2025, afni: 100000, partner: true }).amount).toBe(0);
  });

  it('uses the base year’s own amounts, and the latest ones as an estimate after', () => {
    expect(groceriesBenefit({ baseYear: 2024, afni: 30000, partner: true }).amount).toBe(698);
    const r = groceriesBenefit({ baseYear: 2026, afni: 30000, partner: true });
    expect(r).toMatchObject({ estimate: true, tableYear: 2025, amount: 890 });
  });

  it('counts the children under 19 in July after the base year', () => {
    const kids = [{ birth: '2007-06' }, { birth: '2007-08' }, { birth: '2020-01' }, { birth: '' }];
    // July 2026: born June 2007 is 19; born August 2007 is 18.
    expect(childrenUnder19(kids, 2025)).toBe(2);
  });
});
