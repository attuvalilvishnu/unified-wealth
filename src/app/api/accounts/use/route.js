import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { ACCOUNT_USES } from '@/lib/portfolio/accountLabel';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { saveMovedSettings } from '@/lib/supabase/userSettings';

/** Saves whether an account is for trading or only holds cash. Kept with the login. */
export async function PATCH(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const accountId = typeof body?.accountId === 'string' ? body.accountId.trim() : '';
  if (!accountId || !ACCOUNT_USES.includes(body.use)) {
    return NextResponse.json({ error: 'accountId and use are required.' }, { status: 400 });
  }

  const { data: accounts, error: loadError } = await ctx.supabase
    .from('investment_accounts')
    .select('id')
    .eq('user_id', ctx.user.id);
  if (loadError) {
    return NextResponse.json({ error: 'Could not save your choice.' }, { status: 500 });
  }
  const ids = new Set((accounts || []).map((row) => row.id));
  if (!ids.has(accountId)) {
    return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
  }

  // Choices for accounts that no longer exist are dropped.
  const uses = Object.fromEntries(
    Object.entries({ ...ctx.user.user_metadata?.account_uses, [accountId]: body.use }).filter(
      ([id]) => ids.has(id)
    )
  );
  const { error } = await saveMovedSettings({ client: ctx.supabase, user: ctx.user }, { account_uses: uses });
  if (error) {
    return NextResponse.json({ error: 'Could not save your choice.' }, { status: 500 });
  }
  // Other pages show it when next opened; the open one updates itself
  revalidatePath('/', 'layout');
  return NextResponse.json({ accountId, use: body.use });
}
