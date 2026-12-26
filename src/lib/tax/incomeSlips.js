/**
 * Pensions, benefits and other income slips of the year: T4A(OAS), T4A(P), T4A, T4RIF, T4E and
 * T4RSP, and the Home Buyers' Plan and Lifelong Learning Plan repayments (Schedule 7). Kept as
 * one object in the year's draft, as the investments are. The box numbers are
 * from CRA's slip pages, for example
 * https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/about-your-tax-return/tax-return/completing-a-tax-return/tax-slips/understand-your-tax-slips/t4-slips/t4a-slip.html
 */

/** [key, label, where it comes from] in the order the page shows them. */
export const INCOME_SLIP_FIELDS = [
  ['oasPension', 'Old age security pension', 'T4A(OAS) box 18'],
  ['cppBenefits', 'CPP benefits', 'T4A(P) box 20'],
  ['pensionIncome', 'Pension or superannuation', 'T4A box 016'],
  ['rrifIncome', 'RRIF payments', 'T4RIF box 16'],
  ['eiBenefits', 'EI benefits', 'T4E box 14'],
  ['eiRepayable', 'Regular benefits', 'T4E box 15'],
  ['rrspIncome', 'RRSP withdrawals', 'T4RSP'],
  ['pensionSplitOut', 'Pension you give your spouse', 'Form T1032, line 21000'],
  ['pensionSplitIn', 'Pension your spouse gives you', 'Form T1032, line 11600'],
  ['spousalRrspWithdrawal', 'Of that, from a spousal RRSP', 'T4RSP'],
  ['spouseSpousalContributions', 'Your spouse’s spousal RRSP deposits', 'This year and the 2 before'],
  ['attributedRrspIncome', 'Your spouse’s withdrawal taxed to you', 'Form T2205'],
  ['t4aOtherIncome', 'Lump sums and other income', 'T4A box 018, 028'],
  ['scholarships', 'Taxable scholarships', 'T4A box 105'],
  ['slipTaxDeducted', 'Income tax deducted', 'These slips'],
  ['hbpRepaymentDue', 'HBP repayment due', 'Notice of assessment'],
  ['hbpRepaid', 'Paid back to the HBP', 'Schedule 7, line 24600'],
  ['llpRepaymentDue', 'LLP repayment due', 'Notice of assessment'],
  ['llpRepaid', 'Paid back to the LLP', 'Schedule 7, line 24620'],
];

/** The fields in small groups, for the page: [title, keys]. */
export const INCOME_SLIP_GROUPS = [
  ['Government pensions', ['oasPension', 'cppBenefits']],
  ['Pensions & RRIF', ['pensionIncome', 'rrifIncome']],
  ['Employment insurance', ['eiBenefits', 'eiRepayable']],
  ['RRSP & other slips', ['rrspIncome', 't4aOtherIncome', 'scholarships']],
  ['Pension splitting', ['pensionSplitOut', 'pensionSplitIn']],
  ['Spousal RRSP withdrawals', ['spousalRrspWithdrawal', 'spouseSpousalContributions', 'attributedRrspIncome']],
  ['Tax deducted', ['slipTaxDeducted']],
  ['Home Buyers’ Plan & Lifelong Learning Plan', ['hbpRepaymentDue', 'hbpRepaid', 'llpRepaymentDue', 'llpRepaid']],
];

/** A short line under a field, where its label needs one. */
export const INCOME_SLIP_HINTS = {
  oasPension: 'The taxable pension in box 18, not box 19.',
  cppBenefits: 'Box 20, the total: it includes any disability benefit.',
  rrifIncome: 'Line 11500 at 65 or older, else line 13000.',
  eiBenefits: 'Less any tax-exempt benefits in box 18.',
  eiRepayable: 'Only when box 7 shows 30%: some may be paid back.',
  rrspIncome: 'Boxes 16, 18, 20, 22, 26, 28 and 34 together.',
  pensionSplitOut: 'Up to half of your pension that counts for the pension amount: box 016, and RRIF payments at 65 or older. Both of you sign Form T1032.',
  pensionSplitIn: 'The amount on your spouse’s Form T1032. Filled in when you are linked.',
  spousalRrspWithdrawal: 'What you took out of a spousal RRSP your spouse paid into: part of the RRSP withdrawals above.',
  spouseSpousalContributions: 'What your spouse paid into any spousal RRSP for you this year and in the 2 years before. Filled in when you are linked.',
  attributedRrspIncome: 'When your spouse took money out of a spousal RRSP you paid into within 3 years: taxed to you (line 12900). Filled in when you are linked.',
  scholarships: 'Leave out what is exempt: a full-time student’s post-secondary award usually is.',
  slipTaxDeducted: 'Box 22 of T4A(OAS), T4A(P), T4A and T4E; box 30 of T4RSP; box 28 of T4RIF.',
  hbpRepaymentDue: 'The minimum for the year, on your last notice of assessment or in CRA My Account.',
  hbpRepaid: 'RRSP contributions you mark as a repayment: they are not deducted. What falls short of the minimum is income (line 12900).',
  llpRepaymentDue: 'The minimum for the year, on your last notice of assessment.',
  llpRepaid: 'RRSP contributions you mark as a repayment, as for the HBP.',
};

const keys = INCOME_SLIP_FIELDS.map(([key]) => key);

/** The saved object, with every amount as text ('0' when not there), and `age65`. */
export function readIncomeSlips(saved) {
  const source = saved && typeof saved === 'object' ? saved : {};
  return {
    ...Object.fromEntries(
      keys.map((key) => [key, source[key] === undefined || source[key] === null ? '0' : String(source[key])])
    ),
    // 65 or older on December 31: RRIF payments are pension income then (line 11500).
    age65: source.age65 === true,
  };
}

/** The amounts as numbers, and `age65`, for calculateCanadianTax. */
export function incomeSlipNumbers(slips) {
  const source = slips || {};
  return {
    ...Object.fromEntries(keys.map((key) => [key, Math.max(0, Number(source[key]) || 0)])),
    age65: source.age65 === true,
  };
}

/** Whether any amount is entered. */
export const hasIncomeSlips = (slips) => keys.some((key) => incomeSlipNumbers(slips)[key] > 0);
