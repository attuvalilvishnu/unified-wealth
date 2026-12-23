/**
 * The year's numbers as filing software asks for them: the T4 by its boxes, the rest by the line
 * of the T1 return and the form that feeds it. Kept apart from the summary, which stays as it is.
 */

const amountOf = (value) => Math.max(0, Number(value) || 0);

/** Money for copying: digits and a point, no $ or commas, as a software's box takes it. */
export const copyText = (amount) => amountOf(amount).toFixed(2);

/**
 * Groups of rows `{ id, where, label, amount, note? }`, leaving out what is 0.
 * @param {object} values the amounts entered for the year
 * @param {object} result what calculateCanadianTax gave
 */
export function filingGroups(values, result) {
  const v = values;
  const rows = (list) => list.filter((row) => amountOf(row.amount) > 0);
  const groups = [
    {
      id: 't4',
      title: 'Your T4 slip',
      note: 'Enter these as a T4 slip, by box. With Auto-fill my return the software brings them in itself: check they match.',
      rows: rows([
        { id: 'box14', where: 'Box 14', label: 'Employment income', amount: v.employmentIncome },
        { id: 'box22', where: 'Box 22', label: 'Income tax deducted', amount: v.taxDeducted },
        {
          id: 'box16',
          where: 'Box 16 + 16A',
          label: 'CPP contributions',
          amount: v.cppPaid,
          note: 'Both boxes together here; enter each as it is on the slip.',
        },
        { id: 'box18', where: 'Box 18', label: 'EI premiums', amount: v.eiPaid },
        { id: 'box20', where: 'Box 20', label: 'RPP contributions', amount: v.rppContributions },
        { id: 'box44', where: 'Box 44', label: 'Union dues', amount: v.unionDues },
      ]),
    },
    {
      id: 'income',
      title: 'Other income',
      rows: rows([
        {
          id: 'other',
          where: 'Its own line',
          label: 'Other income',
          amount: v.otherIncome,
          note: 'Goes on the line for its kind, often from a slip of its own.',
        },
      ]),
    },
    {
      id: 'deductions',
      title: 'Deductions and credits',
      rows: rows([
        { id: 'l20800', where: 'Line 20800', label: 'RRSP contributions (Schedule 7)', amount: v.rrspContribution },
        { id: 'l20805', where: 'Line 20805', label: 'FHSA contributions (Schedule 15)', amount: v.fhsaContribution },
        { id: 'l21400', where: 'Line 21400', label: 'Child care expenses (Form T778)', amount: v.childCareExpenses },
        {
          id: 'l22900',
          where: 'Line 22900',
          label: 'Work from home (Form T777S)',
          amount: v.wfhClaim,
          note: 'The software asks for the costs on the form and works out this line. Needs your employer’s signed T2200S or T2200: keep it, don’t send it.',
        },
        { id: 'l23200', where: 'Line 23200', label: 'Other deductions', amount: v.otherDeductions },
        {
          id: 'l32600',
          where: 'Line 32600',
          label: 'Tuition transferred from your spouse (Schedule 2)',
          amount: v.spouseTuitionTransfer,
        },
        { id: 'l34900', where: 'Line 34900', label: 'Donations (Schedule 9)', amount: v.donations },
        ...(v.claimSpouse
          ? [
              {
                id: 'spouse',
                where: 'Spouse’s line 23600',
                label: 'Your spouse’s net income, for the spouse amount (line 30300)',
                amount: v.spouseNetIncome,
              },
            ]
          : []),
      ]),
    },
  ].filter((group) => group.rows.length > 0);

  const refund = Number(result?.refundOrOwing) >= 0;
  return {
    groups,
    // To check the software against once everything is in.
    check: [
      { id: 'l15000', where: 'Line 15000', label: 'Total income', amount: result?.grossIncome },
      { id: 'l26000', where: 'Line 26000', label: 'Taxable income', amount: result?.taxableIncome },
      { id: 'l43500', where: 'Line 43500', label: 'Total payable', amount: result?.totalTax },
      {
        id: 'refund',
        where: refund ? 'Line 48400' : 'Line 48500',
        label: refund ? 'Refund' : 'Balance owing',
        amount: Math.abs(Number(result?.refundOrOwing) || 0),
      },
    ],
  };
}
