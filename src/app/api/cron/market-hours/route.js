import { NextResponse } from 'next/server';
import { marketBell } from '@/lib/market/marketHours';
import { sendPushToUser } from '@/lib/push/sendPush';
import { createAdminClient } from '@/lib/supabase/admin';

// A later message would no longer be news.
const LATEST_MINUTES = 30;

/** Tells everyone who asked for it that the market opened or closed. Called at both times. */
export async function POST(request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) {
    return NextResponse.json({ error: 'CRON_SECRET is not configured.' }, { status: 503 });
  }
  if (request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const message = marketBell(Date.now(), LATEST_MINUTES);
  if (!message) {
    return NextResponse.json({ ok: true, sent: 0, reason: 'The market did not just open or close.' });
  }

  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json({ error: 'Supabase admin client is not configured.' }, { status: 503 });
  }
  const { data: rows, error } = await admin.from('push_subscriptions').select('user_id');
  if (error) {
    return NextResponse.json({ error: 'Could not load the devices.' }, { status: 500 });
  }

  const userIds = Array.from(new Set((rows || []).map((row) => row.user_id)));
  const results = await Promise.all(
    userIds.map(async (userId) => {
      const { data } = await admin.auth.admin.getUserById(userId);
      if (data?.user?.user_metadata?.market_alerts !== true) return 0;
      const { sent } = await sendPushToUser({
        userId,
        ...message,
        url: '/dashboard',
        // Delivered right away, even to a sleeping phone, and dropped if it is off for long.
        delivery: { urgency: 'high', TTL: LATEST_MINUTES * 60 },
      });
      return sent;
    })
  );
  return NextResponse.json({ ok: true, sent: results.reduce((sum, sent) => sum + sent, 0) });
}
