import { getLatestUsdToCadRate } from '@/lib/currency/fx';
import {
  buildPortfolioSummary,
  computeNetDepositsInCurrency,
} from './calculator';
import { maskAccountNumber } from './accountNumber';
import { refreshRebuiltHistory } from './rebuildHistory';
import { milestoneMessage, milestonesNewlyPassed } from './valueMilestones';
import { byBrokerageParts } from './hiddenBrokerages';
import { sendPushToUser } from '@/lib/push/sendPush';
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
    accountType: acct?.accountType || null,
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

  // The name given to an account added by hand is its own, shown in place of its type's
  const nickname =
    row.account_name && row.account_name !== 'Manual Account' ? row.account_name : null;
  return {
    id: row.id,
    accountId: `manual:${row.brokerage || 'Manual'}:${row.account_name || 'Manual Account'}`,
    nickname,
    accountName: getAccountDisplayName({
      nickname,
      accountType: row.account_type,
      accountName: row.account_name || 'Manual Account',
    }),
    brokerageName: row.brokerage || 'Manual',
    accountType: row.account_type || 'Investment',
    ticker: row.ticker,
    securityName: row.security_name || row.ticker,
    // A group plan's funds (added from its statements) are mutual funds, also when saved before
    assetType: /^GROUP-/.test(row.ticker || '') ? 'Mutual Fund' : row.asset_type || 'Other',
    quantity: qty,
    averageCost: avgCost,
    costBasisReliable: avgCost !== null && avgCost >= 0,
    currentPrice,
    currency: row.currency || 'CAD',
    marketValue: currentPrice !== null ? Number((qty * currentPrice).toFixed(4)) : null,
    source: 'manual',
    priceAsOf: row.updated_at || row.created_at || null,
    // A group plan's fund, from its statements: its mix by asset class, each statement's growth
    // in value, and the plan's own rates of return
    ...planNotesOf(row.notes),
  };
}

function planNotesOf(notes) {
  let parsed = {};
  try {
    parsed = notes && String(notes).startsWith('{') ? JSON.parse(notes) || {} : {};
  } catch {
    parsed = {};
  }
  const list = (value) => (Array.isArray(value) && value.length > 0 ? value : null);
  return {
    assetMix: list(parsed.assetMix),
    growthLog: list(parsed.growthLog),
    planReturns: parsed.returns && typeof parsed.returns === 'object' ? parsed.returns : null,
    // The value today from the plan's app, between statements (not final)
    appValue:
      parsed.appValue && Number(parsed.appValue.value) > 0 && parsed.appValue.asOf
        ? parsed.appValue
        : null,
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
    // Each brokerage's part, from when values were first split so (to hide one); else null
    byBrokerage:
      row.by_brokerage && typeof row.by_brokerage === 'object' ? row.by_brokerage : null,
  };
}

/** Each brokerage's part of today's totals, by its real name (see hiddenBrokerages). */
function partsByBrokerage({ accounts, holdings, transactions, fxRate }) {
  const names = new Set([
    ...accounts.map((a) => a.brokerageName),
    ...holdings.map((h) => h.brokerageName),
  ]);
  const parts = {};
  for (const name of names) {
    if (!name) continue;
    const ids = new Set(accounts.filter((a) => a.brokerageName === name).map((a) => a.id));
    const own = holdings.filter((h) => ids.has(h.accountId) || h.brokerageName === name);
    const summary = buildPortfolioSummary({
      holdings: own,
      accounts: accounts.filter((a) => ids.has(a.id)),
      fxRate,
      displayCurrency: 'CAD',
    });
    const deposits = computeNetDepositsInCurrency(
      transactions.filter((t) => ids.has(t.accountId)),
      'CAD',
      fxRate?.rate || null
    );
    parts[name] = {
      valueCad: summary.totals.totalPortfolioCad,
      valueUsd: summary.totals.totalPortfolioUsd,
      investedCad: summary.totals.investedDisplay,
      cashCad: summary.totals.totalCashCad,
      netDepositsCad: deposits.netDeposits,
    };
  }
  return byBrokerageParts(parts);
}

/** The database returns at most 1000 rows at a time. */
async function fetchAllTransactionRows(supabase, userId) {
  const pageSize = 1000;
  const rows = [];
  for (;;) {
    const { data, error } = await supabase
      .from('transactions')
      .select('*')
      .eq('user_id', userId)
      .order('id', { ascending: true })
      .range(rows.length, rows.length + pageSize - 1);
    // An incomplete list would give wrong deposits and history; none is safer.
    if (error) return [];
    rows.push(...(data || []));
    if ((data || []).length < pageSize) return rows;
  }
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
    rawTransactions,
  ] = await Promise.all([
    supabase.from('investment_accounts').select('*').eq('user_id', userId),
    supabase.from('holdings').select('*').eq('user_id', userId),
    supabase.from('manual_holdings').select('*').eq('user_id', userId),
    fetchAllTransactionRows(supabase, userId),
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
    by_brokerage: partsByBrokerage({ accounts, holdings, transactions, fxRate: resolvedFx }),
  };

  // The highest value recorded before this one, today's earlier ones included, to tell a
  // milestone passed just now from one passed before
  const { data: highest } = await supabase
    .from('portfolio_snapshots')
    .select('total_value_cad')
    .eq('user_id', userId)
    .neq('snapshot_source', 'tx_backfill')
    .not('total_value_cad', 'is', null)
    .order('total_value_cad', { ascending: false })
    .limit(1);

  const save = (row) =>
    supabase
      .from('portfolio_snapshots')
      .upsert(row, { onConflict: 'user_id,snapshot_date' })
      .select('*')
      .single();
  let { data, error } = await save(payload);
  // Before the by_brokerage column is added (migration 0023), the totals alone
  if (error && /by_brokerage/.test(String(error.message || ''))) {
    const { by_brokerage: _parts, ...totals } = payload;
    ({ data, error } = await save(totals));
  }

  if (error) {
    return null;
  }

  const todaySnapshot = mapSnapshotRow(data);

  // A milestone passed: told once, as a push. Not on the very first value recorded: one
  // already passed then was reached before the records began.
  if (highest?.length) {
    const passed = milestonesNewlyPassed(
      Number(highest[0].total_value_cad) || 0,
      payload.total_value_cad
    );
    if (passed.length) {
      try {
        await sendPushToUser({
          userId,
          kind: 'milestones',
          ...milestoneMessage(passed.at(-1)),
          url: '/dashboard',
        });
      } catch {
        // A push not sent is not worth failing the sync for; the bell still shows it.
      }
    }
  }

  // Past values are a bonus; today's value is saved either way.
  try {
    await refreshRebuiltHistory({
      supabase,
      userId,
      accounts,
      holdings,
      transactions,
      fxRate: resolvedFx?.rate || null,
    });
  } catch {
    // Tried again at the next sync.
  }

  return todaySnapshot;
}
