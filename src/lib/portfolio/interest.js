import { convertCurrency } from './calculator';
import { planRateFor } from './wealthsimplePlan';

/** Interest the account was paid, in the display currency. Null when it cannot be converted. */
export function summarizeInterest({
  transactions = [],
  displayCurrency = 'CAD',
  usdToCadRate = null,
  year = new Date().getUTCFullYear(),
}) {
  let total = 0;
  let thisYear = 0;
  let count = 0;
  for (const tx of transactions) {
    if (String(tx.transactionType || '').trim().toUpperCase() !== 'INTEREST') continue;
    const amount = convertCurrency(
      Number(tx.totalAmount || 0),
      tx.currency || 'CAD',
      displayCurrency,
      usdToCadRate
    );
    if (amount === null) return { total: null, thisYear: null, count: 0 };
    total += amount;
    if (String(tx.transactionDate || '').startsWith(String(year))) thisYear += amount;
    count += 1;
  }
  return { total, thisYear, count };
}

const DAY_MS = 86_400_000;
// A cent of rounding on a tiny payment can look like a different rate.
const MAX_ROUNDING_ERROR_PCT = 0.1;
const MAX_PLAUSIBLE_RATE_PCT = 10;

/**
 * The yearly rate behind each interest payment, oldest first: the amount paid against the
 * daily balances of the calendar month before it. Empty when the transactions do not add up
 * to the balance, since the daily balances would then be wrong.
 */
export function ratesFromPayments({ transactions = [], balance = 0, currency = 'CAD' }) {
  const rows = transactions
    .filter((tx) => tx.transactionDate)
    .map((tx) => ({
      time: Date.parse(String(tx.transactionDate).slice(0, 10)),
      amount: Number(tx.totalAmount || 0),
      currency: tx.currency || 'CAD',
      isInterest: String(tx.transactionType || '').trim().toUpperCase() === 'INTEREST',
    }))
    .sort((a, b) => a.time - b.time);
  const recorded = rows.reduce((sum, row) => sum + row.amount, 0);
  if (rows.some((row) => row.currency !== currency) || Math.abs(recorded - balance) > 0.011) {
    return [];
  }

  const payments = new Map();
  for (const row of rows.filter((r) => r.isInterest)) {
    const paidOn = new Date(row.time);
    const monthStart = Date.UTC(paidOn.getUTCFullYear(), paidOn.getUTCMonth() - 1, 1);
    const payment = payments.get(monthStart) || { amount: 0, time: row.time };
    payments.set(monthStart, { amount: payment.amount + row.amount, time: row.time });
  }

  const rates = [];
  for (const [monthStart, payment] of payments) {
    const start = new Date(monthStart);
    const monthEnd = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1);
    let held = 0;
    let next = 0;
    let dollarDays = 0;
    for (let day = monthStart; day < monthEnd; day += DAY_MS) {
      while (next < rows.length && rows[next].time <= day) held += rows[next++].amount;
      dollarDays += Math.max(0, held);
    }
    const perDollarDay = 36_500 / dollarDays;
    if (!(dollarDays > 0) || 0.005 * perDollarDay > MAX_ROUNDING_ERROR_PCT) continue;
    const exact = payment.amount * perDollarDay;
    if (exact <= 0 || exact > MAX_PLAUSIBLE_RATE_PCT) continue;
    rates.push({
      rate: Number((Math.round(exact * 20) / 20).toFixed(2)),
      month: start.toISOString().slice(0, 10),
      paidOn: new Date(payment.time).toISOString().slice(0, 10),
    });
  }
  return rates;
}

/**
 * The rate of one cash account: the published one for the user's plan, until a payment covers
 * a whole month after the plan was chosen. That way a plan change shows up by itself.
 */
export function accountInterestRate({ account, transactions, plan, plans }) {
  const chosen = planRateFor(account, plan, plans);
  const paid = ratesFromPayments({
    transactions,
    balance: Number(account.cashBalance || 0),
    currency: account.currency || 'CAD',
  });
  const latest = paid.at(-1) || null;
  if (chosen && (!latest || (chosen.setOn && chosen.setOn.slice(0, 10) > latest.month))) {
    return { rate: chosen.rate, plan: chosen.plan, paidOn: null, previous: null };
  }
  if (!latest) return { rate: null, plan: null, paidOn: null, previous: null };
  const before = chosen?.rate ?? paid.at(-2)?.rate ?? null;
  const changed = before !== null && Math.abs(before - latest.rate) > MAX_ROUNDING_ERROR_PCT;
  return {
    rate: latest.rate,
    plan: chosen?.plan ?? null,
    paidOn: latest.paidOn,
    previous: changed ? before : null,
  };
}

/** Simple interest on today's balance; a later deposit or rate change alters it. */
export function expectedInterest(balance, ratePct) {
  if (balance === null || ratePct === null) return null;
  const yearly = (balance * ratePct) / 100;
  return { yearly, monthly: yearly / 12 };
}
