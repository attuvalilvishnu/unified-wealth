import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { getSnapTradeConfig } from '@/lib/snaptrade/client';
import { createBrokeragePortalUrl } from '@/lib/snaptrade/sync';
import { checkRateLimit } from '@/lib/validation/rateLimit';
import { brokerAccessOf, hasBrokerConnection } from '@/lib/admin/brokerAccess';

export async function POST(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const rl = checkRateLimit(`snaptrade-connect:${ctx.user.id}`, { limit: 15, windowMs: 60_000 });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many connection requests. Please wait a moment.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
    );
  }
  if (!getSnapTradeConfig().configured) {
    return NextResponse.json(
      { error: 'SnapTrade API credentials are not configured.' },
      { status: 503 }
    );
  }

  // A new link needs the admin's OK; members with a link already may add or fix one.
  let hasConnection = false;
  try {
    hasConnection = await hasBrokerConnection(ctx.supabase, ctx.user.id);
  } catch {
    return NextResponse.json({ error: 'Could not check your access. Try again.' }, { status: 503 });
  }
  if (brokerAccessOf(ctx.user, { hasConnection }) !== 'allowed') {
    return NextResponse.json(
      { error: 'Linking a brokerage needs the admin’s OK. Ask for access from your profile menu.' },
      { status: 403 }
    );
  }

  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  try {
    const appOrigin = process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin;
    const redirectURI = await createBrokeragePortalUrl({
      userId: ctx.user.id,
      reconnectConnectionId:
        typeof body.reconnectConnectionId === 'string' ? body.reconnectConnectionId : null,
      customRedirect: `${appOrigin}/accounts?connected=1`,
    });
    return NextResponse.json({ redirectURI });
  } catch (err) {
    const body = err?.responseBody ?? err?.response?.data;
    const detail =
      (typeof body === 'string' ? body : body?.detail || body?.message || (body ? JSON.stringify(body) : null)) ||
      err?.message ||
      'Failed to generate SnapTrade connection link.';
    return NextResponse.json({ error: detail }, { status: 502 });
  }
}
