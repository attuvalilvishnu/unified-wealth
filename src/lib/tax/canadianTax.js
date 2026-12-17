/**
 * Canadian Federal + Provincial/Territorial Income Tax & Refund Estimator (2025/2026 brackets).
 * Supports T4 Box inputs plus RRSP, FHSA, RPP, union dues, and other deductions/credits.
 */

export const PROVINCES = [
  { code: 'ON', name: 'Ontario' },
  { code: 'BC', name: 'British Columbia' },
  { code: 'AB', name: 'Alberta' },
  { code: 'QC', name: 'Quebec' },
  { code: 'MB', name: 'Manitoba' },
  { code: 'SK', name: 'Saskatchewan' },
  { code: 'NS', name: 'Nova Scotia' },
  { code: 'NB', name: 'New Brunswick' },
  { code: 'NL', name: 'Newfoundland and Labrador' },
  { code: 'PE', name: 'Prince Edward Island' },
  { code: 'NT', name: 'Northwest Territories' },
  { code: 'NU', name: 'Nunavut' },
  { code: 'YT', name: 'Yukon' },
];

const FEDERAL_2025 = {
  bpa: 16129,
  cea: 1471, // Canada Employment Amount
  brackets: [
    [57375, 0.15],
    [114750, 0.205],
    [177882, 0.26],
    [253414, 0.29],
    [Infinity, 0.33],
  ],
};

const PROVINCIAL_2025 = {
  ON: {
    bpa: 12747,
    brackets: [
      [52886, 0.0505],
      [105775, 0.0915],
      [150000, 0.1116],
      [220000, 0.1216],
      [Infinity, 0.1316],
    ],
    // Ontario Surtax on basic provincial tax: 20% over $5,710 + 36% over $7,307
    surtax: [
      [5710, 0.2],
      [7307, 0.36],
    ],
  },
  BC: {
    bpa: 12932,
    brackets: [
      [49279, 0.0506],
      [98560, 0.077],
      [113158, 0.105],
      [137407, 0.1229],
      [186306, 0.147],
      [259829, 0.168],
      [Infinity, 0.205],
    ],
  },
  AB: {
    bpa: 22323,
    brackets: [
      [60000, 0.08],
      [151234, 0.1],
      [181481, 0.12],
      [241974, 0.13],
      [362961, 0.14],
      [Infinity, 0.15],
    ],
  },
  QC: {
    bpa: 18571,
    brackets: [
      [53255, 0.14],
      [106495, 0.19],
      [129590, 0.24],
      [Infinity, 0.2575],
    ],
    abatementPct: 0.165, // 16.5% Quebec federal tax abatement
  },
  MB: {
    bpa: 15780,
    brackets: [
      [47000, 0.108],
      [100000, 0.1275],
      [Infinity, 0.174],
    ],
  },
  SK: {
    bpa: 18991,
    brackets: [
      [53463, 0.105],
      [152750, 0.125],
      [Infinity, 0.145],
    ],
  },
  NS: {
    bpa: 11744,
    brackets: [
      [30507, 0.0879],
      [61015, 0.1495],
      [95883, 0.1667],
      [154650, 0.175],
      [Infinity, 0.21],
    ],
  },
  NB: {
    bpa: 13396,
    brackets: [
      [51306, 0.094],
      [102614, 0.14],
      [190060, 0.16],
      [Infinity, 0.195],
    ],
  },
  NL: {
    bpa: 11067,
    brackets: [
      [44192, 0.087],
      [88382, 0.145],
      [157792, 0.158],
      [220910, 0.178],
      [282214, 0.198],
      [564429, 0.208],
      [1128858, 0.213],
      [Infinity, 0.218],
    ],
  },
  PE: {
    bpa: 14250,
    brackets: [
      [33328, 0.095],
      [64656, 0.1347],
      [105000, 0.166],
      [140000, 0.1762],
      [Infinity, 0.19],
    ],
  },
  NT: {
    bpa: 17842,
    brackets: [
      [51964, 0.059],
      [103930, 0.086],
      [168967, 0.122],
      [Infinity, 0.1405],
    ],
  },
  NU: {
    bpa: 19274,
    brackets: [
      [54707, 0.04],
      [109413, 0.07],
      [177881, 0.09],
      [Infinity, 0.115],
    ],
  },
  YT: {
    bpa: 16129,
    brackets: [
      [57375, 0.064],
      [114750, 0.09],
      [177882, 0.109],
      [500000, 0.128],
      [Infinity, 0.15],
    ],
  },
};

function computeBracketTax(income, brackets) {
  let tax = 0;
  let prevLimit = 0;
  let marginalRate = brackets[0][1];

  for (const [limit, rate] of brackets) {
    if (income > prevLimit) {
      const taxableSlice = Math.min(income, limit) - prevLimit;
      tax += taxableSlice * rate;
      marginalRate = rate;
      prevLimit = limit;
    } else {
      break;
    }
  }

  return { tax, marginalRate };
}

function computeTaxForIncome({
  taxableIncome,
  employmentIncome,
  province,
  cppPaid,
  eiPaid,
  donations,
  spouseTuitionTransfer = 0,
}) {
  const prov = PROVINCIAL_2025[province] || PROVINCIAL_2025.ON;

  const fedGross = computeBracketTax(taxableIncome, FEDERAL_2025.brackets);
  const cappedFedTuition = Math.min(5000, Math.max(0, Number(spouseTuitionTransfer) || 0));
  const fedCreditsBase =
    FEDERAL_2025.bpa +
    Math.min(employmentIncome, FEDERAL_2025.cea) +
    cppPaid +
    eiPaid +
    cappedFedTuition;
  const fedDonationCredit =
    donations > 0
      ? Math.min(donations, 200) * 0.15 + Math.max(0, donations - 200) * 0.29
      : 0;
  let federalTax = Math.max(
    0,
    fedGross.tax - fedCreditsBase * FEDERAL_2025.brackets[0][1] - fedDonationCredit
  );
  if (prov.abatementPct) {
    federalTax = federalTax * (1 - prov.abatementPct);
  }

  const provGross = computeBracketTax(taxableIncome, prov.brackets);
  const provLowestRate = prov.brackets[0][1];
  const provCreditsBase = prov.bpa + cppPaid + eiPaid;
  const provDonationCredit =
    donations > 0
      ? Math.min(donations, 200) * provLowestRate +
        Math.max(0, donations - 200) * prov.brackets[prov.brackets.length - 1][1]
      : 0;
  let provincialTax = Math.max(
    0,
    provGross.tax - provCreditsBase * provLowestRate - provDonationCredit
  );

  if (prov.surtax) {
    let surtaxAmt = 0;
    for (const [threshold, rate] of prov.surtax) {
      if (provincialTax > threshold) {
        surtaxAmt += (provincialTax - threshold) * rate;
      }
    }
    provincialTax += surtaxAmt;
  }

  const totalTax = federalTax + provincialTax;
  const combinedMarginalRate =
    (prov.abatementPct ? fedGross.marginalRate * (1 - prov.abatementPct) : fedGross.marginalRate) +
    provGross.marginalRate * (prov.surtax ? 1 + (provincialTax > prov.surtax[1][0] ? 0.56 : provincialTax > prov.surtax[0][0] ? 0.2 : 0) : 1);

  return {
    federalTax,
    provincialTax,
    totalTax,
    marginalRatePct: combinedMarginalRate * 100,
  };
}

/**
 * Estimates Canadian income tax, RRSP/FHSA tax savings, and refund/balance owing.
 */
export function calculateCanadianTax({
  province = 'ON',
  employmentIncome = 0, // T4 Box 14
  otherIncome = 0,
  taxDeducted = 0, // T4 Box 22
  cppPaid = 0, // T4 Box 16 + 16A
  eiPaid = 0, // T4 Box 18
  rppContributions = 0, // T4 Box 20
  unionDues = 0, // T4 Box 44
  rrspContribution = 0,
  fhsaContribution = 0,
  childCareExpenses = 0,
  wfhExpenses = 0,
  spouseTuitionTransfer = 0,
  otherDeductions = 0,
  donations = 0,
}) {
  const emp = Math.max(0, Number(employmentIncome) || 0);
  const other = Math.max(0, Number(otherIncome) || 0);
  const grossIncome = emp + other;

  const deducted = Math.max(0, Number(taxDeducted) || 0);
  const cpp = Math.max(0, Number(cppPaid) || 0);
  const ei = Math.max(0, Number(eiPaid) || 0);
  const rpp = Math.max(0, Number(rppContributions) || 0);
  const dues = Math.max(0, Number(unionDues) || 0);
  const rrsp = Math.max(0, Number(rrspContribution) || 0);
  const fhsa = Math.max(0, Number(fhsaContribution) || 0);
  const childCare = Math.max(0, Number(childCareExpenses) || 0);
  const wfh = Math.max(0, Number(wfhExpenses) || 0);
  const spouseTuition = Math.min(5000, Math.max(0, Number(spouseTuitionTransfer) || 0));
  const otherDed = Math.max(0, Number(otherDeductions) || 0);
  const don = Math.max(0, Number(donations) || 0);

  const registeredDeductions = rrsp + fhsa;
  const totalDeductions = registeredDeductions + rpp + dues + childCare + wfh + otherDed;
  const taxableIncome = Math.max(0, grossIncome - totalDeductions);
  const taxableWithoutReg = Math.max(0, grossIncome - (rpp + dues + childCare + wfh + otherDed));

  const withReg = computeTaxForIncome({
    taxableIncome,
    employmentIncome: emp,
    province,
    cppPaid: cpp,
    eiPaid: ei,
    donations: don,
    spouseTuitionTransfer: spouseTuition,
  });

  const withoutReg = computeTaxForIncome({
    taxableIncome: taxableWithoutReg,
    employmentIncome: emp,
    province,
    cppPaid: cpp,
    eiPaid: ei,
    donations: don,
    spouseTuitionTransfer: spouseTuition,
  });

  const rrspFhsaTaxSavings = Math.max(0, withoutReg.totalTax - withReg.totalTax);
  const refundOrOwing = deducted - withReg.totalTax; // positive = refund, negative = owing
  const effectiveTaxRatePct = grossIncome > 0 ? (withReg.totalTax / grossIncome) * 100 : 0;
  const netAfterTaxIncome = Math.max(0, grossIncome - withReg.totalTax - cpp - ei);

  return {
    province,
    grossIncome,
    totalDeductions,
    registeredDeductions,
    taxableIncome,
    federalTax: Number(withReg.federalTax.toFixed(2)),
    provincialTax: Number(withReg.provincialTax.toFixed(2)),
    totalTax: Number(withReg.totalTax.toFixed(2)),
    taxDeducted: Number(deducted.toFixed(2)),
    refundOrOwing: Number(refundOrOwing.toFixed(2)),
    rrspFhsaTaxSavings: Number(rrspFhsaTaxSavings.toFixed(2)),
    marginalRatePct: Number(withReg.marginalRatePct.toFixed(1)),
    effectiveTaxRatePct: Number(effectiveTaxRatePct.toFixed(1)),
    netAfterTaxIncome: Number(netAfterTaxIncome.toFixed(2)),
  };
}
