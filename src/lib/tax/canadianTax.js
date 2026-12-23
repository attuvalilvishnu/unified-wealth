/**
 * Canadian Federal + Provincial/Territorial Income Tax & Refund Estimator. Federal, Ontario, CPP
 * and EI rules for 2024 to 2026; the other provinces use their 2025 tables.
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

// Federal rules by tax year. The lowest rate fell from 15% to 14% on July 1, 2025, so 2025 uses
// 14.5% for the year, for the bracket and for credits alike. The basic personal amount shrinks
// from bpa to bpaMin between the two incomes in bpaPhaseOut.
const FEDERAL = {
  2024: {
    bpa: 15705,
    bpaMin: 14156,
    bpaPhaseOut: [173205, 246752],
    cea: 1433,
    brackets: [
      [55867, 0.15],
      [111733, 0.205],
      [173205, 0.26],
      [246752, 0.29],
      [Infinity, 0.33],
    ],
  },
  2025: {
    bpa: 16129,
    bpaMin: 14538,
    bpaPhaseOut: [177882, 253414],
    cea: 1471, // Canada employment amount
    brackets: [
      [57375, 0.145],
      [114750, 0.205],
      [177882, 0.26],
      [253414, 0.29],
      [Infinity, 0.33],
    ],
  },
  2026: {
    bpa: 16452,
    bpaMin: 14829,
    bpaPhaseOut: [181440, 258482],
    cea: 1501,
    brackets: [
      [58523, 0.14],
      [117045, 0.205],
      [181440, 0.26],
      [258482, 0.29],
      [Infinity, 0.33],
    ],
  },
};

// CPP, CPP2 and EI an employee pays at most in a year: more than this, from two employers, comes
// back as an overpayment. CPP is 4.95% base (a credit) and 1% enhanced (a deduction) of 5.95%.
const PAYROLL = {
  2024: { cppMax: 3867.5, cpp2Max: 188, eiMax: 1049.12 },
  2025: { cppMax: 4034.1, cpp2Max: 396, eiMax: 1077.48 },
  2026: { cppMax: 4230.45, cpp2Max: 416, eiMax: 1123.07 },
};
const CPP_BASE_SHARE = 4.95 / 5.95;

// Ontario by year; other provinces use the 2025 table below for both years.
const ONTARIO = {
  2024: {
    bpa: 12399,
    spouse: { max: 10528, base: 11581 },
    brackets: [
      [51446, 0.0505],
      [102894, 0.0915],
      [150000, 0.1116],
      [220000, 0.1216],
      [Infinity, 0.1316],
    ],
    surtax: [
      [5554, 0.2],
      [7108, 0.36],
    ],
  },
  2025: {
    bpa: 12747,
    spouse: { max: 10823, base: 11906 },
    brackets: [
      [52886, 0.0505],
      [105775, 0.0915],
      [150000, 0.1116],
      [220000, 0.1216],
      [Infinity, 0.1316],
    ],
    surtax: [
      [5710, 0.2],
      [7307, 0.36],
    ],
  },
  2026: {
    bpa: 12989,
    spouse: { max: 11029, base: 12133 },
    brackets: [
      [53891, 0.0505],
      [107785, 0.0915],
      [150000, 0.1116],
      [220000, 0.1216],
      [Infinity, 0.1316],
    ],
    surtax: [
      [5818, 0.2],
      [7446, 0.36],
    ],
  },
};

export const TAX_YEARS = [2024, 2025, 2026];
const yearOf = (taxYear) => (FEDERAL[taxYear] ? taxYear : TAX_YEARS[TAX_YEARS.length - 1]);

// Ontario Health Premium, on taxable income
function ontarioHealthPremium(income) {
  const steps = [
    [20000, 36000, 0, 0.06, 300],
    [36000, 48000, 300, 0.06, 450],
    [48000, 72000, 450, 0.25, 600],
    [72000, 200000, 600, 0.25, 750],
    [200000, Infinity, 750, 0.25, 900],
  ];
  let premium = 0;
  for (const [from, , start, rate, cap] of steps) {
    if (income > from) premium = Math.min(cap, start + (income - from) * rate);
  }
  return premium;
}

function federalBpa(fed, netIncome) {
  const [from, to] = fed.bpaPhaseOut;
  if (netIncome <= from) return fed.bpa;
  if (netIncome >= to) return fed.bpaMin;
  return fed.bpa - ((fed.bpa - fed.bpaMin) * (netIncome - from)) / (to - from);
}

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
    // Ontario surtax on basic provincial tax: 20% over $5,710 + 36% over $7,307 (2025)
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
  taxYear,
  taxableIncome,
  employmentIncome,
  province,
  cppCredit,
  eiCredit,
  donations,
  spouseTuitionTransfer = 0,
  claimSpouse = false,
  spouseNetIncome = 0,
}) {
  const year = yearOf(taxYear);
  const fed = FEDERAL[year];
  const prov = province === 'ON' ? ONTARIO[year] : PROVINCIAL_2025[province] || ONTARIO[year];
  const fedRate = fed.brackets[0][1];

  const fedGross = computeBracketTax(taxableIncome, fed.brackets);
  const cappedFedTuition = Math.min(5000, Math.max(0, Number(spouseTuitionTransfer) || 0));
  const bpa = federalBpa(fed, taxableIncome);
  const fedSpouse = claimSpouse ? Math.max(0, bpa - spouseNetIncome) : 0;
  const fedCreditsBase =
    bpa + fedSpouse + Math.min(employmentIncome, fed.cea) + cppCredit + eiCredit + cappedFedTuition;
  const fedDonationCredit =
    donations > 0
      ? Math.min(donations, 200) * fedRate + Math.max(0, donations - 200) * 0.29
      : 0;
  const federalCredits = fedCreditsBase * fedRate + fedDonationCredit;
  const basicFederalTax = Math.max(0, fedGross.tax - federalCredits);
  let federalTax = basicFederalTax;
  if (prov.abatementPct) {
    federalTax = federalTax * (1 - prov.abatementPct);
  }

  const provGross = computeBracketTax(taxableIncome, prov.brackets);
  const provLowestRate = prov.brackets[0][1];
  const provSpouse =
    claimSpouse && prov.spouse ? Math.max(0, Math.min(prov.spouse.max, prov.spouse.base - spouseNetIncome)) : 0;
  const provCreditsBase = prov.bpa + provSpouse + cppCredit + eiCredit;
  const provDonationCredit =
    donations > 0
      ? Math.min(donations, 200) * provLowestRate +
        Math.max(0, donations - 200) * prov.brackets[prov.brackets.length - 1][1]
      : 0;
  const provincialCredits = provCreditsBase * provLowestRate + provDonationCredit;
  let provincialTax = Math.max(0, provGross.tax - provincialCredits);

  let surtaxAmt = 0;
  if (prov.surtax) {
    for (const [threshold, rate] of prov.surtax) {
      if (provincialTax > threshold) {
        surtaxAmt += (provincialTax - threshold) * rate;
      }
    }
    provincialTax += surtaxAmt;
  }
  const healthPremium = province === 'ON' ? ontarioHealthPremium(taxableIncome) : 0;
  provincialTax += healthPremium;

  const totalTax = federalTax + provincialTax;
  const surtaxFactor = !prov.surtax
    ? 1
    : 1 + (surtaxAmt > 0 ? prov.surtax.filter(([t]) => provincialTax - healthPremium - surtaxAmt > t).reduce((sum, [, r]) => sum + r, 0) : 0);
  const combinedMarginalRate =
    (prov.abatementPct ? fedGross.marginalRate * (1 - prov.abatementPct) : fedGross.marginalRate) +
    provGross.marginalRate * surtaxFactor;

  return {
    federalTax,
    provincialTax,
    totalTax,
    federalCredits,
    provincialCredits,
    healthPremium,
    marginalRatePct: combinedMarginalRate * 100,
    // Line by line, for the T1 worksheet: Schedule 1 and the provincial Form 428 in short.
    parts: {
      federalTaxOnIncome: fedGross.tax,
      basicPersonal: bpa,
      spouseAmount: fedSpouse,
      cppCredit,
      eiCredit,
      employmentAmount: Math.min(employmentIncome, fed.cea),
      tuitionTransfer: cappedFedTuition,
      creditsBase: fedCreditsBase,
      creditRate: fedRate,
      donationCredit: fedDonationCredit,
      basicFederalTax,
      quebecAbatement: basicFederalTax - federalTax,
      provincialTaxOnIncome: provGross.tax,
      provincialSurtax: surtaxAmt,
    },
  };
}

/**
 * Estimates Canadian income tax, RRSP/FHSA tax savings, and refund/balance owing.
 */
export function calculateCanadianTax({
  taxYear = 2025,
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
  claimSpouse = false, // the spouse or common-law partner amount
  spouseNetIncome = 0,
}) {
  const year = yearOf(Number(taxYear));
  const payroll = PAYROLL[year];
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

  const spouseIncome = Math.max(0, Number(spouseNetIncome) || 0);

  // CPP: the base part is a credit, the enhanced part and CPP2 a deduction (line 22215), and
  // anything over the year's maximum (two employers) comes back
  const cpp1 = Math.min(cpp, payroll.cppMax);
  const cpp2 = Math.min(Math.max(0, cpp - payroll.cppMax), payroll.cpp2Max);
  const cppOverpayment = Math.max(0, cpp - payroll.cppMax - payroll.cpp2Max);
  const cppCredit = cpp1 * CPP_BASE_SHARE;
  const cppDeduction = cpp1 - cppCredit + cpp2;
  const eiCredit = Math.min(ei, payroll.eiMax);
  const eiOverpayment = ei - payroll.eiMax > 1 ? ei - payroll.eiMax : 0;

  const registeredDeductions = rrsp + fhsa;
  const otherDeductionsTotal = rpp + dues + childCare + wfh + otherDed + cppDeduction;
  const totalDeductions = registeredDeductions + otherDeductionsTotal;
  const taxableIncome = Math.max(0, grossIncome - totalDeductions);
  const taxableWithoutReg = Math.max(0, grossIncome - otherDeductionsTotal);

  const common = {
    taxYear: year,
    employmentIncome: emp,
    province,
    cppCredit,
    eiCredit,
    donations: don,
    spouseTuitionTransfer: spouseTuition,
    claimSpouse: Boolean(claimSpouse),
    spouseNetIncome: spouseIncome,
  };
  const withReg = computeTaxForIncome({ ...common, taxableIncome });
  const withoutReg = computeTaxForIncome({ ...common, taxableIncome: taxableWithoutReg });

  const rrspFhsaTaxSavings = Math.max(0, withoutReg.totalTax - withReg.totalTax);
  const totalCredits = deducted + cppOverpayment + eiOverpayment;
  const refundOrOwing = totalCredits - withReg.totalTax; // positive = refund, negative = owing
  const effectiveTaxRatePct = grossIncome > 0 ? (withReg.totalTax / grossIncome) * 100 : 0;
  const netAfterTaxIncome = Math.max(0, grossIncome - withReg.totalTax - (cpp - cppOverpayment) - (ei - eiOverpayment));
  const money = (v) => Number(v.toFixed(2));

  return {
    taxYear: year,
    province,
    grossIncome,
    netIncome: money(taxableIncome),
    cppDeduction: money(cppDeduction),
    federalCredits: money(withReg.federalCredits),
    provincialCredits: money(withReg.provincialCredits),
    healthPremium: money(withReg.healthPremium),
    cppOverpayment: money(cppOverpayment),
    eiOverpayment: money(eiOverpayment),
    totalCredits: money(totalCredits),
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
    parts: Object.fromEntries(
      Object.entries(withReg.parts).map(([key, value]) => [key, key === 'creditRate' ? value : money(value)])
    ),
    effectiveTaxRatePct: Number(effectiveTaxRatePct.toFixed(1)),
    netAfterTaxIncome: Number(netAfterTaxIncome.toFixed(2)),
  };
}
