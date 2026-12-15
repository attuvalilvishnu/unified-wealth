import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { createSnapTradeClient, getSnapTradeConfig, isAuthorizedForSnapTrade } from '@/lib/snaptrade/client';
import { resolveSnapTradeAuthParams } from '@/lib/snaptrade/sync';

export async function DELETE(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body = {};
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const connectionId = typeof body.connectionId === 'string' ? body.connectionId : '';
  if (!connectionId) {
    return NextResponse.json({ error: 'connectionId is required.' }, { status: 400 });
  }

  const { data: connection, error: fetchErr } = await ctx.supabase
    .from('brokerage_connections')
    .select('*')
    .eq('id', connectionId)
    .eq('user_id', ctx.user.id)
    .maybeSingle();

  if (fetchErr || !connection) {
    return NextResponse.json({ error: 'Connection not found.' }, { status: 404 });
  }

  if (
    connection.provider === 'snaptrade' &&
    connection.external_connection_id &&
    getSnapTradeConfig().configured &&
    isAuthorizedForSnapTrade(ctx.user)
  ) {
    try {
      const snaptrade = createSnapTradeClient();
      const authParams = await resolveSnapTradeAuthParams({ userId: ctx.user.id, snaptrade });
      await snaptrade.connections.deleteConnection({
        ...authParams,
        connectionId: connection.external_connection_id,
      });
    } catch {
      // Proceed with local disconnect if remote authorization was already revoked.
    }
  }

  const { error: updateErr } = await ctx.supabase
    .from('brokerage_connections')
    .update({
      connection_status: 'disconnected',
      last_error_message: null,
    })
    .eq('id', connection.id)
    .eq('user_id', ctx.user.id);

  if (updateErr) {
    return NextResponse.json({ error: 'Failed to update connection status.' }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
