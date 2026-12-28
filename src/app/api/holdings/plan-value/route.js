import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { recordPortfolioSnapshot } from '@/lib/portfolio/snapshots';
import { checkRateLimit } from '@/lib/validation/rateLimit';
import { planAccount } from '@/lib/portfolio/planAccounts';

/**
 * A group plan account's value today, as its app shows it, between statements: the units stay,
 * the unit price follows, and the value and day are kept with the statement's value beside them
 * (appValue). Not final: the next statement replaces it.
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
  const value = Number(body?.value);
  if (!account || !brokerage || !(value > 0) || value > 100_000_000) {
    return NextResponse.json(
      { error: 'A plan, its broker and a value are required.' },
      { status: 400 },
    );
  }

  const { supabase, user } = ctx;
  const { data: rows, error } = await supabase
    .from('manual_holdings')
    .select('id, quantity, current_price, notes')
    .eq('user_id', user.id)
    .eq('brokerage', brokerage)
    .like('ticker', `${account.ticker}%`);
  if (error) {
    return NextResponse.json({ error: 'Could not update the account.' }, { status: 500 });
  }
  const now = (rows || []).reduce(
    (sum, row) => sum + Number(row.quantity || 0) * Number(row.current_price || 0),
    0,
  );
  if (!rows?.length || !(now > 0)) {
    return NextResponse.json(
      { error: 'Upload a statement for this account first.' },
      { status: 400 },
    );
  }
  const today = new Date().toISOString().slice(0, 10);
  for (const row of rows) {
    const notes = readNotes(row.notes);
    // The statement's own value, kept from the first update after it
    const statementValue = notes.appValue?.statementValue ?? Math.round(now * 100) / 100;
    const factor = value / now;
    const { error: updateError } = await supabase
      .from('manual_holdings')
      .update({
        current_price: Number(row.current_price || 0) * factor,
        notes: JSON.stringify({
          ...notes,
          appValue: { value: Math.round(value * 100) / 100, asOf: today, statementValue },
        }),
      })
      .eq('user_id', user.id)
      .eq('id', row.id);
    if (updateError) {
      return NextResponse.json({ error: 'Could not update the account.' }, { status: 500 });
    }
  }
  await recordPortfolioSnapshot({ supabase, userId: user.id, snapshotSource: 'manual_holding' });
  revalidatePath('/', 'layout');
  return NextResponse.json({ value, asOf: today });
}

function readNotes(notes) {
  try {
    return notes && String(notes).startsWith('{') ? JSON.parse(notes) || {} : {};
  } catch {
    return {};
  }
}
