import { createSnapTradeClient, getSnapTradeConfig } from './client';
import { resolveSnapTradeAuthParams } from './sync';

/**
 * Disconnects one of a member's brokerage links: removes it at SnapTrade, then marks it
 * disconnected here. `db` is the member's own client, or the admin client for the admin page.
 * @returns {Promise<{ ok: true, connection: object } | { ok: false, status: number, error: string }>}
 */
export async function disconnectConnection({ db, userId, connectionId }) {
  const { data: connection, error: fetchErr } = await db
    .from('brokerage_connections')
    .select('*')
    .eq('id', connectionId)
    .eq('user_id', userId)
    .maybeSingle();
  if (fetchErr || !connection) return { ok: false, status: 404, error: 'Connection not found.' };

  if (connection.provider === 'snaptrade' && connection.external_connection_id && getSnapTradeConfig().configured) {
    try {
      const snaptrade = createSnapTradeClient();
      const authParams = await resolveSnapTradeAuthParams({ userId, snaptrade });
      await snaptrade.connections.deleteConnection({ ...authParams, connectionId: connection.external_connection_id });
    } catch {
      // Go on with the local disconnect if SnapTrade already dropped it.
    }
  }

  const { error: updateErr } = await db
    .from('brokerage_connections')
    .update({ connection_status: 'disconnected', last_error_message: null })
    .eq('id', connection.id)
    .eq('user_id', userId);
  if (updateErr) return { ok: false, status: 500, error: 'Failed to update connection status.' };
  return { ok: true, connection };
}
