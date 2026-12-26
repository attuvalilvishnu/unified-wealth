import { sinLooksValid } from './t1Personal';

/**
 * Documents behind a claim, read and checked on the device: the file never leaves the browser, and
 * only what was read from it is kept with the year (`proofs` in the draft). A claim counts only
 * as far as checked documents back it.
 *
 * Child care (line 21400, Form T778): the provider's receipt for the year is needed: it shows the
 * provider and the amount, and an individual's SIN. Registration fees count when they are for the
 * care itself, not for leisure or recreation. Proof of payment is kept to show the receipts were
 * paid; it is not required.
 * https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/t778/t778-fill-25e.pdf
 *
 * Tuition transferred from a spouse (line 32600, Schedule 2): the spouse's T2202 for the year, with
 * page 2's transfer section filled in and signed, naming the federal amount (at most $5,000 less
 * the current-year tuition they used). A payment receipt or enrolment letter is not needed.
 * https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/about-your-tax-return/tax-return/completing-a-tax-return/deductions-credits-expenses/line-32300-your-tuition-education-textbook-amounts/transferring-carrying-forward-amounts.html
 */

/** The documents each claim takes: [kind, name, required, what it is for]. */
export const PROOF_KINDS = {
  childCare: [
    ['receipt', 'Child care receipt', true, 'From the daycare or caregiver for the year: their name, the amount, and an individual’s SIN.'],
    ['registration', 'Registration fee receipt', false, 'Counts when the fee is for the care itself, not for leisure or recreation (like Scouts).'],
    ['payment', 'Proof of payment', false, 'Bank or e-transfer records. Not required: keep them in case CRA asks.'],
  ],
  tuition: [
    ['t2202', 'Your spouse’s T2202', true, 'Their Tuition and Enrolment Certificate, with page 2’s transfer section filled in and signed for you.'],
  ],
  // Work from home (line 22900, Form T777): the employer's signed T2200 for the year is needed;
  // the receipts for the expenses are kept in case CRA asks.
  // https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/about-your-tax-return/tax-return/completing-a-tax-return/deductions-credits-expenses/line-22900-other-employment-expenses/work-space-home-expenses.html
  wfh: [
    ['t2200', 'Form T2200 from your employer', true, 'Declaration of Conditions of Employment for the year, filled in and signed by your employer.'],
    ['wfhReceipt', 'Expense receipts', false, 'Utilities, rent, internet, supplies. Not required here: keep them in case CRA asks.'],
  ],
  // The other deductions and credits CRA can ask receipts or certificates for. CRA's general
  // rule: keep the supporting documents for six years and send them only when asked.
  // https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/about-your-tax-return/tax-return/completing-a-tax-return/keeping-records.html
  medical: [
    ['medicalReceipt', 'Medical receipts', true, 'From the pharmacy, dentist, clinic or practitioner: who was paid, for whom, the date and the amount. Add each one.'],
  ],
  donations: [
    ['donationReceipt', 'Official donation receipts', true, '“Official receipt for income tax purposes” with the charity’s registration number. Add each one.'],
  ],
  moving: [
    ['movingReceipt', 'Moving receipts', true, 'Movers, truck rental, travel, temporary lodging, the costs of selling the old home. Add each one.'],
  ],
  support: [
    ['supportAgreement', 'Court order or written agreement', true, 'Signed, and saying the amount is paid periodically to your spouse or former spouse.'],
    ['supportPayment', 'Proof of payment', false, 'Bank, cheque or e-transfer records. Not required: keep them in case CRA asks.'],
  ],
  ownTuition: [['ownT2202', 'Your T2202', true, 'Your Tuition and Enrolment Certificate (or TL11) for the year: box 26 is the eligible tuition.']],
  disability: [['dtcApproval', 'Disability tax credit approval', true, 'CRA’s letter approving your Form T2201. Approval covers the years it names.']],
  disabilityTransfer: [['dtcDependant', 'Dependant’s disability approval', true, 'CRA’s letter approving the dependant’s Form T2201.']],
  studentLoan: [
    ['loanStatement', 'Student loan interest statement', true, 'From the National Student Loans Service Centre or the province: the interest paid in the year.'],
  ],
  homeBuyers: [
    ['homePurchase', 'Home purchase document', true, 'The agreement of purchase and sale or your lawyer’s statement of adjustments, with the closing date.'],
  ],
  carrying: [
    ['carryingStatement', 'Interest or fee statements', true, 'From the lender or adviser: interest on money borrowed to invest, or investment advice fees.'],
  ],
  fhsa: [['fhsaSlip', 'FHSA contribution receipt', true, 'From your financial institution: the contributions for the year.']],
  // Capital losses lower the tax: the sale and its cost must be shown. Gains need no document.
  capitalLoss: [
    ['lossReport', 'T5008 or realized gain/loss report', true, 'From your broker: what was sold, the proceeds and the cost (ACB). Losses from your linked brokerage count without it.'],
  ],
  lossCarry: [
    ['lossNotice', 'Notice of assessment', true, 'Your latest notice of assessment (or CRA My Account) showing the net capital losses you can still use.'],
  ],
  // T778 Part C: the spouse's T2202 or a letter from the school shows the time they studied
  partC: [
    ['enrolment', 'Enrolment confirmation letter', false, 'From the school: your spouse’s name, full or part time, and the start and end dates.'],
  ],
};

/** Kinds whose amounts add up to what the claim may count. */
const COUNTING = new Set([
  'receipt',
  'registration',
  't2202',
  'medicalReceipt',
  'donationReceipt',
  'movingReceipt',
  'ownT2202',
  'loanStatement',
  'carryingStatement',
  'fhsaSlip',
  'lossReport',
  'lossNotice',
]);
/** Kinds with no amount that let a claim count once checked (a certificate or declaration). */
const GATES = new Set(['t2200', 'supportAgreement', 'dtcApproval', 'dtcDependant', 'homePurchase']);
/** Kinds good for more than the year on them: an approval or an agreement stays in force. */
const ANY_YEAR = new Set(['enrolment', 'supportAgreement', 'dtcApproval', 'dtcDependant', 'lossNotice']);

/**
 * The deductions and credits documents back, other than child care, the tuition transfer and work
 * from home: { claim: [the tax input it counts for, its title, whether it is a yes-or-no] }.
 */
export const DOCUMENTED = {
  medical: ['medicalExpenses', 'Medical expenses'],
  donations: ['donations', 'Donations'],
  moving: ['movingExpenses', 'Moving expenses'],
  support: ['supportPaid', 'Support payments'],
  ownTuition: ['tuition', 'Your tuition'],
  disability: ['disabilitySelf', 'Disability amount', true],
  disabilityTransfer: ['disabilityTransfer', 'Disability amount from a dependant'],
  studentLoan: ['studentLoanInterest', 'Student loan interest'],
  homeBuyers: ['homeBuyers', 'Home buyers’ amount', true],
  carrying: ['carryingCharges', 'Carrying charges'],
  fhsa: ['fhsaContribution', 'FHSA contributions'],
  capitalLoss: ['capitalLosses', 'Capital losses'],
  lossCarry: ['netCapitalLossesCarryforward', 'Losses of earlier years'],
};
/** The claim a tax input's documents are kept under. */
export const CLAIM_OF_INPUT = Object.fromEntries(Object.entries(DOCUMENTED).map(([claim, [input]]) => [input, claim]));

/** How each of these kinds is recognised, and the labels its amount follows. */
const GENERIC = {
  medicalReceipt: {
    match: /pharm|prescription|\bRx\b|dental|dentist|clinic|hospital|physio|optom|optic|vision|eyeglass|contact\s+lens|chiropract|massage|psycholog|counsell?ing|therap|medical|health|orthodont|hearing|nurs|ambulance|paramedical|denture/i,
    labels: [/Total\s+paid|Amount\s+paid|Patient\s+(?:paid|portion|pays)|Paid\s+by\s+patient|Total\b/i],
    who: ['provider', 'clinic', 'pharmacy', 'practitioner', 'paid to', 'dr', 'doctor'],
  },
  donationReceipt: {
    match: /official\s+(?:donation\s+)?receipt|receipt\s+for\s+income\s+tax|donation|charit|eligible\s+amount\s+of\s+(?:the\s+)?gift/i,
    labels: [/Eligible\s+amount|Amount\s+of\s+(?:the\s+)?gift|Donation\s+amount|Total\b|Amount\b/i],
    who: ['charity', 'organization', 'name of charity', 'issued by'],
  },
  movingReceipt: {
    match: /mov(?:ing|ers)|relocat|truck|u-?haul|storage|freight|lodging|hotel|motel|real\s+estate|commission|legal\s+fees|land\s+transfer|transport|airline|flight/i,
    labels: [/Total\s+(?:paid|amount|due)|Amount\s+paid|Total\b/i],
    who: ['company', 'from', 'billed by', 'vendor', 'paid to'],
  },
  supportAgreement: {
    match: /court\s+order|order\s+of\s+the\s+court|separation\s+agreement|written\s+agreement|divorce|spousal\s+support|support\s+payments?/i,
  },
  supportPayment: { match: /e-?transfer|payment|paid|debit|transaction|statement|interac|cheque/i, labels: [/Amount|Total/i] },
  dtcApproval: { match: /T2201|disability\s+tax\s+credit|disability\s+amount/i },
  dtcDependant: { match: /T2201|disability\s+tax\s+credit|disability\s+amount/i },
  loanStatement: {
    match: /student\s+loan|NSLSC|National\s+Student\s+Loans|Canada\s+Student\s+(?:Loan|Financial)|OSAP|StudentAid|student\s+financial/i,
    labels: [/Interest\s+paid|Total\s+interest|Interest\b/i],
    who: ['lender', 'from', 'issued by'],
  },
  homePurchase: {
    match: /agreement\s+of\s+purchase|purchase\s+and\s+sale|statement\s+of\s+adjustments|closing\s+date|completion\s+date|deed|land\s+title|transfer\s+of\s+land/i,
  },
  carryingStatement: {
    match: /interest|advis|management\s+fee|investment\s+counsel|loan|fee/i,
    labels: [/Total\s+interest|Interest\s+paid|Total\s+fees|Fees\s+paid|Total\b/i],
    who: ['lender', 'adviser', 'advisor', 'firm', 'from'],
  },
  lossReport: {
    match: /T5008|realized|realised|capital\s+(?:gain|loss)|gains?\s+(?:and|&|\/)\s+loss|proceeds\s+of\s+disposition|adjusted\s+cost\s+base|\bACB\b|book\s+value/i,
    labels: [/Total\s+(?:realized\s+|realised\s+)?loss(?:es)?|Net\s+(?:capital\s+)?loss|Capital\s+loss(?:es)?|Realized\s+loss(?:es)?/i],
    who: ['broker', 'dealer', 'issuer', 'from'],
  },
  lossNotice: {
    match: /notice\s+of\s+(?:re)?assessment|net\s+capital\s+loss|My\s+Account/i,
    labels: [/net\s+capital\s+loss(?:es)?(?:\s+(?:available|to\s+carry|balance|carried))?|capital\s+loss(?:es)?\s+(?:available|balance)/i],
  },
  fhsaSlip: {
    match: /FHSA|First\s+Home\s+Savings|T4FHSA|CELIAPP/i,
    labels: [/Total\s+contributions?|Contributions?\b|Total\b/i],
    who: ['issuer', 'institution', 'from'],
  },
};
/** Whether a kind of document carries an amount (a T2200 or an enrolment letter doesn't). */
export const hasAmount = (kind) => !GATES.has(kind) && kind !== 'enrolment';
/** The kind each claim can't count without. */
const REQUIRED = new Set(Object.values(PROOF_KINDS).flat().filter(([, , required]) => required).map(([kind]) => kind));

const MONEY = /\$?\s?(\d{1,3}(?:[ ,]\d{3})+|\d+)(?:[.,](\d{2}))(?!\d)/g;

const toNumber = (dollars, change) => Number(`${String(dollars).replace(/[ ,]/g, '')}.${change || '00'}`);

/** The money amounts in a piece of text, in order. */
export function amountsIn(text) {
  return [...String(text || '').matchAll(MONEY)].map((m) => toNumber(m[1], m[2])).filter((n) => n > 0);
}

/** The first amount after any of `labels` on the same line (or the next), else null. */
function labelled(text, labels) {
  const lines = String(text || '').split(/\r?\n/);
  for (const label of labels) {
    for (let i = 0; i < lines.length; i += 1) {
      const at = lines[i].search(label);
      if (at < 0) continue;
      const after = amountsIn(lines[i].slice(at)).concat(amountsIn(lines[i + 1] || ''));
      if (after.length) return after[0];
    }
  }
  return null;
}

/** The 4-digit years 2000–2099 the text mentions. */
export function yearsIn(text) {
  return [...new Set([...String(text || '').matchAll(/\b(20\d{2})\b/g)].map((m) => Number(m[1])))];
}

const mentions = (text, name) => {
  const first = String(name || '').trim().split(/\s+/)[0];
  return first.length >= 2 && new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(String(text || ''));
};

/** A business number (123456789 RR 0001) or a SIN that passes CRA's check, as found. */
function providerNumber(text) {
  const bn = /\b(\d{9})\s?(R[TRPC])\s?(\d{4})\b/i.exec(text);
  if (bn) return { kind: 'business number', last: bn[1].slice(-3) };
  for (const m of String(text).matchAll(/\b(\d{3})[ -]?(\d{3})[ -]?(\d{3})\b/g)) {
    const digits = `${m[1]}${m[2]}${m[3]}`;
    if (sinLooksValid(digits)) return { kind: 'SIN', last: digits.slice(-3) };
  }
  return null;
}

/** The name on a "Label: name" line, else null. */
function named(text, labels) {
  for (const line of String(text || '').split(/\r?\n/)) {
    for (const label of labels) {
      const m = new RegExp(`${label}\\s*(?:name)?\\s*[:\\-]\\s*(.{2,80})`, 'i').exec(line);
      if (m) return m[1].trim();
    }
  }
  return null;
}

/**
 * The months of part-time study (box 24) and full-time study (box 25) a T2202 shows: from its
 * totals line ("Totals 0 8 $6,200.00"), else from labelled lines. Null when not found.
 */
function t2202Months(text) {
  const lines = String(text || '').split(/\r?\n/);
  const months = (value) => {
    const n = Number(value);
    return Number.isInteger(n) && n >= 0 && n <= 12 ? n : null;
  };
  for (const line of lines) {
    const m = /\b(?:Totals?|Totaux)\b(.*)/i.exec(line);
    if (!m) continue;
    // The whole numbers before the tuition amount: box 24, then box 25
    const beforeMoney = m[1].split(/\$|\d{1,3}(?:[ ,]\d{3})*[.,]\d{2}/)[0];
    const ints = [...beforeMoney.matchAll(/(?<![\d.,])(\d{1,2})(?![\d.,])/g)].map((x) => months(x[1]));
    if (ints.length >= 2 && ints[0] !== null && ints[1] !== null) return { partTimeMonths: ints[0], fullTimeMonths: ints[1] };
  }
  const near = (label) => {
    for (const line of lines) {
      const m = new RegExp(`${label}[^\\d]{0,40}(\\d{1,2})(?!\\d)`, 'i').exec(line);
      if (m) return months(m[1]);
    }
    return null;
  };
  return { partTimeMonths: near('part[- ]time'), fullTimeMonths: near('full[- ]time') };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const iso = (y, m, d) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null);

/** The dates a piece of text gives (2025-09-03, September 3, 2025, 3 Sept 2025), as ISO dates. */
function datesIn(text) {
  const found = [];
  const t = String(text || '');
  for (const m of t.matchAll(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/g)) found.push(iso(m[1], Number(m[2]), Number(m[3])));
  const month = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
  for (const m of t.matchAll(new RegExp(`\\b${month}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(20\\d{2})\\b`, 'gi'))) {
    found.push(iso(m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, Number(m[2])));
  }
  for (const m of t.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${month},?\\s+(20\\d{2})\\b`, 'gi'))) {
    found.push(iso(m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, Number(m[1])));
  }
  return found.filter(Boolean);
}

/**
 * When a letter says the study ran: the earliest and latest dates on lines about the program
 * (start, end, from, to, term), so the date the letter was written isn't taken. Null when not found.
 */
function studyDates(text) {
  const lines = String(text || '').split(/\r?\n/);
  const about = lines.filter((line) => /start|begin|commenc|from|\bto\b|until|through|end|complet|term|session|semester|program|period/i.test(line));
  const dates = datesIn(about.join('\n'));
  if (dates.length < 2) return { start: null, end: null };
  const sorted = [...dates].sort();
  return { start: sorted[0], end: sorted[sorted.length - 1] };
}

/** The weeks and the calendar months of `year` a study period covers. */
export function studyPeriodIn(start, end, year) {
  if (!start || !end) return { weeks: 0, months: 0 };
  const from = new Date(`${start > `${year}-01-01` ? start : `${year}-01-01`}T00:00:00Z`);
  const to = new Date(`${end < `${year}-12-31` ? end : `${year}-12-31`}T00:00:00Z`);
  if (!(to >= from)) return { weeks: 0, months: 0 };
  const days = Math.round((to - from) / 86400000) + 1;
  return { weeks: Math.min(52, Math.ceil(days / 7)), months: to.getUTCMonth() - from.getUTCMonth() + 1 };
}

const RECREATION =
  /\b(scouts?|guides|brownies|cubs|swim(ming)?|hockey|soccer|baseball|basketball|gymnastics|dance|ballet|karate|martial arts|music|piano|art class|tennis|skating|tutoring|lessons?)\b/i;

/**
 * What a document says, by kind. Amounts and names are what could be read; anything not found is
 * null. The provider's SIN or business number is kept only as its kind and last 3 digits.
 */
export function readProof(kind, text) {
  const t = String(text || '');
  const years = yearsIn(t);
  if (kind === 't2202') {
    const isT2202 = /T2202|Tuition\s+and\s+Enrolment\s+Certificate|Certificat\s+pour\s+frais\s+de\s+scolarit/i.test(t);
    // Box 26 is the total eligible tuition; the transfer section names the federal amount.
    const totalTuition =
      labelled(t, [/\bTotals?\b|Totaux/i, /Eligible\s+tuition\s+fees/i]) ?? (amountsIn(t).length ? Math.max(...amountsIn(t)) : null);
    const designateAt = t.search(/I\s+designate|Je\s+d[ée]signe/i);
    const designated = designateAt >= 0 ? labelled(t.slice(designateAt), [/Federal\s+tuition\s+amount|to\s+claim|\(1\)/i]) : null;
    return {
      isRightKind: isT2202,
      years,
      amount: designated ?? null,
      totalTuition,
      designated,
      ...t2202Months(t),
      institution: named(t, ['institution', 'school', 'college', 'university']),
    };
  }
  if (kind === 'ownT2202') {
    const r = readProof('t2202', t);
    return { ...r, amount: r.totalTuition, designated: undefined };
  }
  if (GENERIC[kind]) {
    const rule = GENERIC[kind];
    const amounts = amountsIn(t);
    const amount = rule.labels ? (labelled(t, rule.labels) ?? (amounts.length ? Math.max(...amounts) : null)) : null;
    return {
      isRightKind: rule.match.test(t),
      years,
      amount,
      ...(rule.who ? { provider: named(t, rule.who) } : {}),
      ...(kind === 'donationReceipt'
        ? { charityNumber: /\b\d{9}\s?RR\s?\d{4}\b/i.test(t), official: /official\s+(?:donation\s+)?receipt|for\s+income\s+tax\s+purposes/i.test(t) }
        : {}),
    };
  }
  if (kind === 't2200') {
    return {
      isRightKind: /T2200|Declaration\s+of\s+Conditions\s+of\s+Employment|D[ée]claration\s+des\s+conditions\s+de\s+travail/i.test(t),
      years,
      amount: null,
      employer: named(t, ['employer', 'name of employer', 'company']),
      signed: /sign(ed|ature)|authorized\s+person/i.test(t),
    };
  }
  if (kind === 'wfhReceipt') {
    const amounts = amountsIn(t);
    return { isRightKind: t.trim().length > 0, years, amount: amounts.length ? Math.max(...amounts) : null, provider: named(t, ['from', 'company', 'provider', 'billed by']) };
  }
  if (kind === 'enrolment') {
    const { start, end } = studyDates(t);
    return {
      isRightKind: /enrol?l?ment|enrolled|registered\s+(?:as\s+a\s+)?(?:full|part)|confirmation\s+of\s+(?:enrol|registration|student)|student\s+status|attestation/i.test(t),
      years,
      amount: null,
      status: /part[- ]time/i.test(t) && !/full[- ]time/i.test(t) ? 'part' : /full[- ]time/i.test(t) ? 'full' : null,
      start,
      end,
      institution: named(t, ['institution', 'school', 'college', 'university']),
    };
  }
  const total = labelled(t, [
    /Total\s+(?:amount\s+)?paid|Total\s+child\s*care|Amount\s+paid|Receipt\s+total|Total\s+(?:fees|amount)|Total\b/i,
    /Registration\s+fee|Fee|Amount/i,
  ]);
  const amounts = amountsIn(t);
  return {
    isRightKind:
      kind === 'payment'
        ? /e-?transfer|payment|paid|debit|transaction|statement|interac|cheque/i.test(t)
        : /child\s*care|childcare|day\s*care|daycare|nursery|before\s+and\s+after\s+school|day\s+camp|caregiver|babysit|nanny|preschool|montessori|registration/i.test(
            t
          ),
    years,
    amount: total ?? (amounts.length ? Math.max(...amounts) : null),
    provider: named(t, ['provider', 'daycare', 'day care', 'centre', 'center', 'caregiver', 'organization', 'business', 'paid to', 'payee']),
    providerNumber: providerNumber(t),
    recreation: kind === 'registration' && RECREATION.test(t),
  };
}

/**
 * The problems with a document for the claim: `block` ones keep it from counting, `warn` ones are
 * worth checking. A document whose amount could not be read counts once the member types it.
 * @param {object} doc `{ kind, read, amount (as entered or read), fingerprint }`
 * @param {object} ctx `{ year, childNames, spouseName, others }` (`others`: the claim's other documents)
 */
export function checkProof(doc, { year, spouseName = '', others = [] } = {}) {
  const read = doc.read || {};
  const problems = [];
  const block = (text, code = '') => problems.push({ level: 'block', text, code });
  const warn = (text) => problems.push({ level: 'warn', text });
  const name = Object.values(PROOF_KINDS).flat().find(([kind]) => kind === doc.kind)?.[1] || 'document';

  if (others.some((other) => other.id !== doc.id && other.fingerprint && other.fingerprint === doc.fingerprint)) {
    block('The same file is added twice.');
  }
  if (!read.isRightKind) {
    block(
      doc.kind === 't2202' || doc.kind === 'ownT2202'
        ? 'This doesn’t look like a T2202 Tuition and Enrolment Certificate.'
        : `This doesn’t look like a ${name.toLowerCase()}.`
    );
  }
  if (ANY_YEAR.has(doc.kind)) {
    // An approval or agreement stays in force; an enrolment letter's study dates decide (below)
  } else if (doc.kind === 'medicalReceipt' && read.years?.length && !read.years.some((y) => y === year || y === year - 1)) {
    // Medical expenses are for any 12 months ending in the year
    block(`It’s for ${read.years.join(', ')}: medical expenses must be for 12 months ending in ${year}.`);
  } else if (doc.kind === 'medicalReceipt' && read.years?.length) {
    // in the year or the one before: fine
  } else if (read.years?.length && !read.years.includes(year)) {
    block(`It’s for ${read.years.join(', ')}, not ${year}.`);
  } else if (!read.years?.length) {
    warn(`No year found on it: check it’s for ${year}.`);
  }
  if (COUNTING.has(doc.kind) && !(Number(doc.amount) > 0)) {
    block(doc.kind === 't2202' ? 'Enter the federal amount your spouse designated for you on page 2.' : 'Enter the amount on it.', 'amount');
  }
  if (doc.kind === 'receipt') {
    if (!read.provider) warn('No provider name found: the receipt must show who was paid.');
    if (!read.providerNumber) warn('No SIN or business number found: a receipt from an individual must show their SIN.');
    if (read.childNamesFound === false) warn('None of your children’s names were found on it.');
  }
  if (doc.kind === 'registration' && read.recreation) {
    block('This looks like a fee for leisure or recreation (sports, lessons, Scouts), which can’t be claimed.');
  }
  if (doc.kind === 'donationReceipt') {
    if (!read.official) warn('It doesn’t say “official receipt for income tax purposes”: only official receipts count.');
    if (!read.charityNumber) warn('No charity registration number (like 123456789 RR 0001) found on it.');
  }
  if (doc.kind === 't2200') {
    if (!read.employer) warn('No employer name found: check it’s your T2200, filled in by your employer.');
    if (!read.signed) warn('No signature section found: CRA needs it signed by your employer.');
  }
  if (doc.kind === 'enrolment') {
    if (spouseName && read.spouseNamed === false) block(`${spouseName.split(/\s+/)[0]}’s name isn’t on it: it must confirm your spouse’s enrolment.`);
    if (!read.start || !read.end) block('No start and end dates found: the letter must show when your spouse studied.');
    else if (studyPeriodIn(read.start, read.end, year).weeks === 0) block(`Its dates (${read.start} to ${read.end}) aren’t in ${year}.`);
    if (!read.status) warn('It doesn’t say full time or part time: counted as part time.');
  }
  if (doc.kind === 't2202') {
    if (spouseName && read.spouseNamed === false) block(`${spouseName.split(/\s+/)[0]}’s name isn’t on it: it must be your spouse’s T2202.`);
    if (read.designated === null || read.designated === undefined) {
      warn('The transfer section on page 2 wasn’t read: check your spouse filled it in, signed it and named the amount.');
    }
    if (Number(read.totalTuition) > 0 && Number(doc.amount) > Number(read.totalTuition)) {
      block('The amount is more than the eligible tuition on the T2202.');
    }
  }
  return problems;
}

/** The names on a document, matched against the people it should mention. */
export function namesOnDocument(text, { childNames = [], spouseName = '' } = {}) {
  return {
    childNamesFound: childNames.length ? childNames.some((child) => mentions(text, child)) : null,
    spouseNamed: spouseName ? mentions(text, spouseName) : null,
  };
}

/** A document as kept in the draft, with anything missing filled in. */
export function readProofDoc(saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  return {
    id: String(s.id || ''),
    kind: String(s.kind || ''),
    fileName: String(s.fileName || '').slice(0, 120),
    fingerprint: String(s.fingerprint || ''),
    addedAt: Number(s.addedAt) || 0,
    amount: s.amount === null || s.amount === undefined || s.amount === '' ? '' : String(s.amount),
    typed: Boolean(s.typed),
    read: s.read && typeof s.read === 'object' ? s.read : {},
  };
}

/** The year's documents as kept, with anything missing filled in. */
export function readProofs(saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  const list = (value) => (Array.isArray(value) ? value.map(readProofDoc).filter((doc) => doc.id && doc.kind) : []);
  return {
    // "Include proof": on unless turned off. Off, claims count as entered, at the member's risk.
    required: s.required !== false,
    childCare: list(s.childCare),
    tuition: list(s.tuition),
    partC: list(s.partC),
    wfh: list(s.wfh),
    ...Object.fromEntries(Object.keys(DOCUMENTED).map((claim) => [claim, list(s[claim])])),
    // The capital losses the linked brokerage's trades show, when "Use" put them in
    brokerageLoss: Math.max(0, Number(s.brokerageLoss) || 0),
    // T778 Part C, when the member has the higher net income
    otherWeeks: s.otherWeeks === undefined ? '' : String(s.otherWeeks),
    // The full-time count as entered: weeks, or months off the T2202 (box 25)
    otherWeeksIn: s.otherWeeksIn === 'months' ? 'months' : 'weeks',
    otherMonths: s.otherMonths === undefined ? '' : String(s.otherMonths),
  };
}

/**
 * Part C's weeks from what was entered. T778 counts full-time school by the week; a month entered
 * off the T2202 counts as 4 weeks, the fewest a month holds, so the claim isn't overstated.
 */
export const WEEKS_PER_MONTH = 4;
export function partCWeeks({ otherWeeks, otherWeeksIn } = {}) {
  const n = Math.max(0, Number(otherWeeks) || 0);
  return otherWeeksIn === 'months' ? Math.min(12, n) * WEEKS_PER_MONTH : Math.min(52, n);
}

/**
 * The time the spouse studied, for T778 Part C, from their T2202s and their school's enrolment
 * letters: `full` and `part` months, and `fullWeeks`, the most full-time weeks they back. Null
 * when no document shows it.
 * @param {object[]} t2202Docs checked T2202s (the tuition claim's)
 * @param {object[]} letterDocs checked enrolment letters
 * @param {number} year
 */
export function studyTime(t2202Docs = [], letterDocs = [], year) {
  const months = studyMonths(t2202Docs);
  const letters = letterDocs
    .filter((doc) => doc.kind === 'enrolment' && !(doc.problems || []).some((p) => p.level === 'block'))
    .map((doc) => ({ status: doc.read?.status === 'full' ? 'full' : 'part', ...studyPeriodIn(doc.read?.start, doc.read?.end, year) }))
    .filter((letter) => letter.weeks > 0);
  if (!months && !letters.length) return null;
  const most = (values) => Math.max(0, ...values);
  const full = most([months?.full ?? 0, ...letters.filter((l) => l.status === 'full').map((l) => l.months)]);
  return {
    full,
    part: most([months?.part ?? 0, ...letters.filter((l) => l.status === 'part').map((l) => l.months)]),
    fullWeeks: most([weeksInMonths(months?.full ?? 0), ...letters.filter((l) => l.status === 'full').map((l) => l.weeks)]),
    from: [months && 'T2202', letters.length && 'enrolment letter'].filter(Boolean),
  };
}

/**
 * The months of study the spouse's checked T2202s show: the most of any of them (a T2202 per
 * school), or null when none was read.
 */
export function studyMonths(docs = []) {
  // A T2202 with no transfer named still shows the months: only its other problems rule it out
  const read = docs
    .filter((doc) => doc.kind === 't2202' && !(doc.problems || []).some((p) => p.level === 'block' && p.code !== 'amount'))
    .map((doc) => doc.read || {});
  const most = (key) => {
    const found = read.map((r) => r[key]).filter((n) => Number.isInteger(n));
    return found.length ? Math.max(...found) : null;
  };
  const full = most('fullTimeMonths');
  const part = most('partTimeMonths');
  return full === null && part === null ? null : { full: full ?? 0, part: part ?? 0 };
}

/** The most weeks a number of months can hold: Part C weeks entered can't go past it. */
export const weeksInMonths = (months) => Math.ceil((Math.max(0, Number(months) || 0) * 52) / 12);

/** Each document of a claim with its problems, and what the claim may count. */
export function claimProofs(docs, ctx) {
  const checked = docs.map((doc) => {
    const problems = checkProof(doc, { ...ctx, others: docs });
    return { ...doc, problems, counts: (COUNTING.has(doc.kind) || GATES.has(doc.kind)) && !problems.some((p) => p.level === 'block') };
  });
  const backed = checked.filter((doc) => doc.counts && COUNTING.has(doc.kind)).reduce((sum, doc) => sum + (Number(doc.amount) || 0), 0);
  const hasRequired = checked.some((doc) => doc.counts && REQUIRED.has(doc.kind));
  return { docs: checked, backed: hasRequired ? backed : 0, hasRequired };
}

/**
 * A documented deduction or credit (see DOCUMENTED): what it counts and why some is held back.
 * Amounts count as far as documents back them; a claim whose document has no amount (an
 * agreement, an approval) counts in full once it is checked; a yes-or-no counts once it is.
 * With `required` off, what was entered counts as it is.
 * @returns {{ docs: object[], entered: number|boolean, counted: number|boolean, proven: boolean, held: string[] }}
 */
export function documentedClaim(claim, entered, docs, { year, required = true, alsoBacked = 0 } = {}) {
  const [, title, isFlag] = DOCUMENTED[claim];
  const fromDocs = claimProofs(docs, { year });
  // What account records back without a document (capital losses from the linked brokerage)
  const extra = Math.max(0, Number(alsoBacked) || 0);
  const checked = { ...fromDocs, backed: fromDocs.backed + extra, hasRequired: fromDocs.hasRequired || extra > 0 };
  const needed = PROOF_KINDS[claim].find(([, , req]) => req);
  const neededName = needed[1].toLowerCase();
  const money = (value) => `$${Math.round(Number(value) || 0).toLocaleString('en-CA')}`;
  if (isFlag) {
    const on = Boolean(entered);
    const counted = on && (!required || checked.hasRequired);
    return {
      docs: checked.docs,
      entered: on,
      counted,
      proven: checked.hasRequired,
      held: required && on && !checked.hasRequired ? [`Add the ${neededName}: the ${title.toLowerCase()} doesn’t count without it.`] : [],
    };
  }
  const typed = Math.max(0, Number(entered) || 0);
  const gate = GATES.has(needed[0]);
  const counted = !required ? typed : gate ? (checked.hasRequired ? typed : 0) : countedAmount(typed, checked.backed);
  const held = [
    required && typed > 0 && !checked.hasRequired && `Add the ${neededName}: nothing counts without it.`,
    required && !gate && checked.hasRequired && typed > checked.backed && `Documents back ${money(checked.backed)} of the ${money(typed)} entered.`,
  ].filter(Boolean);
  return { docs: checked.docs, entered: typed, counted, proven: checked.hasRequired, held };
}

/**
 * What a claim counts: what was entered, up to what checked documents back. Nothing counts
 * without the required document.
 */
export function countedAmount(entered, backed) {
  const typed = Math.max(0, Number(entered) || 0);
  return typed > 0 ? Math.min(typed, backed) : backed;
}

/**
 * The tuition a spouse can transfer from their saved return: $5,000 less the current-year tuition
 * they used, and no more than the current-year tuition left. Carried-forward tuition is used first
 * and can't be transferred. Null when their tuition isn't known.
 * @param {{ tuition?: number, tuitionCarryForward?: number }} credits their saved credits
 * @param {number} tuitionUsed what their return used (Schedule 11)
 */
export function tuitionTransferable(credits, tuitionUsed) {
  if (!credits) return null;
  const current = Math.max(0, Number(credits.tuition) || 0);
  const carried = Math.max(0, Number(credits.tuitionCarryForward) || 0);
  const usedNow = Math.max(0, (Number(tuitionUsed) || 0) - carried);
  return Math.max(0, Math.min(5000 - usedNow, current - usedNow));
}
