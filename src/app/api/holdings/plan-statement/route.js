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

  // The funds' mix by asset class, kept with each fund's holding
  const FOCUS = ['canada', 'us', 'world', 'bond', 'cash', 'other'];
  const assetMix = (Array.isArray(body?.assetMix) ? body.assetMix : [])
    .slice(0, 12)
    .map((part) => ({
      name: String(part?.name || '')
        .trim()
        .slice(0, 40),
      pct: num(part?.pct),
      focus: FOCUS.includes(part?.focus) ? part.focus : 'other',
    }))
    .filter((part) => part.name && part.pct > 0 && part.pct <= 100);

  const { supabase, user } = ctx;
  // The account as it is now: found by its holdings' symbols, whatever it is named
  const { data: existing, error: findError } = await supabase
    .from('manual_holdings')
    .select('id, account_name, notes')
    .eq('user_id', user.id)
    .eq('brokerage', brokerage)
    .like('ticker', `${account.ticker}%`);
  if (findError) {
    return NextResponse.json({ error: 'Could not update the account.' }, { status: 500 });
  }
  const accountName = existing?.[0]?.account_name || account.accountName;

  // Growth in value each statement gives (the market's part, after fees): kept from one upload
  // to the next, once a statement, so the account's gain is only what statements show
  const growth = num(body?.growth);
  const today = new Date().toISOString().slice(0, 10);
  const earlier =
    (existing || []).map((row) => readNotes(row.notes).growthLog || []).find((log) => log.length) ||
    [];
  const growthLog = [
    ...earlier.filter((item) => item.asOf !== asOf),
    ...(asOf && growth !== null
      ? [{ asOf, growth, addedOn: earlier.find((item) => item.asOf === asOf)?.addedOn || today }]
      : []),
  ]
    .sort((a, b) => String(a.asOf).localeCompare(String(b.asOf)))
    .slice(-40);
  const returns =
    body?.returns && typeof body.returns === 'object' ? cleanReturns(body.returns) : null;
  const notesObject = {
    ...(assetMix.length > 0 ? { assetMix } : {}),
    ...(growthLog.length > 0 ? { growthLog } : {}),
    ...(returns ? { returns } : {}),
  };
  const notes = Object.keys(notesObject).length > 0 ? JSON.stringify(notesObject) : null;

  const rows = planStatementHoldings(account, { funds, value, asOf }).map((h) => ({
    user_id: user.id,
    brokerage,
    account_name: accountName,
    account_type: account.accountType,
    ticker: h.ticker,
    security_name: h.securityName,
    asset_type: 'Mutual Fund',
    quantity: h.quantity,
    current_price: h.price,
    currency: 'CAD',
    notes,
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
        {
          kind: 'plan_statement',
          plan: account.key,
          label: account.label,
          value,
          asOf,
          growth,
          wentIn: num(body?.wentIn),
          returns,
        },
      ],
    })
    .then(
      () => null,
      () => null,
    );
  return NextResponse.json({ accountName, value, added: oldIds.length === 0 });
}

function readNotes(notes) {
  try {
    return notes && String(notes).startsWith('{') ? JSON.parse(notes) || {} : {};
  } catch {
    return {};
  }
}

// The statement's personal rates of return, as numbers (null when it gives none)
function cleanReturns(returns) {
  const pct = (value) => (value !== null && Number.isFinite(Number(value)) ? Number(value) : null);
  const first = /^\d{4}-\d{2}-\d{2}$/.test(String(returns.firstContribution || ''))
    ? returns.firstContribution
    : null;
  return {
    period: pct(returns.period),
    oneYear: pct(returns.oneYear),
    sinceFirst: pct(returns.sinceFirst),
    firstContribution: first,
  };
}
