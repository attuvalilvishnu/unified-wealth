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

/**
 * The days a lump sum goes in when it is paid in each month with three paydays, for someone paid
 * every two weeks: the third payday of each such month after `from` and up to `until`. `payday`
 * is any one payday, before or after `from`.
 */
export function threePaydayDates(payday, from, until) {
  if (![payday, from, until].every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d || ''))) return [];
  const step = 14 * DAY_MS;
  const fromTime = Date.parse(`${from}T00:00:00Z`);
  const untilTime = Date.parse(`${until}T00:00:00Z`);
  let time = Date.parse(`${payday}T00:00:00Z`);
  while (time > fromTime - 31 * DAY_MS) time -= step;
  const byMonth = new Map();
  for (let i = 0; i < 2000 && time <= untilTime + 31 * DAY_MS; i += 1, time += step) {
    const day = iso(time);
    const month = day.slice(0, 7);
    byMonth.set(month, [...(byMonth.get(month) || []), day]);
  }
  return [...byMonth.values()]
    .filter((days) => days.length >= 3)
    .map((days) => days[2])
    .filter((day) => day > from && day <= until);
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
    target: row.target && typeof row.target === 'object' ? row.target : null,
    extraPayments: Array.isArray(row.extra_payments) ? row.extra_payments : [],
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
  { extraNow = 0, extraEach = 0, lumps = [] } = {},
) {
  const perYear = perYearOf(loan.paymentFrequency);
  // Lump sums on later days ({ date, amount }), each taken off before the first payment on or
  // after its day; any dated today or before comes off now
  const later = [...(lumps || [])]
    .filter((l) => Number(l.amount) > 0)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const rate = Number(loan.interestRate) > 0 ? Number(loan.interestRate) / 100 / perYear : 0;
  const payment = (Number(loan.payment) || 0) + (Number(extraEach) || 0);
  let balance = Math.max(0, loanToday(loan, today).balance - (Number(extraNow) || 0));
  while (later.length && String(later[0].date) <= today) balance -= Number(later.shift().amount);
  balance = Math.max(0, balance);
  if (!(payment > 0) || payment <= balance * rate) return [];
  // The first payment still to come
  let due = loan.nextPaymentDate || null;
  if (due) {
    for (let i = 0; i < 1000 && due <= today; i += 1) due = nextDue(due, loan.paymentFrequency);
  } else {
    due = nextDue(today, loan.paymentFrequency);
  }
  const rows = [];
  const regular = Number(loan.payment) || 0;
  for (let i = 0; i < 1000 && balance > 0.005; i += 1) {
    let lump = 0;
    while (later.length && String(later[0].date) <= due) {
      const amount = Math.min(balance, Number(later.shift().amount));
      lump += amount;
      balance = Math.max(0, balance - amount);
    }
    if (balance <= 0.005) {
      // A lump sum that clears what is left: its own last row
      if (lump > 0) {
        rows.push({
          date: due,
          payment: 0,
          interest: 0,
          principal: 0,
          balance: 0,
          lump: round2(lump),
          regular: 0,
          extra: round2(lump),
        });
      }
      break;
    }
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
      // The regular payment in it, and what is extra: a lump sum before it and any extra on it
      lump: round2(lump),
      regular: round2(Math.min(paid, regular)),
      extra: round2(lump + Math.max(0, paid - regular)),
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
  if (Number(extra.extraNow) > 0 || Number(extra.extraEach) > 0 || extra.lumps?.length) {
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

/** The day `k` payment periods before `day`: the same day of the month, or the month's last day. */
function dueBefore(day, frequency, k) {
  const d = new Date(`${day}T00:00:00Z`);
  if (frequency === 'monthly') {
    const date = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() - k);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(date, last));
  } else {
    d.setUTCDate(d.getUTCDate() - k * (frequency === 'semimonthly' ? 15 : frequency === 'biweekly' ? 14 : 7));
  }
  return d.toISOString().slice(0, 10);
}

/**
 * The payments made so far, newest first: the regular ones on their due days from the loan's
 * start, and the extra ones recorded, each with its interest, what it took off the loan and what
 * was left after it. Worked back from today's balance, so the latest row ends on what is owed
 * now; about, as the lender counts interest by the day. Without a start day only the recorded
 * extra payments are listed (`needsStart`).
 */
export function loanHistory(loan, today = new Date().toISOString().slice(0, 10)) {
  const extras = (loan.extraPayments || [])
    .filter((p) => Number(p.amount) > 0 && p.paidOn && String(p.paidOn) <= today)
    .map((p) => ({ date: String(p.paidOn), kind: 'extra', amount: Number(p.amount) }));
  const payment = Number(loan.payment) || 0;
  const start = loan.startDate || null;
  if (!start || !(payment > 0)) {
    return {
      needsStart: !start,
      rows: extras
        .sort((a, b) => b.date.localeCompare(a.date))
        .map((e) => ({ date: e.date, kind: 'extra', payment: round2(e.amount), interest: 0, principal: round2(e.amount), balance: null })),
    };
  }
  // The regular payments' due days after the start, up to today
  const dues = [];
  const frequency = loan.paymentFrequency;
  if (loan.nextPaymentDate) {
    for (let k = 1; k < 2000; k += 1) {
      const d = dueBefore(loan.nextPaymentDate, frequency, k);
      if (d <= start) break;
      if (d <= today) dues.push(d);
    }
    for (let d = loan.nextPaymentDate, i = 0; i < 1000 && d <= today; i += 1) {
      if (d > start) dues.push(d);
      d = nextDue(d, frequency);
    }
  } else {
    for (let d = nextDue(start, frequency), i = 0; i < 2000 && d <= today; i += 1) {
      dues.push(d);
      d = nextDue(d, frequency);
    }
  }
  const events = [...dues.map((date) => ({ date, kind: 'regular', amount: payment })), ...extras];
  // Newest first; on one day the extra is taken as paid after the regular payment
  events.sort((a, b) => b.date.localeCompare(a.date) || (a.kind === 'extra' ? -1 : 1));
  const rate = Number(loan.interestRate) > 0 ? Number(loan.interestRate) / 100 / perYearOf(frequency) : 0;
  let after = loanToday(loan, today).balance;
  const rows = [];
  for (const e of events) {
    const before = e.kind === 'extra' ? after + e.amount : (after + e.amount) / (1 + rate);
    const interest = e.kind === 'extra' ? 0 : before * rate;
    rows.push({
      date: e.date,
      kind: e.kind,
      payment: round2(e.amount),
      interest: round2(interest),
      principal: round2(e.amount - interest),
      balance: round2(after),
    });
    after = before;
  }
  return { needsStart: false, rows };
}

/**
 * What it takes to pay a loan off by a chosen day: the payments left until then, and either an
 * amount added to every payment (and what that comes to in a year) or one lump sum paid today,
 * with the interest each saves. `alreadyBy` when the regular payments get there anyway; null
 * when it cannot be worked out (no payment, or the day is before the next payment).
 */
export function loanTargetPlan(loan, today, targetDate) {
  const payment = Number(loan.payment) || 0;
  if (!(payment > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate || '')) return null;
  const base = loanSchedule(loan, today);
  if (base.length === 0) return null;
  // The payments from the next one up to the chosen day
  const n = base.filter((row) => row.date <= targetDate).length;
  if (n === 0) return null;
  if (n >= base.length) return { alreadyBy: base.at(-1).date, payments: base.length };
  const perYear = perYearOf(loan.paymentFrequency);
  const rate = Number(loan.interestRate) > 0 ? Number(loan.interestRate) / 100 / perYear : 0;
  const balance = loanToday(loan, today).balance;
  const annuity = (count) => (rate === 0 ? count : (1 - (1 + rate) ** -count) / rate);
  // A payment that clears the balance in n payments; rounded up to the cent so it gets there
  const needed = Math.ceil((balance / annuity(n)) * 100) / 100;
  const extraEach = Math.max(0, round2(needed - payment));
  // A lump sum today leaving only what the regular payments clear in n payments
  const lumpNow = Math.max(0, Math.ceil((balance - payment * annuity(n)) * 100) / 100);
  const interestOf = (rows) => rows.reduce((sum, row) => sum + row.interest, 0);
  const baseInterest = interestOf(base);
  // Or the same lump sum once a year: with the first payment of each calendar year, up to the
  // year of the chosen day. This year counts only while it has three months or more to go.
  const lumpDates = [];
  const thisYear = Number(today.slice(0, 4));
  const lateInYear = Number(today.slice(5, 7)) > 9;
  for (const row of base.slice(0, n)) {
    const year = Number(row.date.slice(0, 4));
    if (year === thisYear && lateInYear) continue;
    if (row.date >= base[n - 1].date) break;
    if (!lumpDates.some((d) => d.startsWith(`${year}-`))) lumpDates.push(row.date);
  }
  const lumpsOf = (amount) => lumpDates.map((date) => ({ date, amount }));
  const fits = (amount) => {
    const rows = loanSchedule(loan, today, { lumps: lumpsOf(amount) });
    return rows.length === 0 || rows.at(-1).date <= base[n - 1].date;
  };
  let low = 0;
  let high = lumpNow;
  for (let i = 0; i < 60 && high - low > 0.005; i += 1) {
    const mid = (low + high) / 2;
    if (fits(mid)) high = mid;
    else low = mid;
  }
  const yearlyLump = Math.ceil(high * 100) / 100;
  return {
    yearlyLump,
    lumpDates,
    interestSavedYearly: round2(
      baseInterest - interestOf(loanSchedule(loan, today, { lumps: lumpsOf(yearlyLump) })),
    ),
    payments: n,
    lastPayment: base[n - 1].date,
    extraEach,
    extraPerYear: round2(extraEach * perYear),
    lumpNow: round2(lumpNow),
    interestSavedEach: round2(baseInterest - interestOf(loanSchedule(loan, today, { extraEach }))),
    interestSavedLump: round2(
      baseInterest - interestOf(loanSchedule(loan, today, { extraNow: lumpNow })),
    ),
  };
}

/**
 * A payoff target to save: the day, how it is reached (an extra on each payment, or a lump sum
 * now), and what that plan pays extra and leaves owing at the end of each year, worked out today
 * so later progress can be set against it.
 */
export function buildTarget(loan, today, date, how, goal) {
  // `how`: { extraNow, extraEach }, or 'each' / 'lump' with the goal from loanTargetPlan
  const extra =
    typeof how === 'string'
      ? how === 'lump'
        ? { extraNow: goal.lumpNow, extraEach: 0 }
        : { extraNow: 0, extraEach: goal.extraEach }
      : {
          extraNow: Number(how?.extraNow) || 0,
          extraEach: Number(how?.extraEach) || 0,
          lumps: Array.isArray(how?.lumps) ? how.lumps : [],
        };
  extra.lumps = extra.lumps || [];
  const rows = loanSchedule(loan, today, extra);
  if (rows.length === 0) return null;
  // Lump sums planned after the loan is paid off are not needed
  extra.lumps = extra.lumps.filter((l) => String(l.date) <= rows.at(-1).date);
  const years = [];
  const thisYear = Number(today.slice(0, 4));
  for (const row of rows) {
    const year = Number(row.date.slice(0, 4));
    let entry = years.find((y) => y.year === year);
    if (!entry) {
      entry = { year, extra: 0, endBalance: row.balance };
      years.push(entry);
    }
    entry.extra = round2(entry.extra + extra.extraEach);
    entry.endBalance = row.balance;
  }
  // Lump sums count in the year they are paid, even one with no payment of its own
  for (const lump of extra.lumps) {
    const year = Number(String(lump.date).slice(0, 4));
    let entry = years.find((y) => y.year === year);
    if (!entry) {
      const before = rows.filter((r) => r.date <= lump.date).at(-1);
      // No payment that year: what is owed once its lump sums are paid
      const lumpsBy = extra.lumps
        .filter((l) => String(l.date) <= `${year}-12-31`)
        .reduce((sum, l) => sum + Number(l.amount), 0);
      entry = {
        year,
        extra: 0,
        endBalance: before
          ? before.balance
          : round2(Math.max(0, loanToday(loan, today).balance - extra.extraNow - lumpsBy)),
      };
      years.push(entry);
      years.sort((a, b) => a.year - b.year);
    }
    entry.extra = round2(entry.extra + Number(lump.amount));
  }
  // A lump sum is paid now: it counts in this year, even when the next payment is in the next one
  if (extra.extraNow > 0) {
    let entry = years.find((y) => y.year === thisYear);
    if (!entry) {
      entry = {
        year: thisYear,
        extra: 0,
        endBalance: round2(loanToday(loan, today).balance - extra.extraNow),
      };
      years.unshift(entry);
    }
    entry.extra = round2(entry.extra + extra.extraNow);
  }
  return {
    date,
    setOn: today,
    mode:
      extra.lumps.length > 0
        ? how?.mode === 'paycheque'
          ? 'paycheque'
          : 'yearly'
        : extra.extraEach > 0
          ? extra.extraNow > 0
            ? 'both'
            : 'each'
          : 'lump',
    lumps: extra.lumps.map((l) => ({ date: l.date, amount: round2(Number(l.amount)) })),
    payday: how?.payday || null,
    extraEach: extra.extraEach,
    lumpNow: extra.extraNow,
    startBalance: loanToday(loan, today).balance,
    firstPayment: rows[0].date,
    payment: Number(loan.payment) || 0,
    interestRate: Number(loan.interestRate) || 0,
    paymentFrequency: loan.paymentFrequency || 'monthly',
    years,
  };
}

/**
 * How a saved target is going: for each year, the extra the plan pays and the extra recorded as
 * paid; what the plan says would be owed today against what is owed; and so whether the loan is
 * ahead of the plan or behind it, and by how much.
 */
export function targetProgress(loan, today = new Date().toISOString().slice(0, 10)) {
  const target = loan.target;
  if (!target || !Array.isArray(target.years)) return null;
  const paidByYear = {};
  for (const p of loan.extraPayments || []) {
    if (String(p.paidOn || '') < target.setOn) continue;
    const year = Number(String(p.paidOn || '').slice(0, 4));
    if (year && Number(p.amount) > 0) paidByYear[year] = (paidByYear[year] || 0) + Number(p.amount);
  }
  const thisYear = Number(today.slice(0, 4));
  // The days the plan's lump sums are due, by year
  const plannedLumps = [
    ...(target.lumpNow > 0 ? [{ date: target.setOn, amount: target.lumpNow }] : []),
    ...(Array.isArray(target.lumps) ? target.lumps : []),
  ];
  // Each planned lump sum matched to an extra payment recorded within 45 days of its day
  const unused = (loan.extraPayments || [])
    .filter((p) => String(p.paidOn || '') >= target.setOn && Number(p.amount) > 0)
    .map((p) => ({ ...p }));
  const dueList = [...plannedLumps]
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .map((l) => {
      const near = unused
        .map((p, i) => ({ i, gap: Math.abs(Date.parse(p.paidOn) - Date.parse(l.date)) }))
        .filter((m) => m.gap <= 45 * DAY_MS)
        .sort((a, b) => a.gap - b.gap)[0];
      const match = near ? unused.splice(near.i, 1)[0] : null;
      return { date: String(l.date), amount: Number(l.amount), paidOn: match?.paidOn || null };
    });
  const years = target.years.map((y) => {
    const paid = round2(paidByYear[y.year] || 0);
    return {
      year: y.year,
      dates: dueList.filter((d) => d.date.startsWith(`${y.year}-`)).map((d) => d.date),
      due: dueList.filter((d) => d.date.startsWith(`${y.year}-`)),
      planned: y.extra,
      paid,
      endBalance: y.endBalance,
      pct: y.extra > 0 ? Math.min(100, (paid / y.extra) * 100) : paid > 0 ? 100 : null,
      current: y.year === thisYear,
      past: y.year < thisYear,
    };
  });
  // What the plan would have left owing today: from the day it was set, payment by payment
  const perYear = perYearOf(target.paymentFrequency);
  const rate = target.interestRate > 0 ? target.interestRate / 100 / perYear : 0;
  // A planned lump sum is expected from 30 days after its day, so it is not late on the day it is set
  const grace = iso(Date.parse(today) - 30 * DAY_MS);
  const lumps = [
    ...(target.lumpNow > 0 ? [{ date: target.setOn, amount: target.lumpNow }] : []),
    ...(Array.isArray(target.lumps) ? target.lumps : []),
  ]
    .filter((l) => String(l.date) <= grace)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  let planned = target.startBalance;
  let due = target.firstPayment;
  for (let i = 0; i < 1000 && due && due <= today; i += 1) {
    while (lumps.length && String(lumps[0].date) <= due) planned -= Number(lumps.shift().amount);
    planned = Math.max(0, planned * (1 + rate) - target.payment - (target.extraEach || 0));
    due = nextDue(due, target.paymentFrequency);
  }
  while (lumps.length) planned -= Number(lumps.shift().amount);
  planned = Math.max(0, planned);
  const owed = loanToday(loan, today).balance;
  const totalPlanned = round2(years.reduce((sum, y) => sum + y.planned, 0));
  const totalPaid = round2(
    (loan.extraPayments || [])
      .filter((p) => String(p.paidOn || '') >= target.setOn)
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0),
  );
  return {
    date: target.date,
    mode: target.mode,
    extraEach: target.extraEach,
    lumpNow: target.lumpNow,
    years,
    plannedOwed: round2(planned),
    owed,
    // Above 0: owing less than the plan, so ahead of it by that much
    ahead: round2(planned - owed),
    totalPlanned,
    totalPaid,
  };
}

/**
 * The extra a saved target still plans from today: its extra on each payment, and its lump sums
 * not yet recorded as paid (any whose day has passed counted as paid today).
 */
export function targetExtra(loan, today = new Date().toISOString().slice(0, 10)) {
  const progress = targetProgress(loan, today);
  if (!progress) return null;
  const lumps = progress.years
    .flatMap((y) => y.due || [])
    .filter((d) => !d.paidOn)
    .map((d) => ({ date: d.date < today ? today : d.date, amount: d.amount }));
  return { extraEach: Number(loan.target.extraEach) || 0, lumps };
}
