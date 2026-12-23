import { isAdmin } from './access';
import { brokerRequestsOf, idsByStatus, wantedIdsOf } from './brokerageChoices';

export {
  BROKERAGE_CHOICES,
  brokerageNameOf,
  brokerRequestsOf,
  idsByStatus,
  snapTradeSlugOf,
  wantedBrokerageText,
  wantedIdsOf,
} from './brokerageChoices';

/**
 * Linking a brokerage is by the admin's OK, brokerage by brokerage. A member asks for one or more;
 * the admin approves or declines each on the Admin page. The answers live in app_metadata, which
 * only the server can change. Members who already have a brokerage linked, and the admin, need no
 * OK and may link any.
 */

/**
 * 'allowed' once any brokerage is approved; else 'requested' while any is waiting, 'declined'
 * when all were declined, or 'none'.
 */
export function brokerAccessOf(user, { hasConnection = false } = {}) {
  if (!user) return 'none';
  if (hasConnection || isAdmin(user)) return 'allowed';
  const { requests, any } = brokerRequestsOf(user.app_metadata);
  if (any) return 'allowed';
  const { requested, approved, declined } = idsByStatus(requests);
  if (approved.length > 0) return 'allowed';
  if (requested.length > 0) return 'requested';
  if (declined.length > 0) return 'declined';
  return 'none';
}

/**
 * Which brokerages the member may link: null for any (the admin, a member with a link already, an
 * approval covering all, or "Another brokerage" approved), else the approved ids (maybe none).
 */
export function connectableOf(user, { hasConnection = false } = {}) {
  if (!user) return [];
  if (hasConnection || isAdmin(user)) return null;
  const { requests, any } = brokerRequestsOf(user.app_metadata);
  if (any) return null;
  const { approved } = idsByStatus(requests);
  return approved.includes('other') ? null : approved;
}

/** When the member last asked, or was answered: shown on the Admin page. */
export function brokerAccessAtOf(user) {
  return user?.app_metadata?.broker_access_at || null;
}

/** Saves the requests, with a short summary kept for older readers. Throws a plain message. */
async function saveRequests(admin, userId, requests, now) {
  const { requested, approved, declined } = idsByStatus(requests);
  const summary =
    requested.length > 0 ? 'requested' : approved.length > 0 ? 'approved' : declined.length > 0 ? 'declined' : null;
  // Supabase merges app_metadata key by key, so this leaves the rest as it is.
  const { error } = await admin.auth.admin.updateUserById(userId, {
    app_metadata: {
      broker_requests: requests,
      broker_access: summary,
      broker_access_at: Object.keys(requests).length > 0 ? now.toISOString() : null,
      broker_wanted: null,
    },
  });
  if (error) throw new Error('Could not save that. Try again in a minute.');
}

/**
 * The member asks for brokerages; any already waiting or approved stay as they are, a declined one
 * is asked for again. Returns the ids newly asked for.
 */
export async function askForBrokerages(admin, user, wanted, now = new Date()) {
  const { requests } = brokerRequestsOf(user.app_metadata);
  const asked = wantedIdsOf(wanted).filter((id) => requests[id] !== 'requested' && requests[id] !== 'approved');
  if (asked.length === 0) return [];
  await saveRequests(admin, user.id, { ...requests, ...Object.fromEntries(asked.map((id) => [id, 'requested'])) }, now);
  return asked;
}

/** The member takes back waiting requests: the ones named, or all. Returns the ids taken back. */
export async function withdrawBrokerages(admin, user, wanted = null, now = new Date()) {
  const { requests } = brokerRequestsOf(user.app_metadata);
  const waiting = idsByStatus(requests).requested;
  const taken = wanted ? wantedIdsOf(wanted).filter((id) => waiting.includes(id)) : waiting;
  if (taken.length === 0) return [];
  const next = Object.fromEntries(Object.entries(requests).filter(([id]) => !taken.includes(id)));
  await saveRequests(admin, user.id, next, now);
  return taken;
}

/**
 * The admin approves or declines brokerages the member asked for: the ones named, or every one
 * waiting. A declined one can be approved later. Returns the ids answered.
 */
export async function answerBrokerages(admin, member, approve, wanted = null, now = new Date()) {
  const { requests } = brokerRequestsOf(member.app_metadata);
  const { requested, declined } = idsByStatus(requests);
  const open = approve ? [...requested, ...declined] : requested;
  const answered = wanted ? wantedIdsOf(wanted).filter((id) => open.includes(id)) : requested;
  if (answered.length === 0) return [];
  const status = approve ? 'approved' : 'declined';
  await saveRequests(admin, member.id, { ...requests, ...Object.fromEntries(answered.map((id) => [id, status])) }, now);
  return answered;
}

/** Whether the member has a SnapTrade link still in place (not disconnected), read with their own session. */
export async function hasBrokerConnection(supabase, userId) {
  const { count, error } = await supabase
    .from('brokerage_connections')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('provider', 'snaptrade')
    // A disconnected link no longer counts: the member asks again.
    .neq('connection_status', 'disconnected');
  if (error) throw new Error('Could not check your brokerage links.');
  return (count || 0) > 0;
}
