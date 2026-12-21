import { isAdmin } from '@/lib/admin/access';

/** Who may open the private Paper Trading page (server-only): the admin alone. */
export function canViewPaperTrading(user, env = process.env) {
  return isAdmin(user, env);
}
