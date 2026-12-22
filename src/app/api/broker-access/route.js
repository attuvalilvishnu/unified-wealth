import { NextResponse } from 'next/server';
import {
  brokerAccessOf,
  hasBrokerConnection,
  setBrokerAccess,
  withdrawBrokerAccess,
} from '@/lib/admin/brokerAccess';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { checkRateLimit } from '@/lib/validation/rateLimit';

/** The member asks the admin to let them link a brokerage. */
export async function POST() {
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
    const current = brokerAccessOf(ctx.user, { hasConnection });
    // Already allowed, or already waiting: nothing to change.
    if (current === 'allowed' || current === 'requested') {
      return NextResponse.json({ access: current });
    }
    const admin = createAdminClient();
    if (!admin) return NextResponse.json({ error: 'Cannot ask right now.' }, { status: 503 });
    await setBrokerAccess(admin, ctx.user.id, 'requested');
    return NextResponse.json({ access: 'requested' });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

/** The member takes back a request the admin has not answered. */
export async function DELETE() {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured || !ctx.user || !ctx.supabase) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const rl = checkRateLimit(`broker-access:${ctx.user.id}`, { limit: 5, windowMs: 60_000 });
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Please wait a moment.' }, { status: 429 });
  }
  // Only a waiting request: an approval or a link is not undone from here
  if (ctx.user.app_metadata?.broker_access !== 'requested') {
    return NextResponse.json({ access: brokerAccessOf(ctx.user) });
  }
  try {
    const admin = createAdminClient();
    if (!admin) return NextResponse.json({ error: 'Cannot change it right now.' }, { status: 503 });
    await withdrawBrokerAccess(admin, ctx.user.id);
    return NextResponse.json({ access: 'none' });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
