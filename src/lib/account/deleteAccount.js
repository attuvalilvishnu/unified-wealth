/**
 * Account deletion happens on request: the member asks in Settings, and the admin deletes it from
 * the Admin page. The request lives in app_metadata, which only the server can change.
 */

/** Sent in the browser when a request is made or withdrawn, so an open Admin page shows it. */
export const DELETION_REQUEST_EVENT = 'uw:deletion-request';

/** When the member asked for their account to be deleted, or null. */
export function deletionRequestOf(user) {
  return user?.app_metadata?.deletion_requested_at || null;
}

/** Records (or with requested false, withdraws) the member's request. */
export async function setDeletionRequest(admin, user, requested, now = new Date()) {
  const requestedAt = requested ? now.toISOString() : null;
  // Supabase merges app_metadata key by key, so this leaves the rest as it is.
  const { error } = await admin.auth.admin.updateUserById(user.id, {
    app_metadata: { deletion_requested_at: requestedAt },
  });
  if (error) throw new Error('Could not save your request. Try again in a minute.');
  return requestedAt;
}

/**
 * Deletes a member for good. Their brokerage links are removed at SnapTrade first, while we still
 * know who they are there; then their sign-in is deleted, which removes every row they own
 * (profile, connections, accounts, holdings, transactions, messages, alerts) through the
 * database's "on delete cascade".
 */
export async function deleteAccount({ admin, userId, snaptrade = null, beforeDelete = null }) {
  if (!admin || !userId) throw new Error('Cannot delete the account right now.');

  const { data: link, error: linkError } = await admin
    .from('snaptrade_users')
    .select('snaptrade_user_id')
    .eq('user_id', userId)
    .maybeSingle();
  if (linkError) throw new Error('Cannot delete the account right now. Try again in a minute.');

  if (link?.snaptrade_user_id && snaptrade) {
    try {
      await snaptrade.authentication.deleteSnapTradeUser({ userId: link.snaptrade_user_id });
    } catch (err) {
      const status = err?.status ?? err?.response?.status;
      // Already gone there is fine; anything else stops here, so no brokerage link is left behind.
      if (status !== 404) {
        throw new Error('Could not remove the brokerage links at SnapTrade. Nothing was deleted.');
      }
    }
  }

  // Last moment the member can still be reached (their phones are forgotten with the account).
  if (beforeDelete) await beforeDelete();
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) throw new Error('Could not delete the account. Try again in a minute.');
}
