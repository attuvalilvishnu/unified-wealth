import { NextResponse } from 'next/server';
import { createTransactionMatcher, loadImportContext } from '@/lib/csv/existing';
import { parseAndValidateCsv } from '@/lib/csv/parser';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { checkRateLimit } from '@/lib/validation/rateLimit';

export async function POST(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const rl = checkRateLimit(`csv-preview:${ctx.user.id}`, { limit: 30, windowMs: 60_000 });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many CSV preview requests. Please wait a moment.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const csvText = typeof body.csvText === 'string' ? body.csvText : '';
  const brokerageOverride = typeof body.brokerage === 'string' ? body.brokerage : 'Auto';
  const importTypeOverride = typeof body.importType === 'string' ? body.importType : 'Auto';
  const defaultAccountName =
    typeof body.accountName === 'string' && body.accountName.trim()
      ? body.accountName.trim()
      : 'CSV Imported Account';

  const accountId = typeof body.accountId === 'string' && body.accountId ? body.accountId : null;

  let context;
  try {
    context = await loadImportContext(ctx.supabase, ctx.user.id, accountId);
  } catch {
    return NextResponse.json({ error: 'Could not load your transactions.' }, { status: 500 });
  }
  if (accountId && !context.account) {
    return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
  }
  const accountNames = new Map(context.accounts.map((a) => [a.id, a.account_name]));
  const existingHoldingKeys = new Set(
    context.holdings.map(
      (h) => `${accountNames.get(h.account_id) || defaultAccountName}:${h.ticker}:${h.currency}`
    )
  );

  try {
    const preview = parseAndValidateCsv({
      csvText,
      brokerageOverride,
      importTypeOverride,
      defaultAccountName,
      existingTxHashes: context.existingTxHashes,
      existingHoldingKeys,
      account: context.account,
      isAlreadyInAccount: createTransactionMatcher(context.accountTransactions),
    });
    return NextResponse.json(preview);
  } catch (err) {
    return NextResponse.json({ error: err.message || 'CSV preview failed.' }, { status: 400 });
  }
}
