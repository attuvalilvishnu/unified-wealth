import { NextResponse } from 'next/server';
import { brokerAccessOf, hasBrokerConnection, setBrokerAccess } from '@/lib/admin/brokerAccess';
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
