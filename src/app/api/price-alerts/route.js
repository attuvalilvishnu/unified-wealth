import { NextResponse } from 'next/server';
import { fetchLiveQuotesBatch } from '@/lib/market/instrumentMarketData';
import { MAX_PRICE_ALERTS, readPriceAlerts } from '@/lib/portfolio/priceAlerts';
import { getAuthenticatedContext } from '@/lib/supabase/server';

const fail = (error, status) => NextResponse.json({ error }, { status });

async function save(ctx, alerts) {
  const { error } = await ctx.supabase.auth.updateUser({ data: { price_alerts: alerts } });
  return error
    ? fail('Could not save the price alert.', 500)
    : NextResponse.json({ priceAlerts: alerts });
}

/** Adds an alert. Whether it waits for a rise or a drop follows from the price right now. */
export async function POST(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) return fail('Supabase is not configured.', 503);
  if (!ctx.user) return fail('Unauthorized', 401);

  const body = await request.json().catch(() => null);
  const symbol = String(body?.symbol || '').trim().toUpperCase();
  const price = Number(body?.price);
  if (!/^[A-Z0-9.\-^=]{1,20}$/.test(symbol) || !(price > 0) || price > 1e7) {
    return fail('Enter a price above zero.', 400);
  }

  const alerts = readPriceAlerts(ctx.user);
  if (alerts.length >= MAX_PRICE_ALERTS) {
    return fail(`You can have ${MAX_PRICE_ALERTS} price alerts. Remove one first.`, 400);
  }

  const quote = (await fetchLiveQuotesBatch([symbol]))[symbol];
  if (!quote || quote.currency !== body.currency) {
    return fail('There is no live price for this investment right now.', 422);
  }
  const rounded = Number(price.toFixed(price < 1 ? 6 : 2));
  if (rounded === quote.price) return fail('That is the price right now.', 400);
  const when = rounded < quote.price ? 'below' : 'above';
  const { currency } = quote;
  if (alerts.some((a) => a.symbol === symbol && a.price === rounded && a.when === when)) {
    return fail('You already have this alert.', 400);
  }
  return save(ctx, [
    ...alerts,
    { id: crypto.randomUUID().slice(0, 8), symbol, currency, when, price: rounded },
  ]);
}

export async function DELETE(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) return fail('Supabase is not configured.', 503);
  if (!ctx.user) return fail('Unauthorized', 401);
  const body = await request.json().catch(() => null);
  if (typeof body?.id !== 'string') return fail('id is required.', 400);
  return save(ctx, readPriceAlerts(ctx.user).filter((alert) => alert.id !== body.id));
}
