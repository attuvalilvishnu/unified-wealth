import { calculateCanadianTax } from '@/lib/tax/canadianTax';
import { businessNumbers, readBusiness } from '@/lib/tax/businessIncome';
import { creditNumbers, readCredits } from '@/lib/tax/credits';
import { incomeSlipNumbers, readIncomeSlips } from '@/lib/tax/incomeSlips';
import { investmentNumbers, readInvestments } from '@/lib/tax/investments';
import { calculateWorkFromHome, readWorkFromHome } from '@/lib/tax/workFromHome';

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
  };
}

/** A saved year's return, worked out; null when the year has nothing saved. */
export function taxResultFromDraft(draft, taxYear) {
  if (!draft || typeof draft !== 'object') return null;
  return calculateCanadianTax(taxInputsFromDraft(draft, taxYear));
}
