import { childCareDeduction } from './childCare';
import { claimProofs, countedAmount, documentedClaim, DOCUMENTED, partCWeeks, readProofs, studyTime } from './proofs';

/**
 * Child care (line 21400) and tuition transferred from a spouse (line 32600), as far as checked
 * documents back them and the rules allow: what the return takes, with what is held back and why.
 * With "Include proof" off (`proofs.required` false), the amounts entered count as they are; the
 * rules (T778's limits, the $5,000 and what the spouse can transfer) still apply.
 *
 * @param {object} p
 * @param {number} p.year
 * @param {object} p.proofs the year's documents as saved (see proofs.js)
 * @param {number|string} p.childCareEntered the expenses typed in
 * @param {number|string} p.tuitionEntered the transfer typed in
 * @param {{ name?: string, birth: string, disability?: boolean }[]} p.children
 * @param {number} p.earnedIncome see childCare.js
 * @param {number} p.netIncome line 23600 without lines 21400 and 23500
 * @param {number|null} p.otherNetIncome the spouse's, or null without one
 * @param {number|null} [p.transferable] what the spouse's return leaves to transfer, when known
 * @param {string} [p.spouseName]
 * @param {number} [p.wfhEntered] the work from home expenses (line 22900), as entered or worked out
 * @param {object} [p.entered] the tax inputs as entered, for the other documented claims (DOCUMENTED)
 */
export function provenClaims({
  year,
  proofs,
  childCareEntered = 0,
  tuitionEntered = 0,
  children = [],
  earnedIncome = 0,
  netIncome = 0,
  otherNetIncome = null,
  transferable = null,
  spouseName = '',
  wfhEntered = 0,
  entered = {},
}) {
  const p = readProofs(proofs);

  // The spouse's T2202 (added for the tuition transfer or here) or the school's enrolment letter
  // shows the time they studied: T778 Part C counts no more. With "Include proof" on, it needs one.
  const tuitionDocs = claimProofs(p.tuition, { year, spouseName });
  const letterDocs = claimProofs(p.partC, { year, spouseName });
  const months = studyTime(tuitionDocs.docs, letterDocs.docs, year);
  const weeksEntered = partCWeeks(p);
  const partTimeEntered = Math.min(12, Math.max(0, Number(p.otherMonths) || 0));
  const fullCap = months ? (p.otherWeeksIn === 'months' ? months.full * 4 : months.fullWeeks) : 0;
  const partCWeeksUsed = p.required ? Math.min(weeksEntered, fullCap) : weeksEntered;
  const partCMonthsUsed = p.required ? Math.min(partTimeEntered, months ? months.part : 0) : partTimeEntered;

  const careDocs = claimProofs(p.childCare, { year });
  const careEntered = Math.max(0, Number(childCareEntered) || 0);
  // Without "Include proof", the amount entered counts as it is
  const careExpenses = p.required ? countedAmount(childCareEntered, careDocs.backed) : careEntered;
  const care = childCareDeduction({
    year,
    expenses: careExpenses,
    children,
    earnedIncome,
    netIncome,
    otherNetIncome,
    otherWeeks: partCWeeksUsed,
    otherMonths: partCMonthsUsed,
  });
  // What holds the claim back, the deciding reason first; a note that changes nothing comes last
  const noEarnedIncome = careExpenses > 0 && care.limit > 0 && care.earnedLimit === 0;
  const careHeld = [
    p.required && careEntered > 0 && !careDocs.hasRequired && 'Add the child care receipt for the year: nothing counts without it.',
    p.required && careDocs.hasRequired && careEntered > careDocs.backed && `Receipts back ${money(careDocs.backed)} of the ${money(careEntered)} entered.`,
    noEarnedIncome &&
      'No earned income for the year: child care can’t be more than 2/3 of your employment and self-employment income. Add your T4 or business income.',
    care.role !== 'equal' && care.reason,
    care.role === 'higher' && p.required && (weeksEntered > 0 || partTimeEntered > 0) && !months &&
      'Add your spouse’s T2202 or the school’s enrolment letter: Part C counts the time at school it shows. For a doctor’s note, prison or living apart, turn off Include proof.',
    care.role === 'higher' && p.required && months && (weeksEntered > partCWeeksUsed || partTimeEntered > partCMonthsUsed) &&
      `Your spouse’s ${months.from.join(' and ')} show${months.from.length > 1 ? '' : 's'} ${
        p.otherWeeksIn === 'months' ? `${months.full} full-time months` : `${months.fullWeeks} full-time weeks`
      } and ${months.part} part-time months: Part C counts no more.`,
    care.allowed < care.basic && care.role === 'higher' && care.partC > 0 && `Part C allows ${money(care.partC)} for the weeks and months entered.`,
    !noEarnedIncome && careExpenses > 0 && care.basic < careExpenses && care.limit > 0 &&
      `T778 limits it to ${money(care.basic)}: ${money(care.limit)} for your children, and 2/3 of earned income (${money(care.earnedLimit)}).`,
    care.role === 'equal' && care.reason,
  ].filter(Boolean);

  const tuitionTyped = Math.max(0, Number(tuitionEntered) || 0);
  const backedTuition = p.required ? countedAmount(tuitionEntered, tuitionDocs.backed) : tuitionTyped;
  const tuitionCap = Math.min(5000, transferable ?? 5000);
  const tuition = Math.min(backedTuition, tuitionCap);
  const tuitionHeld = [
    p.required && tuitionTyped > 0 && !tuitionDocs.hasRequired && 'Add your spouse’s T2202 with the transfer section filled in: nothing counts without it.',
    p.required && tuitionDocs.hasRequired && tuitionTyped > tuitionDocs.backed && `The T2202 transfer names ${money(tuitionDocs.backed)}, less than the ${money(tuitionTyped)} entered.`,
    transferable !== null && backedTuition > transferable &&
      `Your spouse can transfer ${money(transferable)}: $5,000 less the tuition they need for their own tax.`,
  ].filter(Boolean);

  // Work from home: the whole amount, once the employer's signed T2200 for the year is checked
  const wfhDocs = claimProofs(p.wfh, { year });
  const wfhTyped = Math.max(0, Number(wfhEntered) || 0);
  const wfh = !p.required || wfhDocs.hasRequired ? wfhTyped : 0;
  const wfhHeld = [
    p.required && wfhTyped > 0 && !wfhDocs.hasRequired && `Add your employer’s signed T2200 for ${year}: work from home doesn’t count without it.`,
  ].filter(Boolean);

  // The other deductions and credits, each as far as its documents back it
  const documented = Object.fromEntries(
    Object.entries(DOCUMENTED).map(([claim, [input]]) => [
      claim,
      documentedClaim(claim, entered[input], p[claim], {
        year,
        required: p.required,
        alsoBacked: claim === 'capitalLoss' ? p.brokerageLoss : 0,
      }),
    ])
  );
  const inputs = Object.fromEntries(Object.entries(DOCUMENTED).map(([claim, [input]]) => [input, documented[claim].counted]));

  return {
    required: p.required,
    ...documented,
    // What the tax engine takes for those claims
    inputs,
    // Claims counted without the documents CRA requires, when "Include proof" is off
    unproven: p.required
      ? []
      : [
          careEntered > 0 && !careDocs.hasRequired && 'child care',
          care.role === 'higher' && (weeksEntered > 0 || partTimeEntered > 0) && !months && 'child care Part C weeks',
          tuitionTyped > 0 && !tuitionDocs.hasRequired && 'tuition transfer',
          wfhTyped > 0 && !wfhDocs.hasRequired && 'work from home',
          ...Object.entries(DOCUMENTED)
            .filter(([claim]) => documented[claim].entered && !documented[claim].proven)
            .map(([, [, title]]) => title.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())),
        ].filter(Boolean),
    // The months of school the spouse's T2202 shows (null without one), for Part C
    studyMonths: months,
    partC: { docs: letterDocs.docs, held: [] },
    wfh: { docs: wfhDocs.docs, deduction: wfh, held: wfhHeld },
    childCare: { docs: careDocs.docs, backed: careDocs.backed, expenses: careExpenses, deduction: care.allowed, rule: care, held: careHeld },
    tuition: { docs: tuitionDocs.docs, backed: tuitionDocs.backed, transfer: tuition, transferable, held: tuitionHeld },
  };
}

const money = (value) => `$${Math.round(Number(value) || 0).toLocaleString('en-CA')}`;
