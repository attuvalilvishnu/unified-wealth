import { isAdmin } from './access';

/**
 * Linking a brokerage is by the admin's OK. A member asks; the admin approves or declines on the
 * Admin page. The answer lives in app_metadata, which only the server can change. Members who
 * already have a brokerage linked, and the admin, need no OK.
 */

/** 'allowed', 'requested', 'declined' or 'none'. */
export function brokerAccessOf(user, { hasConnection = false } = {}) {
  if (!user) return 'none';
  if (hasConnection || isAdmin(user)) return 'allowed';
  const access = user.app_metadata?.broker_access;
  if (access === 'approved') return 'allowed';
  if (access === 'requested' || access === 'declined') return access;
  return 'none';
}

/** When the member last asked, or was answered: shown on the Admin page. */
export function brokerAccessAtOf(user) {
  return user?.app_metadata?.broker_access_at || null;
}

/** Saves 'requested', 'approved' or 'declined' for the member. */
export async function setBrokerAccess(admin, userId, access, now = new Date()) {
  if (!['requested', 'approved', 'declined'].includes(access)) throw new Error('Unknown answer.');
  // Supabase merges app_metadata key by key, so this leaves the rest as it is.
  const { error } = await admin.auth.admin.updateUserById(userId, {
    app_metadata: { broker_access: access, broker_access_at: now.toISOString() },
  });
  if (error) throw new Error('Could not save that. Try again in a minute.');
  return access;
}

/** Takes the member's request back: as if they had never asked. */
export async function withdrawBrokerAccess(admin, userId) {
  const { error } = await admin.auth.admin.updateUserById(userId, {
    app_metadata: { broker_access: null, broker_access_at: null },
  });
  if (error) throw new Error('Could not take the request back. Try again in a minute.');
  return 'none';
}

/** Whether the member has a SnapTrade link of any kind, read with their own session. */
export async function hasBrokerConnection(supabase, userId) {
  const { count, error } = await supabase
    .from('brokerage_connections')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('provider', 'snaptrade');
  if (error) throw new Error('Could not check your brokerage links.');
  return (count || 0) > 0;
}
