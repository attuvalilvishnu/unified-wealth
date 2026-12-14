import { NextResponse } from 'next/server';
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

  const [{ data: existingTxs }, { data: existingHoldings }] = await Promise.all([
    ctx.supabase.from('transactions').select('dedup_hash').eq('user_id', ctx.user.id),
    ctx.supabase
      .from('holdings')
      .select('ticker, currency, investment_accounts(account_name)')
      .eq('user_id', ctx.user.id),
  ]);

  const existingTxHashes = new Set((existingTxs || []).map((t) => t.dedup_hash));
  const existingHoldingKeys = new Set(
    (existingHoldings || []).map(
      (h) => `${h.investment_accounts?.account_name || defaultAccountName}:${h.ticker}:${h.currency}`
    )
  );

  try {
    const preview = parseAndValidateCsv({
      csvText,
      brokerageOverride,
      importTypeOverride,
      defaultAccountName,
      existingTxHashes,
      existingHoldingKeys,
    });
    return NextResponse.json(preview);
  } catch (err) {
    return NextResponse.json({ error: err.message || 'CSV preview failed.' }, { status: 400 });
  }
}
