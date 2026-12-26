import { describe, expect, it } from 'vitest';
import { ageAndPensionAmounts, calculateCanadianTax } from '@/lib/tax/canadianTax';
import { buildT1 } from '@/lib/tax/t1Return';

// Amounts from CRA's Forms 428 and worksheets (rates.js, AGE_AMOUNT and PROVINCIAL_AGE_PENSION).
const amounts = (input) => ageAndPensionAmounts({ year: 2025, province: 'ON', age65: true, ...input });

describe('age amount (line 30100) and pension income amount (line 31400)', () => {
  it('gives the full age amounts up to the threshold, and pension amounts up to their maximums', () => {
    expect(amounts({ netIncome: 30000, pensionIncome: 20000 })).toEqual({
      federalAge: 9028,
      federalPension: 2000,
      provincialAge: 6223,
      provincialPension: 1762,
    });
  });

  it('takes 15% of net income over the threshold off the age amount', () => {
    const r = amounts({ netIncome: 60000, pensionIncome: 0 });
    expect(r.federalAge).toBeCloseTo(9028 - 0.15 * (60000 - 45522), 2);
    expect(r.provincialAge).toBeCloseTo(6223 - 0.15 * (60000 - 46330), 2);
    expect(amounts({ netIncome: 200000, pensionIncome: 0 }).federalAge).toBe(0);
  });

  it('gives no age amount under 65, and a pension amount no bigger than the pension', () => {
    expect(amounts({ age65: false, netIncome: 30000, pensionIncome: 700 })).toEqual({
      federalAge: 0,
      federalPension: 700,
      provincialAge: 0,
      provincialPension: 700,
    });
  });

  it('uses the federal amounts in Yukon, and adds the 2024 supplement in Nova Scotia', () => {
    const yt = amounts({ province: 'YT', netIncome: 30000, pensionIncome: 5000 });
    expect(yt.provincialAge).toBe(9028);
    expect(yt.provincialPension).toBe(2000);
    const ns = ageAndPensionAmounts({ year: 2024, province: 'NS', age65: true, netIncome: 20000, pensionIncome: 0 });
    expect(ns.provincialAge).toBe(5606);
    // Over both thresholds: 4,141 − 15% × (40,000 − 30,828) plus 1,465 − 2.93% × (40,000 − 25,000)
    const ns40 = ageAndPensionAmounts({ year: 2024, province: 'NS', age65: true, netIncome: 40000, pensionIncome: 0 });
    expect(ns40.provincialAge).toBeCloseTo(4141 - 0.15 * 9172 + 1465 - 0.0293 * 15000, 2);
  });

  it('counts a registered pension at any age, and RRIF payments only at 65 or older', () => {
    const base = { taxYear: 2025, province: 'ON', employmentIncome: 30000 };
    const credits = (input) => calculateCanadianTax({ ...base, ...input }).parts;
    expect(credits({ pensionIncome: 5000 }).pensionAmount).toBe(2000);
    expect(credits({ rrifIncome: 5000 }).pensionAmount).toBe(0);
    expect(credits({ rrifIncome: 5000, age65: true }).pensionAmount).toBe(2000);
  });

  it('lowers the tax by the credits at the lowest rates, and shows them on the T1', () => {
    const input = { taxYear: 2025, province: 'ON', pensionIncome: 30000 };
    const under65 = calculateCanadianTax(input);
    const over65 = calculateCanadianTax({ ...input, age65: true });
    expect(under65.federalCredits - calculateCanadianTax({ ...input, pensionIncome: 0, otherIncome: 30000 }).federalCredits).toBeCloseTo(
      2000 * 0.145,
      2
    );
    expect(over65.federalCredits - under65.federalCredits).toBeCloseTo(9028 * 0.145, 1);
    expect(over65.provincialCredits - under65.provincialCredits).toBeCloseTo(6223 * 0.0505, 1);
    expect(over65.totalTax).toBeLessThan(under65.totalTax);

    const t1 = buildT1({ taxYear: 2025, province: 'ON', result: over65, values: { pensionIncome: '30000', age65: true } });
    const lineOf = (number) => t1.steps.flatMap((step) => step.lines).find((row) => row.line === number);
    expect(lineOf('30100').amount).toBe(9028);
    expect(lineOf('31400').amount).toBe(2000);
  });
});
