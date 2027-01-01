import { getLatestUsdToCadRate } from '@/lib/currency/fx';
import { SAMPLE_CONNECTIONS, SAMPLE_FX_RATE } from '@/lib/sample/portfolioSample';
import { contributionBrokerages, listCraImports } from './contributions';
import { expectedStatements, PLAN_ACCOUNTS, savedPlanStatements } from './planAccounts';
import { mapConnectionRow, mapContributionEntryRow, mapCsvImportRow } from './repository';

/** The brokerages and imports for Settings, without the rest of the portfolio, so it opens quickly. */
export async function loadSettingsData({ supabase, user }) {
  if (!supabase || !user)
    return { connections: SAMPLE_CONNECTIONS, csvHistory: [], craImports: [], fxRate: SAMPLE_FX_RATE };

  const rowsOf = async (query) => {
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  };
  const [connections, accounts, imports, entries, manual, fxRate] = await Promise.all([
    rowsOf(
      supabase
        .from('brokerage_connections')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false }),
    ),
    rowsOf(supabase.from('investment_accounts').select('*').eq('user_id', user.id)),
    rowsOf(
      supabase
        .from('csv_imports')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(50),
    ),
    rowsOf(
      supabase
        .from('contribution_entries')
        .select('*')
        .eq('user_id', user.id)
        .order('tax_year', { ascending: false })
        .limit(500),
    ),
    // Brokerages added by hand
    supabase
      .from('manual_holdings')
      .select(
        'brokerage, account_name, ticker, security_name, quantity, current_price, updated_at, created_at',
      )
      .eq('user_id', user.id)
      .then(
        ({ data }) => data || [],
        () => [],
      ),
    // Statement values are in CAD: shown in US dollars with the page in USD
    getLatestUsdToCadRate({ supabase }).catch(() => null),
  ]);

  const accountCounts = new Map();
  for (const { brokerage_connection_id: id } of accounts) {
    if (id) accountCounts.set(id, (accountCounts.get(id) || 0) + 1);
  }
  return {
    connections: [
      ...connections.map((row) => mapConnectionRow(row, accountCounts)),
      ...otherBrokerages(connections, accounts, manual, entries.map(mapContributionEntryRow)).map(
        (c) => {
          const statements = planStatementsOf(
            manual,
            c.brokerageName,
            user.user_metadata?.account_nicknames,
          );
          return statements.length > 0 ? { ...c, planStatements: statements } : c;
        },
      ),
    ],
    csvHistory: withHeldStatements(imports.map(mapCsvImportRow), manual),
    craImports: listCraImports(entries.map(mapContributionEntryRow)),
    fxRate,
  };
}

const latest = (a, b) => (!a || (b && b > a) ? b : a);

/**
 * Brokerages with no link through SnapTrade, from statements (CSV or PDF), added by hand or
 * named by tax receipts: one
 * row each, so they too can be named and hidden in Settings. Found anew each time Settings
 * opens, so one imported for the first time shows straight away.
 */
export function otherBrokerages(connections, accounts, manual, entries = []) {
  const linked = new Set(connections.map((c) => c.brokerage_name));
  const found = new Map();
  const add = (name, provider, at) => {
    if (!name || linked.has(name)) return;
    const prev = found.get(name);
    found.set(name, {
      id: `${provider}:${name}`,
      brokerageName: name,
      provider: prev && prev.provider !== provider ? 'statements' : provider,
      connectionStatus: 'imported',
      lastSyncedAt: latest(prev?.lastSyncedAt, at || null),
      accountCount: (prev?.accountCount || 0) + (provider === 'manual' ? 0 : 1),
    });
  };
  for (const a of accounts) {
    if (a.brokerage_connection_id) continue;
    add(a.brokerage_name, 'statements', a.last_synced_at || a.updated_at);
  }
  for (const m of manual) add(m.brokerage || 'Manual', 'manual', m.updated_at || m.created_at);
  // Named only by tax receipts (a group plan such as Manulife's)
  const known = new Set([...linked, ...found.keys()].map((name) => String(name).toLowerCase()));
  for (const name of contributionBrokerages(entries)) {
    if (known.has(name.toLowerCase())) continue;
    const at = entries
      .filter(
        (e) =>
          String(e.institution || '')
            .trim()
            .toLowerCase() === name.toLowerCase(),
      )
      .reduce((max, e) => latest(max, e.updatedAt || e.createdAt || null), null);
    found.set(name, {
      id: `receipts:${name}`,
      brokerageName: name,
      provider: 'receipts',
      connectionStatus: 'imported',
      lastSyncedAt: at,
      accountCount: 0,
    });
  }
  return [...found.values()];
}

/**
 * Import history with the statements a group plan's accounts were updated from that have no
 * record of their own (updated before records were kept): one each, from its holdings.
 */
export function withHeldStatements(history, manual = []) {
  const recorded = new Set(
    history
      .filter((item) => item.statement)
      .map((item) => `${item.brokerage}|${item.statement.plan}|${item.statement.asOf}`),
  );
  const brokerages = [...new Set(manual.map((row) => row.brokerage).filter(Boolean))];
  const held = [];
  for (const brokerage of brokerages) {
    const rows = manual.filter((row) => row.brokerage === brokerage);
    for (const [plan, saved] of Object.entries(savedPlanStatements(rows))) {
      if (!saved.asOf || recorded.has(`${brokerage}|${plan}|${saved.asOf}`)) continue;
      const account = PLAN_ACCOUNTS.find((a) => a.key === plan);
      const own = rows.filter((row) => String(row.ticker || '').startsWith(account.ticker));
      const updatedAt =
        own
          .map((row) => row.updated_at || row.created_at)
          .sort()
          .at(-1) || null;
      held.push({
        id: `held-${brokerage}-${plan}`,
        filename: `${account.label} statement`,
        brokerage,
        importType: 'holdings',
        importStatus: 'completed',
        importedRows: own.length,
        duplicateRows: 0,
        rejectedRows: 0,
        statement: {
          kind: 'plan_statement',
          plan,
          label: account.label,
          value: saved.value,
          asOf: saved.asOf,
        },
        createdAt: updatedAt,
      });
    }
  }
  return [...history, ...held];
}

/**
 * A broker's group plan accounts with the statement each was last updated from: its name (as
 * shown), value and the statement's date (null when its balance was typed in).
 */
export function planStatementsOf(manual = [], brokerage, nicknames = {}) {
  const rows = manual.filter((row) => row.brokerage === brokerage);
  const saved = savedPlanStatements(rows);
  return PLAN_ACCOUNTS.filter((account) => saved[account.key]).map((account) => {
    const own = rows.find((row) => String(row.ticker || '').startsWith(account.ticker));
    const accountName = own?.account_name || account.accountName;
    const accountId = `manual:${brokerage}:${accountName}`;
    return {
      accountId,
      name: nicknames?.[accountId] || accountName,
      value: saved[account.key].value,
      asOf: saved[account.key].asOf,
      // The statements of the rest of that year
      expected: expectedStatements(saved[account.key].asOf, 0),
    };
  });
}
