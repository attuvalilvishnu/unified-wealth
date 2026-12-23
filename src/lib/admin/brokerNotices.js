import { isAdmin } from '@/lib/admin/access';
import { allUsers, nameOf } from '@/lib/account/deletionNotices';
import { sendPushToUser } from '@/lib/push/sendPush';
import { brokerRequestsOf, idsByStatus, wantedNamesText } from './brokerageChoices';

/**
 * Asking to link brokerages, and the admin's answers, as phone notices and bell items: the admin
 * hears of each request, and the member of each answer.
 */

/** Tells the admin a member asked for brokerages, or took some back. Never throws. */
export async function noticeBrokerRequest({ admin, user, requested, ids = [], send = sendPushToUser }) {
  if (!admin || isAdmin(user)) return;
  try {
    const adminUser = (await allUsers(admin)).find((member) => isAdmin(member));
    if (!adminUser) return;
    const names = wantedNamesText(ids);
    await send({
      userId: adminUser.id,
      url: '/admin',
      ...(requested
        ? { title: 'Broker access request', body: `${nameOf(user)} asks to link ${names}.` }
        : { title: 'Broker request withdrawn', body: `${nameOf(user)} took back their request for ${names}.` }),
    });
  } catch (error) {
    console.error('[broker notice]', error?.message);
  }
}

/** Tells the member the admin's answer for the brokerages named. Never throws. */
export async function noticeBrokerAnswer({ userId, approved, ids = [], send = sendPushToUser }) {
  const names = wantedNamesText(ids);
  try {
    await send({
      userId,
      url: approved ? '/accounts' : '/dashboard',
      ...(approved
        ? {
            title: 'You can connect a brokerage now',
            body: `The admin approved ${names}. Connect from your profile menu or the Accounts page.`,
          }
        : {
            title: 'Broker access not approved',
            body: `The admin did not approve ${names} for now. You can ask again.`,
          }),
    });
  } catch (error) {
    console.error('[broker notice]', error?.message);
  }
}

/** Bell items: declines for the member, and for the admin, every member with requests waiting. */
export async function brokerBellItems({ admin, user }) {
  const items = [];
  const at = user?.app_metadata?.broker_access_at;
  const { declined } = idsByStatus(brokerRequestsOf(user?.app_metadata).requests);
  if (declined.length > 0 && at) {
    items.push({
      id: `broker-no-${String(at).slice(0, 19)}`,
      category: 'alert',
      title: 'Broker access not approved',
      detail: `The admin did not approve ${wantedNamesText(declined)} for now. You can ask again from your profile menu.`,
      timestamp: at,
      href: '/dashboard',
      priority: 'normal',
    });
  }
  if (admin && isAdmin(user)) {
    for (const member of await allUsers(admin)) {
      if (member.id === user.id) continue;
      const { requested } = idsByStatus(brokerRequestsOf(member.app_metadata).requests);
      const asked = member.app_metadata?.broker_access_at;
      if (requested.length === 0 || !asked) continue;
      items.push({
        id: `broker-ask-${member.id}-${String(asked).slice(0, 19)}`,
        category: 'alert',
        title: `${nameOf(member)} asks to link ${wantedNamesText(requested)}`,
        detail: 'Open Admin to approve or decline',
        timestamp: asked,
        href: '/admin',
        priority: 'high',
      });
    }
  }
  return items;
}
