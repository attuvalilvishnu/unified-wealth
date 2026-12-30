import { NextResponse } from 'next/server';
import { loggedJob } from '@/lib/swing/jobLog';
import { loadStrategyPrices } from '@/lib/swing/data';
import {
  easternToday,
  paperAlert,
  paperEventsOn,
  paperReport,
  readSwingPaper,
  storedSwingPaper,
} from '@/lib/swing/paper';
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
 * After the close (4:10 to 6 PM in New York), sends each member paper trading with alerts on the
 * paper buys and sells made at today's close, once a day. A day the market was closed has no
 * close of its own, so nothing is sent.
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
  if (minute < 16 * 60 + 10 || minute > 18 * 60) {
    return NextResponse.json({ ok: true, sent: 0, reason: 'Not just after the close.' });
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
  const today = easternToday(now);
  const trading = users.filter((u) => {
    const s = readSwingPaper(u);
    return canViewPaperTrading(u) && s.start && s.alerts && s.lastAlerted !== today;
  });
  if (trading.length === 0) return NextResponse.json({ ok: true, sent: 0 });

  const prices = await loadStrategyPrices();
  let sent = 0;
  for (const user of trading) {
    const settings = readSwingPaper(user);
    const alert = paperAlert(paperEventsOn(paperReport(prices, settings.start), today));
    if (alert) {
      const result = await sendPushToUser({ userId: user.id, ...alert, url: '/signals' });
      sent += result.sent;
    }
    // Marked as done for today either way, so the second call of the day sends nothing again
    const latest = await loadMovedSettings(admin, user);
    await saveMovedSettings(
      { client: admin, user: latest, admin: true },
      { swing_paper: storedSwingPaper({ ...readSwingPaper(latest), lastAlerted: today }) },
    );
  }
  return NextResponse.json({ ok: true, sent });
}

// Each run is recorded for the paper-trading reviews (migration 0032)
export const POST = loggedJob('swing', run);
