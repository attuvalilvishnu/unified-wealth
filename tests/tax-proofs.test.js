import { describe, expect, it } from 'vitest';
import { basicLimit, childCareDeduction, eligibleChildren } from '@/lib/tax/childCare';
import { amountsIn, checkProof, claimProofs, countedAmount, namesOnDocument, partCWeeks, readProof, studyPeriodIn, tuitionTransferable } from '@/lib/tax/proofs';
import { provenClaims } from '@/lib/tax/provenClaims';
import { provenFromDraft, taxResultFromDraft } from '@/lib/tax/draftInputs';
import { spouseTuitionTransferable } from '@/lib/tax/spouseLink';

// Made-up documents and people
const kids = [
  { name: 'Maya', birth: '2021-05' },
  { name: 'Leo', birth: '2016-02' },
  { name: 'Old', birth: '2005-01' },
];
const receiptText = `Little Steps Daycare
Provider: Little Steps Daycare Inc.
Business number: 123456789 RR 0001
Official child care receipt for 2025
Child: Maya
Total amount paid: $9,600.00`;
const t2202Text = `T2202 Tuition and Enrolment Certificate Year 2025
Name and address of designated educational institution
Institution: Sample College
Student name: Priya Sample
Totals 0 8 $6,200.00
I designate Sam, my spouse, to claim:
(1) $ 4,000.00 Federal tuition amount`;

describe('Form T778 limits', () => {
  it('counts each eligible child by its line', () => {
    const counts = eligibleChildren([...kids, { birth: '2019-01', disability: true }], 2025);
    expect(counts).toEqual({ young: 1, disability: 1, older: 1 });
    expect(basicLimit(counts)).toBe(8000 + 11000 + 5000);
    // Born in 2019 is still under 7 for 2025; born in 2018 is not
    expect(eligibleChildren([{ birth: '2019-12' }, { birth: '2018-12' }], 2025)).toEqual({ young: 1, disability: 0, older: 1 });
  });

  it('takes the least of the limit, the expenses and 2/3 of earned income', () => {
    expect(childCareDeduction({ year: 2025, expenses: 20000, children: kids, earnedIncome: 90000 }).allowed).toBe(13000);
    expect(childCareDeduction({ year: 2025, expenses: 20000, children: kids, earnedIncome: 9000 }).allowed).toBe(6000);
    expect(childCareDeduction({ year: 2025, expenses: 4000, children: kids, earnedIncome: 90000 }).allowed).toBe(4000);
  });

  it('gives it to the lower net income, and to the higher only for Part C weeks', () => {
    const base = { year: 2025, expenses: 9000, children: [kids[0]], earnedIncome: 90000 };
    expect(childCareDeduction({ ...base, netIncome: 40000, otherNetIncome: 80000 })).toMatchObject({ allowed: 8000, role: 'lower' });
    const higher = childCareDeduction({ ...base, netIncome: 80000, otherNetIncome: 40000 });
    expect(higher).toMatchObject({ allowed: 0, role: 'higher' });
    expect(higher.reason).toMatch(/your spouse claims/);
    // 8,000 × 2.5% = 200 a week, for 10 weeks the other was at school full time
    expect(childCareDeduction({ ...base, netIncome: 80000, otherNetIncome: 40000, otherWeeks: 10 }).allowed).toBe(2000);
  });

  it('says first that earned income is what holds it back, before the equal incomes note', () => {
    const r = provenClaims({ year: 2025, proofs: { required: false }, childCareEntered: 500, children: [kids[0]], earnedIncome: 0, netIncome: 0, otherNetIncome: 0 });
    expect(r.childCare.deduction).toBe(0);
    expect(r.childCare.held[0]).toMatch(/No earned income/);
    expect(r.childCare.held.at(-1)).toMatch(/equal/);
  });

  it('counts full-time school entered in months as 4 weeks each', () => {
    expect(partCWeeks({ otherWeeks: '4', otherWeeksIn: 'months' })).toBe(16);
    expect(partCWeeks({ otherWeeks: '20', otherWeeksIn: 'months' })).toBe(48);
    expect(partCWeeks({ otherWeeks: '16' })).toBe(16);
    expect(partCWeeks({ otherWeeks: '60', otherWeeksIn: 'weeks' })).toBe(52);
  });

  it('reads the months of study on a T2202 (boxes 24 and 25)', () => {
    const read = readProof('t2202', t2202Text);
    expect(read.partTimeMonths).toBe(0);
    expect(read.fullTimeMonths).toBe(8);
    expect(readProof('t2202', 'T2202 2025\nNumber of months part-time 2\nNumber of months full-time 4').fullTimeMonths).toBe(4);
  });

  it('counts T778 Part C only as far as the spouse’s T2202 shows, even with no transfer named', () => {
    const t2202 = { id: 't1', kind: 't2202', fingerprint: 'b', read: readProof('t2202', t2202Text), amount: '' };
    const receipt = { id: 'r1', kind: 'receipt', fingerprint: 'a', read: readProof('receipt', receiptText), amount: '9600' };
    const base = { year: 2025, childCareEntered: 9600, children: [kids[0]], earnedIncome: 90000, netIncome: 90000, otherNetIncome: 10000 };
    // 10 months entered, the T2202 shows 8 full-time months: 8 × 4 weeks × $200
    const r = provenClaims({ ...base, proofs: { childCare: [receipt], tuition: [t2202], otherWeeks: '10', otherWeeksIn: 'months' } });
    expect(r.studyMonths).toMatchObject({ full: 8, part: 0, fullWeeks: 35, from: ['T2202'] });
    expect(r.childCare.deduction).toBe(32 * 200);
    expect(r.childCare.held.join(' ')).toMatch(/T2202 shows 8 full-time/);
    // Without the T2202, Part C counts nothing while proof is required
    const none = provenClaims({ ...base, proofs: { childCare: [receipt], otherWeeks: '10', otherWeeksIn: 'months' } });
    expect(none.childCare.deduction).toBe(0);
    expect(none.childCare.held.join(' ')).toMatch(/Add your spouse’s T2202/);
    // With proof off, the weeks entered count, flagged as unproven
    const off = provenClaims({ ...base, proofs: { required: false, otherWeeks: '10', otherWeeksIn: 'months' } });
    expect(off.childCare.deduction).toBe(8000);
    expect(off.unproven).toContain('child care Part C weeks');
  });

  it('reads a school’s enrolment letter: full time, and the dates of study', () => {
    const letter = `Sample College, Office of the Registrar
January 12, 2026
Confirmation of Enrolment
This confirms that Priya Sample is enrolled as a full-time student.
Program start date: September 2, 2025
Program end date: April 24, 2026`;
    const read = { ...readProof('enrolment', letter), ...namesOnDocument(letter, { spouseName: 'Priya S' }) };
    expect(read).toMatchObject({ isRightKind: true, status: 'full', start: '2025-09-02', end: '2026-04-24' });
    // In 2025: Sept 2 to Dec 31
    expect(studyPeriodIn(read.start, read.end, 2025)).toEqual({ weeks: 18, months: 4 });
    expect(checkProof({ id: 'e', kind: 'enrolment', read }, { year: 2025, spouseName: 'Priya S' })).toEqual([]);
    expect(checkProof({ id: 'e', kind: 'enrolment', read }, { year: 2024 })[0].text).toMatch(/aren’t in 2024/);
    const undated = readProof('enrolment', 'Confirmation of Enrolment\nPriya is enrolled full-time.');
    expect(checkProof({ id: 'e', kind: 'enrolment', read: undated }, { year: 2025 })[0].text).toMatch(/No start and end dates/);

    // Child care Part C with the letter instead of a T2202: up to its 18 weeks
    const receipt = { id: 'r1', kind: 'receipt', fingerprint: 'a', read: readProof('receipt', receiptText), amount: '9600' };
    const r = provenClaims({
      year: 2025,
      proofs: { childCare: [receipt], partC: [{ id: 'e', kind: 'enrolment', fingerprint: 'c', read }], otherWeeks: '20' },
      childCareEntered: 9600,
      children: [kids[0]],
      earnedIncome: 90000,
      netIncome: 90000,
      otherNetIncome: 10000,
    });
    expect(r.studyMonths).toMatchObject({ full: 4, fullWeeks: 18, from: ['enrolment letter'] });
    expect(r.childCare.deduction).toBe(18 * 200);
  });

  it('counts work from home only with the employer’s T2200 for the year', () => {
    const t2200Text = `T2200 Declaration of Conditions of Employment 2025
Employer: Sample Tech Inc.
Signature of authorized person`;
    const read = readProof('t2200', t2200Text);
    expect(read).toMatchObject({ isRightKind: true, employer: 'Sample Tech Inc.', signed: true, years: [2025] });
    const doc = { id: 'w', kind: 't2200', fingerprint: 'w', read };
    expect(checkProof(doc, { year: 2025 })).toEqual([]);
    expect(checkProof(doc, { year: 2024 })[0].text).toMatch(/not 2024/);

    const none = provenClaims({ year: 2025, proofs: {}, wfhEntered: 1200 });
    expect(none.wfh.deduction).toBe(0);
    expect(none.wfh.held[0]).toMatch(/T2200/);
    expect(provenClaims({ year: 2025, proofs: { wfh: [doc] }, wfhEntered: 1200 }).wfh.deduction).toBe(1200);
    const off = provenClaims({ year: 2025, proofs: { required: false }, wfhEntered: 1200 });
    expect(off.wfh.deduction).toBe(1200);
    expect(off.unproven).toContain('work from home');
  });

  it('counts the other deductions and credits as far as their documents back them', () => {
    const medical = { id: 'm', kind: 'medicalReceipt', fingerprint: 'm', read: readProof('medicalReceipt', 'Sample Dental Clinic\nProvider: Dr. Lee\nDate: 2024-11-02\nTotal paid: $640.00'), amount: '640' };
    const donation = {
      id: 'd',
      kind: 'donationReceipt',
      fingerprint: 'd',
      read: readProof('donationReceipt', 'Official receipt for income tax purposes 2025\nCharity: Sample Food Bank\nRegistration number 123456789 RR 0001\nEligible amount of gift: $250.00'),
      amount: '250',
    };
    const approval = { id: 'a', kind: 'dtcApproval', fingerprint: 'a', read: readProof('dtcApproval', 'Notice of determination, Form T2201, disability tax credit, eligible 2019 to 2029') };
    expect(medical.read).toMatchObject({ isRightKind: true, amount: 640 });
    expect(donation.read).toMatchObject({ official: true, charityNumber: true, amount: 250 });
    // A medical receipt from the year before can fall in the 12 months; two years back can't
    expect(checkProof(medical, { year: 2025 })).toEqual([]);
    expect(checkProof(medical, { year: 2026 })[0].text).toMatch(/12 months ending in 2026/);
    // An approval isn't tied to the year it was written
    expect(checkProof(approval, { year: 2025 })).toEqual([]);

    const entered = { medicalExpenses: 1000, donations: 250, disabilitySelf: true, homeBuyers: true, supportPaid: 6000, fhsaContribution: 8000 };
    const r = provenClaims({ year: 2025, proofs: { medical: [medical], donations: [donation], disability: [approval] }, entered });
    expect(r.inputs).toMatchObject({ medicalExpenses: 640, donations: 250, disabilitySelf: true, homeBuyers: false, supportPaid: 0, fhsaContribution: 0 });
    expect(r.medical.held[0]).toMatch(/back \$640 of the \$1,000/);
    expect(r.homeBuyers.held[0]).toMatch(/home purchase document/);
    expect(r.support.held[0]).toMatch(/court order or written agreement/);

    // Proof off: as entered, and listed as unproven
    const off = provenClaims({ year: 2025, proofs: { required: false }, entered });
    expect(off.inputs).toMatchObject({ medicalExpenses: 1000, homeBuyers: true, supportPaid: 6000, fhsaContribution: 8000 });
    expect(off.unproven).toEqual(expect.arrayContaining(['medical expenses', 'home buyers’ amount', 'FHSA contributions']));
  });

  it('counts capital losses from the linked brokerage, or as a broker report backs them; earlier losses with the notice of assessment', () => {
    const report = {
      id: 'l',
      kind: 'lossReport',
      fingerprint: 'l',
      read: readProof('lossReport', 'Sample Broker Inc.\nRealized gain/loss report 2025\nTotal realized losses: $1,500.00'),
      amount: '1500',
    };
    const notice = {
      id: 'n',
      kind: 'lossNotice',
      fingerprint: 'n',
      read: readProof('lossNotice', 'Notice of assessment 2024\nNet capital losses available to carry forward: $3,000.00'),
      amount: '3000',
    };
    expect(report.read).toMatchObject({ isRightKind: true, amount: 1500 });
    expect(notice.read).toMatchObject({ isRightKind: true, amount: 3000 });
    // A notice of assessment from the year before is the usual one
    expect(checkProof(notice, { year: 2025 })).toEqual([]);

    const entered = { capitalGains: 10000, capitalLosses: 4000, netCapitalLossesCarryforward: 3000 };
    // Nothing backs them: neither counts
    const none = provenClaims({ year: 2025, proofs: {}, entered });
    expect(none.inputs).toMatchObject({ capitalLosses: 0, netCapitalLossesCarryforward: 0 });
    expect(none.inputs.capitalGains).toBeUndefined();
    // The brokerage's trades back $2,000, the report $1,500 more
    const r = provenClaims({ year: 2025, proofs: { brokerageLoss: 2000, capitalLoss: [report], lossCarry: [notice] }, entered });
    expect(r.inputs).toMatchObject({ capitalLosses: 3500, netCapitalLossesCarryforward: 3000 });
    expect(r.capitalLoss.held[0]).toMatch(/back \$3,500 of the \$4,000/);
    // From the brokerage alone, with no document
    expect(provenClaims({ year: 2025, proofs: { brokerageLoss: 4000 }, entered }).inputs.capitalLosses).toBe(4000);
  });

  it('allows nothing without an eligible child', () => {
    const r = childCareDeduction({ year: 2025, expenses: 5000, children: [kids[2]], earnedIncome: 90000 });
    expect(r.allowed).toBe(0);
    expect(r.reason).toMatch(/No eligible child/);
  });
});

describe('reading documents', () => {
  it('finds amounts with commas and cents', () => {
    expect(amountsIn('Paid $1,234.56 and 78.90; ref 2025')).toEqual([1234.56, 78.9]);
  });

  it('reads a child care receipt, keeping only the last digits of the business number', () => {
    const read = readProof('receipt', receiptText);
    expect(read).toMatchObject({ isRightKind: true, years: [2025], amount: 9600, provider: 'Little Steps Daycare Inc.' });
    expect(read.providerNumber).toEqual({ kind: 'business number', last: '789' });
    expect(namesOnDocument(receiptText, { childNames: ['Maya Sample'] }).childNamesFound).toBe(true);
  });

  it('reads a T2202: the total tuition and the amount designated on page 2', () => {
    const read = readProof('t2202', t2202Text);
    expect(read).toMatchObject({ isRightKind: true, years: [2025], totalTuition: 6200, designated: 4000, amount: 4000 });
  });

  it('flags a registration fee for leisure', () => {
    const read = readProof('registration', 'Scouts Canada annual registration 2025 Fee: $250.00');
    expect(read.recreation).toBe(true);
    const problems = checkProof({ id: 'a', kind: 'registration', read, amount: '250' }, { year: 2025 });
    expect(problems.some((p) => p.level === 'block' && /leisure/.test(p.text))).toBe(true);
  });
});

describe('checking documents', () => {
  const receipt = (extra = {}) => ({ id: 'r1', kind: 'receipt', fingerprint: 'abc', read: readProof('receipt', receiptText), amount: '9600', ...extra });

  it('passes a receipt for the year', () => {
    expect(checkProof(receipt(), { year: 2025 }).filter((p) => p.level === 'block')).toEqual([]);
  });

  it('blocks the wrong year, the wrong kind, a missing amount and a duplicate', () => {
    expect(checkProof(receipt(), { year: 2026 })[0].text).toMatch(/for 2025, not 2026/);
    const wrong = { id: 'x', kind: 'receipt', read: readProof('receipt', 'Grocery store 2025 total $50.00'), amount: '50' };
    expect(checkProof(wrong, { year: 2025 })[0].text).toMatch(/doesn’t look like a child care receipt/);
    expect(checkProof(receipt({ amount: '' }), { year: 2025 }).some((p) => /Enter the amount/.test(p.text))).toBe(true);
    const twice = claimProofs([receipt(), receipt({ id: 'r2' })], { year: 2025 });
    expect(twice.docs.every((doc) => !doc.counts)).toBe(true);
  });

  it('blocks a T2202 that isn’t the spouse’s, or names more than the tuition', () => {
    const read = { ...readProof('t2202', t2202Text), ...namesOnDocument(t2202Text, { spouseName: 'Arunima' }) };
    const problems = checkProof({ id: 't', kind: 't2202', read, amount: '4000' }, { year: 2025, spouseName: 'Arunima K' });
    expect(problems.some((p) => p.level === 'block' && /Arunima’s name isn’t on it/.test(p.text))).toBe(true);
    const over = checkProof({ id: 't', kind: 't2202', read: readProof('t2202', t2202Text), amount: '7000' }, { year: 2025 });
    expect(over.some((p) => /more than the eligible tuition/.test(p.text))).toBe(true);
  });

  it('counts what was entered up to what documents back', () => {
    expect(countedAmount(12000, 9600)).toBe(9600);
    expect(countedAmount(5000, 9600)).toBe(5000);
    expect(countedAmount(0, 9600)).toBe(9600);
  });
});

describe('the claims', () => {
  const proofs = {
    childCare: [{ id: 'r1', kind: 'receipt', fingerprint: 'a', read: readProof('receipt', receiptText), amount: '9600' }],
    tuition: [{ id: 't1', kind: 't2202', fingerprint: 'b', read: readProof('t2202', t2202Text), amount: '4000' }],
  };

  it('counts nothing without documents', () => {
    const r = provenClaims({ year: 2025, proofs: {}, childCareEntered: 9600, tuitionEntered: 4000, children: kids, earnedIncome: 90000 });
    expect(r.childCare.deduction).toBe(0);
    expect(r.childCare.held[0]).toMatch(/Add the child care receipt/);
    expect(r.tuition.transfer).toBe(0);
    expect(r.tuition.held[0]).toMatch(/T2202/);
  });

  it('counts what documents back, within the limits and what the spouse can transfer', () => {
    const r = provenClaims({
      year: 2025,
      proofs,
      childCareEntered: 12000,
      tuitionEntered: 5000,
      children: [kids[0]],
      earnedIncome: 90000,
      netIncome: 40000,
      otherNetIncome: 80000,
      transferable: 3500,
    });
    expect(r.childCare.expenses).toBe(9600);
    expect(r.childCare.deduction).toBe(8000);
    expect(r.childCare.held.join(' ')).toMatch(/Receipts back \$9,600 of the \$12,000/);
    expect(r.tuition.transfer).toBe(3500);
    expect(r.tuition.held.join(' ')).toMatch(/can transfer \$3,500/);
  });

  it('applies the same in a saved draft, as the linked spouse sees it', () => {
    const draft = {
      employmentIncome: '90000',
      childCareExpenses: '9600',
      spouseTuitionTransfer: '4000',
      family: { children: [kids[0]] },
      proofs,
    };
    expect(provenFromDraft(draft, 2025).childCare.deduction).toBe(8000);
    const withProof = taxResultFromDraft(draft, 2025);
    const without = taxResultFromDraft({ ...draft, proofs: {} }, 2025);
    expect(withProof.netIncome).toBe(without.netIncome - 8000);
  });
});

describe('tuition a spouse can transfer', () => {
  it('is $5,000 less the current-year tuition they used, carried-forward tuition first', () => {
    expect(tuitionTransferable({ tuition: 8000 }, 0)).toBe(5000);
    expect(tuitionTransferable({ tuition: 8000 }, 2000)).toBe(3000);
    expect(tuitionTransferable({ tuition: 3000 }, 0)).toBe(3000);
    // 1,500 carried forward is used first: 500 of this year's
    expect(tuitionTransferable({ tuition: 8000, tuitionCarryForward: 1500 }, 2000)).toBe(4500);
    expect(spouseTuitionTransferable({ credits: {} }, {})).toBeUndefined();
    expect(spouseTuitionTransferable({ credits: { tuition: '6000' } }, { parts: { tuitionUsed: 0 } })).toBe(5000);
  });
});
