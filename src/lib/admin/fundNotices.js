import { isAdmin } from '@/lib/admin/access';
import { allUsers, nameOf } from '@/lib/account/deletionNotices';
import { sendPushToUser } from '@/lib/push/sendPush';
import { formatSymbol } from '@/utils/format';

/**
 * Fund details as notices to the admin: a member asked for a fund the readers can't fill, or the
 * readers couldn't fill funds (a new one, or the every-two-weeks run).
 */

async function adminIdOf(admin) {
  return (await allUsers(admin)).find((member) => isAdmin(member))?.id || null;
}

/** Tells the admin a member asked for a fund's details. Never throws. */
export async function noticeFundAsk({ admin, user, symbol, send = sendPushToUser }) {
  if (!admin || isAdmin(user)) return;
  try {
    const userId = await adminIdOf(admin);
    if (!userId) return;
    await send({
      userId,
      url: '/admin',
      title: 'Fund details asked for',
      body: `${nameOf(user)} asks for the missing details of ${formatSymbol(symbol)}.`,
    });
  } catch (error) {
    console.error('[fund notice]', error?.message);
  }
}

/** Tells the admin which funds the readers couldn't fill (one notice for all). Never throws. */
export async function noticeFundProblem({ admin, rows, send = sendPushToUser }) {
  if (!admin || !rows?.length) return;
  try {
    const userId = await adminIdOf(admin);
    if (!userId) return;
    const names = rows.slice(0, 3).map((row) => formatSymbol(row.symbol)).join(', ');
    await send({
      userId,
      url: '/admin',
      title: 'Fund details need you',
      body:
        rows.length === 1
          ? `${names} couldn't be filled automatically. Open Admin to see why.`
          : `${rows.length} funds couldn't be filled automatically (${names}${rows.length > 3 ? ', …' : ''}).`,
    });
  } catch (error) {
    console.error('[fund notice]', error?.message);
  }
}
