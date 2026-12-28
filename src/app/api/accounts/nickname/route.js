import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';

/** The brokerage and account name in the id of an account of holdings added by hand. */
export function parseManualAccountId(accountId) {
  const match = String(accountId || '').match(/^manual:([^:]*):(.+)$/);
  return match ? { brokerage: match[1] || 'Manual', accountName: match[2] } : null;
}

export async function PATCH(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }

  const accountId = typeof body?.accountId === 'string' ? body.accountId.trim() : '';
  if (!accountId || (body?.nickname !== null && typeof body?.nickname !== 'string')) {
    return NextResponse.json(
      { error: 'accountId and nickname (string or null) are required.' },
      { status: 400 }
    );
  }

  const trimmed = body.nickname ? body.nickname.trim().slice(0, 60) : '';
  const normalizedNickname = trimmed.length > 0 ? trimmed : null;

  // An account made of holdings added by hand (`manual:<brokerage>:<account name>`): its name is
  // the one its holdings carry, so it is renamed there
  const manual = parseManualAccountId(accountId);
  if (manual) {
    if (!normalizedNickname) {
      return NextResponse.json({ account: { id: accountId, account_name: manual.accountName } });
    }
    const { data: rows, error: manualError } = await ctx.supabase
      .from('manual_holdings')
      .update({ account_name: normalizedNickname })
      .eq('user_id', ctx.user.id)
      .eq('brokerage', manual.brokerage)
      .eq('account_name', manual.accountName)
      .select('id');
    if (manualError || !rows?.length) {
      return NextResponse.json(
        { error: 'Failed to update account nickname.' },
        { status: manualError ? 500 : 404 }
      );
    }
    const id = `manual:${manual.brokerage}:${normalizedNickname}`;
    return NextResponse.json({
      account: { id, account_name: normalizedNickname, nickname: null },
    });
  }

  const { data, error } = await ctx.supabase
    .from('investment_accounts')
    .update({ nickname: normalizedNickname })
    .eq('id', accountId)
    .eq('user_id', ctx.user.id)
    .select('id, account_name, nickname')
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: 'Failed to update account nickname.' },
      { status: error?.code === 'PGRST116' ? 404 : 500 }
    );
  }

  return NextResponse.json({ account: data });
}
