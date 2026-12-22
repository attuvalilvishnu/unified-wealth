import { NextResponse } from 'next/server';
import { isEasternTime, marketHoursOn } from '@/lib/market/marketHours';
import { marketDayOf } from '@/lib/portfolio/dayChange';
import { readDefaultLowCashTime } from '@/lib/admin/appSettings';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { alertsOff } from '@/lib/push/alertKinds';
import { LOW_CASH_STEP, lowCashTimeOf } from '@/lib/push/alertSchedule';
import { readRecurringStatus } from '@/lib/portfolio/recurringPurchases';
import { lowCashMessage } from '@/lib/push/dailyAlerts';
import { loadPushUsers } from '@/lib/push/pushUsers';
import { sendPushToUser } from '@/lib/push/sendPush';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Called every 15 minutes. On a market day, warns each member at the time they chose (else the
 * admin's default, 8:30 a.m. unless changed) of a recurring buy that day without enough cash.
 */
export async function POST(request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) {
    return NextResponse.json({ error: 'CRON_SECRET is not configured.' }, { status: 503 });
  }
  if (request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const now = Date.now();
  const today = marketDayOf(now);
  if (!marketHoursOn('canada', today) && !marketHoursOn('us', today)) {
    return NextResponse.json({ ok: true, sent: 0, reason: 'No market is open today.' });
  }

  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: 'Supabase admin client is not configured.' },
      { status: 503 },
    );
  }

  let users;
  let fallback;
  try {
    [users, fallback] = await Promise.all([loadPushUsers(admin), readDefaultLowCashTime(admin)]);
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
  const due = users.filter(
    (user) =>
      !alertsOff(user).includes('low_cash') &&
      isEasternTime(now, lowCashTimeOf(user, fallback), LOW_CASH_STEP),
  );

  const results = await Promise.allSettled(
    due.map(async (user) => {
      const data = await loadPortalPortfolioData({ configured: true, supabase: admin, user });
      // Leaving out the recurring buys the member marked paused.
      const statuses = readRecurringStatus(user.user_metadata?.recurring_status);
      const message = lowCashMessage({ ...data, statuses }, now);
      if (!message) return 0;
      const { sent } = await sendPushToUser({ userId: user.id, kind: 'low_cash', ...message });
      return sent;
    }),
  );
  for (const { reason } of results) {
    if (reason) console.error('[api/cron/low-cash]', reason);
  }
  return NextResponse.json({
    ok: true,
    checked: due.length,
    sent: results.reduce((sum, { value }) => sum + (value || 0), 0),
  });
}
