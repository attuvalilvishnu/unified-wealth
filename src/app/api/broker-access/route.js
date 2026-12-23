import { NextResponse } from 'next/server';
import {
  askForBrokerages,
  brokerAccessOf,
  brokerRequestsOf,
  connectableOf,
  hasBrokerConnection,
  withdrawBrokerages,
} from '@/lib/admin/brokerAccess';
import { noticeBrokerRequest } from '@/lib/admin/brokerNotices';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { checkRateLimit } from '@/lib/validation/rateLimit';

/** What the member's screens need after a change: the overall state and each brokerage's. */
function stateOf(user, requests, hasConnection = false) {
  const next = { ...user, app_metadata: { ...user.app_metadata, broker_requests: requests } };
  return {
    access: brokerAccessOf(next, { hasConnection }),
    requests: brokerRequestsOf(next.app_metadata).requests,
    connectable: connectableOf(next, { hasConnection }),
  };
}

async function readBody(request) {
  try {
    return (await request.json()) || {};
  } catch {
    return {};
  }
}

/** The member's current state, read fresh, so an answer from the admin shows without a reload. */
export async function GET() {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured || !ctx.user || !ctx.supabase) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const hasConnection = await hasBrokerConnection(ctx.supabase, ctx.user.id);
    const { requests } = brokerRequestsOf(ctx.user.app_metadata);
    return NextResponse.json(stateOf(ctx.user, requests, hasConnection));
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

/** The member asks the admin to let them link brokerages, naming them. */
export async function POST(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured || !ctx.user || !ctx.supabase) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const rl = checkRateLimit(`broker-access:${ctx.user.id}`, { limit: 5, windowMs: 60_000 });
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Please wait a moment.' }, { status: 429 });
  }
  try {
    const hasConnection = await hasBrokerConnection(ctx.supabase, ctx.user.id);
    const { requests } = brokerRequestsOf(ctx.user.app_metadata);
    // May link any already: nothing to ask for.
    if (connectableOf(ctx.user, { hasConnection }) === null) {
      return NextResponse.json(stateOf(ctx.user, requests, hasConnection));
    }
    const body = await readBody(request);
    // One or several; unknown ones are dropped. Without any named, "another brokerage".
    const wanted = Array.isArray(body.brokerages) ? body.brokerages.slice(0, 20) : body.brokerage || 'other';
    const admin = createAdminClient();
    if (!admin) return NextResponse.json({ error: 'Cannot ask right now.' }, { status: 503 });
    const asked = await askForBrokerages(admin, ctx.user, wanted);
    if (asked.length === 0) return NextResponse.json(stateOf(ctx.user, requests, hasConnection));
    const next = { ...requests, ...Object.fromEntries(asked.map((id) => [id, 'requested'])) };
    await noticeBrokerRequest({ admin, user: ctx.user, requested: true, ids: asked });
    return NextResponse.json(stateOf(ctx.user, next, hasConnection));
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

/** The member takes back requests the admin has not answered: the ones named, or all. */
export async function DELETE(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured || !ctx.user || !ctx.supabase) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const rl = checkRateLimit(`broker-access:${ctx.user.id}`, { limit: 5, windowMs: 60_000 });
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Please wait a moment.' }, { status: 429 });
  }
  const { requests } = brokerRequestsOf(ctx.user.app_metadata);
  try {
    const body = await readBody(request);
    const wanted = Array.isArray(body.brokerages) ? body.brokerages.slice(0, 20) : null;
    const admin = createAdminClient();
    if (!admin) return NextResponse.json({ error: 'Cannot change it right now.' }, { status: 503 });
    // Only waiting requests: an approval or a link is not undone from here
    const taken = await withdrawBrokerages(admin, ctx.user, wanted);
    if (taken.length === 0) return NextResponse.json(stateOf(ctx.user, requests));
    const next = Object.fromEntries(Object.entries(requests).filter(([id]) => !taken.includes(id)));
    await noticeBrokerRequest({ admin, user: ctx.user, requested: false, ids: taken });
    return NextResponse.json(stateOf(ctx.user, next));
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
