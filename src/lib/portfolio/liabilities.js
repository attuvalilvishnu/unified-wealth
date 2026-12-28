// What the user owes: a car loan to start with. The balance saved is the one on the day it was
// typed in or read (asOf); between updates it is worked out from the loan's rate and payment, so
// it keeps up on its own until the next statement or screenshot puts the exact figure back.

export const PAYMENT_FREQUENCIES = [
  { value: 'monthly', label: 'Monthly', perYear: 12 },
  { value: 'semimonthly', label: 'Twice a month', perYear: 24 },
  { value: 'biweekly', label: 'Every two weeks', perYear: 26 },
  { value: 'weekly', label: 'Weekly', perYear: 52 },
];

const DAY_MS = 24 * 60 * 60 * 1000;
const perYearOf = (frequency) =>
  (PAYMENT_FREQUENCIES.find((f) => f.value === frequency) || PAYMENT_FREQUENCIES[0]).perYear;
const round2 = (n) => Math.round(n * 100) / 100;
const iso = (time) => new Date(time).toISOString().slice(0, 10);

/**
 * The day a loan's term ends, from the day it started and its term in months: on its payment day
 * when known (the day of the month payments fall on, from `paymentDate`), else on the start's day
 * of the month; the month's last day when it has fewer days. Null without a start and a term.
 */
export function termEndOf(startDate, termMonths, paymentDate = null) {
  const months = Number(termMonths);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate || '') || !(months > 0)) return null;
  const [y, m] = startDate.split('-').map(Number);
  let d = Number(startDate.slice(8, 10));
  const total = m - 1 + Math.round(months);
  const year = y + Math.floor(total / 12);
  const month = (total % 12) + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (/^\d{4}-\d{2}-\d{2}$/.test(paymentDate || '')) d = Number(paymentDate.slice(8, 10));
  return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(d, lastDay)).padStart(2, '0')}`;
}

/** A saved row as the app uses it. */
export function mapLiabilityRow(row) {
  const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
  return {
    id: row.id,
    kind: row.kind || 'car_loan',
    name: row.name,
    lender: row.lender || null,
    balance: Number(row.balance || 0),
    originalAmount: num(row.original_amount),
    interestRate: num(row.interest_rate),
    payment: num(row.payment),
    paymentFrequency: row.payment_frequency || 'monthly',
    startDate: row.start_date || null,
    // Typed in or read, else worked out from the start and the term
    endDate: row.end_date || termEndOf(row.start_date, row.term_months, row.next_payment_date),
    endEstimated: !row.end_date && Boolean(termEndOf(row.start_date, row.term_months)),
    nextPaymentDate: row.next_payment_date || null,
    termMonths: num(row.term_months),
    asOf: row.as_of || null,
    source: row.source || 'manual',
    currency: row.currency || 'CAD',
  };
}

/** The day a payment period after `day` (a month, half a month, two weeks or a week). */
function nextDue(day, frequency) {
  const d = new Date(`${day}T00:00:00Z`);
  if (frequency === 'monthly') d.setUTCMonth(d.getUTCMonth() + 1);
  else if (frequency === 'semimonthly') d.setUTCDate(d.getUTCDate() + 15);
  else d.setUTCDate(d.getUTCDate() + (frequency === 'biweekly' ? 14 : 7));
  return d.toISOString().slice(0, 10);
}

/**
 * The payments made after a loan's figures were read, up to today: on their due days, from the
 * next payment's day when it is known (a payment on the day the figures are for is in them).
 */
function paymentsSince(loan, today, perYear) {
  if (loan.nextPaymentDate) {
    let count = 0;
    let due = loan.nextPaymentDate;
    for (let i = 0; i < 1000 && due <= today; i += 1) {
      if (!loan.asOf || due > loan.asOf) count += 1;
      due = nextDue(due, loan.paymentFrequency);
    }
    return count;
  }
  return periodsBetween(loan.asOf, today, perYear);
}

/** The number of whole payment periods from one day to another (none before it). */
function periodsBetween(from, to, perYear) {
  if (!from || !to || to <= from) return 0;
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS;
  return Math.floor((days * perYear) / 365.25);
}

/**
 * A loan today: its balance after the payments since it was last updated (each adds a period's
 * interest and takes off a payment), how many payments are left and when it is paid off, and how
 * much of it is paid. `estimated` when payments since the update were worked out, not read.
 */
export function loanToday(loan, today = new Date().toISOString().slice(0, 10)) {
  const perYear = perYearOf(loan.paymentFrequency);
  const rate = Number(loan.interestRate) > 0 ? Number(loan.interestRate) / 100 / perYear : 0;
  const payment = Number(loan.payment) || 0;
  const paid = payment > 0 ? paymentsSince(loan, today, perYear) : 0;
  let balance = Number(loan.balance) || 0;
  for (let i = 0; i < paid && balance > 0; i += 1) {
    balance = Math.max(0, balance * (1 + rate) - payment);
  }
  // Payments left at this rate and payment: none when the payment does not cover the interest
  let left = null;
  if (balance <= 0) left = 0;
  else if (payment > 0 && (rate === 0 || payment > balance * rate)) {
    left =
      rate === 0
        ? Math.ceil(balance / payment)
        : Math.ceil(-Math.log(1 - (rate * balance) / payment) / Math.log(1 + rate));
  }
  // The last payment: `left` due days on from the next one still to come
  let paidOffOn = loan.endDate || null;
  if (left !== null && left > 0 && loan.nextPaymentDate) {
    let due = loan.nextPaymentDate;
    for (let i = 0; i < 1000 && due <= today; i += 1) due = nextDue(due, loan.paymentFrequency);
    for (let i = 1; i < left; i += 1) due = nextDue(due, loan.paymentFrequency);
    paidOffOn = due;
  } else if (left !== null && left > 0) {
    const from = Date.parse(loan.asOf || today);
    paidOffOn = iso(from + ((paid + left) * 365.25 * DAY_MS) / perYear);
  } else if (left === 0) {
    paidOffOn = null;
  }
  // The amount borrowed: as given, else worked out from the term, rate and payment (approximate)
  let original = Number(loan.originalAmount) || null;
  let originalEstimated = false;
  if (!original && Number(loan.termMonths) > 0 && payment > 0) {
    const n = Math.round((Number(loan.termMonths) * perYear) / 12);
    original = rate === 0 ? payment * n : (payment * (1 - (1 + rate) ** -n)) / rate;
    originalEstimated = true;
  }
  return {
    balance: round2(balance),
    estimated: paid > 0,
    paymentsSinceUpdate: paid,
    paymentsLeft: left,
    paidOffOn,
    interestLeft:
      left === null || payment <= 0 ? null : round2(Math.max(0, left * payment - balance)),
    paidPct:
      original && original > 0 ? Math.min(100, Math.max(0, (1 - balance / original) * 100)) : null,
    original: original ? round2(original) : null,
    originalEstimated,
    yearlyPayments: round2(payment * perYear),
  };
}

/** What all the loans come to today. */
export function totalOwed(loans = [], today) {
  return round2(loans.reduce((sum, loan) => sum + loanToday(loan, today).balance, 0));
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function dateIn(text) {
  const named = text.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+((?:19|20)\d{2})\b/);
  if (named) {
    const month = MONTHS.indexOf(named[1].slice(0, 3).toLowerCase()) + 1;
    if (month) return `${named[3]}-${String(month).padStart(2, '0')}-${named[2].padStart(2, '0')}`;
  }
  const isoDate = text.match(/\b((?:19|20)\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (isoDate) {
    return `${isoDate[1]}-${isoDate[2].padStart(2, '0')}-${isoDate[3].padStart(2, '0')}`;
  }
  return null;
}

/**
 * A car loan's figures from a lender's statement or app screenshot (its text): the balance owing,
 * the interest rate, the payment and how often, the original amount, the day it ends and the day
 * the figures are for. Only what is there is given; the rest is left for the user to fill in.
 */
export function parseLoanText(rawText) {
  const text = String(rawText || '');
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const money = (line) => {
    const m =
      line.match(/\$\s*([\d,]+(?:\.\d{2})?)/) ||
      line.match(/\b(\d{1,3}(?:,\d{3})+\.\d{2}|\d+\.\d{2})\b/);
    return m ? Number(m[1].replace(/,/g, '')) : null;
  };
  // The amount on the line naming it, else on the next line (an app shows the label above it)
  const amountFor = (re) => {
    const at = lines.findIndex((l) => re.test(l));
    if (at < 0) return null;
    return money(lines[at].replace(re, ' ')) ?? (lines[at + 1] ? money(lines[at + 1]) : null);
  };
  const lineFor = (re) => {
    const at = lines.findIndex((l) => re.test(l));
    return at < 0 ? '' : `${lines[at]} ${lines[at + 1] || ''}`;
  };

  const balance = amountFor(
    /\b(?:principal\s+balance|current\s+balance|balance\s+owing|amount\s+owing|loan\s+balance|outstanding\s+balance|remaining\s+balance|balance)\b/i,
  );
  const rateLine = lineFor(/\b(?:interest\s+rate|annual\s+(?:percentage\s+)?rate|apr|rate)\b/i);
  const rateMatch = rateLine.match(/(\d{1,2}(?:\.\d{1,3})?)\s*%/);
  const payment =
    amountFor(/\b(?:next\s+payment|regular\s+payment|payment\s+amount|scheduled\s+payment)\b/i) ??
    amountFor(/\b(?:loan\s+payment|payment)\b(?!\s+(?:date|frequency|details))/i);
  const nextPaymentDate = dateIn(
    lineFor(/\b(?:payment\s+date|next\s+payment\s+date|due\s+date)\b/i),
  );
  const termLine = lineFor(/\b(?:current\s+term|loan\s+term|term)\b(?!\s*type)/i);
  const termYears = termLine.match(/(\d{1,2})\s*(?:yrs?|years?)/i);
  const termMos = termLine.match(/(\d{1,3})\s*(?:mos?|months?)/i);
  const termMonths =
    termYears || termMos ? Number(termYears?.[1] || 0) * 12 + Number(termMos?.[1] || 0) : null;
  const frequencyText = lineFor(/\b(?:bi-?weekly|semi-?monthly|weekly|monthly|frequency)\b/i);
  const paymentFrequency = /bi-?weekly|every\s+(?:two|2)\s+weeks/i.test(frequencyText)
    ? 'biweekly'
    : /semi-?monthly|twice\s+a\s+month/i.test(frequencyText)
      ? 'semimonthly'
      : /\bweekly\b/i.test(frequencyText)
        ? 'weekly'
        : /\bmonthly\b/i.test(frequencyText)
          ? 'monthly'
          : null;
  const originalAmount = amountFor(
    /\b(?:original\s+(?:loan\s+)?amount|amount\s+financed|loan\s+amount|original\s+balance)\b/i,
  );
  const endDate = dateIn(lineFor(/\b(?:maturity\s+date|end\s+date|final\s+payment|matures?)\b/i));
  const asOf = dateIn(lineFor(/\b(?:as\s+of|statement\s+date|balance\s+as\s+at|as\s+at)\b/i));
  const lender = /\bscotia/i.test(text)
    ? 'Scotiabank'
    : (text.match(
        /\b(RBC|TD|BMO|CIBC|National Bank|Desjardins|Tangerine|Toyota Financial|Honda Financial|Ford Credit)\b/i,
      ) || [])[1] || null;

  // The loan's product name, never its number
  const product =
    (text.match(/\b(Scotia\s+Plan\s+Loan|[A-Z][A-Za-z]+\s+(?:Auto|Car|Vehicle)\s+Loan)\b/) ||
      [])[1] || null;
  return {
    name: product,
    lender,
    balance,
    nextPaymentDate,
    termMonths,
    interestRate: rateMatch ? Number(rateMatch[1]) : null,
    payment,
    paymentFrequency,
    originalAmount,
    endDate,
    asOf,
  };
}

/**
 * A loan's payments from today until it is paid off, each split into interest (the period's
 * interest on what is owed) and what pays the loan down, with what is left after it:
 * [{ date, payment, interest, principal, balance }]. `extraNow` is a lump sum paid today and
 * `extraEach` an amount added to every payment, for "what if" sums. Stops at 1,000 payments.
 */
export function loanSchedule(
  loan,
  today = new Date().toISOString().slice(0, 10),
  { extraNow = 0, extraEach = 0 } = {},
) {
  const perYear = perYearOf(loan.paymentFrequency);
  const rate = Number(loan.interestRate) > 0 ? Number(loan.interestRate) / 100 / perYear : 0;
  const payment = (Number(loan.payment) || 0) + (Number(extraEach) || 0);
  let balance = Math.max(0, loanToday(loan, today).balance - (Number(extraNow) || 0));
  if (!(payment > 0) || payment <= balance * rate) return [];
  // The first payment still to come
  let due = loan.nextPaymentDate || null;
  if (due) {
    for (let i = 0; i < 1000 && due <= today; i += 1) due = nextDue(due, loan.paymentFrequency);
  } else {
    due = nextDue(today, loan.paymentFrequency);
  }
  const rows = [];
  for (let i = 0; i < 1000 && balance > 0.005; i += 1) {
    const interest = balance * rate;
    const paid = Math.min(payment, balance + interest);
    const principal = paid - interest;
    balance = Math.max(0, balance - principal);
    rows.push({
      date: due,
      payment: round2(paid),
      interest: round2(interest),
      principal: round2(principal),
      balance: round2(balance),
    });
    due = nextDue(due, loan.paymentFrequency);
  }
  return rows;
}

/**
 * Paying a loan off: when, how many payments, and the interest still to pay; how many months
 * before its term ends; and with a lump sum or an extra on each payment, how much sooner and how
 * much interest that saves.
 */
export function loanPayoff(loan, today, extra = {}) {
  const base = loanSchedule(loan, today);
  if (base.length === 0) return null;
  const sum = (rows) => round2(rows.reduce((s, r) => s + r.interest, 0));
  const monthsBefore = (date) => {
    if (!loan.endDate || !date) return null;
    const [ey, em] = loan.endDate.split('-').map(Number);
    const [y, m] = date.split('-').map(Number);
    return (ey - y) * 12 + (em - m);
  };
  const result = {
    paidOffOn: base.at(-1).date,
    payments: base.length,
    interest: sum(base),
    monthsBeforeTermEnd: monthsBefore(base.at(-1).date),
    next: base[0],
  };
  if (Number(extra.extraNow) > 0 || Number(extra.extraEach) > 0) {
    const faster = loanSchedule(loan, today, extra);
    if (faster.length > 0) {
      result.withExtra = {
        paidOffOn: faster.at(-1).date,
        payments: faster.length,
        interest: sum(faster),
        paymentsSooner: base.length - faster.length,
        interestSaved: round2(sum(base) - sum(faster)),
      };
    }
  }
  return result;
}

/**
 * About how much was paid on top of the regular payments so far (lump sums), from the loan's
 * schedule: what would be owed today with only the regular payments, less what is owed. Needs the
 * term, the payment, the next payment day and the day the term ends, so the payments made so far
 * can be counted. Lump sums paid long ago count with the interest they saved, so this is a little
 * over what was paid. Null when it cannot be worked out, 0 when nothing extra shows.
 */
export function extraPaidSoFar(loan, today = new Date().toISOString().slice(0, 10)) {
  const payment = Number(loan.payment) || 0;
  const term = Number(loan.termMonths) || 0;
  if (!(payment > 0) || !(term > 0) || !loan.nextPaymentDate || !loan.endDate) return null;
  const perYear = perYearOf(loan.paymentFrequency);
  const rate = Number(loan.interestRate) > 0 ? Number(loan.interestRate) / 100 / perYear : 0;
  const total = Math.round((term * perYear) / 12);
  // The regular payments still due, from the next one to the term's end
  let due = loan.nextPaymentDate;
  for (let i = 0; i < 1000 && due <= today; i += 1) due = nextDue(due, loan.paymentFrequency);
  let left = 0;
  for (let i = 0; i < 1000 && due <= loan.endDate; i += 1) {
    left += 1;
    due = nextDue(due, loan.paymentFrequency);
  }
  const made = total - left;
  if (made < 0 || made > total) return null;
  const original =
    Number(loan.originalAmount) ||
    (rate === 0 ? payment * total : (payment * (1 - (1 + rate) ** -total)) / rate);
  let scheduled = original;
  for (let i = 0; i < made; i += 1) scheduled = scheduled * (1 + rate) - payment;
  const extra = scheduled - loanToday(loan, today).balance;
  // The interest in the regular payments made: what they paid less what they took off the loan.
  // Lump sums cut the interest a little after them, so this can be a little high.
  const interestPaid = made * payment - (original - scheduled);
  return {
    amount: round2(Math.max(0, extra)),
    paymentsMade: made,
    interestPaid: round2(Math.max(0, interestPaid)),
  };
}
