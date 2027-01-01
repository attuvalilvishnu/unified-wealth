import { isAdmin } from './access';

/**
 * Live prices (the dashboard every 10 seconds, with fresh prices from the server) are by the
 * admin's OK, so the price service is asked little. The admin has them; a member asks on the
 * Settings page, and the admin approves, declines or turns them off on the Admin page. The answer
 * lives in app_metadata, which only the server can change.
 */

const STATUSES = ['requested', 'approved', 'declined'];

/** 'admin', 'approved', 'requested', 'declined' or 'none'. */
export function liveStatusOf(user) {
  if (!user) return 'none';
  if (isAdmin(user)) return 'admin';
  const status = user.app_metadata?.live_prices;
  return STATUSES.includes(status) ? status : 'none';
}

/** Whether the member gets live prices: the admin, or one the admin approved. */
export function hasLivePrices(user) {
  const status = liveStatusOf(user);
  return status === 'admin' || status === 'approved';
}

/** When the member last asked, or was answered. */
export function liveAtOf(user) {
  return user?.app_metadata?.live_prices_at || null;
}

/** Saves a status (null to clear it). Throws a plain message. */
export async function saveLiveStatus(admin, userId, status, now = new Date()) {
  // Supabase merges app_metadata key by key, so this leaves the rest as it is
  const { error } = await admin.auth.admin.updateUserById(userId, {
    app_metadata: { live_prices: status, live_prices_at: status ? now.toISOString() : null },
  });
  if (error) throw new Error('Could not save that. Try again in a minute.');
}

/** The status after the member asks: waiting, unless they have them already. */
export function afterAsking(status) {
  return status === 'approved' || status === 'admin' ? status : 'requested';
}

/**
 * The status after the admin answers: approved; or without approval, declined while it waited,
 * else turned off (cleared).
 */
export function afterAnswer(status, approve) {
  if (approve) return 'approved';
  return status === 'requested' ? 'declined' : null;
}
