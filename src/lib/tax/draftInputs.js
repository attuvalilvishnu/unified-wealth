import { calculateCanadianTax } from '@/lib/tax/canadianTax';
import { businessNumbers, readBusiness } from '@/lib/tax/businessIncome';
import { creditNumbers, readCredits } from '@/lib/tax/credits';
import { incomeSlipNumbers, readIncomeSlips } from '@/lib/tax/incomeSlips';
import { investmentNumbers, readInvestments } from '@/lib/tax/investments';
import { calculateWorkFromHome, readWorkFromHome } from '@/lib/tax/workFromHome';
import { ontarioReductionChildren, readFamily } from '@/lib/tax/childBenefit';
import { provenClaims } from '@/lib/tax/provenClaims';
import { residenceNumbers } from '@/lib/tax/residence';

const num = (v) => Number(v) || 0;

/**
 * What a saved year's draft gives the tax engine, the way the tax page reads it: used for the
 * linked spouse's return, which is worked out from what they saved in their own account. The
 * what-if slider is left out: only amounts actually entered count.
 */
export function taxInputsFromDraft(draft = {}, taxYear) {
  const d = draft && typeof draft === 'object' ? draft : {};
  const wfh = d.wfhMode === 'calculate' ? calculateWorkFromHome(readWorkFromHome(d.wfhCalc)).total : num(d.wfhExpenses);
  return {
    taxYear: Number(taxYear),
    province: d.province || 'ON',
    claimSpouse: Boolean(d.claimSpouse),
    spouseNetIncome: num(d.spouseNetIncome),
    employmentIncome: num(d.employmentIncome),
    otherIncome: num(d.otherIncome),
    taxDeducted: num(d.taxDeducted),
    cppPaid: num(d.cppPaid),
    eiPaid: num(d.eiPaid),
    rppContributions: num(d.rppContributions),
    unionDues: num(d.unionDues),
    rrspContribution: num(d.rrspContribution),
    fhsaContribution: num(d.fhsaContribution),
    childCareExpenses: num(d.childCareExpenses),
    wfhExpenses: wfh,
    spouseTuitionTransfer: num(d.spouseTuitionTransfer),
    otherDeductions: num(d.otherDeductions),
    donations: num(d.donations),
    ...investmentNumbers(readInvestments(d.investments)),
    ...incomeSlipNumbers(readIncomeSlips(d.incomeSlips)),
    ...businessNumbers(readBusiness(d.business)),
    ...creditNumbers(readCredits(d.credits)),
    ...residenceNumbers(d.residence, taxYear),
    hasSpouse: Boolean(d.claimSpouse) || Boolean(readFamily(d.family).partner),
    ontarioChildren: ontarioReductionChildren(readFamily(d.family).children, taxYear),
  };
}

/**
 * What child care and a spouse's tuition transfer count, from a saved draft: only as far as its
 * documents back them, with Form T778's limits (see provenClaims). The spouse's own figures aren't
 * known here, so the T778 net income rule uses the net income the draft entered for them.
 */
export function provenFromDraft(draft = {}, taxYear) {
  const d = draft && typeof draft === 'object' ? draft : {};
  const inputs = taxInputsFromDraft(d, taxYear);
  const base = calculateCanadianTax({ ...inputs, childCareExpenses: 0 });
  const family = readFamily(d.family);
  return provenClaims({
    year: Number(taxYear),
    proofs: d.proofs,
    childCareEntered: d.childCareExpenses,
    tuitionEntered: d.spouseTuitionTransfer,
    wfhEntered: inputs.wfhExpenses,
    entered: inputs,
    children: family.children,
    earnedIncome: earnedIncomeOf(inputs, base),
    netIncome: base.netIncomeBeforeAdjustments,
    otherNetIncome: family.partner || d.claimSpouse ? num(d.spouseNetIncome) : null,
  });
}

/**
 * Earned income for Form T778: employment income, net self-employment income (not a loss) and
 * taxable scholarships.
 */
export function earnedIncomeOf(inputs, result) {
  return num(inputs.employmentIncome) + Math.max(0, num(result?.selfEmploymentIncome)) + num(inputs.scholarships);
}

/** taxInputsFromDraft, with child care and the tuition transfer as far as documents back them. */
export function provenInputsFromDraft(draft = {}, taxYear) {
  const proven = provenFromDraft(draft, taxYear);
  return {
    ...taxInputsFromDraft(draft, taxYear),
    ...proven.inputs,
    childCareExpenses: proven.childCare.deduction,
    spouseTuitionTransfer: proven.tuition.transfer,
    wfhExpenses: proven.wfh.deduction,
  };
}

/** A saved year's return, worked out; null when the year has nothing saved. */
export function taxResultFromDraft(draft, taxYear) {
  if (!draft || typeof draft !== 'object') return null;
  return calculateCanadianTax(provenInputsFromDraft(draft, taxYear));
}
