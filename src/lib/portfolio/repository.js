import { getLatestUsdToCadRate } from '@/lib/currency/fx';
import { sortByBrokerage } from '@/lib/portfolio/brokerages';
import { readHiddenBrokerages, withoutHidden } from './hiddenBrokerages';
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
    // A group plan's statement: its plan, value and date
    statement:
      Array.isArray(row.error_summary) && row.error_summary[0]?.kind === 'plan_statement'
        ? row.error_summary[0]
        : null,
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

// Only what mapTransactionRow reads: the rest (hashes, ids from the brokerage) more than doubles the size.
const TRANSACTION_COLUMNS =
  'id, account_id, ticker, transaction_type, quantity, price, fees, total_amount, currency, description, source, transaction_date, is_transfer_excluded';

// A few pages are asked for at once, so a long history costs one round trip in place of one a page.
async function fetchAllUserTransactions(
  supabase,
  userId,
  { pageSize = 1000, maxPages = 20, pagesAtOnce = 3 } = {}
) {
  const allRows = [];
  for (let first = 0; first < maxPages; first += pagesAtOnce) {
    const pages = [];
    for (let page = first; page < Math.min(first + pagesAtOnce, maxPages); page += 1) {
      pages.push(
        supabase
          .from('transactions')
          .select(TRANSACTION_COLUMNS)
          .eq('user_id', userId)
          .order('transaction_date', { ascending: false })
          .order('id', { ascending: true })
          .range(page * pageSize, page * pageSize + pageSize - 1)
      );
    }
    const results = await Promise.all(pages);
    for (const { data, error } of results) {
      if (error || !Array.isArray(data) || data.length === 0) return allRows;
      allRows.push(...data);
      if (data.length < pageSize) return allRows;
    }
  }
  return allRows;
}


const SAMPLE_DATA = {
  isSample: true,
  connections: SAMPLE_CONNECTIONS,
  accounts: SAMPLE_ACCOUNTS,
  holdings: SAMPLE_HOLDINGS,
  snapshots: SAMPLE_SNAPSHOTS,
  csvHistory: [],
  contributionEntries: [],
  fxRate: SAMPLE_FX_RATE,
};

const EMPTY = { data: [] };

/**
 * Starts loading a member's portfolio in two parts, so a page can show what is quick
 * (accounts, holdings, history of values) while the long transaction history is still on its way.
 * Tables a page does not use can be left out. Neither promise rejects.
 *
 * @returns {{ core: Promise<object>, transactions: Promise<object[]> }}
 */
export function startPortalPortfolioLoad(
  ctx,
  { transactions = true, snapshots = true, csvHistory = false, contributionEntries = true } = {}
) {
  if (!ctx?.configured || !ctx?.supabase || !ctx?.user) {
    return {
      core: Promise.resolve(SAMPLE_DATA),
      transactions: Promise.resolve(transactions ? SAMPLE_TRANSACTIONS : []),
    };
  }

  const { supabase, user } = ctx;
  const core = loadCore(supabase, user, { snapshots, csvHistory, contributionEntries });
  const rawTransactions = transactions
    ? fetchAllUserTransactions(supabase, user.id).catch(() => [])
    : Promise.resolve([]);
  const mappedTransactions = Promise.all([core, rawTransactions]).then(
    ([{ accountMap, hiddenAccountIds }, rows]) =>
      rows
        .filter((t) => !hiddenAccountIds.has(t.account_id))
        .map((t) => mapTransactionRow(t, accountMap)),
    () => []
  );
  return {
    core: core.then(({ data }) => data),
    transactions: mappedTransactions,
  };
}

/**
 * Loads all user portfolio entities from Supabase when configured + authenticated,
 * or returns realistic sample data when running without Supabase env configuration.
 * The options leave out tables the caller does not use (see startPortalPortfolioLoad).
 */
export async function loadPortalPortfolioData(ctx, options) {
  const { core, transactions } = startPortalPortfolioLoad(ctx, options);
  const [data, list] = await Promise.all([core, transactions]);
  return { ...data, transactions: list };
}

async function loadCore(supabase, user, { snapshots, csvHistory, contributionEntries }) {
  const [
    { data: rawConnections },
    { data: rawAccounts },
    { data: rawHoldings },
    { data: rawManual },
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
    snapshots
      ? supabase
          .from('portfolio_snapshots')
          .select('*')
          .eq('user_id', user.id)
          .order('snapshot_date', { ascending: true })
          .limit(1000)
      : EMPTY,
    csvHistory
      ? supabase
          .from('csv_imports')
          .select('*')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .limit(50)
      : EMPTY,
    contributionEntries
      ? supabase
          .from('contribution_entries')
          .select('*')
          .eq('user_id', user.id)
          .order('tax_year', { ascending: false })
          .limit(500)
      : EMPTY,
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

  // Display names given to accounts added by hand, kept with the login by account id
  const manualNicknames = user.user_metadata?.account_nicknames || {};
  const manualHoldings = (rawManual || []).map(mapManualHoldingRow).map((mh) => {
    const shown = manualNicknames[mh.accountId];
    return shown ? { ...mh, nickname: shown, accountName: shown } : mh;
  });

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
        // The display name given to it, else the account name given when it was added
        nickname: mh.nickname,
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
  // Brokerages the member hid in Settings are left out of every page
  const hidden = readHiddenBrokerages(user);
  const shown = withoutHidden(
    { accounts: allAccounts, holdings, snapshots: (rawSnapshots || []).map(mapSnapshotRow) },
    hidden
  );
  const data = {
    isSample: false,
    connections: connections.filter((c) => !hidden.includes(c.brokerageName)),
    accounts: shown.accounts,
    holdings: shown.holdings,
    snapshots: shown.snapshots,
    hiddenBrokerages: shown.hiddenBrokerages,
    historyIncludesHidden: shown.historyIncludesHidden,
    csvHistory: (rawCsvHistory || []).map(mapCsvImportRow),
    contributionEntries: (rawContributionEntries || []).map(mapContributionEntryRow),
    fxRate,
  };
  return { data, accountMap, hiddenAccountIds: shown.hiddenAccountIds };
}
