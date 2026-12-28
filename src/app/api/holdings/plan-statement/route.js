import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { recordPortfolioSnapshot } from '@/lib/portfolio/snapshots';
import { checkRateLimit } from '@/lib/validation/rateLimit';
import { planAccount, planStatementHoldings } from '@/lib/portfolio/planAccounts';

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : NaN);

/**
 * Brings a group plan's account up to a statement: its holdings become the statement's funds
 * (units and unit price on its last day). The account keeps the name it has, so it stays the
 * same account; one not added yet is added.
 */
export async function POST(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const rl = checkRateLimit(`manual-holdings:${ctx.user.id}`, { limit: 30, windowMs: 60_000 });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many requests. Please wait a moment.' },
      { status: 429 },
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }
  const account = planAccount(body?.plan);
  const brokerage = String(body?.brokerage || '')
    .trim()
    .slice(0, 60);
  const value = num(body?.value);
  if (!account || !brokerage || !(value >= 0)) {
    return NextResponse.json(
      { error: 'A plan, its broker and its value are required.' },
      { status: 400 },
    );
  }
  const funds = (Array.isArray(body?.funds) ? body.funds : []).slice(0, 20).map((f) => ({
    code: String(f?.code || '')
      .replace(/[^\w-]/g, '')
      .slice(0, 8),
    name: String(f?.name || '')
      .trim()
      .slice(0, 120),
    units: num(f?.units),
    price: num(f?.price),
    value: num(f?.value),
  }));

  // The day the statement gives the value for, shown with the holdings (a later one replaces it)
  const asOf = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.asOf || '')) ? body.asOf : null;

  const { supabase, user } = ctx;
  // The account as it is now: found by its holdings' symbols, whatever it is named
  const { data: existing, error: findError } = await supabase
    .from('manual_holdings')
    .select('id, account_name')
    .eq('user_id', user.id)
    .eq('brokerage', brokerage)
    .like('ticker', `${account.ticker}%`);
  if (findError) {
    return NextResponse.json({ error: 'Could not update the account.' }, { status: 500 });
  }
  const accountName = existing?.[0]?.account_name || account.accountName;

  const rows = planStatementHoldings(account, { funds, value, asOf }).map((h) => ({
    user_id: user.id,
    brokerage,
    account_name: accountName,
    account_type: account.accountType,
    ticker: h.ticker,
    security_name: h.securityName,
    asset_type: 'Other',
    quantity: h.quantity,
    current_price: h.price,
    currency: 'CAD',
  }));
  const { error: insertError } = await supabase.from('manual_holdings').insert(rows);
  if (insertError) {
    return NextResponse.json({ error: 'Could not update the account.' }, { status: 500 });
  }
  // The holdings from before go once the new ones are in, so a failure leaves the account as it was
  const oldIds = (existing || []).map((row) => row.id);
  if (oldIds.length > 0) {
    const { error: deleteError } = await supabase
      .from('manual_holdings')
      .delete()
      .eq('user_id', user.id)
      .in('id', oldIds);
    if (deleteError) {
      return NextResponse.json({ error: 'Could not update the account.' }, { status: 500 });
    }
  }

  await recordPortfolioSnapshot({ supabase, userId: user.id, snapshotSource: 'manual_holding' });
  // Other pages show it when next opened
  revalidatePath('/', 'layout');
  // Shown in Import history. The file itself is not kept: only its name, plan, value and date
  const fileName =
    String(body?.fileName || '')
      .replace(/[\u0000-\u001f]/g, '')
      .trim()
      .slice(0, 160) || `${account.label} statement`;
  await supabase
    .from('csv_imports')
    .insert({
      user_id: user.id,
      filename: fileName,
      brokerage,
      import_type: 'holdings',
      import_status: 'completed',
      imported_rows: rows.length,
      error_summary: [
        { kind: 'plan_statement', plan: account.key, label: account.label, value, asOf },
      ],
    })
    .then(
      () => null,
      () => null,
    );
  return NextResponse.json({ accountName, value, added: oldIds.length === 0 });
}
