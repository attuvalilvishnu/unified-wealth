import { NextResponse } from 'next/server';
import { afterAsking, liveStatusOf, saveLiveStatus } from '@/lib/admin/liveAccess';
import { noticeLiveRequest } from '@/lib/admin/liveNotices';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { checkRateLimit } from '@/lib/validation/rateLimit';

const unauthorized = () => NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

/** The member's live prices state, read fresh, so the admin's answer shows without a reload. */
export async function GET() {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured || !ctx.user) return unauthorized();
  return NextResponse.json({ status: liveStatusOf(ctx.user) });
}

/** The member asks the admin for live prices. */
export async function POST() {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured || !ctx.user) return unauthorized();
  const rl = checkRateLimit(`live-prices:${ctx.user.id}`, { limit: 5, windowMs: 60_000 });
  if (!rl.allowed) return NextResponse.json({ error: 'Please wait a moment.' }, { status: 429 });
  const status = liveStatusOf(ctx.user);
  const next = afterAsking(status);
  if (next === status) return NextResponse.json({ status });
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: 'Cannot ask right now.' }, { status: 503 });
  try {
    await saveLiveStatus(admin, ctx.user.id, next);
    await noticeLiveRequest({ admin, user: ctx.user, requested: true });
    return NextResponse.json({ status: next });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

/** The member takes back a request the admin has not answered. */
export async function DELETE() {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured || !ctx.user) return unauthorized();
  const status = liveStatusOf(ctx.user);
  if (status !== 'requested') return NextResponse.json({ status });
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: 'Cannot save right now.' }, { status: 503 });
  try {
    await saveLiveStatus(admin, ctx.user.id, null);
    await noticeLiveRequest({ admin, user: ctx.user, requested: false });
    return NextResponse.json({ status: 'none' });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
