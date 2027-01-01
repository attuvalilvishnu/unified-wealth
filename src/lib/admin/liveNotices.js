import { isAdmin } from '@/lib/admin/access';
import { allUsers, nameOf } from '@/lib/account/deletionNotices';
import { sendPushToUser } from '@/lib/push/sendPush';
import { liveAtOf, liveStatusOf } from './liveAccess';

/**
 * Asking for live prices, and the admin's answers, as phone notices and bell items: the admin
 * hears of each request, and the member of each answer.
 */

/** Tells the admin a member asked for live prices, or took the request back. Never throws. */
export async function noticeLiveRequest({ admin, user, requested, send = sendPushToUser }) {
  if (!admin || isAdmin(user)) return;
  try {
    const adminUser = (await allUsers(admin)).find((member) => isAdmin(member));
    if (!adminUser) return;
    await send({
      userId: adminUser.id,
      url: '/admin',
      ...(requested
        ? { title: 'Live prices request', body: `${nameOf(user)} asks for live prices.` }
        : { title: 'Live prices request withdrawn', body: `${nameOf(user)} took back their request for live prices.` }),
    });
  } catch (error) {
    console.error('[live notice]', error?.message);
  }
}

/** Tells the member the admin's answer: 'approved', 'declined' or null (turned off). Never throws. */
export async function noticeLiveAnswer({ userId, status, send = sendPushToUser }) {
  const message =
    status === 'approved'
      ? { title: 'Live prices are on', body: 'Your dashboard now updates every 10 seconds while the market is open.' }
      : status === 'declined'
        ? { title: 'Live prices not approved', body: 'The admin did not approve live prices for now. You can ask again in Settings.' }
        : { title: 'Live prices are off', body: 'Your dashboard updates every 5 minutes again. You can ask again in Settings.' };
  try {
    await send({ userId, url: status === 'approved' ? '/dashboard' : '/settings', ...message });
  } catch (error) {
    console.error('[live notice]', error?.message);
  }
}

/** Bell items: for the admin, every member waiting for live prices. */
export async function liveBellItems({ admin, user }) {
  if (!admin || !isAdmin(user)) return [];
  const items = [];
  for (const member of await allUsers(admin)) {
    const at = liveAtOf(member);
    if (member.id === user.id || liveStatusOf(member) !== 'requested' || !at) continue;
    items.push({
      id: `live-ask-${member.id}-${String(at).slice(0, 19)}`,
      category: 'alert',
      title: `${nameOf(member)} asks for live prices`,
      detail: 'Open Admin to approve or decline',
      timestamp: at,
      href: '/admin',
      priority: 'high',
    });
  }
  return items;
}
