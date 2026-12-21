import { NextResponse } from 'next/server';
import { isFourOClock, marketBell } from '@/lib/market/marketHours';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { loadDaySummary, lowCashMessage } from '@/lib/push/dailyAlerts';
import { loadPushUsers } from '@/lib/push/pushUsers';
import { sendPushToUser } from '@/lib/push/sendPush';
import { createAdminClient } from '@/lib/supabase/admin';

// A later message would no longer be news.
const LATEST_MINUTES = 30;
const SUMMARY_TIMEOUT_MS = 20000;

const within = (promise, ms) => {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, ms, null);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

/**
 * Called when the market opens and closes. Tells everyone who asked for it, at the end of the day
 * with how their investments did, and at 4 p.m. warns of a recurring buy without enough cash.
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
  const bell = marketBell(now, LATEST_MINUTES);
  const checkCash = isFourOClock(now, LATEST_MINUTES);
  if (!bell && !checkCash) {
    return NextResponse.json({ ok: true, sent: 0, reason: 'The market did not just open or close.' });
  }

  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json({ error: 'Supabase admin client is not configured.' }, { status: 503 });
  }

  let users;
  try {
    users = await loadPushUsers(admin);
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }

  const sendBell = async (user, loading) => {
    if (!bell || user.user_metadata?.market_alerts !== true) return 0;
    // The message goes out without the summary when that cannot be made in time.
    const summary = bell.dayDone
      ? await within(loading.then((data) => loadDaySummary(data, now)), SUMMARY_TIMEOUT_MS).catch(() => null)
      : null;
    const { sent } = await sendPushToUser({
      userId: user.id,
      title: bell.title,
      body: summary || bell.body,
      url: '/dashboard',
      // Delivered right away, even to a sleeping phone, and dropped if it is off for long.
      delivery: { urgency: 'high', TTL: LATEST_MINUTES * 60 },
    });
    return sent;
  };

  const sendLowCash = async (user, loading) => {
    if (!checkCash) return 0;
    const message = lowCashMessage(await loading, now);
    if (!message) return 0;
    const { sent } = await sendPushToUser({ userId: user.id, kind: 'low_cash', ...message });
    return sent;
  };

  const results = await Promise.allSettled(
    users.flatMap((user) => {
      const loading =
        checkCash || bell?.dayDone
          ? loadPortalPortfolioData({ configured: true, supabase: admin, user })
          : Promise.resolve(null);
      return [sendBell(user, loading), sendLowCash(user, loading)];
    })
  );
  for (const { reason } of results) {
    if (reason) console.error('[api/cron/market-hours]', reason);
  }
  return NextResponse.json({
    ok: true,
    sent: results.reduce((sum, { value }) => sum + (value || 0), 0),
  });
}
