import { convertCurrency, excludeOwnTransfers } from './calculator';

const DAY_MS = 24 * 60 * 60 * 1000;
const INFLOWS = new Set([
  'CONTRIBUTION', 'DEPOSIT', 'TRANSFER_IN', 'INTERNAL_CASH_TRANSFER_IN', 'CASH_TRANSFER_IN',
  'RESP_GRANT', 'GRANT', 'CESG',
]);
const OUTFLOWS = new Set([
  'WITHDRAWAL', 'TRANSFER_OUT', 'INTERNAL_CASH_TRANSFER_OUT', 'CASH_TRANSFER_OUT',
]);
// Differences below this are rounding, not missing records.
const CASH_TOLERANCE = 5;

const dayOf = (date) => String(date || '').slice(0, 10);
const typeOf = (tx) => String(tx.transactionType || '').trim().toUpperCase();
const addDays = (day, count) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + count * DAY_MS).toISOString().slice(0, 10);

/** Last value on or before a day in an ascending list, or the first one for earlier days. */
function valueOn(list, day) {
  if (!list?.length) return null;
  let low = 0;
  let high = list.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (list[middle].date <= day) low = middle;
    else high = middle - 1;
  }
  return list[low].close;
}

function quantityChange(tx) {
  const quantity = Number(tx.quantity || 0);
  const type = typeOf(tx);
  if (type === 'BUY' || type === 'REI') return Math.abs(quantity);
  if (type === 'SELL') return -Math.abs(quantity);
  if (['BRW', 'CORPORATE_ACTION', 'TRANSFER', 'SPLIT'].includes(type)) return quantity;
  return 0;
}

/**
 * Walks one account back from what it holds today by undoing its transactions.
 * Returns what it held at the end of each day with activity, oldest first.
 */
function rebuildAccount({ account, holdings, transactions, priceCad, toCad }) {
  const byDay = new Map();
  for (const tx of transactions) {
    const day = dayOf(tx.transactionDate);
    if (!day) continue;
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(tx);
  }
  const days = [...byDay.keys()].sort().reverse();
  const quantities = new Map();
  for (const h of holdings) {
    quantities.set(h.ticker, (quantities.get(h.ticker) || 0) + Number(h.quantity || 0));
  }
  let cash = toCad(Number(account.cashBalance || 0), account.currency);

  const states = [];
  const shortages = [];
  for (const day of days) {
    states.push({ day, quantities: new Map(quantities), cash });
    let hasInflow = false;
    for (const tx of byDay.get(day)) {
      if (tx.ticker) {
        quantities.set(tx.ticker, (quantities.get(tx.ticker) || 0) - quantityChange(tx));
      }
      if (INFLOWS.has(typeOf(tx))) hasInflow = true;
      cash -= toCad(Number(tx.totalAmount || 0), tx.currency);
    }
    // Money came in that was never held as cash: it arrived as holdings.
    if (cash < -CASH_TOLERANCE) {
      shortages.push({ day, amount: -cash, hasInflow });
      cash = 0;
    }
  }
  if (states.length === 0) return { states: [{ day: null, quantities, cash }], opening: 0 };

  const firstDay = states[states.length - 1].day;
  const worth = (ticker, quantity, day) => Math.abs(quantity) * (priceCad(ticker, day) || 0);
  const leftovers = [...quantities].filter(([ticker, q]) => worth(ticker, q, firstDay) > 1);

  // Holdings without a purchase arrived with in-kind transfers, or were there from the start.
  // Over several transfer days, each brings the share its amount suggests.
  const arrivals = shortages.filter((s) => s.hasInflow);
  const arrivalTotal = arrivals.reduce((sum, s) => sum + s.amount, 0);
  const arrived = leftovers.filter(([, q]) => q > 0);
  const arrivedWorth = arrived.reduce(
    (sum, [t, q]) => sum + worth(t, q, arrivals[0]?.day || firstDay),
    0
  );
  const cameWithTransfer = arrivalTotal > 0 && arrivalTotal >= arrivedWorth * 0.5;
  const shareStillToCome = (day) =>
    arrivals.filter((a) => a.day > day).reduce((sum, a) => sum + a.amount, 0) / arrivalTotal;

  // Holdings without a sale left with in-kind transfers: those that recent sales and deposits
  // do not cover. Cash that did leave is already accounted for.
  const departed = leftovers.filter(([, q]) => q < 0);
  const outflows = transactions
    .filter((tx) => OUTFLOWS.has(typeOf(tx)))
    .map((tx) => ({
      day: dayOf(tx.transactionDate),
      amount: Math.abs(toCad(Number(tx.totalAmount || 0), tx.currency)),
    }));
  const cashBefore = (day) =>
    transactions
      .filter((tx) => typeOf(tx) === 'SELL' || INFLOWS.has(typeOf(tx)))
      .filter((tx) => dayOf(tx.transactionDate) <= day && dayOf(tx.transactionDate) >= addDays(day, -7))
      .reduce((sum, tx) => sum + Math.abs(toCad(Number(tx.totalAmount || 0), tx.currency)), 0);
  const departures = outflows.filter((o) => cashBefore(o.day) < o.amount * 0.8);
  const departureTotal = departures.reduce((sum, d) => sum + d.amount, 0);
  const departedWorth =
    departureTotal > 0
      ? departed.reduce((sum, [t, q]) => sum + worth(t, q, departures[0].day), 0)
      : 0;
  const shareStillHere = (day) =>
    departureTotal > 0
      ? departures.filter((d) => d.day > day).reduce((sum, d) => sum + d.amount, 0) / departureTotal
      : 0;

  for (const state of states) {
    if (cameWithTransfer) {
      const share = shareStillToCome(state.day);
      for (const [ticker, q] of arrived) {
        state.quantities.set(ticker, (state.quantities.get(ticker) || 0) - q * share);
      }
    }
    const stillHere = shareStillHere(state.day);
    if (stillHere > 0) {
      for (const [ticker, q] of departed) {
        state.quantities.set(ticker, (state.quantities.get(ticker) || 0) - q * stillHere);
      }
      state.cash = Math.max(0, state.cash - departedWorth * stillHere);
    }
    for (const [ticker, q] of state.quantities) if (q < 0) state.quantities.set(ticker, 0);
  }
  const openingCash = Math.max(0, cash - departedWorth);
  const opening = cameWithTransfer
    ? openingCash
    : openingCash + arrived.reduce((sum, [t, q]) => sum + worth(t, q, firstDay), 0);
  return { states: states.reverse(), opening, firstDay };
}

/**
 * Past portfolio values worked out from the brokerages' own transactions and market prices.
 *
 * `prices` maps a ticker to { currency, history: [{ date, close }], splits: [{ date, ratio }] };
 * `fxHistory` is the USD to CAD rate by day. Closing prices are already adjusted for splits, so
 * older quantities are converted to today's shares.
 */
export function buildValueHistory({
  accounts = [],
  holdings = [],
  transactions = [],
  prices = {},
  fxHistory = [],
  fxRate,
  endDate,
  stepDays = 7,
}) {
  const toCadOn = (day) => (amount, currency) =>
    convertCurrency(amount, currency || 'CAD', 'CAD', valueOn(fxHistory, day) || fxRate) || 0;

  // Without market prices, the prices paid are the next best thing.
  const paid = new Map();
  for (const tx of transactions) {
    if (!tx.ticker || !(Math.abs(Number(tx.quantity)) > 0) || !Number(tx.totalAmount)) continue;
    if (!paid.has(tx.ticker)) paid.set(tx.ticker, []);
    const date = dayOf(tx.transactionDate);
    const close = toCadOn(date)(Math.abs(tx.totalAmount), tx.currency) / Math.abs(tx.quantity);
    paid.get(tx.ticker).push({ date, close });
  }
  for (const list of paid.values()) list.sort((a, b) => a.date.localeCompare(b.date));
  // Moving shares between the CAD and USD version of a fund (a journal) keeps their value, so a
  // version without market prices takes the price of the other one.
  const journals = transactions.filter((tx) => typeOf(tx) === 'BRW' && tx.ticker);
  const otherVersion = new Map();
  for (const tx of journals) {
    const other = journals.find(
      (o) =>
        o.accountId === tx.accountId &&
        o.ticker !== tx.ticker &&
        dayOf(o.transactionDate) === dayOf(tx.transactionDate) &&
        Number(o.quantity) === -Number(tx.quantity)
    );
    if (other) otherVersion.set(tx.ticker, other.ticker);
  }
  const priceCad = (ticker, day) => {
    const market = prices[ticker]?.history?.length
      ? prices[ticker]
      : prices[otherVersion.get(ticker)];
    if (market?.history?.length) {
      return toCadOn(day)(valueOn(market.history, day), market.currency);
    }
    return valueOn(paid.get(ticker), day) ?? null;
  };

  const adjusted = transactions.map((tx) => {
    const day = dayOf(tx.transactionDate);
    const ratio = (prices[tx.ticker]?.splits || [])
      .filter((s) => s.date > day)
      .reduce((product, s) => product * s.ratio, 1);
    return ratio === 1 ? tx : { ...tx, quantity: Number(tx.quantity || 0) * ratio };
  });

  // A move to another brokerage has no amount on the sending side; take it from the other side.
  const kept = new Set(excludeOwnTransfers(adjusted));
  const received = adjusted.filter((tx) => !kept.has(tx));
  const inTransit = [];
  const completed = adjusted.map((tx) => {
    if (typeOf(tx) !== 'TRANSFER' || Number(tx.totalAmount || 0) !== 0) return tx;
    const sentDay = dayOf(tx.transactionDate);
    const match = received.find((other) => {
      const day = dayOf(other.transactionDate);
      return other.accountId !== tx.accountId && day >= addDays(sentDay, -1) && day <= addDays(sentDay, 14);
    });
    if (!match) return tx;
    const amount = toCadOn(sentDay)(Math.abs(Number(match.totalAmount)), match.currency);
    inTransit.push({ from: sentDay, until: dayOf(match.transactionDate), amount });
    return { ...tx, totalAmount: -amount, currency: 'CAD' };
  });

  const rebuilt = accounts.map((account) => ({
    account,
    ...rebuildAccount({
      account,
      holdings: holdings.filter((h) => h.accountId === account.id),
      transactions: completed.filter((tx) => tx.accountId === account.id),
      priceCad,
      toCad: toCadOn(endDate),
    }),
  }));
  const firstDay = rebuilt.map((r) => r.firstDay).filter(Boolean).sort()[0];
  if (!firstDay) return [];

  const ownMoves = new Set(received);
  const flows = adjusted
    .filter((tx) => !ownMoves.has(tx) && Number(tx.totalAmount || 0) !== 0)
    .filter((tx) => INFLOWS.has(typeOf(tx)) || OUTFLOWS.has(typeOf(tx)))
    .map((tx) => {
      const day = dayOf(tx.transactionDate);
      const amount = toCadOn(day)(Math.abs(Number(tx.totalAmount)), tx.currency);
      return { day, amount: OUTFLOWS.has(typeOf(tx)) ? -amount : amount };
    });
  // What an account already held when its records begin was paid for earlier.
  for (const r of rebuilt) if (r.opening > 0) flows.push({ day: r.firstDay, amount: r.opening });

  const history = [];
  for (let day = firstDay; day <= endDate; day = addDays(day, stepDays)) {
    let value = 0;
    for (const { states } of rebuilt) {
      let state = null;
      for (const s of states) if (s.day === null || s.day <= day) state = s;
      if (!state) continue;
      value += state.cash;
      for (const [ticker, q] of state.quantities) if (q > 0) value += q * (priceCad(ticker, day) || 0);
    }
    for (const t of inTransit) if (day >= t.from && day < t.until) value += t.amount;
    history.push({
      date: day,
      valueCad: value,
      netDepositsCad: flows.filter((f) => f.day <= day).reduce((sum, f) => sum + f.amount, 0),
      fxRate: valueOn(fxHistory, day) || fxRate,
    });
  }
  return history;
}
