import { SAMPLE_CONNECTIONS } from '@/lib/sample/portfolioSample';
import { contributionBrokerages, listCraImports } from './contributions';
import { mapConnectionRow, mapContributionEntryRow, mapCsvImportRow } from './repository';

/** The brokerages and imports for Settings, without the rest of the portfolio, so it opens quickly. */
export async function loadSettingsData({ supabase, user }) {
  if (!supabase || !user)
    return { connections: SAMPLE_CONNECTIONS, csvHistory: [], craImports: [] };

  const rowsOf = async (query) => {
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  };
  const [connections, accounts, imports, entries, manual] = await Promise.all([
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
      .select('brokerage, updated_at, created_at')
      .eq('user_id', user.id)
      .then(
        ({ data }) => data || [],
        () => [],
      ),
  ]);

  const accountCounts = new Map();
  for (const { brokerage_connection_id: id } of accounts) {
    if (id) accountCounts.set(id, (accountCounts.get(id) || 0) + 1);
  }
  return {
    connections: [
      ...connections.map((row) => mapConnectionRow(row, accountCounts)),
      ...otherBrokerages(connections, accounts, manual, entries.map(mapContributionEntryRow)),
    ],
    csvHistory: imports.map(mapCsvImportRow),
    craImports: listCraImports(entries.map(mapContributionEntryRow)),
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
