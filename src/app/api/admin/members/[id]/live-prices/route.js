import { NextResponse } from 'next/server';
import { isAdmin } from '@/lib/admin/access';
import { afterAnswer, liveStatusOf, saveLiveStatus } from '@/lib/admin/liveAccess';
import { noticeLiveAnswer } from '@/lib/admin/liveNotices';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';

/**
 * The admin answers a member's live prices: `{ approve: true }` approves; `{ approve: false }`
 * declines a waiting request, or turns approved live prices off.
 */
export async function POST(request, { params }) {
  const ctx = await getAuthenticatedContext();
  if (!isAdmin(ctx.user)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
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
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: 'Cannot save right now.' }, { status: 503 });
  const { data, error } = await admin.auth.admin.getUserById(id);
  if (error || !data?.user) return NextResponse.json({ error: 'Member not found.' }, { status: 404 });
  const status = liveStatusOf(data.user);
  if (status === 'admin') return NextResponse.json({ status });
  const next = afterAnswer(status, body.approve);
  if (next === status || (next === null && status === 'none')) return NextResponse.json({ status });
  try {
    await saveLiveStatus(admin, id, next);
    await noticeLiveAnswer({ userId: id, status: next });
    return NextResponse.json({ status: next || 'none' });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
