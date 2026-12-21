import { notFound } from 'next/navigation';
import { isAdmin } from '@/lib/admin/access';
import { loadAdminOverview } from '@/lib/admin/members';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { AdminView } from './AdminView';

/** Server component: checks the admin before reading anything. */
export async function AdminLoader() {
  const ctx = await getAuthenticatedContext();
  if (!isAdmin(ctx.user)) notFound();

  let overview = null;
  try {
    const admin = createAdminClient();
    if (admin) overview = await loadAdminOverview(admin);
  } catch (error) {
    console.error('[admin]', error.message);
  }
  return <AdminView overview={overview} selfId={ctx.user.id} />;
}
