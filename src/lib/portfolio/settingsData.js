import { SAMPLE_CONNECTIONS } from '@/lib/sample/portfolioSample';
import { listCraImports } from './contributions';
import { mapConnectionRow, mapContributionEntryRow, mapCsvImportRow } from './repository';

/** The brokerages and imports for Settings, without the rest of the portfolio, so it opens quickly. */
export async function loadSettingsData({ supabase, user }) {
  if (!supabase || !user) return { connections: SAMPLE_CONNECTIONS, csvHistory: [], craImports: [] };

  const rowsOf = async (query) => {
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  };
  const [connections, accounts, imports, entries] = await Promise.all([
    rowsOf(
      supabase
        .from('brokerage_connections')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
    ),
    rowsOf(
      supabase.from('investment_accounts').select('brokerage_connection_id').eq('user_id', user.id)
    ),
    rowsOf(
      supabase
        .from('csv_imports')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(50)
    ),
    rowsOf(
      supabase
        .from('contribution_entries')
        .select('*')
        .eq('user_id', user.id)
        .order('tax_year', { ascending: false })
        .limit(500)
    ),
  ]);

  const accountCounts = new Map();
  for (const { brokerage_connection_id: id } of accounts) {
    if (id) accountCounts.set(id, (accountCounts.get(id) || 0) + 1);
  }
  return {
    connections: connections.map((row) => mapConnectionRow(row, accountCounts)),
    csvHistory: imports.map(mapCsvImportRow),
    craImports: listCraImports(entries.map(mapContributionEntryRow)),
  };
}
