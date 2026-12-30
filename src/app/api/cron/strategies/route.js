import { NextResponse } from 'next/server';
import { loggedJob } from '@/lib/swing/jobLog';
import { intradayReport, loadIntradayBars } from '@/lib/swing/intraday';
import { loadSavedDays, saveDays } from '@/lib/swing/history';
import { easternToday, readSwingPaper, storedSwingPaper } from '@/lib/swing/paper';
import { RUN_KEYS, runAlert, runEventsAfter } from '@/lib/swing/runs';
import { loadRunReport } from '@/lib/swing/v2load';
import { sendPushToUser } from '@/lib/push/sendPush';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  loadMovedSettings,
  readMovedSettingRows,
  saveMovedSettings,
  withMovedSettings,
} from '@/lib/supabase/userSettings';
import { canViewPaperTrading } from '@/lib/trading/access';

export const maxDuration = 120;

const RUN_NAMES = {
  'swing-v2a': 'Swing V2A',
  'swing-v2b': 'Swing V2B',
  'swing-v2c': 'Swing V2C',
  'swing-v2d': 'Swing V2D',
  'intraday-v2': 'Intraday V2',
};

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

/** Everyone with paper trading choices saved, with those choices. */
async function loadPaperUsers(admin) {
  const { data, error } = await admin
    .from('user_settings')
    .select('user_id')
    .eq('key', 'swing_paper');
  if (error) throw new Error('Could not load the paper traders.');
  const ids = [...new Set((data || []).map((r) => r.user_id))];
  const users = (
    await Promise.all(ids.map(async (id) => (await admin.auth.admin.getUserById(id)).data?.user))
  ).filter(Boolean);
  const settings = await readMovedSettingRows(
    admin,
    users.map((u) => u.id),
  );
  return users.map((u) => withMovedSettings(u, settings.get(u.id)));
}

/**
 * Every 5 minutes from 9:25 AM to 5 PM in New York on weekdays: for each member's running V2
 * strategy, sends the paper signals, buys, sells, trailing stops and loss limit since the last
 * alert (when its alerts are on), warns once a day when prices could not be read or the rules
 * could not run, and saves the finished days of intraday runs (V1 and V2).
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
  if (minute < 9 * 60 + 25 || minute > 17 * 60) {
    return NextResponse.json({ ok: true, sent: 0, reason: 'Outside the session.' });
  }
  const admin = createAdminClient();
  if (!admin)
    return NextResponse.json(
      { error: 'Supabase admin client is not configured.' },
      { status: 503 },
    );

  let users;
  try {
    users = await loadPaperUsers(admin);
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
  const today = easternToday(now);
  const cache = {};
  let sent = 0;
  let saved = 0;
  // What went wrong, for the run's record: prices not read, rules that could not run, arrival
  // times not kept, days not saved
  const problems = [];
  for (const user of users.filter((u) => canViewPaperTrading(u))) {
    const settings = readSwingPaper(user);
    const changes = {};

    // Intraday V1's finished days
    if (settings.intradayStart) {
      cache.intraday ||= loadIntradayBars(now);
      const past = await loadSavedDays(admin, user.id, 'intraday-v1', settings.intradayStart);
      const { toSave } = intradayReport(await cache.intraday, settings.intradayStart, past, now);
      const result = await saveDays(admin, user.id, 'intraday-v1', settings.intradayStart, toSave);
      saved += result.saved;
      if (result.error)
        problems.push({ run: 'intraday-v1', kind: 'not-saved', message: result.error });
    }

    for (const key of RUN_KEYS) {
      const run = settings.runs[key];
      if (!run.start) continue;
      const send = async (alert) => {
        if (!alert) return;
        const url = key.startsWith('swing-')
          ? `/signals?v=${key.slice(6)}`
          : '/signals?tab=intraday&v=v2';
        sent += (await sendPushToUser({ userId: user.id, ...alert, url })).sent;
      };
      const warnOnce = async (body) => {
        if (run.lastProblem === today) return;
        changes[key] = { ...(changes[key] || {}), lastProblem: today };
        if (run.alerts)
          await send({ title: `Paper trading: ${RUN_NAMES[key]} needs a look`, body });
      };
      try {
        const report = await loadRunReport(key, run, {
          client: admin,
          userId: user.id,
          now,
          cache,
        });
        const missing = report.failed?.length ? report.failed : report.feed?.missing || [];
        const stale = report.feed?.stale || [];
        if (missing.length || stale.length) {
          problems.push({ run: key, kind: 'prices-missing', symbols: [...missing, ...stale] });
          await warnOnce(
            `Prices could not be read for ${[...missing, ...stale].join(', ')}. No paper buys rest on them until they come back.`,
          );
        }
        if (report.arrivals && report.arrivals !== 'recorded') {
          problems.push({ run: key, kind: `arrivals-${report.arrivals}` });
        }
        const events = runEventsAfter(report, run.lastAlerted);
        if (events.length === 0) continue;
        if (run.alerts) await send(runAlert(report, events));
        changes[key] = { ...(changes[key] || {}), lastAlerted: events.at(-1).time };
      } catch (err) {
        problems.push({ run: key, kind: 'rules-failed', message: String(err?.message || err) });
        await warnOnce('The rules could not run just now. The next run tries again in 5 minutes.');
      }
    }

    if (Object.keys(changes).length) {
      // Merged into the latest choices, so a change made meanwhile on the page is kept
      const latest = await loadMovedSettings(admin, user);
      const current = readSwingPaper(latest);
      const runs = { ...current.runs };
      for (const [key, change] of Object.entries(changes)) runs[key] = { ...runs[key], ...change };
      await saveMovedSettings(
        { client: admin, user: latest, admin: true },
        { swing_paper: storedSwingPaper({ ...current, runs }) },
      );
    }
  }
  return NextResponse.json({ ok: true, sent, saved, problems });
}

// Each run is recorded for the paper-trading reviews (migration 0032)
export const POST = loggedJob('paper-strategies', run);
