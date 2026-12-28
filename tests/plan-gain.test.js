import { describe, expect, it } from 'vitest';
import { parsePlanStatement } from '../src/lib/portfolio/planStatement';
import { documentedGain, planHistory, statementGrowthOf } from '../src/lib/portfolio/planAccounts';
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

  it('is estimated from the rate since the first contribution, compounded past a year, the money put in evenly', () => {
    const shown = documentedGain([
      holding({
        growthLog: [{ asOf: '2026-09-30', growth: 20, addedOn: '2026-12-28' }],
        planReturns: { sinceFirst: 12.5, firstContribution: '2025-08-15' },
      }),
    ]);
    const years = (Date.parse('2026-09-30') - Date.parse('2025-08-15')) / (365.25 * 864e5);
    const whole = 1.125 ** years - 1;
    expect(shown.approximate).toBe(true);
    expect(shown.estimate).toBeCloseTo(1520 - (1520 * Math.log(1 + whole)) / whole, 2);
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
    expect(shown.estimate).toBeCloseTo(1520 - (1520 * Math.log(1.14)) / 0.14, 2);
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
    expect(growth[0].growth).toBeCloseTo(1520 - (1520 * Math.log(1.14)) / 0.14, 2);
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

describe('the value history of accounts added by hand', () => {
  it('grows each account at its own rate from its own first contribution, then holds', () => {
    const own = (accountId, sinceFirst, firstContribution) => ({
      accountId,
      source: 'manual',
      quantity: 10,
      currentPrice: 100,
      growthLog: [{ asOf: '2026-09-30', growth: 10 }],
      planReturns: { sinceFirst, firstContribution },
    });
    const history = planHistory(
      [own('a', 14, '2026-01-30'), own('b', 24.4, '2025-06-06')],
      '2026-12-28',
    );
    expect(history[0]).toMatchObject({ date: '2025-06-06', value: 0, putIn: 0 });
    const last = history.at(-1);
    expect(last.date).toBe('2026-12-28');
    expect(last.value).toBeCloseTo(2000, 2);
    const a = documentedGain([own('a', 14, '2026-01-30')]);
    const b = documentedGain([own('b', 24.4, '2025-06-06')]);
    expect(last.putIn).toBeCloseTo(a.putIn + b.putIn, 1);
    // Each account's own rate: the older one at the higher rate has gained more
    expect(1000 - b.putIn).toBeGreaterThan(1000 - a.putIn);
    // Rising all the way
    for (let i = 1; i < history.length; i += 1) {
      expect(history[i].value).toBeGreaterThanOrEqual(history[i - 1].value);
    }
  });

  it('is empty beside an account synced from a broker', () => {
    expect(planHistory([{ accountId: 'x', source: 'snaptrade' }])).toEqual([]);
  });
});

describe('the account list', () => {
  it('says a rate is yearly once the plan is a year old, as the statement gives it', async () => {
    const { statementRate, statementRateText } = await import('../src/lib/portfolio/planAccounts');
    const holding = {
      accountId: 'm',
      source: 'manual',
      quantity: 1,
      currentPrice: 1,
      growthLog: [{ asOf: '2026-09-30', growth: 1 }],
      planReturns: { sinceFirst: 24.4, firstContribution: '2025-06-06' },
    };
    expect(statementRateText(statementRate([holding]))).toBe('+24.4% a year since Jun 6, 2025');
  });

  it('gives an account added by hand its return from its statements', async () => {
    const { computeEstimatedAccountReturns } = await import('../src/lib/portfolio/calculator');
    const [account] = computeEstimatedAccountReturns({
      accounts: [{ id: 'm', brokerageName: 'Example Life', currency: 'CAD', cashBalance: 0 }],
      holdings: [
        {
          accountId: 'm',
          source: 'manual',
          quantity: 10,
          currentPrice: 114,
          currency: 'CAD',
          growthLog: [{ asOf: '2026-09-30', growth: 5 }],
          planReturns: { sinceFirst: 14, firstContribution: '2026-01-30' },
        },
      ],
      transactions: [],
      fxRate: { rate: 1.4 },
    });
    // The statement's own rate, as it gives it
    expect(account.returnPct).toBe(14);
    expect(account.returnText).toBe('+14.0% · Sep 30 statement');
    expect(account.returnTitle).toBe(
      '+14.0% since Jan 30, 2026, from the statement of Sep 30, 2026',
    );
  });
});

describe('the latest gain of a group plan account', () => {
  const fund = (ticker, extra = {}) => ({
    accountId: `manual:Example Life:${ticker}`,
    brokerageName: 'Example Life',
    source: 'manual',
    ticker: `${ticker}-1111`,
    quantity: 10,
    currentPrice: 357.093,
    growthLog: [{ asOf: '2026-09-30', growth: 10 }],
    planReturns: { sinceFirst: 24.4, firstContribution: '2025-06-06' },
    appValue: { value: 3570.93, asOf: '2026-12-28', statementValue: 3437.24 },
    ...extra,
  });
  const entry = (accountType, taxYear, amount, description, extra = {}) => ({
    accountType,
    taxYear,
    amount,
    description,
    institution: 'Example Life',
    mode: 'additive',
    ...extra,
  });
  const entries = [
    entry('RRSP', 2025, 951.9, 'RRSP · Mar–Dec 2025'),
    entry('RRSP', 2025, 1560.86, 'RRSP · First 60 days of 2026'),
    entry('RRSP', 2026, 666.33, 'RRSP · Mar–Dec 2026'),
    entry('RRSP', 2026, 666.33, 'Spousal RRSP · Mar–Dec 2026'),
    entry('RRSP', 2025, 16000, 'CRA 2025 NOA', {
      institution: 'CRA Notice of Assessment',
      mode: 'override',
    }),
    entry('RPP', 2026, 3996.45, 'Your RPP contributions so far in 2026', { mode: 'override' }),
  ];

  it('is the value from the plan’s app less what went in, its own plan only', async () => {
    const { planLatestGain } = await import('../src/lib/portfolio/planAccounts');
    const latest = planLatestGain([fund('GROUP-RRSP')], entries);
    expect(latest).toMatchObject({
      value: 3570.93,
      asOf: '2026-12-28',
      putIn: 3179.09,
      gain: 391.84,
    });
    expect(latest.pct).toBeCloseTo(12.33, 2);
    // Without a value from the app there is none
    expect(planLatestGain([fund('GROUP-RRSP', { appValue: null })], entries)).toBeNull();
  });

  it('keeps the statement maths on the statement’s own value', async () => {
    const { documentedGain } = await import('../src/lib/portfolio/planAccounts');
    expect(documentedGain([fund('GROUP-RRSP')]).value).toBeCloseTo(3437.24, 2);
  });

  it('puts each account side by side', async () => {
    const { planComparison } = await import('../src/lib/portfolio/planAccounts');
    const [rrsp, spousal] = planComparison(
      [fund('GROUP-RRSP'), fund('GROUP-SRRSP', { appValue: null })],
      entries,
    );
    expect(rrsp).toMatchObject({ key: 'rrsp', putIn: 3179.09, latest: { gain: 391.84 } });
    expect(rrsp.parts.map((p) => p.amount)).toEqual([951.9, 1560.86, 666.33]);
    expect(rrsp.statement).toMatchObject({ asOf: '2026-09-30' });
    expect(rrsp.statement.value).toBeCloseTo(3437.24, 2);
    expect(spousal).toMatchObject({ key: 'spousal', putIn: 666.33, latest: null });
  });
});
