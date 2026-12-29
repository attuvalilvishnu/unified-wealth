import { convertCurrency, normalizeAssetClass } from './calculator';
// Cash has no quote symbol, so it is left out with it.
import { quoteSymbolOf } from './dayChange';
import { formatSymbol } from '@/utils/format';

/**
 * What moved the portfolio over a period, holding by holding: what each is worth at the end, less
 * what it was worth at the start and what was put into it in between; and the dividends paid.
 * The chart keeps only the total value each day, so this is worked out from daily closes.
 */

const BUYS = new Set(['BUY', 'PURCHASE', 'REI']);
const SELLS = new Set(['SELL']);
const INCOME = new Set(['DIVIDEND', 'DISTRIBUTION', 'INTEREST']);

const dayOf = (value) => String(value || '').slice(0, 10);
const typeOf = (tx) => String(tx?.transactionType || '').trim().toUpperCase();
const keyOf = (ticker) => formatSymbol(String(ticker || '').trim().toUpperCase());

/** The last close on or before the day, from closes `{ date, close }` oldest first; null without one. */
export function closeOn(history = [], day) {
  let close = null;
  for (const point of history) {
    if (dayOf(point.date) > day) break;
    if (Number(point.close) > 0) close = Number(point.close);
  }
  return close;
}

/** The holdings to look up, one per stock: `{ key, symbol }`, cash left out. */
export function symbolsToLoad(holdings = []) {
  const seen = new Map();
  for (const holding of holdings) {
    const symbol = quoteSymbolOf(holding);
    if (!symbol) continue;
    const key = keyOf(holding.ticker);
    if (!seen.has(key)) seen.set(key, { key, symbol });
  }
  return [...seen.values()];
}

/**
 * @param {object} options
 * @param {object[]} options.holdings today's holdings
 * @param {object[]} options.transactions every transaction on record
 * @param {Record<string, object[]>} options.histories daily closes by quote symbol
 * @param {string} options.start first day of the period (YYYY-MM-DD)
 * @param {string} options.end last day of the period
 * @param {string} options.currency the display currency
 * @param {number|null} options.usdToCad
 * @returns {{ rows: object[], dividends: number, total: number, unknown: string[] }}
 *   rows `{ key, name, gain, estimated }`, biggest move first.
 */
export function periodMoves({ holdings = [], transactions = [], histories = {}, start, end, currency, usdToCad }) {
  const toShown = (amount, from) => convertCurrency(amount, from, currency, usdToCad);
  const within = transactions.filter((tx) => {
    const day = dayOf(tx.transactionDate);
    return day > start && day <= end;
  });

  const byStock = new Map();
  for (const holding of holdings) {
    const symbol = quoteSymbolOf(holding);
    if (!symbol) continue;
    const key = keyOf(holding.ticker);
    const stock = byStock.get(key) || {
      key,
      ticker: holding.ticker,
      symbol,
      name: holding.securityName || '',
      assetClass: normalizeAssetClass(holding.assetType),
      currency: holding.currency || 'CAD',
      quantity: 0,
      price: Number(holding.currentPrice) || null,
    };
    stock.quantity += Number(holding.quantity) || 0;
    byStock.set(key, stock);
  }

  const rows = [];
  const unknown = [];
  for (const stock of byStock.values()) {
    const history = histories[stock.symbol] || [];
    const startPrice = closeOn(history, start);
    const endPrice = closeOn(history, end) || stock.price;
    if (!startPrice || !endPrice) {
      unknown.push(stock.key);
      continue;
    }
    let bought = 0;
    let boughtCost = 0;
    let traded = false;
    for (const tx of within) {
      if (keyOf(tx.ticker) !== stock.key) continue;
      const type = typeOf(tx);
      if (!BUYS.has(type) && !SELLS.has(type)) continue;
      traded = true;
      const quantity = Math.abs(Number(tx.quantity) || 0);
      const cost = Math.abs(Number(tx.totalAmount) || 0) || quantity * (Number(tx.price) || 0);
      const sign = BUYS.has(type) ? 1 : -1;
      bought += sign * quantity;
      boughtCost += sign * cost;
    }
    // More bought than is held now, with no sale to explain it: the shares moved out another way, and
    // only the cost of the shares still held counts.
    //
    // The case this is for: changing CAD to USD inside an account (often called Norbert's gambit). The
    // user buys DLR.TO (CAD), the brokerage moves the shares to DLR.U.TO (USD) as a JOURNAL, not a
    // SELL, and the USD from selling DLR.U.TO buys US stocks. No money leaves the account. Counted
    // as bought, the DLR.TO cost would look like a loss of the whole amount, while the US stocks'
    // gains are already measured from their own cost: the same money counted twice. The same goes
    // for any other journal or transfer of shares out of a holding (DLR.U.TO back to DLR.TO too).
    // Shares that arrive without a buy, like DLR.U.TO here, are taken as held from the start.
    let cost = boughtCost;
    if (bought > stock.quantity + 1e-9 && bought > 0) {
      cost = boughtCost * (Math.max(0, stock.quantity) / bought);
      bought = stock.quantity;
    }
    const startQuantity = Math.max(0, stock.quantity - bought);
    const gain = stock.quantity * endPrice - startQuantity * startPrice - cost;
    const shown = toShown(gain, stock.currency);
    if (shown === null) {
      unknown.push(stock.key);
      continue;
    }
    rows.push({ key: stock.key, ticker: stock.ticker, symbol: stock.symbol, name: stock.name, assetClass: stock.assetClass, gain: shown, estimated: traded });
  }
  rows.sort((a, b) => Math.abs(b.gain) - Math.abs(a.gain));

  let dividends = 0;
  for (const tx of within) {
    if (!INCOME.has(typeOf(tx))) continue;
    dividends += toShown(Math.abs(Number(tx.totalAmount) || 0), tx.currency || 'CAD') || 0;
  }
  const total = rows.reduce((sum, row) => sum + row.gain, 0) + dividends;
  return { rows, dividends, total, unknown };
}
