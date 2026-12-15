import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';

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

  const transactionId =
    typeof body?.transactionId === 'string' ? body.transactionId.trim() : '';
  if (!transactionId || typeof body?.isTransferExcluded !== 'boolean') {
    return NextResponse.json(
      { error: 'transactionId and boolean isTransferExcluded are required.' },
      { status: 400 }
    );
  }

  const { data, error } = await ctx.supabase
    .from('transactions')
    .update({ is_transfer_excluded: body.isTransferExcluded })
    .eq('id', transactionId)
    .eq('user_id', ctx.user.id)
    .select('id, is_transfer_excluded')
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: 'Failed to update transaction transfer flag.' },
      { status: error?.code === 'PGRST116' ? 404 : 500 }
    );
  }

  return NextResponse.json({ transaction: data });
}
