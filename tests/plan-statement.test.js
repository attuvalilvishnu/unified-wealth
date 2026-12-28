import { describe, expect, it } from 'vitest';
import { parsePlanStatement } from '../src/lib/portfolio/planStatement';

// Made-up figures, laid out as a group plan's quarterly statement reads from its PDF
const statement = ({
  plan,
  head,
  wentIn,
  value,
  fund,
  extra = '',
}) => `The Manufacturers Life Insurance Company Page 1 of 6
Progress report:
July 1, 2026 to September 30, 2026
The current value of your account is $${value} . If you continue making your
Plan you are a member of
${plan}
● Your Manulife group savings (all plans) $9,000
What happened in your plan this period
${head}
Opening value $1.00 $1.00 $2.00
Plus money that went in ${wentIn}
Value on September 30, 2026 ${value.replace(/^/, '$')}
${fund}
${extra}`;

describe('a group plan statement', () => {
  it('reads a pension plan, the employer’s money apart from the member’s', () => {
    const read = parsePlanStatement(
      statement({
        plan: 'Registered Pension Plan (RPP)',
        head: 'Member Member Base Company Additional\nMatched Unmatch Contribution Company Total',
        wentIn: '$0.00 $0.00 $900.00 $0.00 $900.00',
        value: '4,000.50',
        fund: 'Target Date Funds 1111 Example Target 2055 a 100.00000 $40.0050 $4,000.50 100.0%',
      }),
    );
    expect(read).toMatchObject({
      brokerage: 'Manulife',
      plan: 'rpp',
      from: '2026-07-01',
      asOf: '2026-09-30',
      value: 4000.5,
      wentIn: { member: 0, employer: 900, total: 900 },
      funds: [
        { code: '1111', name: 'Example Target 2055 a', units: 100, price: 40.005, value: 4000.5 },
      ],
      allPlansValue: 9000,
    });
  });

  it('reads a group RRSP, flex dollars as the member’s', () => {
    const read = parsePlanStatement(
      statement({
        plan: 'Registered Retirement Savings Plan (RRSP)',
        head: 'Flex Dollars Member Unmatched Total',
        wentIn: '$200.00 $0.00 $200.00',
        value: '3,000.00',
        fund: 'Target Date Funds 1111 Example Target 2055 a 75.00000 $40.0000 $3,000.00 100.0%',
      }),
    );
    expect(read).toMatchObject({ plan: 'rrsp', value: 3000, wentIn: { member: 200, employer: 0 } });
  });

  it('knows a spousal plan by its membership type', () => {
    const read = parsePlanStatement(
      statement({
        plan: 'Registered Retirement Savings Plan (RRSP)',
        head: 'Flex Dollars Member Unmatched Total',
        wentIn: '$200.00 $0.00 $200.00',
        value: '2,000.00',
        fund: 'Target Date Funds 2222 Example Target 2060 b 80.00000 $25.0000 $2,000.00 100.0%',
        extra: 'Membership type: Spousal',
      }),
    );
    expect(read.plan).toBe('spousal');
  });

  it('is not another document', () => {
    expect(parsePlanStatement('Notice of assessment 2025')).toBeNull();
  });
});
