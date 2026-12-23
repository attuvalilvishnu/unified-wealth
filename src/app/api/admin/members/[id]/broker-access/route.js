import { NextResponse } from 'next/server';
import { isAdmin } from '@/lib/admin/access';
import { answerBrokerages, brokerRequestsOf } from '@/lib/admin/brokerAccess';
import { noticeBrokerAnswer } from '@/lib/admin/brokerNotices';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';

/**
 * The admin approves or declines a member's brokerages: `{ approve, brokerages? }`, the ones
 * named, or every one waiting when none are.
 */
export async function POST(request, { params }) {
  const ctx = await getAuthenticatedContext();
  if (!isAdmin(ctx.user)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const { id } = await params;
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  if (!id || typeof body.approve !== 'boolean') {
    return NextResponse.json({ error: 'Say approve or decline.' }, { status: 400 });
  }
  const wanted = Array.isArray(body.brokerages) ? body.brokerages.slice(0, 20) : null;
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: 'Cannot save right now.' }, { status: 503 });
  const { data, error } = await admin.auth.admin.getUserById(id);
  if (error || !data?.user) {
    return NextResponse.json({ error: 'Member not found.' }, { status: 404 });
  }
  try {
    const answered = await answerBrokerages(admin, data.user, body.approve, wanted);
    const { requests } = brokerRequestsOf(data.user.app_metadata);
    const status = body.approve ? 'approved' : 'declined';
    const next = { ...requests, ...Object.fromEntries(answered.map((brokerage) => [brokerage, status])) };
    if (answered.length > 0) await noticeBrokerAnswer({ userId: id, approved: body.approve, ids: answered });
    return NextResponse.json({ requests: next, answered });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
