/**
 * Tax rates and amounts by year, as the CRA publishes them.
 *
 * Sources (checked December 2026):
 * - Brackets: canada.ca "Canadian income tax rates for individuals" (2026, 2025 and all years).
 * - Basic personal amounts, Ontario surtax and tax reduction, BC tax reduction, CPP and EI:
 *   CRA payroll guide T4127, January edition of each year; Saskatchewan's and PEI's 2025
 *   amounts were raised after January (SK $19,491, PE $14,650, as on the 2025 return).
 * - Ontario's order of calculation: Form ON428 (2025), Part C. The tax reduction for each dependent
 *   child or impaired dependant (line 75 and 76): ON428 2024 ($529) and 2025 ($544); 2026 ($554) is
 *   CRA's 2027 amount ($566, T4032ON January 2027) less its 2.1% indexing.
 * - Dividend tax credit rates: TaxTips.ca tables (as a % of the grossed-up dividend).
 * - Foreign tax credit: Form T2209 (2025).
 * Quebec is not tabled by the CRA (Quebec residents file a TP-1 with Revenu Québec), so its
 * provincial part is an estimate on its 2025 table for every year.
 */

export const TAX_YEARS = [2024, 2025, 2026];

/** Half of a capital gain is taxed (the 2025 proposal to raise it to two-thirds was cancelled). */
export const CAPITAL_GAINS_INCLUSION = 0.5;

// Federal: the basic personal amount shrinks from bpa to bpaMin between the two incomes. The
// lowest rate fell from 15% to 14% on July 1, 2025, so 2025 uses 14.5% for the whole year.
export const FEDERAL = {
  2024: {
    bpa: 15705,
    bpaMin: 14156,
    bpaPhaseOut: [173205, 246752],
    cea: 1433, // Canada employment amount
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
    cea: 1471,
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

// Dividends: the taxable amount is the dividend grossed up, and the credit is a share of that.
export const FEDERAL_DIVIDENDS = {
  eligible: { grossUp: 0.38, credit: 0.150198 },
  other: { grossUp: 0.15, credit: 0.090301 },
};

// Alternative minimum tax from 2024: 20.5% over an exemption equal to the start of the 4th
// federal bracket, on a base with all of a capital gain and none of the dividend gross-up.
export const MINIMUM_TAX = { rate: 0.205, creditShare: 0.5 };

// CPP, CPP2 and EI an employee pays at most in a year.
export const PAYROLL = {
  2024: { cppMax: 3867.5, cpp2Max: 188, eiMax: 1049.12 },
  2025: { cppMax: 4034.1, cpp2Max: 396, eiMax: 1077.48 },
  2026: { cppMax: 4230.45, cpp2Max: 416, eiMax: 1123.07 },
};

/**
 * Social benefits repayment (line 23500, added to the tax on line 42200), worked out on net
 * income before adjustments (line 23400): the EI repayment first, then the OAS recovery on what
 * is left after it.
 *
 * OAS recovery tax: 15% of net income over the threshold, at most the OAS received.
 * https://www.canada.ca/en/services/benefits/publicpensions/old-age-security/recovery-tax.html
 *
 * EI repayment: 30% (box 7 of the T4E) of the lesser of the benefits in box 15 and net income
 * over 1.25 times the year's maximum insurable earnings (63,200 in 2024, 65,700 in 2025, 68,900
 * in 2026, the same ones the EI premium maximums above are on). CRA states 82,125 for 2025:
 * https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/about-your-tax-return/tax-return/completing-a-tax-return/deductions-credits-expenses/line-23500-social-benefits-repayment.html
 */
export const SOCIAL_BENEFITS_REPAYMENT = {
  oasRate: 0.15,
  eiRate: 0.3,
  oasThreshold: { 2024: 90997, 2025: 93454, 2026: 95323 },
  eiThreshold: { 2024: 79000, 2025: 82125, 2026: 86125 },
};

/**
 * Age amount (line 30100, provincial line 58080) and pension income amount (line 31400,
 * provincial line 58360). The age amount is for 65 or older on December 31: the maximum, less 15%
 * of net income (line 23600) over the threshold. The pension amount is the eligible pension
 * income, at most the maximum; a province's is at most the federal line 31400 amount.
 *
 * Federal: CRA's indexation page,
 * https://www.canada.ca/en/revenue-agency/services/tax/individuals/frequently-asked-questions-individuals/adjustment-personal-income-tax-benefit-amounts.html
 * and the $2,000 pension maximum,
 * https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/about-your-tax-return/tax-return/completing-a-tax-return/deductions-credits-expenses/line-31400-pension-income-amount.html
 *
 * Provinces, 2024 and 2025: each Form 428 (age maximum, pension maximum) and its worksheet
 * (threshold), e.g. https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/5006-c/5006-c-25e.txt
 * and .../5006-d/5006-d-25e.txt (AB 5009, BC 5010, MB 5007, NB 5004, NL 5001, NS 5003, NT 5012,
 * NU 5014, ON 5006, PE 5002, SK 5008, YT 5011; -24e for 2024).
 * Provinces, 2026: the 2026 Forms 428 come out in January 2027. Until then, the 2025 amounts
 * indexed by each province's 2026 factor (the ratio of its first bracket in CRA's T4127, January
 * 2026, to 2025's), matching the amounts the provinces announced to within $1, which are used.
 * Not indexed: Manitoba (from 2025), Prince Edward Island (T4127: "No indexing applies to Prince
 * Edward Island"), Nova Scotia's threshold and pension maximum. Check against the 2026 forms.
 * Yukon uses the federal amounts (YT428 line 58080: "amount from line 30100 of your return").
 * Quebec is left out: its credits are on the TP-1.
 */
export const AGE_AMOUNT = {
  2024: { max: 8790, threshold: 44325 },
  2025: { max: 9028, threshold: 45522 },
  2026: { max: 9208, threshold: 46432 },
};
export const PENSION_AMOUNT_MAX = 2000;

// Nova Scotia 2024 (worksheet NS428): the age amount, plus a supplement of $1,465 less 2.93% of
// taxable income over $25,000, at most $5,606 in all.
const novaScotiaAge2024 = ({ netIncome, taxableIncome }) => {
  const base = Math.max(0, 4141 - 0.15 * Math.max(0, netIncome - 30828));
  const supplement = Math.max(0, 1465 - 0.0293 * Math.max(0, taxableIncome - 25000));
  return Math.min(5606, base + supplement);
};

// [age maximum, threshold, pension maximum]; 'federal' follows the federal amounts.
export const PROVINCIAL_AGE_PENSION = {
  2024: {
    AB: [6099, 45400, 1685],
    BC: [5641, 41993, 1000],
    MB: [3728, 27749, 1000],
    NB: [5878, 43763, 1000],
    NL: [6905, 37842, 1000],
    NS: [novaScotiaAge2024, null, 1173],
    NT: [8498, 44325, 1000],
    NU: [11980, 44325, 2000],
    ON: [6054, 45068, 1714],
    PE: [5595, 33740, 1000],
    SK: [5633, 41933, 1000],
    YT: 'federal',
  },
  2025: {
    AB: [6221, 46308, 1719],
    BC: [5799, 43169, 1000],
    MB: [3728, 27749, 1000],
    NB: [6037, 44945, 1000],
    NL: [7064, 38712, 1000],
    NS: [5734, 30828, 1173],
    NT: [8727, 45522, 1000],
    NU: [12303, 45522, 2000],
    ON: [6223, 46330, 1762],
    PE: [6510, 36600, 1000],
    SK: [5785, 43066, 1000],
    YT: 'federal',
  },
  2026: {
    AB: [6345, 47234, 1753],
    BC: [5927, 44119, 1000],
    MB: [3728, 27749, 1000],
    NB: [6158, 45844, 1000],
    NL: [7142, 39138, 1000],
    NS: [5826, 30828, 1173],
    NT: [8902, 46432, 1000],
    NU: [12550, 46432, 2000],
    ON: [6342, 47210, 1796],
    PE: [6510, 36600, 1000],
    SK: [5901, 43927, 1000],
    YT: 'federal',
  },
};

/**
 * Federal credits of Phase 4, from CRA's indexation page (the same source as AGE_AMOUNT above):
 * the disability amount (line 31600), the medical expense threshold (line 33099: expenses over
 * 3% of net income or this amount, whichever is less), and the Canada workers benefit (Schedule
 * 6: 27% of working income over $3,000 up to the maximum, less 15% of adjusted net income over
 * the threshold). The home buyers' amount (line 31270) is $10,000.
 * https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/about-your-tax-return/tax-return/completing-a-tax-return/deductions-credits-expenses/line-31270-home-buyers-amount.html
 * https://www.canada.ca/en/revenue-agency/services/child-family-benefits/canada-workers-benefit.html
 */
export const FEDERAL_CREDITS = {
  2024: { disability: 9872, medicalThreshold: 2759, cwb: { single: [1590, 26149], family: [2739, 29833] } },
  2025: { disability: 10138, medicalThreshold: 2834, cwb: { single: [1633, 26855], family: [2813, 30639] } },
  2026: { disability: 10341, medicalThreshold: 2890, cwb: { single: [1665, 27392], family: [2869, 31251] } },
};
export const HOME_BUYERS_AMOUNT = 10000;
export const CWB_RATE = { phaseIn: 0.27, workingIncomeFrom: 3000, phaseOut: 0.15 };

/**
 * Provincial credits from each Form 428 (2024 and 2025, -24e and -25e, as for the age amounts):
 * `spouse` [base, maximum] for the spouse and eligible dependant amounts (base less the other
 * person's net income, at most the maximum; null maximum: the base), `disability` (line 58440)
 * and `medicalThreshold` (line 58689). All provinces have the student loan interest credit (line
 * 58520) at their lowest rate. Yukon follows the federal amounts. Nova Scotia 2024 adds a
 * supplement to the spouse amount (worksheet NS428): $3,000 less 6% of taxable income over
 * $25,000.
 * 2026: the 2025 amounts indexed by each province's 2026 factor (the ratio of its first bracket in
 * CRA's T4127, January 2026, to 2025's); Prince Edward Island and Manitoba do not index. Check
 * against the 2026 forms in January 2027.
 */
const CREDITS_2024 = {
  AB: { spouse: [21885, null], disability: 16882, medicalThreshold: 2828 },
  BC: { spouse: [11850, 10772], disability: 9435, medicalThreshold: 2616 },
  MB: { spouse: [9134, null], disability: 6180, medicalThreshold: 1728 },
  NB: { spouse: [11246, 10223], disability: 9747, medicalThreshold: 2724 },
  NL: { spouse: [9725, 8840], disability: 7299, medicalThreshold: 2356 },
  NS: { spouse: [9329, 8481], spouseSupplement: true, disability: 7341, medicalThreshold: 1637 },
  NT: { spouse: [17373, null], disability: 14088, medicalThreshold: 2759 },
  NU: { spouse: [18767, null], disability: 15973, medicalThreshold: 2759 },
  ON: { spouse: [11581, 10528], disability: 10017, medicalThreshold: 2806 },
  PE: { spouse: [12613, 11466], disability: 6890, medicalThreshold: 1678 },
  SK: { spouse: [20341, 18491], disability: 10894, medicalThreshold: 2610 },
  YT: 'federal',
};
const CREDITS_2025 = {
  AB: { spouse: [22323, null], disability: 17219, medicalThreshold: 2884 },
  BC: { spouse: [12181, 11073], disability: 9699, medicalThreshold: 2689 },
  MB: { spouse: [9134, null], disability: 6180, medicalThreshold: 1728 },
  NB: { spouse: [11550, 10499], disability: 10010, medicalThreshold: 2798 },
  NL: { spouse: [9948, 9043], disability: 7467, medicalThreshold: 2410 },
  NS: { spouse: [12618, 11744], disability: 7341, medicalThreshold: 1637 },
  NT: { spouse: [17842, null], disability: 14469, medicalThreshold: 2834 },
  NU: { spouse: [19274, null], disability: 16405, medicalThreshold: 2834 },
  ON: { spouse: [11905, 10823], disability: 10298, medicalThreshold: 2885 },
  PE: { spouse: [13687, 12443], disability: 6890, medicalThreshold: 1678 },
  SK: { spouse: [21440, 19491], disability: 13986, medicalThreshold: 2681 },
  YT: 'federal',
};
const NOT_INDEXED = new Set(['PE', 'MB']);
const indexed = (from, factorOf) =>
  Object.fromEntries(
    Object.entries(from).map(([prov, c]) => {
      if (c === 'federal') return [prov, c];
      const f = NOT_INDEXED.has(prov) ? 1 : factorOf(prov);
      const up = (v) => (v === null ? null : Math.round(v * f));
      return [prov, { spouse: c.spouse.map(up), disability: up(c.disability), medicalThreshold: up(c.medicalThreshold) }];
    })
  );

// Dividend tax credit as [eligible, other] rates of the grossed-up dividend, by province.
const DTC = {
  NL: [0.063, 0.032],
  PE: [0.105, 0.013],
  NS: [0.0885, 0.015], // other: 2.99% in 2024, below
  NB: [0.14, 0.0275],
  QC: [0.117, 0.0342],
  ON: [0.1, 0.029863],
  MB: [0.08, 0.007835],
  SK: [0.11, 0.02519],
  AB: [0.0812, 0.0218],
  BC: [0.12, 0.0196],
  YT: [0.1202, 0.0067],
  NT: [0.115, 0.06],
  NU: [0.0551, 0.0261],
};

// Nova Scotia's 2024 amount went down with income; Manitoba's goes to 0 from 2025.
const novaScotia2024 = (netIncome) =>
  netIncome <= 25000 ? 11481 : netIncome >= 75000 ? 8481 : 11481 - (netIncome - 25000) * 0.06;
const manitobaFrom2025 = (netIncome) =>
  netIncome <= 200000 ? 15780 : netIncome >= 400000 ? 0 : 15780 - ((netIncome - 200000) * 15780) / 200000;

const QUEBEC = {
  bpa: 18571,
  brackets: [
    [53255, 0.14],
    [106495, 0.19],
    [129590, 0.24],
    [Infinity, 0.2575],
  ],
  abatementPct: 0.165, // federal tax abatement for Quebec residents (line 44000)
  estimate: true,
};

/**
 * Each province and territory by year: `bpa` (a number, or a function of net income), `brackets`
 * as [upper limit, rate], and where they apply: `surtax` (Ontario), `reduction` (Ontario: twice
 * the basic amount less the tax; BC: the basic amount less a share of net income over a level; LOW, the low-income reductions of NL,
 * PE, NS and NB: the claims less a share of family net income over a level),
 * `spouse` (Ontario's spouse amount), `donationHigh` (the rate on donations over $200, where it
 * isn't the top bracket's), `cea` (Yukon's Canada employment amount) and `federalBpa` (Yukon's
 * amount follows the federal one).
 */
export const PROVINCIAL = {
  2024: {
    ON: {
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
      reduction: { kind: 'ON', basic: 286, perDependant: 529 },
      // LIFT credit (Schedule ON428-A, 5006-A): 5.05% of employment income up to $875, less 5% of adjusted net
      // income over $32,500, or of family net income over $65,000 if more. https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/5006-a/5006-a-fill-24e.pdf
      lift: { rate: 0.0505, max: 875, single: 32500, family: 65000, phaseOut: 0.05 },
      donationHigh: 0.1116,
    },
    BC: {
      bpa: 12580,
      brackets: [
        [47937, 0.0506],
        [95875, 0.077],
        [110076, 0.105],
        [133664, 0.1229],
        [181232, 0.147],
        [252752, 0.168],
        [Infinity, 0.205],
      ],
      reduction: { kind: 'BC', basic: 547, from: 24338, rate: 0.0356 },
    },
    AB: {
      bpa: 21885,
      brackets: [
        [148269, 0.1],
        [177922, 0.12],
        [237230, 0.13],
        [355845, 0.14],
        [Infinity, 0.15],
      ],
    },
    QC: QUEBEC,
    MB: {
      bpa: 15780,
      brackets: [
        [47000, 0.108],
        [100000, 0.1275],
        [Infinity, 0.174],
      ],
    },
    SK: {
      bpa: 18491,
      brackets: [
        [52057, 0.105],
        [148734, 0.125],
        [Infinity, 0.145],
      ],
    },
    NS: {
      // Low-income tax reduction: the claims, less `rate` of family net income over `from`. Form 428 (5003-C) for 2024: https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/5003-c/5003-c-fill-24e.pdf
      reduction: { kind: 'LOW', basic: 300, spouse: 300, dependant: 300, max: 600, perChild: 165, from: 15000, rate: 0.05 },
      // Age tax credit: born 65 or more years before the year's end, with taxable income under $24,000
      ageCredit: { amount: 1000, under: 24000 },
      bpa: novaScotia2024,
      brackets: [
        [29590, 0.0879],
        [59180, 0.1495],
        [93000, 0.1667],
        [150000, 0.175],
        [Infinity, 0.21],
      ],
      dtcOther: 0.0299,
    },
    NB: {
      // Low-income tax reduction: the claims, less `rate` of family net income over `from`. Form 428 (5004-C) for 2024: https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/5004-c/5004-c-fill-24e.pdf
      reduction: { kind: 'LOW', basic: 781, spouse: 781, dependant: 781, max: 1562, from: 21343, rate: 0.03 },
      bpa: 13044,
      brackets: [
        [49958, 0.094],
        [99916, 0.14],
        [185064, 0.16],
        [Infinity, 0.195],
      ],
    },
    NL: {
      // Low-income tax reduction: the claims, less `rate` of family net income over `from`. Form 428 (5001-C) for 2024: https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/5001-c/5001-c-fill-24e.pdf
      reduction: { kind: 'LOW', basic: 974, spouse: 544, dependant: 544, max: 1518, from: 23390, fromFamily: 39551, rate: 0.16 },
      bpa: 10818,
      brackets: [
        [43198, 0.087],
        [86395, 0.145],
        [154244, 0.158],
        [215943, 0.178],
        [275870, 0.198],
        [551739, 0.208],
        [1103478, 0.213],
        [Infinity, 0.218],
      ],
    },
    PE: {
      // Low-income tax reduction: the claims, less `rate` of family net income over `from`. Form 428 (5002-C) for 2024: https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/5002-c/5002-c-fill-24e.pdf
      reduction: { kind: 'LOW', basic: 350, spouse: 350, dependant: 350, age: 250, perChild: 300, from: 21500, rate: 0.05 },
      bpa: 13500,
      brackets: [
        [32656, 0.0965],
        [64313, 0.1363],
        [105000, 0.1665],
        [140000, 0.18],
        [Infinity, 0.1875],
      ],
    },
    NT: {
      bpa: 17373,
      brackets: [
        [50597, 0.059],
        [101198, 0.086],
        [164525, 0.122],
        [Infinity, 0.1405],
      ],
    },
    NU: {
      bpa: 18767,
      brackets: [
        [53268, 0.04],
        [106537, 0.07],
        [173205, 0.09],
        [Infinity, 0.115],
      ],
    },
    YT: {
      federalBpa: true,
      cea: true,
      brackets: [
        [55867, 0.064],
        [111733, 0.09],
        [173205, 0.109],
        [500000, 0.128],
        [Infinity, 0.15],
      ],
    },
  },
  2025: {
    ON: {
      bpa: 12747,
      spouse: { max: 10823, base: 11905 },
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
      reduction: { kind: 'ON', basic: 294, perDependant: 544 },
      // LIFT credit (Schedule ON428-A, 5006-A): 5.05% of employment income up to $875, less 5% of adjusted net
      // income over $32,500, or of family net income over $65,000 if more. https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/5006-a/5006-a-fill-25e.pdf
      lift: { rate: 0.0505, max: 875, single: 32500, family: 65000, phaseOut: 0.05 },
      donationHigh: 0.1116,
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
      reduction: { kind: 'BC', basic: 562, from: 25020, rate: 0.0356 },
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
    QC: QUEBEC,
    MB: {
      bpa: manitobaFrom2025,
      brackets: [
        [47564, 0.108],
        [101200, 0.1275],
        [Infinity, 0.174],
      ],
    },
    SK: {
      bpa: 19491,
      brackets: [
        [53463, 0.105],
        [152750, 0.125],
        [Infinity, 0.145],
      ],
    },
    NS: {
      // Low-income tax reduction: the claims, less `rate` of family net income over `from`. Form 428 (5003-C) for 2025: https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/5003-c/5003-c-fill-25e.pdf
      reduction: { kind: 'LOW', basic: 300, spouse: 300, dependant: 300, max: 600, perChild: 165, from: 15000, rate: 0.05 },
      // Age tax credit: born 65 or more years before the year's end, with taxable income under $24,000
      ageCredit: { amount: 1000, under: 24000 },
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
      // Low-income tax reduction: the claims, less `rate` of family net income over `from`. Form 428 (5004-C) for 2025: https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/5004-c/5004-c-fill-25e.pdf
      reduction: { kind: 'LOW', basic: 802, spouse: 802, dependant: 802, max: 1604, from: 21920, rate: 0.03 },
      bpa: 13396,
      brackets: [
        [51306, 0.094],
        [102614, 0.14],
        [190060, 0.16],
        [Infinity, 0.195],
      ],
    },
    NL: {
      // Low-income tax reduction: the claims, less `rate` of family net income over `from`. Form 428 (5001-C) for 2025: https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/5001-c/5001-c-fill-25e.pdf
      reduction: { kind: 'LOW', basic: 997, spouse: 557, dependant: 557, max: 1554, from: 23928, fromFamily: 40460, rate: 0.16 },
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
      // Low-income tax reduction: the claims, less `rate` of family net income over `from`. Form 428 (5002-C) for 2025: https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/5002-c/5002-c-fill-25e.pdf
      reduction: { kind: 'LOW', basic: 350, spouse: 350, dependant: 350, age: 250, perChild: 300, from: 22650, rate: 0.05 },
      bpa: 14650,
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
      federalBpa: true,
      cea: true,
      brackets: [
        [57375, 0.064],
        [114750, 0.09],
        [177882, 0.109],
        [500000, 0.128],
        [Infinity, 0.15],
      ],
    },
  },
  2026: {
    ON: {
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
      reduction: { kind: 'ON', basic: 300, perDependant: 554 },
      // LIFT credit (Schedule ON428-A, 5006-A): 5.05% of employment income up to $875, less 5% of adjusted net
      // income over $32,500, or of family net income over $65,000 if more. 2025's figures (not indexed) until the 2026 schedule is out.
      lift: { rate: 0.0505, max: 875, single: 32500, family: 65000, phaseOut: 0.05 },
      donationHigh: 0.1116,
    },
    BC: {
      bpa: 13216,
      brackets: [
        [50363, 0.056],
        [100728, 0.077],
        [115648, 0.105],
        [140430, 0.1229],
        [190405, 0.147],
        [265545, 0.168],
        [Infinity, 0.205],
      ],
      reduction: { kind: 'BC', basic: 575, from: 25570, rate: 0.0356 },
    },
    AB: {
      bpa: 22769,
      brackets: [
        [61200, 0.08],
        [154259, 0.1],
        [185111, 0.12],
        [246813, 0.13],
        [370220, 0.14],
        [Infinity, 0.15],
      ],
    },
    QC: QUEBEC,
    MB: {
      bpa: manitobaFrom2025,
      brackets: [
        [47564, 0.108],
        [101200, 0.1275],
        [Infinity, 0.174],
      ],
    },
    SK: {
      bpa: 20381,
      brackets: [
        [54532, 0.105],
        [155805, 0.125],
        [Infinity, 0.145],
      ],
    },
    NS: {
      // Low-income tax reduction: the claims, less `rate` of family net income over `from`. 2025's figures until the 2026 Form 428 is out (January 2027).
      reduction: { kind: 'LOW', basic: 300, spouse: 300, dependant: 300, max: 600, perChild: 165, from: 15000, rate: 0.05 },
      // Age tax credit: born 65 or more years before the year's end, with taxable income under $24,000
      ageCredit: { amount: 1000, under: 24000 },
      bpa: 11932,
      brackets: [
        [30995, 0.0879],
        [61991, 0.1495],
        [97417, 0.1667],
        [157124, 0.175],
        [Infinity, 0.21],
      ],
    },
    NB: {
      // Low-income tax reduction: the claims, less `rate` of family net income over `from`. 2025's figures until the 2026 Form 428 is out (January 2027).
      reduction: { kind: 'LOW', basic: 802, spouse: 802, dependant: 802, max: 1604, from: 21920, rate: 0.03 },
      bpa: 13664,
      brackets: [
        [52333, 0.094],
        [104666, 0.14],
        [193861, 0.16],
        [Infinity, 0.195],
      ],
    },
    NL: {
      // Low-income tax reduction: the claims, less `rate` of family net income over `from`. 2025's figures until the 2026 Form 428 is out (January 2027).
      reduction: { kind: 'LOW', basic: 997, spouse: 557, dependant: 557, max: 1554, from: 23928, fromFamily: 40460, rate: 0.16 },
      bpa: 11188,
      brackets: [
        [44678, 0.087],
        [89354, 0.145],
        [159528, 0.158],
        [223340, 0.178],
        [285319, 0.198],
        [570638, 0.208],
        [1141275, 0.213],
        [Infinity, 0.218],
      ],
    },
    PE: {
      // Low-income tax reduction: the claims, less `rate` of family net income over `from`. 2025's figures until the 2026 Form 428 is out (January 2027).
      reduction: { kind: 'LOW', basic: 350, spouse: 350, dependant: 350, age: 250, perChild: 300, from: 22650, rate: 0.05 },
      bpa: 15000,
      brackets: [
        [33928, 0.095],
        [65820, 0.1347],
        [106890, 0.166],
        [142520, 0.1762],
        [200000, 0.19],
        [Infinity, 0.2],
      ],
    },
    NT: {
      bpa: 18198,
      brackets: [
        [53003, 0.059],
        [106009, 0.086],
        [172346, 0.122],
        [Infinity, 0.1405],
      ],
    },
    NU: {
      bpa: 19659,
      brackets: [
        [55801, 0.04],
        [111602, 0.07],
        [181439, 0.09],
        [Infinity, 0.115],
      ],
    },
    YT: {
      federalBpa: true,
      cea: true,
      brackets: [
        [58523, 0.064],
        [117045, 0.09],
        [181440, 0.109],
        [500000, 0.128],
        [Infinity, 0.15],
      ],
    },
  },
};

/** The province's dividend tax credit rates for the year, as { eligible, other }. */
export function provincialDividendRates(year, province) {
  const [eligible, other] = DTC[province] || DTC.ON;
  return { eligible, other: PROVINCIAL[year]?.[province]?.dtcOther ?? other };
}

export const PROVINCIAL_CREDITS = {
  2024: CREDITS_2024,
  2025: CREDITS_2025,
  2026: indexed(CREDITS_2025, (prov) => PROVINCIAL[2026][prov].brackets[0][0] / PROVINCIAL[2025][prov].brackets[0][0]),
};
