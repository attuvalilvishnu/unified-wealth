import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { getSnapTradeConfig, isAuthorizedForSnapTrade } from '@/lib/snaptrade/client';
import { createBrokeragePortalUrl } from '@/lib/snaptrade/sync';
import { checkRateLimit } from '@/lib/validation/rateLimit';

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
  if (!isAuthorizedForSnapTrade(ctx.user)) {
    return NextResponse.json(
      { error: 'Personal SnapTrade integration is restricted to the configured owner.' },
      { status: 403 }
    );
  }
  if (!getSnapTradeConfig().configured) {
    return NextResponse.json(
      { error: 'SnapTrade API credentials are not configured.' },
      { status: 503 }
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
