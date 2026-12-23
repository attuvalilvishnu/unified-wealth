import { classifyAccountBucket } from '@/lib/portfolio/taxLocation';

/**
 * Capital gains and losses from brokerage trades, the way the CRA wants them worked out:
 *
 * - Shares of one security are pooled across all of a person's non-registered accounts, and
 *   the adjusted cost base (ACB) is the average cost of the pool. Registered accounts
 *   (RRSP, TFSA, FHSA, RESP) have no capital gains and are left out.
 * - Amounts in US dollars go into Canadian dollars at the Bank of Canada rate of the trade day.
 * - A loss is a superficial loss, and is denied, when the same security is bought within 30 days
 *   before or after the sale and still held 30 days after it. The denied part is added to the cost
 *   of the shares bought back; when they were bought in a registered account it is lost for good.
 *
 * What the brokerage data cannot tell (shares moved in from elsewhere, return of capital from a
 * T3 slip, older history than the link holds) is flagged on the sale, so the person can check it.
 */

const DAY = 86_400_000;
const BUY_TYPES = new Set(['BUY', 'REI', 'DRIP', 'REINVEST']);
const SELL_TYPES = new Set(['SELL']);
const MOVE_IN = new Set(['TRANSFER_IN', 'TRANSFER_SECURITY_IN', 'JOURNAL_IN']);
const MOVE_OUT = new Set(['TRANSFER_OUT', 'TRANSFER_SECURITY_OUT', 'JOURNAL_OUT']);
const SPLIT_TYPES = new Set(['SPLIT', 'STOCK_SPLIT', 'STOCK_DIVIDEND']);

const round2 = (n) => Math.round(n * 100) / 100;
const dayOf = (date) => String(date || '').slice(0, 10);
const timeOf = (date) => Date.parse(`${dayOf(date)}T00:00:00Z`);
const tickerOf = (t) => String(t?.ticker || '').trim().toUpperCase();

/** The day before, as YYYY-MM-DD. */
function previousDay(date) {
  return new Date(timeOf(date) - DAY).toISOString().slice(0, 10);
}

/**
 * The Bank of Canada rate for a day, or the last one before it (weekends and holidays have none).
 * Looks back at most 10 days.
 */
export function rateOn(rates, date) {
  let day = dayOf(date);
  for (let i = 0; i < 10; i += 1) {
    const rate = Number(rates?.[day]);
    if (rate > 0) return rate;
    day = previousDay(day);
  }
  return null;
}

function bucketFor(transaction, accountsById) {
  const account = accountsById.get(transaction.accountId);
  return classifyAccountBucket({
    accountType: account?.accountType,
    accountName: account?.accountName || transaction.accountName,
  });
}

/** The trade in Canadian dollars: what it cost or brought in, fees counted. */
function cadAmounts(t, rates, fallbackRate) {
  const quantity = Math.abs(Number(t.quantity) || 0);
  const price = Math.abs(Number(t.price) || 0);
  const fees = Math.abs(Number(t.fees) || 0);
  const total = Math.abs(Number(t.totalAmount) || 0);
  const gross = quantity * price;
  const type = String(t.transactionType || '').toUpperCase();
  // The brokerage's own total already has the fees in it; without one, add them up here.
  let amount;
  if (BUY_TYPES.has(type)) amount = total > 0 && gross > 0 ? Math.max(total, gross) : gross + fees;
  else amount = total > 0 && gross > 0 ? Math.min(total, gross) : Math.max(gross - fees, 0);

  const currency = String(t.currency || 'CAD').toUpperCase();
  if (currency === 'CAD') return { quantity, amount, fxEstimated: false, fxRate: 1 };
  const rate = currency === 'USD' ? rateOn(rates, t.transactionDate) : null;
  const used = rate || Number(fallbackRate) || 1;
  return { quantity, amount: amount * used, fxEstimated: !rate, fxRate: used };
}

/**
 * @param {object} p
 * @param {object[]} p.transactions every transaction, any account, any year
 * @param {object[]} [p.accounts] to tell registered accounts apart
 * @param {number} p.year the tax year
 * @param {Record<string, number>} [p.usdCad] Bank of Canada USD/CAD by day
 * @param {number} [p.fallbackRate] used, and flagged, when a day has no rate
 */
export function realizedGains({ transactions = [], accounts = [], year, usdCad = {}, fallbackRate = null }) {
  const accountsById = new Map(accounts.map((a) => [a.id, a]));
  const yearEnd = `${year}-12-31`;
  // Buys up to 30 days into the next year still decide whether a December loss is denied.
  const lookAhead = new Date(timeOf(yearEnd) + 30 * DAY).toISOString().slice(0, 10);

  const trades = transactions
    .filter((t) => tickerOf(t) && dayOf(t.transactionDate) && dayOf(t.transactionDate) <= lookAhead)
    .map((t, index) => ({
      t,
      index,
      type: String(t.transactionType || '').toUpperCase(),
      ticker: tickerOf(t),
      day: dayOf(t.transactionDate),
      bucket: bucketFor(t, accountsById),
    }))
    .sort((a, b) => (a.day === b.day ? sameDayOrder(a, b) : a.day < b.day ? -1 : 1));

  const pools = new Map();
  const poolOf = (ticker) => {
    if (!pools.has(ticker)) pools.set(ticker, { shares: 0, cost: 0, unknownCost: false, pendingDenied: 0 });
    return pools.get(ticker);
  };

  const sales = [];
  let usedFallbackFx = false;

  for (const trade of trades) {
    const { t, type, ticker, day, bucket } = trade;
    if (bucket !== 'TAXABLE') continue;
    const pool = poolOf(ticker);

    if (BUY_TYPES.has(type)) {
      const { quantity, amount, fxEstimated } = cadAmounts(t, usdCad, fallbackRate);
      if (!quantity) continue;
      if (fxEstimated && day <= yearEnd) usedFallbackFx = true;
      pool.shares += quantity;
      pool.cost += amount + pool.pendingDenied;
      pool.pendingDenied = 0;
    } else if (SPLIT_TYPES.has(type)) {
      // New shares at no cost: the same ACB spread over more shares.
      pool.shares += Math.abs(Number(t.quantity) || 0);
    } else if (MOVE_IN.has(type)) {
      const quantity = Math.abs(Number(t.quantity) || 0);
      if (!quantity) continue;
      // What they cost where they came from is not in the data.
      pool.shares += quantity;
      pool.unknownCost = true;
    } else if (MOVE_OUT.has(type)) {
      const quantity = Math.min(Math.abs(Number(t.quantity) || 0), pool.shares);
      if (!quantity || !pool.shares) continue;
      pool.cost -= (pool.cost * quantity) / pool.shares;
      pool.shares -= quantity;
    } else if (SELL_TYPES.has(type)) {
      if (day > yearEnd) break;
      const { quantity, amount, fxEstimated, fxRate } = cadAmounts(t, usdCad, fallbackRate);
      if (!quantity) continue;
      if (fxEstimated) usedFallbackFx = true;
      const flags = [];
      if (pool.unknownCost) flags.push('unknown-cost');
      if (fxEstimated) flags.push('fx-estimate');

      const known = Math.min(quantity, pool.shares);
      if (known < quantity - 1e-9) flags.push('short');
      const acb = pool.shares > 0 ? (pool.cost * known) / pool.shares : 0;
      pool.cost -= acb;
      pool.shares -= known;
      if (pool.shares < 1e-9) {
        pool.shares = 0;
        pool.cost = 0;
        pool.unknownCost = false;
      }

      // Without a cost for the missing shares, their gain cannot be known: leave it out.
      const proceeds = quantity > 0 ? (amount * known) / quantity : 0;
      let gain = proceeds - acb;
      let deniedLoss = 0;
      if (gain < 0 && day.slice(0, 4) === String(year)) {
        const denied = superficialLoss({ trades, sale: trade, sold: quantity, loss: -gain });
        if (denied.amount > 0) {
          deniedLoss = denied.amount;
          gain += denied.amount;
          flags.push(denied.registered ? 'superficial-registered' : 'superficial');
          if (denied.toPool > 0) {
            if (pool.shares > 0) pool.cost += denied.toPool;
            else pool.pendingDenied += denied.toPool;
          }
        }
      }

      if (day.slice(0, 4) !== String(year)) continue;
      sales.push({
        id: t.id ?? `${ticker}-${day}-${trade.index}`,
        date: day,
        ticker,
        account: [t.brokerageName, t.accountName].filter(Boolean).join(' · '),
        quantity,
        proceeds: round2(proceeds),
        acb: round2(acb),
        gain: round2(gain),
        deniedLoss: round2(deniedLoss),
        currency: String(t.currency || 'CAD').toUpperCase(),
        fxRate,
        flags,
      });
    }
  }

  const gains = sales.filter((s) => s.gain > 0).reduce((sum, s) => sum + s.gain, 0);
  const losses = sales.filter((s) => s.gain < 0).reduce((sum, s) => sum - s.gain, 0);
  return {
    year,
    sales,
    capitalGains: round2(gains),
    capitalLosses: round2(losses),
    net: round2(gains - losses),
    proceeds: round2(sales.reduce((sum, s) => sum + s.proceeds, 0)),
    deniedLosses: round2(sales.reduce((sum, s) => sum + s.deniedLoss, 0)),
    needsReview: sales.some((s) => s.flags.some((f) => f !== 'superficial')),
    usedFallbackFx,
  };
}

// A buy and a sell on the same day: buys first, so a sale is never short of shares bought that morning.
function sameDayOrder(a, b) {
  const rank = (x) => (BUY_TYPES.has(x.type) || MOVE_IN.has(x.type) || SPLIT_TYPES.has(x.type) ? 0 : 1);
  return rank(a) - rank(b) || a.index - b.index;
}

/**
 * The superficial-loss rule (Income Tax Act s. 54): denied = loss × min(S, P, B) / S, where
 * S = shares sold, P = shares bought from 30 days before to 30 days after, and B = shares
 * still held at the end of that window. Buys in the person's registered accounts count too.
 */
function superficialLoss({ trades, sale, sold, loss }) {
  const start = new Date(timeOf(sale.day) - 30 * DAY).toISOString().slice(0, 10);
  const end = new Date(timeOf(sale.day) + 30 * DAY).toISOString().slice(0, 10);
  let boughtTaxable = 0;
  let boughtRegistered = 0;
  let held = 0;
  for (const other of trades) {
    if (other.ticker !== sale.ticker || other.day > end) continue;
    const qty = Math.abs(Number(other.t.quantity) || 0);
    if (BUY_TYPES.has(other.type) || MOVE_IN.has(other.type) || SPLIT_TYPES.has(other.type)) {
      held += qty;
      if (BUY_TYPES.has(other.type) && other.day >= start) {
        if (other.bucket === 'TAXABLE') boughtTaxable += qty;
        else boughtRegistered += qty;
      }
    } else if (SELL_TYPES.has(other.type) || MOVE_OUT.has(other.type)) {
      held -= qty;
    }
  }
  const bought = boughtTaxable + boughtRegistered;
  const share = Math.min(sold, bought, Math.max(held, 0)) / sold;
  if (!(share > 0)) return { amount: 0, toPool: 0, registered: false };
  const amount = round2(loss * share);
  return {
    amount,
    // The part bought back in a registered account is not added to any cost.
    toPool: round2((amount * boughtTaxable) / bought),
    registered: boughtRegistered > 0,
  };
}

/** Dates of US-dollar trades in non-registered accounts up to the year's end, to fetch rates for. */
export function usdTradeRange({ transactions = [], accounts = [], year }) {
  const accountsById = new Map(accounts.map((a) => [a.id, a]));
  const yearEnd = `${year}-12-31`;
  let first = null;
  for (const t of transactions) {
    const day = dayOf(t.transactionDate);
    if (!day || day > yearEnd || !tickerOf(t)) continue;
    if (String(t.currency || '').toUpperCase() !== 'USD') continue;
    if (bucketFor(t, accountsById) !== 'TAXABLE') continue;
    if (!first || day < first) first = day;
  }
  if (!first) return null;
  // A few days back, for a trade on a Monday or a holiday.
  return { start: new Date(timeOf(first) - 10 * DAY).toISOString().slice(0, 10), end: yearEnd };
}
