import { describe, expect, it } from 'vitest';
import { parsePlanStatement } from '../src/lib/portfolio/planStatement';
import { documentedGain, statementGrowthOf } from '../src/lib/portfolio/planAccounts';
import { createFlowBetween } from '../src/lib/portfolio/valuePoints';

// Made-up figures, laid out as a group plan's quarterly statement reads from its PDF
const text = `The Manufacturers Life Insurance Company Page 1 of 6
Progress report:
July 1, 2026 to September 30, 2026
Plan you are a member of
Registered Pension Plan (RPP)
What happened in your plan this period
Member Member Base Company Additional
Matched Unmatch Contribution Company Total
Opening value $0.00 $0.00 $1,000.00 $0.00 $1,000.00
Plus money that went in $0.00 $0.00 $500.00 $0.00 $500.00
Plus growth in value $0.00 $0.00 $20.00 $0.00 $20.00
Value on September 30, 2026 $1,520.00
How your investments are performing
Period 1 year 3 years 5 years 10 years Since first contribution Aug 15, 2025
Your personal rates of return 1.2% 10.0% – – – 12.5%
Asset Class Percentage of your investment
Fixed Income 10%
Canadian Equity 30%
U.S. Equity 40.5%
International Equity 19.5%
Target Date Funds 1111 Example Target 2055 a 38.00000 $40.0000 $1,520.00 100.0%`;

const holding = (extra) => ({
  accountId: 'manual:Example Life:Group RPP',
  source: 'manual',
  quantity: 38,
  currentPrice: 40,
  ...extra,
});

describe('the gain a group plan statement shows', () => {
  it('reads the period in full, the rates of return and the asset mix', () => {
    const read = parsePlanStatement(text);
    expect(read).toMatchObject({
      opening: 1000,
      growth: 20,
      returns: { period: 1.2, oneYear: 10, threeYears: null, sinceFirst: 12.5 },
    });
    expect(read.returns.firstContribution).toBe('2025-08-15');
    expect(read.assetMix.map((row) => [row.pct, row.focus])).toEqual([
      [10, 'bond'],
      [30, 'canada'],
      [40.5, 'us'],
      [19.5, 'world'],
    ]);
  });

  it('is estimated from the rate since the first contribution, compounded past a year', () => {
    const shown = documentedGain([
      holding({
        growthLog: [{ asOf: '2026-09-30', growth: 20, addedOn: '2026-12-28' }],
        planReturns: { sinceFirst: 12.5, firstContribution: '2025-08-15' },
      }),
    ]);
    const years = (Date.parse('2026-09-30') - Date.parse('2025-08-15')) / (365.25 * 864e5);
    const whole = 1.125 ** years - 1;
    expect(shown.approximate).toBe(true);
    expect(shown.estimate).toBeCloseTo(1520 - 1520 / (1 + whole), 2);
    expect(shown.putIn).toBeCloseTo(1520 - shown.estimate, 2);
    expect(shown.missing).toContain('2026-06-30');
  });

  it('takes the rate as the whole period under a year', () => {
    const shown = documentedGain([
      holding({
        growthLog: [{ asOf: '2026-09-30', growth: 20 }],
        planReturns: { sinceFirst: 14, firstContribution: '2026-01-30' },
      }),
    ]);
    expect(shown.estimate).toBeCloseTo(1520 - 1520 / 1.14, 2);
  });

  it('is exact when every statement since the first contribution is in', () => {
    const shown = documentedGain([
      holding({
        growthLog: [
          { asOf: '2026-03-31', growth: 5 },
          { asOf: '2026-06-30', growth: 7 },
          { asOf: '2026-09-30', growth: 20 },
        ],
        planReturns: { sinceFirst: 14, firstContribution: '2026-01-30' },
      }),
    ]);
    expect(shown).toMatchObject({ estimate: 32, approximate: false, missing: [] });
  });

  it('counts once a day, on the day the latest statement was added, for the chart', () => {
    const growth = statementGrowthOf([
      holding({
        growthLog: [{ asOf: '2026-09-30', growth: 20, addedOn: '2026-12-28' }],
        planReturns: { sinceFirst: 14, firstContribution: '2026-01-30' },
      }),
      { accountId: 'synced', source: 'snaptrade', quantity: 1, currentPrice: 1 },
    ]);
    expect(growth).toHaveLength(1);
    expect(growth[0].addedOn).toBe('2026-12-28');
    expect(growth[0].growth).toBeCloseTo(1520 - 1520 / 1.14, 2);
  });

  it('leaves the gain out of the money put in', () => {
    const at = (date, value) => ({
      date,
      time: Date.parse(`${date}T00:00:00Z`),
      value,
      isRebuilt: false,
      byBrokerage: { 'Example Life': { valueCad: value } },
    });
    const points = [at('2026-12-27', 0), at('2026-12-28', 1520)];
    const flowBetween = createFlowBetween({
      points,
      transactions: [],
      currency: 'CAD',
      usdToCadRate: 1.4,
      handAdded: ['Example Life'],
      handAddedGrowth: [{ addedOn: '2026-12-28', growth: 200 }],
    });
    expect(flowBetween(points[0], points[1])).toBe(1320);
  });
});
