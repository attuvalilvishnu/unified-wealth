import { NextResponse } from 'next/server';
import { fetchLiveQuotesBatch } from '@/lib/market/instrumentMarketData';
import { isPriceReached, priceAlertMessage, readPriceAlerts } from '@/lib/portfolio/priceAlerts';
import { readWatchlist } from '@/lib/portfolio/watchlist';
import { loadPushUsers } from '@/lib/push/pushUsers';
import { sendPushToUser } from '@/lib/push/sendPush';
import { createAdminClient } from '@/lib/supabase/admin';
import { loadMovedSettings, saveMovedSettings } from '@/lib/supabase/userSettings';

const PRICES_PER_REQUEST = 60;

/** Sends the price alerts that were reached, each once. */
export async function POST(request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) {
    return NextResponse.json({ error: 'CRON_SECRET is not configured.' }, { status: 503 });
  }
  if (request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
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

  const symbols = Array.from(
    new Set(users.flatMap((user) => readPriceAlerts(user).map((alert) => alert.symbol)))
  );
  const quotes = {};
  for (let i = 0; i < symbols.length; i += PRICES_PER_REQUEST) {
    Object.assign(quotes, await fetchLiveQuotesBatch(symbols.slice(i, i + PRICES_PER_REQUEST)));
  }

  let sent = 0;
  for (const user of users) {
    const reached = readPriceAlerts(user).filter((alert) =>
      isPriceReached(alert, quotes[alert.symbol])
    );
    if (reached.length === 0) continue;

    const done = new Set();
    for (const alert of reached) {
      const result = await sendPushToUser({
        userId: user.id,
        ...priceAlertMessage(alert, quotes[alert.symbol]),
        delivery: { urgency: 'high' },
      });
      if (result.sent > 0) done.add(alert.id);
      sent += result.sent;
    }
    if (done.size === 0) continue;

    // Read again, so that an alert added meanwhile is not lost.
    const { data } = await admin.auth.admin.getUserById(user.id);
    if (!data?.user) continue;
    const latest = await loadMovedSettings(admin, data.user);
    const { error } = await saveMovedSettings(
      { client: admin, user: latest, admin: true },
      {
        price_alerts: readPriceAlerts(latest).filter((alert) => !done.has(alert.id)),
        watchlist: readWatchlist(latest),
      }
    );
    if (error) console.error('[api/cron/price-alerts] Could not remove a sent alert:', error);
  }
  return NextResponse.json({ ok: true, sent });
}
