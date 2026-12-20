import { getLatestUsdToCadRate } from '@/lib/currency/fx';
import {
  buildPortfolioSummary,
  computeNetDepositsInCurrency,
  convertCurrency,
} from './calculator';
import { maskAccountNumber } from './accountNumber';
import { getAccountDisplayName } from '@/utils/format';

export function mapAccountRow(row, connectionStatusMap = new Map()) {
  const statusMap = connectionStatusMap instanceof Map ? connectionStatusMap : new Map();
  const nickname = row.nickname ? String(row.nickname).trim() : null;
  const rawAccountName = row.account_name || 'Investment Account';
  return {
    id: row.id,
    brokerageConnectionId: row.brokerage_connection_id || null,
    externalAccountId: row.external_account_id || null,
    brokerageName: row.brokerage_name || 'Account',
    accountName: getAccountDisplayName({
      nickname,
      accountType: row.account_type,
      accountName: rawAccountName,
    }),
    rawAccountName,
    nickname,
    maskedAccountNumber: maskAccountNumber(row.masked_account_number),
    accountType: row.account_type || 'Investment',
    currency: row.currency || 'CAD',
    cashBalance: Number(row.cash_balance || 0),
    totalBalance: Number(row.total_balance || 0),
    brokerAllTimeReturnPct:
      row.broker_all_time_return_pct !== null &&
      row.broker_all_time_return_pct !== undefined
        ? Number(row.broker_all_time_return_pct)
        : null,
    brokerReturnAsOf: row.broker_return_as_of || null,
    syncSource: row.sync_source || 'snaptrade',
    connectionStatus: row.brokerage_connection_id
      ? statusMap.get(row.brokerage_connection_id) || row.sync_source || 'connected'
      : row.sync_source || 'manual',
    lastSyncedAt: row.last_synced_at || row.updated_at || null,
  };
}

export function mapHoldingRow(row, accountMap = new Map()) {
  const acct = accountMap instanceof Map ? accountMap.get(row.account_id) : null;
  const qty = Number(row.quantity || 0);
  const price =
    row.current_price !== null && row.current_price !== undefined
      ? Number(row.current_price)
      : null;
  const avgCost =
    row.average_cost !== null && row.average_cost !== undefined
      ? Number(row.average_cost)
      : null;

  return {
    id: row.id,
    accountId: row.account_id,
    accountName: acct?.accountName || 'Account',
    brokerageName: acct?.brokerageName || 'Brokerage',
    ticker: row.ticker,
    securityName: row.security_name || row.ticker,
    assetType: row.asset_type || 'Other',
    quantity: qty,
    averageCost: avgCost,
    costBasisReliable: Boolean(row.cost_basis_reliable && avgCost !== null),
    currentPrice: price,
    currency: row.currency || 'CAD',
    marketValue:
      row.market_value !== null && row.market_value !== undefined
        ? Number(row.market_value)
        : price !== null
          ? Number((qty * price).toFixed(4))
          : null,
    source: row.source || 'snaptrade',
    priceAsOf: row.price_as_of || row.updated_at || null,
  };
}

export function mapManualHoldingRow(row) {
  const qty = Number(row.quantity || 0);
  const avgCost =
    row.average_cost !== null && row.average_cost !== undefined
      ? Number(row.average_cost)
      : null;
  const currentPrice =
    row.current_price !== null && row.current_price !== undefined
      ? Number(row.current_price)
      : avgCost;

  return {
    id: row.id,
    accountId: `manual:${row.brokerage || 'Manual'}:${row.account_name || 'Manual Account'}`,
    accountName: getAccountDisplayName({
      accountType: row.account_type,
      accountName: row.account_name || 'Manual Account',
    }),
    brokerageName: row.brokerage || 'Manual',
    accountType: row.account_type || 'Investment',
    ticker: row.ticker,
    securityName: row.security_name || row.ticker,
    assetType: row.asset_type || 'Other',
    quantity: qty,
    averageCost: avgCost,
    costBasisReliable: avgCost !== null && avgCost >= 0,
    currentPrice,
    currency: row.currency || 'CAD',
    marketValue: currentPrice !== null ? Number((qty * currentPrice).toFixed(4)) : null,
    source: 'manual',
    priceAsOf: row.updated_at || row.created_at || null,
  };
}

export function mapTransactionRow(row, accountMap = new Map()) {
  const acct = accountMap instanceof Map ? accountMap.get(row.account_id) : null;
  return {
    id: row.id,
    accountId: row.account_id,
    brokerageName: acct?.brokerageName || 'Brokerage',
    accountName: acct?.accountName || 'Account',
    ticker: row.ticker || null,
    transactionType: row.transaction_type,
    quantity: Number(row.quantity || 0),
    price: Number(row.price || 0),
    fees: Number(row.fees || 0),
    totalAmount: Number(row.total_amount || 0),
    currency: row.currency || 'CAD',
    description: row.description || '',
    source: row.source || 'snaptrade',
    transactionDate: row.transaction_date,
    isTransferExcluded: Boolean(row.is_transfer_excluded),
  };
}

export function mapSnapshotRow(row) {
  return {
    id: row.id,
    snapshotDate: row.snapshot_date,
    totalValueCad: Number(row.total_value_cad || 0),
    totalValueUsd: Number(row.total_value_usd || 0),
    totalInvestedCad:
      row.total_invested_cad !== null && row.total_invested_cad !== undefined
        ? Number(row.total_invested_cad)
        : null,
    totalCashCad:
      row.total_cash_cad !== null && row.total_cash_cad !== undefined
        ? Number(row.total_cash_cad)
        : null,
    netDepositsCad:
      row.net_deposits_cad !== null && row.net_deposits_cad !== undefined
        ? Number(row.net_deposits_cad)
        : null,
    fxRateUsed:
      row.fx_rate_used !== null && row.fx_rate_used !== undefined
        ? Number(row.fx_rate_used)
        : null,
    snapshotSource: row.snapshot_source || 'computed',
  };
}

/**
 * Recomputes today's portfolio totals from current Supabase holdings/accounts
 * and upserts the daily `portfolio_snapshots` record for the user.
 */
export async function recordPortfolioSnapshot({
  supabase,
  userId,
  fxRate = null,
  snapshotSource = 'computed',
}) {
  if (!supabase || !userId) return null;

  const resolvedFx = fxRate || (await getLatestUsdToCadRate({ supabase }));

  const [
    { data: rawAccounts },
    { data: rawHoldings },
    { data: rawManual },
    { data: rawTransactions },
  ] = await Promise.all([
    supabase.from('investment_accounts').select('*').eq('user_id', userId),
    supabase.from('holdings').select('*').eq('user_id', userId),
    supabase.from('manual_holdings').select('*').eq('user_id', userId),
    supabase.from('transactions').select('*').eq('user_id', userId),
  ]);

  const accounts = (rawAccounts || []).map((a) => mapAccountRow(a));
  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const holdings = [
    ...(rawHoldings || []).map((h) => mapHoldingRow(h, accountMap)),
    ...(rawManual || []).map(mapManualHoldingRow),
  ];
  const transactions = (rawTransactions || []).map((t) => mapTransactionRow(t, accountMap));

  if (accounts.length === 0 && holdings.length === 0) {
    return null;
  }

  const summary = buildPortfolioSummary({
    holdings,
    accounts,
    fxRate: resolvedFx,
    displayCurrency: 'CAD',
  });

  if (
    summary.totals.totalPortfolioCad === null ||
    summary.totals.totalPortfolioUsd === null
  ) {
    return null;
  }

  const netDeposits = computeNetDepositsInCurrency(
    transactions,
    'CAD',
    resolvedFx?.rate || null
  );

  const today = new Date().toISOString().slice(0, 10);
  const payload = {
    user_id: userId,
    total_value_cad: Number(summary.totals.totalPortfolioCad.toFixed(2)),
    total_value_usd: Number(summary.totals.totalPortfolioUsd.toFixed(2)),
    total_invested_cad:
      summary.totals.investedDisplay !== null
        ? Number(summary.totals.investedDisplay.toFixed(2))
        : null,
    total_cash_cad:
      summary.totals.totalCashCad !== null
        ? Number(summary.totals.totalCashCad.toFixed(2))
        : null,
    net_deposits_cad:
      netDeposits.netDeposits !== null ? Number(netDeposits.netDeposits.toFixed(2)) : null,
    fx_rate_used: resolvedFx?.rate ? Number(resolvedFx.rate.toFixed(6)) : null,
    snapshot_source: snapshotSource,
    snapshot_date: today,
  };

  const { data, error } = await supabase
    .from('portfolio_snapshots')
    .upsert(payload, { onConflict: 'user_id,snapshot_date' })
    .select('*')
    .single();

  if (error) {
    return null;
  }

  const todaySnapshot = mapSnapshotRow(data);

  // If this is the user's first snapshot and they have historical transactions,
  // backfill weekly estimated points (never overwriting real daily snapshots).
  if (transactions.length > 0 && resolvedFx?.rate) {
    const { count } = await supabase
      .from('portfolio_snapshots')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId);

    if ((count || 0) <= 1) {
      await backfillSnapshotsFromTransactions({
        supabase,
        userId,
        todaySnapshot,
        transactions,
        fxRate: resolvedFx.rate,
      });
    }
  }

  return todaySnapshot;
}

export async function backfillSnapshotsFromTransactions({
  supabase,
  userId,
  todaySnapshot,
  transactions = [],
  fxRate,
}) {
  if (!todaySnapshot || !fxRate || fxRate <= 0 || transactions.length === 0) {
    return 0;
  }

  const sorted = [...transactions]
    .filter((t) => t.transactionDate)
    .sort((a, b) => String(a.transactionDate).localeCompare(String(b.transactionDate)));

  if (sorted.length === 0) return 0;

  const todayStr = todaySnapshot.snapshotDate;
  const earliestStr = String(sorted[0].transactionDate).slice(0, 10);
  if (earliestStr >= todayStr) return 0;

  // Build weekly sample dates from earliestStr up to yesterday
  const sampleDates = [];
  const cursor = new Date(`${earliestStr}T00:00:00Z`);
  const end = new Date(`${todayStr}T00:00:00Z`);
  while (cursor < end) {
    sampleDates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 7);
  }
  if (sampleDates.length === 0) return 0;

  // Compute cumulative deposits, invested cost, and income at each sample date
  let txIdx = 0;
  let cumDeposits = 0;
  let cumInvested = 0;
  let cumIncome = 0;
  const series = [];

  for (const dateStr of sampleDates) {
    while (txIdx < sorted.length && String(sorted[txIdx].transactionDate).slice(0, 10) <= dateStr) {
      const tx = sorted[txIdx];
      const type = String(tx.transactionType || '').toUpperCase();
      const rawAmt = Number(tx.totalAmount || 0);
      const amtCad = convertCurrency(Math.abs(rawAmt), tx.currency || 'CAD', 'CAD', fxRate) || 0;

      if (
        type === 'DEPOSIT' ||
        type === 'CONTRIBUTION' ||
        type === 'TRANSFER_IN' ||
        type === 'RESP_GRANT'
      ) {
        cumDeposits += amtCad;
      } else if (type === 'WITHDRAWAL' || type === 'TRANSFER_OUT') {
        cumDeposits -= amtCad;
      } else if (type === 'BUY' || type === 'REI') {
        cumInvested += amtCad;
      } else if (type === 'SELL') {
        cumInvested = Math.max(0, cumInvested - amtCad);
      } else if (type === 'DIVIDEND' || type === 'INTEREST') {
        cumIncome += amtCad;
      }
      txIdx += 1;
    }

    series.push({
      dateStr,
      cumDeposits: Math.max(0, cumDeposits),
      cumInvested: Math.max(0, cumInvested),
      cumIncome: Math.max(0, cumIncome),
    });
  }

  // Drain any remaining transactions up to todayStr to anchor final market gain
  while (txIdx < sorted.length) {
    const tx = sorted[txIdx];
    const type = String(tx.transactionType || '').toUpperCase();
    const rawAmt = Number(tx.totalAmount || 0);
    const amtCad = convertCurrency(Math.abs(rawAmt), tx.currency || 'CAD', 'CAD', fxRate) || 0;
    if (
      type === 'DEPOSIT' ||
      type === 'CONTRIBUTION' ||
      type === 'TRANSFER_IN' ||
      type === 'RESP_GRANT'
    ) {
      cumDeposits += amtCad;
    } else if (type === 'WITHDRAWAL' || type === 'TRANSFER_OUT') {
      cumDeposits -= amtCad;
    } else if (type === 'DIVIDEND' || type === 'INTEREST') {
      cumIncome += amtCad;
    }
    txIdx += 1;
  }

  const finalBase = Math.max(0, cumDeposits) + Math.max(0, cumIncome);
  const totalMarketGain = Number(todaySnapshot.totalValueCad || 0) - finalBase;
  const totalPoints = series.length;

  const rows = series.map((pt, idx) => {
    const progress = totalPoints > 1 ? (idx + 1) / totalPoints : 1;
    const base = pt.cumDeposits > 0 ? pt.cumDeposits : pt.cumInvested;
    const estCad = Math.max(0, base + pt.cumIncome + totalMarketGain * progress);
    const estUsd = estCad / fxRate;

    return {
      user_id: userId,
      total_value_cad: Number(estCad.toFixed(2)),
      total_value_usd: Number(estUsd.toFixed(2)),
      total_invested_cad: Number(pt.cumInvested.toFixed(2)),
      total_cash_cad: null,
      net_deposits_cad: Number(pt.cumDeposits.toFixed(2)),
      fx_rate_used: Number(fxRate.toFixed(6)),
      snapshot_source: 'tx_backfill',
      snapshot_date: pt.dateStr,
    };
  });

  const { error: backfillErr } = await supabase
    .from('portfolio_snapshots')
    .upsert(rows, { onConflict: 'user_id,snapshot_date', ignoreDuplicates: true });

  return backfillErr ? 0 : rows.length;
}
