/** When a member last used the app, kept in app_metadata.last_seen_at. */

/** How often the time is saved at most, so an open app doesn't write on every page. */
export const SEEN_EVERY = 10 * 60 * 1000;

/** True when the saved time is older than SEEN_EVERY, or missing. */
export function seenIsStale(lastSeenAt, now = Date.now()) {
  const at = lastSeenAt ? new Date(lastSeenAt).getTime() : NaN;
  return !Number.isFinite(at) || now - at >= SEEN_EVERY;
}

/** The later of the last sign-in and the last time seen: when the member was last here. */
export function lastActiveOf(user) {
  const times = [user?.last_sign_in_at, user?.app_metadata?.last_seen_at]
    .filter(Boolean)
    .map((value) => new Date(value))
    .filter((date) => Number.isFinite(date.getTime()));
  if (times.length === 0) return null;
  return new Date(Math.max(...times.map((date) => date.getTime()))).toISOString();
}

/** Saves now as the member's last-seen time, unless it was saved in the last SEEN_EVERY. */
export async function noteSeen(admin, user, now = new Date()) {
  if (!admin || !user?.id) return false;
  if (!seenIsStale(user.app_metadata?.last_seen_at, now.getTime())) return false;
  const { error } = await admin.auth.admin.updateUserById(user.id, {
    app_metadata: { last_seen_at: now.toISOString() },
  });
  if (error) throw new Error(error.message);
  return true;
}
