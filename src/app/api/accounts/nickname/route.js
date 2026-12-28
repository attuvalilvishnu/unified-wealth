import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { saveMovedSettings } from '@/lib/supabase/userSettings';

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

  // An account of holdings added by hand has no row of its own: its display name is kept with
  // the login, by its id. Its account name stays as it is.
  if (accountId.startsWith('manual:')) {
    const names = Object.fromEntries(
      Object.entries({
        ...ctx.user.user_metadata?.account_nicknames,
        [accountId]: normalizedNickname,
      }).filter(([, name]) => name)
    );
    const { error: saveError } = await saveMovedSettings({ client: ctx.supabase, user: ctx.user }, { account_nicknames: names });
    if (saveError) {
      return NextResponse.json({ error: 'Failed to update account nickname.' }, { status: 500 });
    }
    // Other pages show it when next opened; the open one updates itself
    revalidatePath('/', 'layout');
    return NextResponse.json({ account: { id: accountId, nickname: normalizedNickname } });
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

  // Other pages show it when next opened; the open one updates itself

  revalidatePath('/', 'layout');

  return NextResponse.json({ account: data });
}
