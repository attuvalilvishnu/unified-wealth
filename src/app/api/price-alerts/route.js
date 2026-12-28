import { NextResponse } from 'next/server';
import { fetchLiveQuotesBatch } from '@/lib/market/instrumentMarketData';
import { MAX_PRICE_ALERTS, pctBetween, readPriceAlerts } from '@/lib/portfolio/priceAlerts';
import { readWatchlist } from '@/lib/portfolio/watchlist';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { saveMovedSettings } from '@/lib/supabase/userSettings';

const fail = (error, status) => NextResponse.json({ error }, { status });

/** Saves the alerts. Their investments are on the watchlist, and stay there without an alert. */
async function save(ctx, alerts, watchlist) {
  const { error } = await saveMovedSettings({ client: ctx.supabase, user: ctx.user }, { price_alerts: alerts, watchlist });
  return error
    ? fail('Could not save the price alert.', 500)
    : NextResponse.json({ priceAlerts: alerts, watchlist });
}

/** Adds alerts. Whether each waits for a rise or a drop follows from the price right now. */
export async function POST(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) return fail('Supabase is not configured.', 503);
  if (!ctx.user) return fail('Unauthorized', 401);

  const body = await request.json().catch(() => null);
  const symbol = String(body?.symbol || '').trim().toUpperCase();
  // `pct` is the change it was picked as, only to show it.
  const wanted = (Array.isArray(body?.alerts) ? body.alerts : []).map((alert) => ({
    price: Number(alert?.price),
    pct: Number(alert?.pct) || null,
  }));
  if (
    !/^[A-Z0-9.\-^=]{1,20}$/.test(symbol) ||
    wanted.length === 0 ||
    !wanted.every(({ price, pct }) => price > 0 && price <= 1e7 && Math.abs(pct) < 1e5)
  ) {
    return fail('Enter a price above zero.', 400);
  }

  const quote = (await fetchLiveQuotesBatch([symbol]))[symbol];
  if (!quote || quote.currency !== body.currency) {
    return fail('There is no live price for this investment right now.', 422);
  }

  const alerts = readPriceAlerts(ctx.user);
  const before = alerts.length;
  for (const { price: exact, pct } of wanted) {
    const price = Number(exact.toFixed(exact < 1 ? 6 : 2));
    if (price === quote.price) return fail('That is the price right now.', 400);
    const when = price < quote.price ? 'below' : 'above';
    // One that is already there is not added twice.
    if (alerts.some((a) => a.symbol === symbol && a.price === price && a.when === when)) continue;
    alerts.push({
      id: crypto.randomUUID().slice(0, 8),
      symbol,
      currency: quote.currency,
      when,
      price,
      pct: pct || pctBetween(quote.price, price),
    });
  }
  if (alerts.length === before) return fail('You already have this alert.', 400);
  if (alerts.length > MAX_PRICE_ALERTS) {
    return fail(`You can have ${MAX_PRICE_ALERTS} price alerts. Remove one first.`, 400);
  }
  return save(ctx, alerts, [...new Set([...readWatchlist(ctx.user), symbol])]);
}

/** Removes the alert `id`, or every alert of `symbol`. */
export async function DELETE(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) return fail('Supabase is not configured.', 503);
  if (!ctx.user) return fail('Unauthorized', 401);
  const body = await request.json().catch(() => null);
  const { id, symbol } = body || {};
  if (typeof (id ?? symbol) !== 'string') return fail('id or symbol is required.', 400);
  return save(
    ctx,
    readPriceAlerts(ctx.user).filter((alert) =>
      id ? alert.id !== id : alert.symbol !== symbol
    ),
    readWatchlist(ctx.user)
  );
}
