const PAGE_SIZE = 1000;

/**
 * What an import is compared with. Supabase returns at most 1,000 rows at a time. Fails instead of
 * returning a part: a missing row would be imported a second time.
 */
export async function loadImportContext(supabase, userId, accountId = null) {
  const loadTransactions = async () => {
    const rows = [];
    for (;;) {
      const { data, error } = await supabase
        .from('transactions')
        .select(
          'dedup_hash, account_id, source, transaction_date, transaction_type, ticker, quantity, total_amount'
        )
        .eq('user_id', userId)
        .order('id', { ascending: true })
        .range(rows.length, rows.length + PAGE_SIZE - 1);
      if (error) throw new Error(error.message);
      rows.push(...(data || []));
      if (!data || data.length < PAGE_SIZE) return rows;
    }
  };

  const [transactions, accountResult, holdingResult] = await Promise.all([
    loadTransactions(),
    supabase
      .from('investment_accounts')
      .select('id, account_name, brokerage_name, currency, sync_source')
      .eq('user_id', userId),
    supabase.from('holdings').select('ticker, currency, account_id').eq('user_id', userId),
  ]);
  if (accountResult.error || holdingResult.error) {
    throw new Error((accountResult.error || holdingResult.error).message);
  }

  const accounts = accountResult.data || [];
  const account = accountId ? accounts.find(({ id }) => id === accountId) || null : null;
  return {
    accounts,
    holdings: holdingResult.data || [],
    account,
    existingTxHashes: new Set(transactions.map((tx) => tx.dedup_hash)),
    accountTransactions: account ? transactions.filter((tx) => tx.account_id === account.id) : [],
  };
}

const KINDS = {
  CONTRIBUTION: 'IN',
  DEPOSIT: 'IN',
  TRANSFER_IN: 'IN',
  INTERNAL_CASH_TRANSFER_IN: 'IN',
  WITHDRAWAL: 'OUT',
  TRANSFER_OUT: 'OUT',
  INTERNAL_CASH_TRANSFER_OUT: 'OUT',
  REI: 'BUY',
  GRANT: 'RESP_GRANT',
};
const kindOf = (type) => KINDS[type] || type;
const DAY = 86_400_000;
const MAX_DAYS_APART = 4;
const symbolOf = (ticker) => String(ticker || '').replace(/\.(TO|V|NE|CN|UN\.TO)$/i, '').toUpperCase();

/**
 * Finds the transaction an account already has for an imported row. Both can differ a little: the
 * trade or the settlement date, and CAD or USD. Every transaction is used once, so two equal
 * purchases need two matches.
 */
export function createTransactionMatcher(transactions = []) {
  const left = transactions.map((tx) => ({
    kind: kindOf(String(tx.transaction_type || '').toUpperCase()),
    symbol: symbolOf(tx.ticker),
    time: Date.parse(String(tx.transaction_date || '').slice(0, 10)),
    quantity: Math.abs(Number(tx.quantity || 0)),
    amount: Math.abs(Number(tx.total_amount || 0)),
    used: false,
  }));

  return (row) => {
    const kind = kindOf(row.transactionType);
    const symbol = symbolOf(row.ticker);
    const time = Date.parse(row.transactionDate);
    const quantity = Math.abs(row.quantity || 0);
    const amount = Math.abs(row.totalAmount || 0);
    let best = null;
    for (const tx of left) {
      const apart = Math.abs(tx.time - time) / DAY;
      if (tx.used || tx.kind !== kind || !(apart <= MAX_DAYS_APART)) continue;
      if (symbol && tx.symbol && symbol !== tx.symbol) continue;
      const sameAmount = Math.abs(tx.amount - amount) <= 0.011;
      const sameShares = quantity > 0 && Math.abs(tx.quantity - quantity) < 0.0002;
      const samePayout = kind === 'DIVIDEND' && symbol !== '' && symbol === tx.symbol;
      if (!sameAmount && !sameShares && !samePayout) continue;
      const score = apart + (sameAmount ? 0 : 10);
      if (!best || score < best.score) best = { tx, score };
    }
    if (!best) return false;
    best.tx.used = true;
    return true;
  };
}
