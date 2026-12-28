import { SAMPLE_CONNECTIONS } from '@/lib/sample/portfolioSample';
import { listCraImports } from './contributions';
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
      ...otherBrokerages(connections, accounts, manual),
    ],
    csvHistory: imports.map(mapCsvImportRow),
    craImports: listCraImports(entries.map(mapContributionEntryRow)),
  };
}

const latest = (a, b) => (!a || (b && b > a) ? b : a);

/**
 * Brokerages with no link through SnapTrade, from statements (CSV or PDF) or added by hand: one
 * row each, so they too can be named and hidden in Settings. Found anew each time Settings
 * opens, so one imported for the first time shows straight away.
 */
export function otherBrokerages(connections, accounts, manual) {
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
  return [...found.values()];
}
