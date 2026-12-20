import crypto from 'node:crypto';
import { maskAccountNumber } from '../portfolio/accountNumber';

export function mapInstrumentKindToAssetType(kind) {
  const k = (kind || '').toLowerCase();
  if (k === 'etf' || k === 'cef') return 'ETF';
  if (k === 'stock' || k === 'adr' || k === 'preferred_stock') return 'Equity';
  if (k === 'bond') return 'Bond';
  if (k === 'cash') return 'Cash';
  if (k === 'crypto') return 'Crypto';
  return 'Other';
}

export function normalizeCurrency(curr) {
  const code = (curr || '').toUpperCase();
  return code === 'USD' ? 'USD' : 'CAD';
}

export function mapBrokerageName(rawName) {
  const lower = (rawName || '').toLowerCase();
  if (lower.includes('questrade')) return 'Questrade';
  if (lower.includes('wealthsimple')) return 'Wealthsimple';
  return rawName || 'Connected Brokerage';
}

export function mapAuthorizationToConnection(auth, userId, nowIso) {
  const brokerageName = mapBrokerageName(auth?.brokerage?.name || auth?.name);
  const status = auth?.disabled ? 'needs_reauth' : 'connected';

  return {
    user_id: userId,
    brokerage_name: brokerageName,
    provider: 'snaptrade',
    external_connection_id: auth.id,
    external_authorization_id: auth.id,
    connection_status: status,
    last_error_message: auth?.disabled ? 'Brokerage authorization needs reconnection.' : null,
    last_synced_at: nowIso,
  };
}

export function mapSnapTradeAccount({
  account,
  balances,
  connectionIdMap,
  connectionBrokerageMap,
  userId,
  nowIso,
}) {
  const extConnId = account.connection_id || account.brokerage_authorization || null;
  const dbConnectionId = extConnId ? connectionIdMap.get(extConnId) || null : null;
  const brokerageName =
    (extConnId && connectionBrokerageMap.get(extConnId)) ||
    mapBrokerageName(account.institution_name || account.display_name || account.name);

  const netCurrency = normalizeCurrency(balances?.net_value?.currency || 'CAD');
  const netAmount =
    balances?.net_value?.amount !== undefined && balances?.net_value?.amount !== null
      ? Number(balances.net_value.amount)
      : 0;

  let cashTotal = 0;
  if (Array.isArray(balances?.cash)) {
    const primaryCash = balances.cash.find(
      (c) => (c.currency || '').toUpperCase() === netCurrency
    );
    if (primaryCash) {
      cashTotal = Number(primaryCash.amount || 0);
    } else if (balances.cash[0]) {
      cashTotal = Number(balances.cash[0].amount || 0);
    }
  }

  return {
    user_id: userId,
    brokerage_connection_id: dbConnectionId,
    external_account_id: account.id,
    brokerage_name: brokerageName,
    account_name: account.display_name || account.name || `${brokerageName} ${account.raw_type || 'Account'}`,
    masked_account_number: maskAccountNumber(account.masked_account_number || account.number),
    account_type: account.raw_type || account.kind || 'Investment',
    currency: netCurrency,
    cash_balance: Number.isFinite(cashTotal) ? cashTotal : 0,
    total_balance: Number.isFinite(netAmount) ? netAmount : 0,
    sync_source: 'snaptrade',
    last_synced_at: nowIso,
  };
}

export function mapSnapTradePosition({ position, dbAccountId, userId, asOf }) {
  const inst = position.instrument || {};
  const ticker = (inst.symbol || inst.raw_symbol || 'UNKNOWN').trim().toUpperCase();
  const units = Number(position.units || 0);
  const price =
    position.price !== null && position.price !== undefined && position.price !== ''
      ? Number(position.price)
      : null;
  const avgCostRaw =
    position.cost_basis !== null && position.cost_basis !== undefined && position.cost_basis !== ''
      ? Number(position.cost_basis)
      : null;
  const costBasisReliable =
    avgCostRaw !== null && Number.isFinite(avgCostRaw) && avgCostRaw >= 0;

  const currency = normalizeCurrency(position.currency || inst.currency || 'CAD');
  const marketValue =
    price !== null && Number.isFinite(price) ? Number((units * price).toFixed(4)) : null;

  return {
    user_id: userId,
    account_id: dbAccountId,
    ticker,
    security_name: inst.description || ticker,
    asset_type: mapInstrumentKindToAssetType(inst.kind),
    quantity: Number.isFinite(units) ? units : 0,
    average_cost: costBasisReliable ? avgCostRaw : null,
    cost_basis_reliable: costBasisReliable,
    current_price: price !== null && Number.isFinite(price) ? price : null,
    currency,
    market_value: marketValue,
    source: 'snaptrade',
    external_position_id: inst.id || ticker,
    price_as_of: asOf || new Date().toISOString(),
  };
}

export function buildTransactionDedupHash({
  accountId,
  externalTransactionId,
  transactionDate,
  type,
  ticker,
  units,
  amount,
  currency,
  occurrenceIndex = 0,
}) {
  let payload;
  if (externalTransactionId) {
    payload = `snaptrade:${accountId}:${externalTransactionId}`;
  } else {
    const base = `tx:${accountId}:${transactionDate}:${type}:${ticker}:${units}:${amount}:${currency}`;
    payload = occurrenceIndex > 0 ? `${base}#${occurrenceIndex}` : base;
  }
  return crypto.createHash('sha256').update(payload).digest('hex');
}

export function mapSnapTradeActivity({
  activity,
  dbAccountId,
  userId,
  occurrenceIndex = 0,
}) {
  const ticker = activity?.instrument?.symbol
    ? String(activity.instrument.symbol).trim().toUpperCase()
    : null;
  const currency = normalizeCurrency(activity?.priced_in?.currency || 'CAD');
  const dateStr = (activity?.date || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
  const units = Number(activity?.units || 0);
  const price = Number(activity?.price || 0);
  const fees = Number(activity?.fee || 0);
  const totalAmount = Number(activity?.amount || 0);
  const type = (activity?.type || 'OTHER').toUpperCase();

  const dedupHash = buildTransactionDedupHash({
    accountId: dbAccountId,
    externalTransactionId: activity?.transaction_id || null,
    transactionDate: dateStr,
    type,
    ticker: ticker || '',
    units,
    amount: totalAmount,
    currency,
    occurrenceIndex,
  });

  return {
    user_id: userId,
    account_id: dbAccountId,
    ticker,
    transaction_type: type,
    quantity: Number.isFinite(units) ? units : 0,
    price: Number.isFinite(price) ? price : 0,
    fees: Number.isFinite(fees) ? fees : 0,
    total_amount: Number.isFinite(totalAmount) ? totalAmount : 0,
    currency,
    description: activity?.description || `${type} ${ticker || ''}`.trim(),
    source: 'snaptrade',
    external_transaction_id: activity?.transaction_id || null,
    dedup_hash: dedupHash,
    transaction_date: dateStr,
  };
}

export function mapSnapTradeOrder({ order, dbAccountId, userId, defaultCurrency = 'CAD' }) {
  const leg = Array.isArray(order?.legs) && order.legs.length > 0 ? order.legs[0] : null;
  const inst = leg?.instrument || {};
  const ticker = (inst.symbol || inst.raw_symbol || '').trim().toUpperCase() || null;
  const rawAction = String(leg?.action || 'BUY').toUpperCase();
  const type = rawAction.startsWith('SELL') ? 'SELL' : rawAction.startsWith('BUY') ? 'BUY' : rawAction;
  const qty = Number(order?.filled_quantity ?? leg?.filled_quantity ?? order?.total_quantity ?? leg?.total_quantity ?? 0);
  const price = Number(order?.execution_price ?? 0);
  const currency = normalizeCurrency(order?.priced_in?.currency || inst?.currency || defaultCurrency);
  const rawTotal = qty > 0 && price > 0 ? qty * price : 0;
  const signedAmount = type === 'SELL' ? rawTotal : -rawTotal;
  const ts = order?.time_executed || order?.time_placed || order?.time_updated || '';
  const dateStr = String(ts).slice(0, 10) || new Date().toISOString().slice(0, 10);
  const extId = order?.brokerage_order_id ? `order:${order.brokerage_order_id}` : null;

  const dedupHash = buildTransactionDedupHash({
    accountId: dbAccountId,
    externalTransactionId: extId,
    transactionDate: dateStr,
    type,
    ticker: ticker || '',
    units: qty,
    amount: signedAmount,
    currency,
  });

  return {
    user_id: userId,
    account_id: dbAccountId,
    ticker,
    transaction_type: type,
    quantity: Number.isFinite(qty) ? qty : 0,
    price: Number.isFinite(price) ? price : 0,
    fees: 0,
    total_amount: Number.isFinite(signedAmount) ? Number(signedAmount.toFixed(4)) : 0,
    currency,
    description: `${type} ${ticker || ''} (Executed Order)`.trim(),
    source: 'snaptrade',
    external_transaction_id: extId,
    dedup_hash: dedupHash,
    transaction_date: dateStr,
  };
}
