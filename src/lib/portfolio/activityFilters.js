/** Groups transaction types for the filters above an activity list. */
export const ACTIVITY_FILTER_LABELS = {
  ALL: 'All',
  BUY: 'Buys',
  SELL: 'Sells',
  DIVIDEND: 'Dividends',
  CONTRIBUTION: 'Contributions',
  WITHDRAWAL: 'Withdrawals',
  TRANSFER: 'Transfers',
  OTHER: 'Other',
};

export function classifyActivityFilter(tx) {
  const t = String(tx?.transactionType || '').trim().toUpperCase();
  if (t === 'BUY' || t === 'PURCHASE') return 'BUY';
  if (t === 'SELL') return 'SELL';
  if (t === 'DIVIDEND' || t === 'REI' || t === 'INTEREST' || t === 'DISTRIBUTION') {
    return 'DIVIDEND';
  }
  if (
    t === 'CONTRIBUTION' ||
    t === 'DEPOSIT' ||
    t === 'INTERNAL_CASH_TRANSFER_IN' ||
    t === 'RESP_GRANT' ||
    t === 'GRANT' ||
    t === 'CESG'
  ) {
    return 'CONTRIBUTION';
  }
  if (t === 'WITHDRAWAL' || t === 'INTERNAL_CASH_TRANSFER_OUT') {
    return 'WITHDRAWAL';
  }
  if (t.includes('TRANSFER') || t === 'FXT') {
    return 'TRANSFER';
  }
  return 'OTHER';
}

const CASH_TRANSACTION_TYPES = new Set([
  'DEPOSIT',
  'CONTRIBUTION',
  'WITHDRAWAL',
  'DIVIDEND',
  'INTEREST',
]);

/** Money moving in or out, as listed on the Cash page. */
export function isCashTransaction(tx) {
  const type = String(tx?.transactionType || '').toUpperCase();
  return CASH_TRANSACTION_TYPES.has(type) || type.includes('CASH') || type.includes('TRANSFER');
}
