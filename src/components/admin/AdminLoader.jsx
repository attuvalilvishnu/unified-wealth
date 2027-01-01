import { notFound } from 'next/navigation';
import { isAdmin } from '@/lib/admin/access';
import { loadScheduledJobs, readDefaultLowCashTime } from '@/lib/admin/appSettings';
import { loadAdminOverview } from '@/lib/admin/members';
import { listFundDetails } from '@/lib/market/fundDetails';
import { DEFAULT_LOW_CASH_TIME } from '@/lib/push/alertSchedule';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { AdminView } from './AdminView';

/** Server component: checks the admin before reading anything. */
export async function AdminLoader() {
  const ctx = await getAuthenticatedContext();
  if (!isAdmin(ctx.user)) notFound();

  let overview = null;
  let schedule = { jobs: null, defaultLowCashTime: DEFAULT_LOW_CASH_TIME };
  let funds = [];
  try {
    const admin = createAdminClient();
    if (admin) {
      const [members, jobs, defaultLowCashTime, fundRows] = await Promise.all([
        loadAdminOverview(admin),
        loadScheduledJobs(admin).catch(() => null),
        readDefaultLowCashTime(admin).catch(() => DEFAULT_LOW_CASH_TIME),
        listFundDetails(admin).catch(() => []),
      ]);
      funds = fundRows;
      overview = members;
      schedule = { jobs, defaultLowCashTime };
    }
  } catch (error) {
    console.error('[admin]', error.message);
  }
  return <AdminView overview={overview} schedule={schedule} selfId={ctx.user.id} funds={funds} />;
}
