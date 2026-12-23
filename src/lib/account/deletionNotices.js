import { isAdmin } from '@/lib/admin/access';
import { sendPushToUser } from '@/lib/push/sendPush';
import { deletionRequestOf } from './deleteAccount';

export const nameOf = (user) =>
  user?.user_metadata?.full_name || user?.email?.split('@')[0] || 'A member';

/** Every member, page by page (the list is small; this runs only on a request or for the admin). */
export async function allUsers(admin) {
  const users = [];
  for (let page = 1; page <= 10; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) break;
    users.push(...data.users);
    if (data.users.length < 1000) break;
  }
  return users;
}

/** Tells the member and the admin that a request was made or withdrawn. Never throws. */
export async function noticeDeletionRequest({ admin, user, requested, send = sendPushToUser }) {
  const toMember = requested
    ? {
        title: 'Account deletion requested',
        body: 'Your account will be deleted within 30 days. You can cancel in Settings.',
      }
    : { title: 'Deletion request cancelled', body: 'Your account stays as it is.' };
  const toAdmin = requested
    ? { title: 'Account deletion request', body: `${nameOf(user)} asked to delete their account.` }
    : { title: 'Deletion request cancelled', body: `${nameOf(user)} cancelled their request.` };

  try {
    await send({ userId: user.id, url: '/settings', ...toMember });
    if (isAdmin(user)) return;
    const adminUser = (await allUsers(admin)).find((member) => isAdmin(member));
    if (adminUser) await send({ userId: adminUser.id, url: '/admin', ...toAdmin });
  } catch (error) {
    console.error('[deletion notice]', error?.message);
  }
}

/** The last word to a member, sent to their phones just before their account goes. */
export async function noticeAccountDeleted({ userId, send = sendPushToUser }) {
  try {
    await send({
      userId,
      url: '/login',
      title: 'Account deleted',
      body: 'Your UnifiedWealth account and its data have been deleted, as you asked.',
    });
  } catch (error) {
    console.error('[deletion notice]', error?.message);
  }
}

/** Bell items: the member's own request, and for the admin, everyone else's. */
export async function deletionBellItems({ admin, user }) {
  const items = [];
  const own = deletionRequestOf(user);
  if (own) {
    items.push({
      id: `deletion-${own}`,
      category: 'alert',
      title: 'Account deletion requested',
      detail: 'Your account will be deleted within 30 days. Cancel in Settings if you change your mind.',
      timestamp: own,
      href: '/settings',
      priority: 'high',
    });
  }
  if (admin && isAdmin(user)) {
    for (const member of await allUsers(admin)) {
      const at = deletionRequestOf(member);
      if (!at || member.id === user.id) continue;
      items.push({
        id: `deletion-${member.id}-${at}`,
        category: 'alert',
        title: `${nameOf(member)} asked to delete their account`,
        detail: 'Open Admin to delete it',
        timestamp: at,
        href: '/admin',
        priority: 'high',
      });
    }
  }
  return items;
}
