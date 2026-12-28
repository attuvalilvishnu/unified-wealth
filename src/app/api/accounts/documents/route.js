import { NextResponse } from 'next/server';
import { listCraImports } from '@/lib/portfolio/contributions';
import { expectedStatements, planComparison } from '@/lib/portfolio/planAccounts';
import { mapManualHoldingRow } from '@/lib/portfolio/snapshots';
import { mapContributionEntryRow, mapCsvImportRow } from '@/lib/portfolio/repository';
import { planStatementsOf, withHeldStatements } from '@/lib/portfolio/settingsData';
import { getAuthenticatedContext } from '@/lib/supabase/server';

const fail = (error, status) => NextResponse.json({ error }, { status });
const sameName = (a, b) =>
  String(a || '')
    .trim()
    .toLowerCase() ===
  String(b || '')
    .trim()
    .toLowerCase();

/**
 * A broker added by hand (a group plan such as Manulife's): each account's latest statement,
 * every statement its accounts were updated from, and the receipts and screenshots saved for it.
 * Only what was read from them is kept: never the files.
 */
export async function GET(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) return fail('Supabase is not configured.', 503);
  if (!ctx.user) return fail('Unauthorized', 401);
  const brokerage = new URL(request.url).searchParams.get('brokerage')?.trim().slice(0, 80);
  if (!brokerage) return fail('A broker is required.', 400);

  const { supabase, user } = ctx;
  const [imports, manual, entries] = await Promise.all([
    supabase
      .from('csv_imports')
      .select('*')
      .eq('user_id', user.id)
      .eq('brokerage', brokerage)
      .order('created_at', { ascending: false })
      .limit(100),
    supabase
      .from('manual_holdings')
      .select(
        'id, brokerage, account_name, account_type, ticker, security_name, asset_type, quantity, current_price, currency, notes, updated_at, created_at',
      )
      .eq('user_id', user.id)
      .eq('brokerage', brokerage),
    supabase.from('contribution_entries').select('*').eq('user_id', user.id).limit(500),
  ]);
  if (imports.error || manual.error || entries.error) {
    return fail('Could not load the documents.', 500);
  }

  const statements = withHeldStatements(
    (imports.data || []).map(mapCsvImportRow).filter((item) => item.statement),
    manual.data || [],
  ).sort(
    (a, b) =>
      String(b.statement.asOf || '').localeCompare(String(a.statement.asOf || '')) ||
      String(b.createdAt || '').localeCompare(String(a.createdAt || '')),
  );
  const ofBroker = (entries.data || [])
    .map(mapContributionEntryRow)
    .filter((entry) => sameName(entry.institution, brokerage));
  const documents = listCraImports(ofBroker).filter((item) => item.broker);
  // Money went in up to the last year with contributions (the first 60 days of the next year
  // count for the year before, but are on that year's statements)
  const lastYear = Math.max(
    0,
    ...ofBroker.map((e) =>
      /first 60 days/i.test(e.description || '') ? Number(e.taxYear) + 1 : Number(e.taxYear),
    ),
  );
  const latest = planStatementsOf(
    manual.data || [],
    brokerage,
    user.user_metadata?.account_nicknames,
  ).map((item) => ({
    ...item,
    expected: item.asOf ? expectedStatements(item.asOf, lastYear) : [],
  }));

  // Each account side by side: what went in, the statement's value and the latest from the app
  const comparison = planComparison(
    (manual.data || []).map(mapManualHoldingRow),
    (entries.data || []).map(mapContributionEntryRow),
  );

  return NextResponse.json({
    latest,
    statements,
    documents,
    comparison,
  });
}
