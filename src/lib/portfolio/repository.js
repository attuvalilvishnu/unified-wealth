import { getLatestUsdToCadRate } from '@/lib/currency/fx';
import { sortByBrokerage } from '@/lib/portfolio/brokerages';
import {
  SAMPLE_ACCOUNTS,
  SAMPLE_CONNECTIONS,
  SAMPLE_FX_RATE,
  SAMPLE_HOLDINGS,
  SAMPLE_SNAPSHOTS,
  SAMPLE_TRANSACTIONS,
} from '@/lib/sample/portfolioSample';
import {
  mapAccountRow,
  mapHoldingRow,
  mapManualHoldingRow,
  mapSnapshotRow,
  mapTransactionRow,
} from './snapshots';

export function mapConnectionRow(row, accountCountByConn = new Map()) {
  return {
    id: row.id,
    brokerageName: row.brokerage_name,
    provider: row.provider,
    externalConnectionId: row.external_connection_id || null,
    connectionStatus: row.connection_status,
    lastErrorMessage: row.last_error_message || null,
    lastSyncedAt: row.last_synced_at || row.updated_at || null,
    accountCount: accountCountByConn.get(row.id) || 0,
  };
}

export function mapCsvImportRow(row) {
  return {
    id: row.id,
    filename: row.filename,
    brokerage: row.brokerage,
    importType: row.import_type,
    importStatus: row.import_status,
    importedRows: row.imported_rows || 0,
    duplicateRows: row.duplicate_rows || 0,
    rejectedRows: row.rejected_rows || 0,
    createdAt: row.created_at,
  };
}

export function mapContributionEntryRow(row) {
  return {
    id: row.id,
    accountType: row.account_type,
    taxYear: Number(row.tax_year),
    amount: Number(row.amount || 0),
    withdrawals: Number(row.withdrawals || 0),
    currency: row.currency || 'CAD',
    mode: row.mode || 'additive',
    source: row.source || 'manual',
    institution: row.institution || '',
    description: row.description || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function fetchAllUserTransactions(
  supabase,
  userId,
  { pageSize = 1000, maxPages = 20 } = {}
) {
  const allRows = [];
  for (let page = 0; page < maxPages; page += 1) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const { data, error } = await supabase
      .from('transactions')
      .select('*')
      .eq('user_id', userId)
      .order('transaction_date', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to);

    if (error || !Array.isArray(data) || data.length === 0) {
      break;
    }
    allRows.push(...data);
    if (data.length < pageSize) {
      break;
    }
  }
  return allRows;
}

/**
 * Loads all user portfolio entities from Supabase when configured + authenticated,
 * or returns realistic sample data when running without Supabase env configuration.
 */
export async function loadPortalPortfolioData(ctx) {
  if (!ctx?.configured || !ctx?.supabase || !ctx?.user) {
    return {
      isSample: true,
      connections: SAMPLE_CONNECTIONS,
      accounts: SAMPLE_ACCOUNTS,
      holdings: SAMPLE_HOLDINGS,
      transactions: SAMPLE_TRANSACTIONS,
      snapshots: SAMPLE_SNAPSHOTS,
      csvHistory: [],
      contributionEntries: [],
      fxRate: SAMPLE_FX_RATE,
    };
  }

  const { supabase, user } = ctx;

  const [
    { data: rawConnections },
    { data: rawAccounts },
    { data: rawHoldings },
    { data: rawManual },
    rawTransactions,
    { data: rawSnapshots },
    { data: rawCsvHistory },
    { data: rawContributionEntries },
    fxRate,
  ] = await Promise.all([
    supabase
      .from('brokerage_connections')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false }),
    supabase
      .from('investment_accounts')
      .select('*')
      .eq('user_id', user.id)
      .order('brokerage_name', { ascending: true }),
    supabase
      .from('holdings')
      .select('*')
      .eq('user_id', user.id)
      .order('ticker', { ascending: true }),
    supabase
      .from('manual_holdings')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false }),
    fetchAllUserTransactions(supabase, user.id),
    supabase
      .from('portfolio_snapshots')
      .select('*')
      .eq('user_id', user.id)
      .order('snapshot_date', { ascending: true })
      .limit(1000),
    supabase
      .from('csv_imports')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(50),
    supabase
      .from('contribution_entries')
      .select('*')
      .eq('user_id', user.id)
      .order('tax_year', { ascending: false })
      .limit(500),
    getLatestUsdToCadRate({ supabase }),
  ]);

  const connectionStatusMap = new Map(
    (rawConnections || []).map((c) => [c.id, c.connection_status])
  );
  const accountCountByConn = new Map();
  for (const acct of rawAccounts || []) {
    if (acct.brokerage_connection_id) {
      accountCountByConn.set(
        acct.brokerage_connection_id,
        (accountCountByConn.get(acct.brokerage_connection_id) || 0) + 1
      );
    }
  }

  const connections = (rawConnections || []).map((c) =>
    mapConnectionRow(c, accountCountByConn)
  );
  const accountUses = user.user_metadata?.account_uses || {};
  const accounts = (rawAccounts || []).map((a) => ({
    ...mapAccountRow(a, connectionStatusMap),
    accountUse: accountUses[a.id] || null,
  }));
  const accountMap = new Map(accounts.map((a) => [a.id, a]));

  const manualHoldings = (rawManual || []).map(mapManualHoldingRow);

  // Include synthetic account cards for manual holdings grouped by brokerage + account name
  const manualAccountMap = new Map();
  for (const mh of manualHoldings) {
    const existing = manualAccountMap.get(mh.accountId);
    const val = Number(mh.marketValue || 0);
    if (existing) {
      existing.totalBalance += val;
    } else {
      manualAccountMap.set(mh.accountId, {
        id: mh.accountId,
        brokerageName: mh.brokerageName,
        accountName: mh.accountName,
        accountType: mh.accountType || 'Manual',
        currency: mh.currency,
        cashBalance: 0,
        totalBalance: val,
        syncSource: 'manual',
        connectionStatus: 'manual',
        lastSyncedAt: mh.priceAsOf,
      });
    }
  }

  const allAccounts = sortByBrokerage([...accounts, ...Array.from(manualAccountMap.values())]);
  const holdings = [
    ...(rawHoldings || []).map((h) => mapHoldingRow(h, accountMap)),
    ...manualHoldings,
  ];
  const transactions = (rawTransactions || []).map((t) => mapTransactionRow(t, accountMap));
  const snapshots = (rawSnapshots || []).map(mapSnapshotRow);
  const csvHistory = (rawCsvHistory || []).map(mapCsvImportRow);
  const contributionEntries = (rawContributionEntries || []).map(mapContributionEntryRow);

  return {
    isSample: false,
    connections,
    accounts: allAccounts,
    holdings,
    transactions,
    snapshots,
    csvHistory,
    contributionEntries,
    fxRate,
  };
}
