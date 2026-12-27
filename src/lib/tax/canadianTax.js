/**
 * Canadian federal and provincial/territorial income tax for 2024 to 2026, as on the T1: T4
 * employment income, interest, dividends (grossed up, with the dividend tax credits), capital
 * gains and losses (Schedule 3, with net capital losses of other years), the usual deductions
 * and credits, the foreign tax credit, and the Ontario and BC tax reductions. The rates and
 * amounts, and where they come from, are in ./rates.js.
 */

import {
  AGE_AMOUNT,
  CAPITAL_GAINS_INCLUSION,
  CWB_RATE,
  FEDERAL,
  FEDERAL_CREDITS,
  FEDERAL_DIVIDENDS,
  HOME_BUYERS_AMOUNT,
  MINIMUM_TAX,
  PAYROLL,
  PENSION_AMOUNT_MAX,
  PROVINCIAL,
  PROVINCIAL_AGE_PENSION,
  PROVINCIAL_CREDITS,
  SOCIAL_BENEFITS_REPAYMENT,
  TAX_YEARS,
  provincialDividendRates,
} from './rates';

export { TAX_YEARS };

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

const CPP_BASE_SHARE = 4.95 / 5.95;
const yearOf = (taxYear) => (FEDERAL[taxYear] ? taxYear : TAX_YEARS[TAX_YEARS.length - 1]);
const amount = (value) => Math.max(0, Number(value) || 0);

// Ontario Health Premium, on taxable income
/** Parts that are rates or counts, not money: kept as they are. */
const UNROUNDED_PARTS = new Set(['creditRate', 'provincialCreditRate', 'provincialReductionDependants']);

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

// The age amount: the maximum, less 15% of net income over the threshold.
const ageAmountOf = (max, threshold, netIncome) => Math.max(0, max - 0.15 * Math.max(0, netIncome - threshold));

/** Line 30100 and line 58080 (65 or older), line 31400 and line 58360 (eligible pension income). */
export function ageAndPensionAmounts({ year, province, netIncome, taxableIncome = netIncome, age65, pensionIncome }) {
  const fed = AGE_AMOUNT[year];
  const federalAge = age65 ? ageAmountOf(fed.max, fed.threshold, netIncome) : 0;
  const federalPension = Math.min(PENSION_AMOUNT_MAX, amount(pensionIncome));
  const rule = PROVINCIAL_AGE_PENSION[year]?.[province];
  if (!rule) return { federalAge, federalPension, provincialAge: 0, provincialPension: 0 };
  if (rule === 'federal') return { federalAge, federalPension, provincialAge: federalAge, provincialPension: federalPension };
  const [max, threshold, pensionMax] = rule;
  const provincialAge = !age65
    ? 0
    : typeof max === 'function'
      ? max({ netIncome, taxableIncome })
      : ageAmountOf(max, threshold, netIncome);
  return { federalAge, federalPension, provincialAge, provincialPension: Math.min(pensionMax, federalPension) };
}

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

/**
 * Federal and provincial tax on one taxable income, Schedule 1 and the provincial Form 428 in
 * short. `netIncome` is line 23600 (what the income-tested amounts go by), `taxableIncome` line
 * 26000; the dividends are the grossed-up (taxable) amounts.
 */
function computeTaxForIncome({
  taxYear,
  netIncome,
  taxableIncome,
  employmentIncome,
  province,
  cppCredit,
  eiCredit,
  donations,
  spouseTuitionTransfer = 0,
  claimSpouse = false,
  spouseNetIncome = 0,
  eligibleDividends = 0,
  otherDividends = 0,
  foreignIncome = 0,
  foreignTaxPaid = 0,
  age65 = false,
  eligiblePensionIncome = 0,
  reductionDependants = 0,
  partnerNetIncome = null, // the spouse's net income (LIFT credit, low-income reductions); null when single
  familyReductionChildren = 0, // children under 19 for NS and PE's low-income reductions, for the claimant only
  claimsFamilyReduction = true, // with a spouse, the higher net income claims the family's reduction
  medicalExpenses = 0,
  disabilitySelf = false,
  disabilityTransfer = 0,
  studentLoanInterest = 0,
  tuitionAvailable = 0, // this year's tuition plus what was carried forward (Schedule 11)
  homeBuyers = false,
  claimDependant = false,
  dependantNetIncome = 0,
  // Part-year residents: the share of the year resident in Canada, for the amounts claimed by days
  residentShare = 1,
}) {
  const year = yearOf(taxYear);
  const fed = FEDERAL[year];
  // Newcomers and emigrants claim lines 30000, 30100, 30300, 30400, 31600, 31800 and 32600 (and
  // the provincial ones that match) for the days they were resident, unless 90% or more of their
  // net world income of the rest of the year was Canadian (residentShare 1 then):
  // https://www.canada.ca/en/revenue-agency/services/tax/international-non-residents/individuals-leaving-entering-canada-non-residents/federal-non-refundable-tax-credits-newcomers-emigrants.html
  // and each province's tax information (5009-PC, "Newcomers to Canada and emigrants").
  const share = Math.min(1, Math.max(0, Number.isFinite(Number(residentShare)) ? Number(residentShare) : 1));
  const byDays = (value) => value * share;
  const agePensionFull = ageAndPensionAmounts({
    year,
    province,
    netIncome,
    taxableIncome,
    age65,
    pensionIncome: eligiblePensionIncome,
  });
  const agePension = {
    ...agePensionFull,
    federalAge: byDays(agePensionFull.federalAge),
    provincialAge: byDays(agePensionFull.provincialAge),
  };
  const prov = PROVINCIAL[year][province] || PROVINCIAL[year].ON;
  const fedRate = fed.brackets[0][1];

  // Federal: tax on income, less the non-refundable credits, then the dividend tax credit
  // (line 40425) to basic federal tax (line 42900), then the foreign tax credit (line 40500).
  const fedGross = computeBracketTax(taxableIncome, fed.brackets);
  const cappedFedTuition = byDays(Math.min(5000, amount(spouseTuitionTransfer)));
  const bpaFull = federalBpa(fed, netIncome);
  const bpa = byDays(bpaFull);
  const fedSpouse = claimSpouse ? byDays(Math.max(0, bpaFull - spouseNetIncome)) : 0;
  // Line 30400: the eligible dependant, as the spouse amount, never with it.
  const fedDependant = claimDependant && !claimSpouse ? byDays(Math.max(0, bpaFull - amount(dependantNetIncome))) : 0;
  const employmentAmount = Math.min(employmentIncome, fed.cea);
  const fc = FEDERAL_CREDITS[year];
  const fedDisabilitySelf = byDays(disabilitySelf ? fc.disability : 0);
  const fedDisabilityTransfer = byDays(Math.min(amount(disabilityTransfer), fc.disability));
  const fedDisability = fedDisabilitySelf + fedDisabilityTransfer;
  const fedMedical = Math.max(0, amount(medicalExpenses) - Math.min(0.03 * netIncome, fc.medicalThreshold));
  const homeBuyersAmount = homeBuyers ? HOME_BUYERS_AMOUNT : 0;
  const creditsBeforeTuition =
    bpa +
    agePension.federalAge +
    fedSpouse +
    fedDependant +
    employmentAmount +
    cppCredit +
    eiCredit +
    homeBuyersAmount +
    agePension.federalPension +
    fedDisability +
    amount(studentLoanInterest) +
    cappedFedTuition +
    fedMedical;
  // Schedule 11: only the tuition that brings federal tax to zero is used; the rest carries on.
  const tuitionUsed = Math.min(amount(tuitionAvailable), Math.max(0, fedGross.tax / fedRate - creditsBeforeTuition));
  const fedCreditsBase = creditsBeforeTuition + tuitionUsed;
  // Donations: 15% (the lowest rate) on the first $200, then 33% on what falls in the top bracket
  // and 29% on the rest.
  const overTwoHundred = Math.max(0, donations - 200);
  const atTopRate = Math.min(overTwoHundred, Math.max(0, taxableIncome - fed.brackets[3][0]));
  const fedDonationCredit =
    donations > 0 ? Math.min(donations, 200) * fedRate + atTopRate * 0.33 + (overTwoHundred - atTopRate) * 0.29 : 0;
  const federalCredits = fedCreditsBase * fedRate + fedDonationCredit;
  const federalDividendCredit =
    eligibleDividends * FEDERAL_DIVIDENDS.eligible.credit + otherDividends * FEDERAL_DIVIDENDS.other.credit;
  const basicFederalTax = Math.max(0, fedGross.tax - federalCredits - federalDividendCredit);
  // Foreign tax on investment income: at most 15% of that income, and at most the Canadian tax
  // on it (Form T2209).
  const foreignShare = netIncome > 0 ? Math.min(1, foreignIncome / netIncome) : 0;
  const foreignTax = Math.min(foreignTaxPaid, foreignIncome * 0.15);
  const federalForeignTaxCredit = Math.min(foreignTax, basicFederalTax * foreignShare);
  const netFederalTax = basicFederalTax - federalForeignTaxCredit;
  const quebecAbatement = prov.abatementPct ? basicFederalTax * prov.abatementPct : 0;
  const federalTax = netFederalTax - quebecAbatement;

  // Provincial: tax on income less the non-refundable credits; Ontario adds its surtax before
  // the dividend tax credit; then the tax reduction, the foreign tax credit (Form T2036) and, in
  // Ontario, the health premium.
  const provGross = computeBracketTax(taxableIncome, prov.brackets);
  const provLowestRate = prov.brackets[0][1];
  const provBpa = byDays(prov.federalBpa ? bpaFull : typeof prov.bpa === 'function' ? prov.bpa(netIncome) : prov.bpa);
  // Spouse and eligible dependant: the base less their net income, at most the maximum (Form 428).
  const pc = PROVINCIAL_CREDITS[year]?.[province];
  const provSpouseRule = prov.spouse
    ? [prov.spouse.base, prov.spouse.max]
    : pc && pc !== 'federal'
      ? pc.spouse
      : null;
  const provPartnerAmount = (income) => {
    if (pc === 'federal') return Math.max(0, bpaFull - income);
    if (!provSpouseRule) return 0;
    const [base, max] = provSpouseRule;
    const value = Math.max(0, base - income);
    const capped = max === null ? value : Math.min(max, value);
    // Nova Scotia 2024: plus $3,000 less 6% of taxable income over $25,000 (worksheet NS428).
    return capped + (pc?.spouseSupplement ? Math.max(0, 3000 - 0.06 * Math.max(0, taxableIncome - 25000)) : 0);
  };
  const provSpouse = claimSpouse ? byDays(provPartnerAmount(spouseNetIncome)) : 0;
  const provDependant =
    fedDependant > 0 || (claimDependant && !claimSpouse) ? byDays(provPartnerAmount(amount(dependantNetIncome))) : 0;
  const provRules = pc === 'federal' ? fc : pc;
  const provDisabilitySelf = provRules && disabilitySelf ? byDays(provRules.disability) : 0;
  const provDisabilityTransfer = provRules ? byDays(Math.min(amount(disabilityTransfer), provRules.disability)) : 0;
  const provDisability = provDisabilitySelf + provDisabilityTransfer;
  const provMedical = provRules
    ? Math.max(0, amount(medicalExpenses) - Math.min(0.03 * netIncome, provRules.medicalThreshold))
    : 0;
  const provCreditsBase =
    provBpa +
    agePension.provincialAge +
    provSpouse +
    provDependant +
    cppCredit +
    eiCredit +
    agePension.provincialPension +
    (provRules ? provDisability + amount(studentLoanInterest) + provMedical : 0) +
    (prov.cea ? employmentAmount : 0);
  const provDonationCredit =
    donations > 0
      ? Math.min(donations, 200) * provLowestRate +
        overTwoHundred * (prov.donationHigh ?? prov.brackets[prov.brackets.length - 1][1])
      : 0;
  const provincialCredits = provCreditsBase * provLowestRate + provDonationCredit;
  const afterCredits = Math.max(0, provGross.tax - provincialCredits);

  let surtaxAmt = 0;
  for (const [threshold, rate] of prov.surtax || []) {
    if (afterCredits > threshold) surtaxAmt += (afterCredits - threshold) * rate;
  }
  const dtcRates = provincialDividendRates(year, province);
  const provincialDividendCredit = eligibleDividends * dtcRates.eligible + otherDividends * dtcRates.other;
  let provincialTax = Math.max(0, afterCredits + surtaxAmt - provincialDividendCredit);

  let provincialReduction = 0;
  let reductionClaims = 0;
  // Ontario: the basic amount plus one for each dependent child and impaired dependant (ON428
  // lines 74 to 76), doubled, less the tax
  const reductionAmount = prov.reduction?.kind === 'ON' ? prov.reduction.basic + (prov.reduction.perDependant || 0) * reductionDependants : 0;
  if (prov.reduction?.kind === 'ON' && provincialTax > 0) {
    provincialReduction = Math.min(provincialTax, Math.max(0, reductionAmount * 2 - provincialTax));
  } else if (prov.reduction?.kind === 'BC') {
    const { basic, from, rate } = prov.reduction;
    provincialReduction = Math.min(provincialTax, Math.max(0, basic - Math.max(0, netIncome - from) * rate));
  } else if (prov.reduction?.kind === 'LOW' && claimsFamilyReduction) {
    // NL, PE, NS and NB (Form 428, "low-income tax reduction"): the basic claim, the spouse's or an
    // eligible dependant's, PE's age claim and NS and PE's children, less a share of adjusted
    // family net income over the base amount
    const r = prov.reduction;
    const partnered = partnerNetIncome !== null;
    const dependant = !partnered && claimDependant;
    let claims = r.basic + (partnered ? r.spouse : 0) + (dependant ? r.dependant : 0);
    if (r.max) claims = Math.min(claims, r.max);
    claims += (r.age && age65 ? r.age : 0) + (r.perChild || 0) * Math.max(0, familyReductionChildren - (dependant ? 1 : 0));
    const familyIncome = Math.max(0, netIncome) + (partnered ? Math.max(0, partnerNetIncome) : 0);
    const from = r.fromFamily && (partnered || dependant) ? r.fromFamily : r.from;
    reductionClaims = claims;
    provincialReduction = Math.min(provincialTax, Math.max(0, claims - Math.max(0, familyIncome - from) * r.rate));
  }
  provincialTax -= provincialReduction;
  // Nova Scotia's age tax credit (NS428): $1,000 at 65 or older with taxable income under $24,000
  const provincialAgeCredit =
    prov.ageCredit && age65 && taxableIncome < prov.ageCredit.under ? Math.min(provincialTax, prov.ageCredit.amount) : 0;
  provincialTax -= provincialAgeCredit;

  const provincialForeignTaxCredit = prov.abatementPct
    ? 0
    : Math.min(Math.max(0, foreignTax - federalForeignTaxCredit), provincialTax * foreignShare);
  provincialTax -= provincialForeignTaxCredit;

  // Ontario's LIFT credit (Schedule ON428-A, ON428 line 85): a share of employment income, less 5%
  // of what adjusted net income is over the single threshold or family net income over the family
  // one, whichever is more. It can't go below zero tax.
  let provincialLift = 0;
  let provincialLiftMax = 0;
  let provincialLiftOver = 0;
  if (prov.lift) {
    const { rate, max, single, family: familyFrom, phaseOut } = prov.lift;
    provincialLiftMax = Math.min(max, Math.max(0, employmentIncome) * rate);
    const own = Math.max(0, netIncome);
    provincialLiftOver = Math.max(0, own - single);
    if (partnerNetIncome !== null) {
      provincialLiftOver = Math.max(provincialLiftOver, Math.max(0, own + Math.max(0, partnerNetIncome) - familyFrom));
    }
    provincialLift = Math.min(provincialTax, Math.max(0, provincialLiftMax - provincialLiftOver * phaseOut));
    provincialTax -= provincialLift;
  }

  const healthPremium = province === 'ON' ? ontarioHealthPremium(taxableIncome) : 0;
  provincialTax += healthPremium;

  const totalTax = federalTax + provincialTax;
  const surtaxFactor = 1 + (prov.surtax || []).filter(([t]) => afterCredits > t).reduce((sum, [, r]) => sum + r, 0);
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
      ageAmount: agePension.federalAge,
      pensionAmount: agePension.federalPension,
      provincialAgeAmount: agePension.provincialAge,
      provincialPensionAmount: agePension.provincialPension,
      spouseAmount: fedSpouse,
      dependantAmount: fedDependant,
      homeBuyersAmount,
      disabilityAmount: fedDisability,
      disabilitySelfAmount: fedDisabilitySelf,
      disabilityTransferAmount: fedDisabilityTransfer,
      studentLoanInterest: amount(studentLoanInterest),
      medicalExpenses: fedMedical,
      tuitionUsed,
      cppCredit,
      eiCredit,
      employmentAmount,
      tuitionTransfer: cappedFedTuition,
      creditsBase: fedCreditsBase,
      creditRate: fedRate,
      donationCredit: fedDonationCredit,
      federalDividendCredit,
      basicFederalTax,
      federalForeignTaxCredit,
      netFederalTax,
      quebecAbatement,
      provincialTaxOnIncome: provGross.tax,
      // Form 428, Part B and C
      provincialBasicPersonal: provBpa,
      provincialSpouseAmount: provSpouse,
      provincialDependantAmount: provDependant,
      provincialDisabilitySelf: provDisabilitySelf,
      provincialDisabilityTransfer: provDisabilityTransfer,
      provincialMedicalExpenses: provMedical,
      provincialMedicalThreshold: provRules?.medicalThreshold ?? 0,
      provincialCreditsBase: provCreditsBase,
      provincialCreditRate: provLowestRate,
      provincialDonationCredit: provDonationCredit,
      provincialAfterCredits: afterCredits,
      provincialReductionAmount: reductionAmount,
      provincialReductionDependants: reductionDependants,
      provincialSurtax: surtaxAmt,
      provincialDividendCredit,
      provincialReduction,
      provincialForeignTaxCredit,
      provincialLift,
      provincialReductionClaims: reductionClaims,
      provincialAgeCredit,
      provincialLiftMax,
      provincialLiftOver,
    },
  };
}

/**
 * The alternative minimum tax, from 2024: all of a capital gain and none of the dividend
 * gross-up, 20.5% over the exemption, less half of the federal non-refundable credits. Owed only
 * where it is more than the regular federal tax; returned for a warning, not added to the tax.
 */
/**
 * Line 23500: the EI benefits repayment, then the OAS recovery tax on net income less it. Both
 * come off net income (line 23600) and are added to the tax (line 42200).
 */
function socialBenefitsRepayment({ year, netBeforeAdjustments, oasPension, eiRepayable }) {
  const rules = SOCIAL_BENEFITS_REPAYMENT;
  const eiOver = Math.max(0, netBeforeAdjustments - rules.eiThreshold[year]);
  const ei = eiRepayable > 0 ? rules.eiRate * Math.min(eiRepayable, eiOver) : 0;
  const oasOver = Math.max(0, netBeforeAdjustments - ei - rules.oasThreshold[year]);
  const oas = oasPension > 0 ? Math.min(oasPension, rules.oasRate * oasOver) : 0;
  return { ei, oas, total: ei + oas };
}

/**
 * CPP on self-employment (Schedule 8, Parts 4 and 5): both the employee's and the employer's
 * share, on net self-employment earnings together with employment earnings, less what was paid
 * through employment. Rates 9.9% base and 2% first additional up to the year's maximum
 * pensionable earnings, over the $3,500 exemption; 8% second additional up to the additional
 * maximum. Half the base is a credit (line 31000); the other half and all the additional
 * contributions are a deduction (line 22200); all of it is payable (line 42100). The maximum
 * pensionable earnings come from the payroll maximums (cppMax = 5.95% of YMPE − 3,500).
 * Schedule 8 (2025): https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/5000-s8/5000-s8-25e.txt
 * T4 box 14 stands for the pensionable earnings in box 26.
 */
const CPP_EXEMPTION = 3500;
function selfEmployedCpp({ payroll, employmentEarnings, selfEmploymentIncome, cpp1, cpp2 }) {
  if (!(selfEmploymentIncome > 0)) return { credit: 0, deduction: 0, payable: 0 };
  const ympe = payroll.cppMax / 0.0595 + CPP_EXEMPTION;
  const yampe = ympe + payroll.cpp2Max / 0.04;
  const earnings = employmentEarnings + selfEmploymentIncome;
  const firstTier = Math.max(0, Math.min(ympe, earnings) - CPP_EXEMPTION);
  const secondTier = Math.max(0, Math.min(yampe, earnings) - ympe);
  // What is still owed, as the employee's share: then doubled for the employer's.
  const owedFirst = Math.max(0, firstTier * 0.0595 - cpp1);
  const owedSecond = Math.max(0, secondTier * 0.04 - cpp2);
  const base = 2 * owedFirst * (4.95 / 5.95);
  const firstAdditional = 2 * owedFirst * (1 / 5.95);
  const secondAdditional = 2 * owedSecond;
  return {
    credit: base / 2,
    deduction: base / 2 + firstAdditional + secondAdditional,
    payable: base + firstAdditional + secondAdditional,
  };
}

function minimumTaxCheck({ year, taxableIncome, taxableCapitalGains, dividendGrossUp, federalCredits, basicFederalTax }) {
  const fed = FEDERAL[year];
  const base = taxableIncome + taxableCapitalGains / CAPITAL_GAINS_INCLUSION - taxableCapitalGains - dividendGrossUp;
  const exemption = fed.brackets[2][0]; // where the 4th bracket starts
  const minimumTax = Math.max(0, (base - exemption) * MINIMUM_TAX.rate - federalCredits * MINIMUM_TAX.creditShare);
  return { possible: minimumTax > basicFederalTax + 1, minimumTax };
}

/**
 * The days of the year resident in Canada, from the date of entry and the date of departure (as
 * on page 1 of the T1, each counted as a day resident): 365 of 365 without either.
 */
export function residenceDays(year, enteredOn, leftOn) {
  const daysInYear = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86400000;
  const dayOf = (text) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || ''));
    if (!match || Number(match[1]) !== year) return null;
    return (Date.UTC(year, Number(match[2]) - 1, Number(match[3])) - Date.UTC(year, 0, 1)) / 86400000;
  };
  const from = dayOf(enteredOn);
  const to = dayOf(leftOn);
  if (from === null && to === null) return { days: daysInYear, daysInYear, share: 1, partYear: false };
  const first = from ?? 0;
  const last = to ?? daysInYear - 1;
  const days = Math.max(0, last - first + 1);
  return { days, daysInYear, share: days / daysInYear, partYear: true };
}

/**
 * Income tax for the year, and the refund or balance owing.
 */
export function calculateCanadianTax({
  taxYear = 2025,
  province = 'ON',
  employmentIncome = 0, // T4 box 14
  otherIncome = 0,
  taxDeducted = 0, // T4 box 22, plus tax withheld on other slips
  instalmentsPaid = 0, // line 47600
  // Part-year residents (newcomers and emigrants): the dates on page 1 of the T1, YYYY-MM-DD.
  // The income entered is then the year's taxable income: world income while resident, and the
  // Canadian income of Part I tax for the rest of the year.
  enteredCanadaOn = '',
  leftCanadaOn = '',
  // 90% or more of the net world income of the non-resident part was Canadian: credits in full
  nonResidentIncomeMostlyCanadian = false,
  cppPaid = 0, // T4 box 16 + 16A
  eiPaid = 0, // T4 box 18
  rppContributions = 0, // T4 box 20
  unionDues = 0, // T4 box 44
  rrspContribution = 0,
  fhsaContribution = 0,
  childCareExpenses = 0,
  wfhExpenses = 0,
  spouseTuitionTransfer = 0,
  otherDeductions = 0,
  donations = 0,
  claimSpouse = false, // the spouse or common-law partner amount
  spouseNetIncome = 0,
  interestIncome = 0, // line 12100: T5 box 13, T3 box 25/26, and the like
  eligibleDividends = 0, // actual amount: T5 box 24, T3 box 49
  otherDividends = 0, // actual amount: T5 box 10, T3 box 23
  capitalGains = 0, // gains on what was sold, plus T3 box 21 / T5 box 18 distributions
  capitalLosses = 0, // losses on what was sold, as a positive amount
  netCapitalLossesCarryforward = 0, // unused net capital losses of earlier years (line 25300)
  carryingCharges = 0, // line 22100: interest on money borrowed to invest, advisory fees
  foreignIncome = 0, // the part of the income above from outside Canada (T5 box 15)
  foreignTaxPaid = 0, // foreign tax withheld on it (T5 box 16)
  // Pensions, benefits and other slips (./incomeSlips.js)
  oasPension = 0, // line 11300: T4A(OAS) box 18
  cppBenefits = 0, // line 11400: T4A(P) box 20
  pensionIncome = 0, // line 11500: T4A box 016
  rrifIncome = 0, // T4RIF box 16: line 11500 at 65 or older, else line 13000
  age65 = false, // 65 or older on December 31
  eiBenefits = 0, // line 11900: T4E box 14, less box 18
  eiRepayable = 0, // T4E box 15, when box 7 shows 30%
  rrspIncome = 0, // line 12900: T4RSP
  t4aOtherIncome = 0, // line 13000: T4A box 018 and 028
  scholarships = 0, // line 13010: the taxable part of T4A box 105
  slipTaxDeducted = 0, // line 43700: tax deducted on the slips above
  // Schedule 7: Home Buyers' Plan and Lifelong Learning Plan repayments. What is paid back is
  // part of the RRSP contributions but not deducted; what falls short of the year's minimum is
  // income on line 12900.
  // https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/rrsps-related-plans/what-home-buyers-plan/repay-funds-withdrawn-rrsp-s-under-home-buyers-plan.html
  // Spousal RRSP withdrawals (Form T2205): what the annuitant takes out is taxed to the spouse
  // who paid in, up to what they paid into any spousal RRSP in the year and the 2 before.
  // https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/rrsps-related-plans/making-withdrawals/withdrawing-spousal-common-law-partner-rrsps.html
  spousalRrspWithdrawal = 0, // the annuitant's: part of rrspIncome
  spouseSpousalContributions = 0, // the annuitant's spouse's deposits, this year and the 2 before
  attributedRrspIncome = 0, // the contributor's: the spouse's withdrawal taxed to them
  // Pension income splitting (Form T1032): up to half of the eligible pension income (line 31400's)
  // can be given to the spouse, deducted on line 21000 and added to their line 11600.
  // https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/pension-income-splitting.html
  pensionSplitOut = 0,
  pensionSplitIn = 0,
  pensionSplitInEligible = null, // the part of pensionSplitIn that counts for line 31400; all of it when null
  hbpRepaymentDue = 0,
  hbpRepaid = 0,
  llpRepaymentDue = 0,
  llpRepaid = 0,
  // Rental (T776) and self-employment (T2125), net: a loss is negative (./businessIncome.js)
  rentalGross = 0, // line 12599
  rentalIncome = 0, // line 12600
  selfEmploymentGross = 0, // line 13499, 13699 or 13899
  selfEmploymentIncome = 0, // line 13500, 13700 or 13900
  // Phase 4 credits and deductions (./credits.js)
  medicalExpenses = 0,
  disabilitySelf = false,
  disabilityTransfer = 0,
  tuition = 0,
  tuitionCarryForward = 0,
  studentLoanInterest = 0,
  homeBuyers = false,
  claimDependant = false,
  dependantNetIncome = 0,
  movingExpenses = 0, // line 21900
  supportPaid = 0, // line 22000
  hasSpouse = null, // for the Canada workers benefit: family amounts; claimSpouse when null
  ontarioChildren = 0, // dependent children under 19 at the end of the year (Ontario tax reduction)
  ontarioImpairedDependants = 0, // dependants with a mental or physical impairment (same)
}) {
  const year = yearOf(Number(taxYear));
  const payroll = PAYROLL[year];
  const emp = amount(employmentIncome);
  const other = amount(otherIncome);
  const interest = amount(interestIncome);
  const oas = amount(oasPension);
  const rrif = amount(rrifIncome);
  // Line 11500 and line 13000: RRIF payments are pension income at 65 or older.
  const pensions = amount(pensionIncome) + (age65 ? rrif : 0);
  const otherLine = other + amount(t4aOtherIncome) + (age65 ? 0 : rrif);
  const repaymentShortfall =
    Math.max(0, amount(hbpRepaymentDue) - amount(hbpRepaid)) + Math.max(0, amount(llpRepaymentDue) - amount(llpRepaid));
  const attributedAway = Math.min(amount(rrspIncome), amount(spousalRrspWithdrawal), amount(spouseSpousalContributions));
  const rrspLine = amount(rrspIncome) - attributedAway + amount(attributedRrspIncome) + repaymentShortfall;
  const splitOut = Math.min(amount(pensionSplitOut), pensions / 2);
  const splitIn = amount(pensionSplitIn);
  const splitInEligible = pensionSplitInEligible === null ? splitIn : Math.min(splitIn, amount(pensionSplitInEligible));
  const benefitIncome =
    oas + amount(cppBenefits) + pensions + splitIn + amount(eiBenefits) + rrspLine + amount(scholarships);
  const eligibleTaxable = amount(eligibleDividends) * (1 + FEDERAL_DIVIDENDS.eligible.grossUp);
  const otherTaxable = amount(otherDividends) * (1 + FEDERAL_DIVIDENDS.other.grossUp);
  const dividendGrossUp = eligibleTaxable + otherTaxable - amount(eligibleDividends) - amount(otherDividends);

  // Schedule 3: losses of the year first come off the gains of the year; half of what is left
  // is taxed (line 12700). A loss left over is a net capital loss to carry forward.
  const netGain = amount(capitalGains) - amount(capitalLosses);
  const taxableCapitalGains = Math.max(0, netGain) * CAPITAL_GAINS_INCLUSION;
  const newNetCapitalLoss = Math.max(0, -netGain) * CAPITAL_GAINS_INCLUSION;
  const lossesAvailable = amount(netCapitalLossesCarryforward);
  const netCapitalLossesUsed = Math.min(lossesAvailable, taxableCapitalGains);

  const rental = Number(rentalIncome) || 0;
  const business = Number(selfEmploymentIncome) || 0;
  const grossIncome =
    emp + otherLine + benefitIncome + interest + eligibleTaxable + otherTaxable + taxableCapitalGains + rental + business;

  const deducted = amount(taxDeducted) + amount(slipTaxDeducted);
  const cpp = amount(cppPaid);
  const ei = amount(eiPaid);
  // Repayments come out of the year's RRSP contributions; the rest is the deduction (line 20800).
  const repaid = Math.min(amount(rrspContribution), amount(hbpRepaid) + amount(llpRepaid));
  const rrsp = amount(rrspContribution) - repaid;
  const fhsa = amount(fhsaContribution);
  const spouseTuition = Math.min(5000, amount(spouseTuitionTransfer));
  const don = amount(donations);
  const spouseIncome = amount(spouseNetIncome);

  // CPP: the base part is a credit, the enhanced part and CPP2 a deduction (line 22215), and
  // anything over the year's maximum (two employers) comes back
  const cpp1 = Math.min(cpp, payroll.cppMax);
  const cpp2 = Math.min(Math.max(0, cpp - payroll.cppMax), payroll.cpp2Max);
  const cppOverpayment = Math.max(0, cpp - payroll.cppMax - payroll.cpp2Max);
  const cppCredit = cpp1 * CPP_BASE_SHARE;
  const cppDeduction = cpp1 - cppCredit + cpp2;
  const selfCpp = selfEmployedCpp({ payroll, employmentEarnings: emp, selfEmploymentIncome: business, cpp1, cpp2 });
  const eiCredit = Math.min(ei, payroll.eiMax);
  const eiOverpayment = ei - payroll.eiMax > 1 ? ei - payroll.eiMax : 0;

  const registeredDeductions = rrsp + fhsa;
  const otherDeductionsTotal =
    amount(rppContributions) +
    amount(unionDues) +
    amount(childCareExpenses) +
    amount(wfhExpenses) +
    amount(otherDeductions) +
    amount(carryingCharges) +
    cppDeduction +
    selfCpp.deduction +
    splitOut +
    amount(movingExpenses) +
    amount(supportPaid);
  const totalDeductions = registeredDeductions + otherDeductionsTotal;
  const repaymentOn = (netBeforeAdjustments) =>
    socialBenefitsRepayment({ year, netBeforeAdjustments, oasPension: oas, eiRepayable: amount(eiRepayable) });
  const netBeforeAdjustments = Math.max(0, grossIncome - totalDeductions);
  const repayment = repaymentOn(netBeforeAdjustments);
  const netIncome = netBeforeAdjustments - repayment.total;
  const taxableIncome = Math.max(0, netIncome - netCapitalLossesUsed);
  const beforeWithoutReg = Math.max(0, grossIncome - otherDeductionsTotal);
  const repaymentWithoutReg = repaymentOn(beforeWithoutReg);
  const netWithoutReg = beforeWithoutReg - repaymentWithoutReg.total;

  const residence = residenceDays(year, enteredCanadaOn, leftCanadaOn);
  const common = {
    residentShare: nonResidentIncomeMostlyCanadian ? 1 : residence.share,
    taxYear: year,
    employmentIncome: emp,
    province,
    cppCredit: cppCredit + selfCpp.credit,
    eiCredit,
    donations: don,
    spouseTuitionTransfer: spouseTuition,
    claimSpouse: Boolean(claimSpouse),
    spouseNetIncome: spouseIncome,
    eligibleDividends: eligibleTaxable,
    otherDividends: otherTaxable,
    foreignIncome: amount(foreignIncome),
    foreignTaxPaid: amount(foreignTaxPaid),
    age65: Boolean(age65),
    medicalExpenses: amount(medicalExpenses),
    disabilitySelf: Boolean(disabilitySelf),
    disabilityTransfer: amount(disabilityTransfer),
    studentLoanInterest: amount(studentLoanInterest),
    tuitionAvailable: amount(tuition) + amount(tuitionCarryForward),
    homeBuyers: Boolean(homeBuyers),
    claimDependant: Boolean(claimDependant),
    dependantNetIncome: amount(dependantNetIncome),
    // Line 31400: pension income that qualifies. A registered pension (T4A box 016) at any age;
    // RRIF payments at 65 or older.
    eligiblePensionIncome: pensions - splitOut + splitInEligible,
    // Ontario tax reduction (ON428 lines 75 and 76): with a spouse, only the higher net income claims
    reductionDependants:
      (hasSpouse === null ? Boolean(claimSpouse) : Boolean(hasSpouse)) && spouseIncome > netIncome
        ? 0
        : Math.max(0, Math.floor(Number(ontarioChildren) || 0)) + Math.max(0, Math.floor(Number(ontarioImpairedDependants) || 0)),
  };
  // LIFT credit, Part B: with a spouse or common-law partner at the end of the year
  common.partnerNetIncome = (hasSpouse === null ? Boolean(claimSpouse) : Boolean(hasSpouse)) ? spouseIncome : null;
  // NL, PE, NS and NB's low-income reductions are the family's: the higher net income claims them
  common.claimsFamilyReduction = !(common.partnerNetIncome !== null && spouseIncome > netIncome);
  common.familyReductionChildren = common.claimsFamilyReduction ? Math.max(0, Math.floor(Number(ontarioChildren) || 0)) : 0;
  const withReg = computeTaxForIncome({ ...common, netIncome, taxableIncome });
  const withoutReg = computeTaxForIncome({
    ...common,
    netIncome: netWithoutReg,
    taxableIncome: Math.max(0, netWithoutReg - netCapitalLossesUsed),
  });

  // Total payable (line 43500) includes the social benefits repayment (line 42200).
  // Line 42100: CPP on self-employment is paid with the tax.
  const totalTax = withReg.totalTax + repayment.total + selfCpp.payable;
  const rrspFhsaTaxSavings = Math.max(0, withoutReg.totalTax + repaymentWithoutReg.total + selfCpp.payable - totalTax);
  // Line 45300: the Canada workers benefit (Schedule 6), refundable. An estimate: it takes the
  // member to be 19 or older and not a full-time student for more than 13 weeks, and counts only
  // their own working income.
  const family = hasSpouse === null ? Boolean(claimSpouse) : Boolean(hasSpouse);
  const [cwbMax, cwbFrom] = FEDERAL_CREDITS[year].cwb[family ? 'family' : 'single'];
  const workingIncome = emp + Math.max(0, business);
  const cwbPhaseIn = Math.min(cwbMax, CWB_RATE.phaseIn * Math.max(0, workingIncome - CWB_RATE.workingIncomeFrom));
  const familyNet = netIncome + (family ? spouseIncome : 0);
  // Schedule 6: only for a resident of Canada throughout the year
  const canadaWorkersBenefit =
    province === 'QC' || residence.partYear ? 0 : Math.max(0, cwbPhaseIn - CWB_RATE.phaseOut * Math.max(0, familyNet - cwbFrom));
  // Quebec's abatement is paid back as a credit (line 44000): it is in federalTax already.
  const instalments = amount(instalmentsPaid);
  const totalCredits = deducted + cppOverpayment + eiOverpayment + canadaWorkersBenefit + instalments;
  const refundOrOwing = totalCredits - totalTax; // positive = refund, negative = owing
  // Net tax owing, as CRA's calculation chart for instalment payments has it (line 21): lines
  // 42000, 42200 and 42800, less the tax deducted (43700) and the refundable credits (45300 here).
  // The CPP and EI overpayments are not taken off; CPP on self-employment (42100) is added only
  // to the amount due (line 24).
  const netTaxOwing = withReg.totalTax + repayment.total - deducted - canadaWorkersBenefit;
  const instalmentTotal = Math.max(0, netTaxOwing) + selfCpp.payable;
  const effectiveTaxRatePct = grossIncome > 0 ? (totalTax / grossIncome) * 100 : 0;
  const netAfterTaxIncome = Math.max(
    0,
    grossIncome - dividendGrossUp - totalTax - (cpp - cppOverpayment) - (ei - eiOverpayment)
  );
  const minimumTax = minimumTaxCheck({
    year,
    taxableIncome,
    taxableCapitalGains,
    dividendGrossUp,
    federalCredits: withReg.federalCredits,
    basicFederalTax: withReg.parts.basicFederalTax,
  });
  const money = (v) => Number(v.toFixed(2));

  return {
    taxYear: year,
    province,
    grossIncome: money(grossIncome),
    // Lines 11300 to 13010, as the T1 has them
    oasPension: money(oas),
    cppBenefits: money(amount(cppBenefits)),
    pensionIncome: money(pensions),
    eiBenefits: money(amount(eiBenefits)),
    rrspIncome: money(rrspLine),
    repaymentShortfall: money(repaymentShortfall),
    spousalRrspAttributedAway: money(attributedAway),
    pensionSplitOut: money(splitOut), // line 21000
    pensionSplitIn: money(splitIn), // line 11600
    spousalRrspAttributedIn: money(amount(attributedRrspIncome)),
    planRepayments: money(repaid),
    rrspDeduction: money(rrsp),
    rentalGross: money(amount(rentalGross)),
    rentalIncome: money(rental),
    selfEmploymentGross: money(amount(selfEmploymentGross)),
    selfEmploymentIncome: money(business),
    // Schedule 8: lines 22200, 31000 and 42100
    selfEmployedCppDeduction: money(selfCpp.deduction),
    selfEmployedCppCredit: money(selfCpp.credit),
    selfEmployedCppPayable: money(selfCpp.payable),
    otherIncome: money(otherLine),
    scholarships: money(amount(scholarships)),
    netIncomeBeforeAdjustments: money(netBeforeAdjustments),
    // Line 23500 and line 42200
    socialBenefitsRepayment: money(repayment.total),
    eiRepayment: money(repayment.ei),
    oasRecovery: money(repayment.oas),
    netIncome: money(netIncome),
    cppDeduction: money(cppDeduction),
    federalCredits: money(withReg.federalCredits),
    provincialCredits: money(withReg.provincialCredits),
    healthPremium: money(withReg.healthPremium),
    cppOverpayment: money(cppOverpayment),
    canadaWorkersBenefit: money(canadaWorkersBenefit),
    movingExpenses: money(amount(movingExpenses)),
    supportPaid: money(amount(supportPaid)),
    // Schedule 11: federal tuition left to carry forward
    tuitionLeft: money(amount(tuition) + amount(tuitionCarryForward) - withReg.parts.tuitionUsed),
    eiOverpayment: money(eiOverpayment),
    totalCredits: money(totalCredits),
    totalDeductions: money(totalDeductions),
    registeredDeductions,
    taxableIncome: money(taxableIncome),
    interestIncome: money(interest),
    taxableEligibleDividends: money(eligibleTaxable),
    taxableOtherDividends: money(otherTaxable),
    netCapitalGain: money(netGain),
    taxableCapitalGains: money(taxableCapitalGains),
    netCapitalLossesUsed: money(netCapitalLossesUsed),
    // Net capital losses left to carry to later years: what was there, less what was used, plus
    // this year's.
    netCapitalLossesLeft: money(lossesAvailable - netCapitalLossesUsed + newNetCapitalLoss),
    newNetCapitalLoss: money(newNetCapitalLoss),
    carryingCharges: money(amount(carryingCharges)),
    federalTax: money(withReg.federalTax),
    provincialTax: money(withReg.provincialTax),
    totalTax: money(totalTax),
    taxDeducted: money(deducted),
    refundOrOwing: money(refundOrOwing),
    netTaxOwing: money(netTaxOwing),
    residentDays: residence.days,
    daysInYear: residence.daysInYear,
    partYearResident: residence.partYear,
    residentShare: common.residentShare,
    instalmentsPaid: money(instalments),
    instalmentTotal: money(instalmentTotal),
    rrspFhsaTaxSavings: money(rrspFhsaTaxSavings),
    marginalRatePct: Number(withReg.marginalRatePct.toFixed(1)),
    minimumTax: { possible: minimumTax.possible, amount: money(minimumTax.minimumTax) },
    // Quebec's own tax is on the TP-1 with Revenu Québec: the provincial part here is an estimate.
    provincialEstimate: Boolean(PROVINCIAL[year][province]?.estimate),
    parts: Object.fromEntries(
      Object.entries(withReg.parts).map(([key, value]) => [key, UNROUNDED_PARTS.has(key) ? value : money(value)])
    ),
    effectiveTaxRatePct: Number(effectiveTaxRatePct.toFixed(1)),
    netAfterTaxIncome: money(netAfterTaxIncome),
  };
}
