import { NextResponse } from 'next/server';
import { loggedJob } from '@/lib/swing/jobLog';
import {
  intradayAlert,
  intradayEventsAfter,
  intradayReport,
  loadIntradayBars,
} from '@/lib/swing/intraday';
import { readSwingPaper, storedSwingPaper } from '@/lib/swing/paper';
import { loadPushUsers } from '@/lib/push/pushUsers';
import { sendPushToUser } from '@/lib/push/sendPush';
import { createAdminClient } from '@/lib/supabase/admin';
import { loadMovedSettings, saveMovedSettings } from '@/lib/supabase/userSettings';
import { canViewPaperTrading } from '@/lib/trading/access';

export const maxDuration = 120;

// The minute of the day in New York
const easternMinute = (now) => {
  const [h, m] = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/New_York',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(new Date(now))
    .split(':')
    .map(Number);
  return h * 60 + m;
};

/**
 * Every 5 minutes while the market is open (10:00 AM to 4:10 PM in New York; nothing can buy
 * before the opening range ends at 10), sends each member paper trading intraday with alerts on
 * the paper buys and sells made since the last alert.
 */
async function run(request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret)
    return NextResponse.json({ error: 'CRON_SECRET is not configured.' }, { status: 503 });
  if (request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const now = Date.now();
  const minute = easternMinute(now);
  if (minute < 10 * 60 || minute > 16 * 60 + 10) {
    return NextResponse.json({ ok: true, sent: 0, reason: 'The market is not open.' });
  }
  const admin = createAdminClient();
  if (!admin)
    return NextResponse.json(
      { error: 'Supabase admin client is not configured.' },
      { status: 503 },
    );

  let users;
  try {
    users = await loadPushUsers(admin);
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
  const trading = users.filter((u) => {
    const s = readSwingPaper(u);
    return canViewPaperTrading(u) && s.intradayStart && s.intradayAlerts;
  });
  if (trading.length === 0) return NextResponse.json({ ok: true, sent: 0 });

  const bars = await loadIntradayBars(now);
  let sent = 0;
  for (const user of trading) {
    const settings = readSwingPaper(user);
    const report = intradayReport(bars, settings.intradayStart);
    const events = intradayEventsAfter(report, settings.intradayLastAlerted);
    if (events.length === 0) continue;
    const alert = intradayAlert(events);
    const result = await sendPushToUser({
      userId: user.id,
      ...alert,
      url: '/signals?tab=intraday',
    });
    sent += result.sent;
    // The latest bar alerted, so the next run sends only what came after it
    const latest = await loadMovedSettings(admin, user);
    await saveMovedSettings(
      { client: admin, user: latest, admin: true },
      {
        swing_paper: storedSwingPaper({
          ...readSwingPaper(latest),
          intradayLastAlerted: events.at(-1).time,
        }),
      },
    );
  }
  return NextResponse.json({ ok: true, sent });
}

// Each run is recorded for the paper-trading reviews (migration 0032)
export const POST = loggedJob('swing-intraday', run);
