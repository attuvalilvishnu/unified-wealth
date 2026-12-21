import { formatCurrency, formatQuantity, formatSymbol } from '@/utils/format';

const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT_DAYS = 7;
// An order is dated in UTC, and may settle under the date beside it.
const SAME_TRADE_DAYS = 3;

const daysAgo = (days) => new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 10);

/** How far back the saved trades are needed for `findNewTrades`. */
export const compareTradesSince = () => daysAgo(RECENT_DAYS + SAME_TRADE_DAYS);

const isOrder = (row) => String(row.external_transaction_id || '').startsWith('order:');
const dayOf = (row) => String(row.transaction_date || '').slice(0, 10);
const quantityOf = (row) => Math.abs(Number(row.quantity || 0));

/**
 * The buys and sells in `rows` to tell about. The brokerage reports a trade first as an order and
 * again once it settles, sometimes in parts, so one that `stored` has in the other form is not new.
 */
export function findNewTrades(rows, stored) {
  const since = daysAgo(RECENT_DAYS);
  const hashes = new Set(stored.map((row) => row.dedup_hash));
  const isKnown = (row) =>
    hashes.has(row.dedup_hash) ||
    stored.some((other) => {
      if (
        other.transaction_type !== row.transaction_type ||
        formatSymbol(other.ticker) !== formatSymbol(row.ticker) ||
        (isOrder(row) && isOrder(other))
      ) {
        return false;
      }
      if (dayOf(other) === dayOf(row)) return true;
      const days = Math.abs(new Date(dayOf(other)) - new Date(dayOf(row))) / DAY_MS;
      return (
        isOrder(other) !== isOrder(row) &&
        days <= SAME_TRADE_DAYS &&
        Math.abs(quantityOf(other) - quantityOf(row)) < 0.0001
      );
    });
  return rows.filter(
    (row) =>
      ['BUY', 'SELL'].includes(row.transaction_type) &&
      row.ticker &&
      quantityOf(row) > 0 &&
      dayOf(row) >= since &&
      !isKnown(row)
  );
}

const listOf = (symbols) =>
  symbols.length > 4 ? `${symbols.slice(0, 4).join(', ')} and more` : symbols.join(', ');

/** The one notification for all new trades of a sync. `accountOf` names the account of a trade. */
export function tradeMessage(trades, accountOf) {
  const groups = new Map();
  for (const trade of trades) {
    const symbol = formatSymbol(trade.ticker);
    const key = `${trade.transaction_type} ${symbol} ${trade.currency}`;
    const group = groups.get(key) || { ...trade, symbol, units: 0, amount: 0, accounts: new Set() };
    group.units += quantityOf(trade);
    group.amount += Math.abs(Number(trade.total_amount || 0));
    group.accounts.add(accountOf(trade));
    groups.set(key, group);
  }

  const all = [...groups.values()];
  if (all.length === 1) {
    const [{ transaction_type: type, symbol, ticker, units, amount, currency, accounts }] = all;
    const where = accounts.size === 1 ? [...accounts][0] : `${accounts.size} accounts`;
    const price = amount > 0 ? `At ${formatCurrency(amount / units, currency)} in ${where}` : `In ${where}`;
    return {
      title: `${type === 'BUY' ? 'Bought' : 'Sold'} ${formatQuantity(units)} ${symbol}`,
      body: price,
      url: `/positions/${encodeURIComponent(ticker)}`,
    };
  }

  const symbolsOf = (type) => [
    ...new Set(all.filter((group) => group.transaction_type === type).map((group) => group.symbol)),
  ];
  const bought = symbolsOf('BUY');
  const sold = symbolsOf('SELL');
  if (bought.length === 0 || sold.length === 0) {
    const symbols = bought.length > 0 ? bought : sold;
    const verb = bought.length > 0 ? 'bought' : 'sold';
    return {
      title: `${symbols.length} ${symbols.length === 1 ? 'stock' : 'stocks'} ${verb}`,
      body: listOf(symbols),
      url: '/transactions',
    };
  }
  return {
    title: 'Stocks bought and sold',
    body: `Bought ${listOf(bought)}. Sold ${listOf(sold)}.`,
    url: '/transactions',
  };
}
