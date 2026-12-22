import { NextResponse } from 'next/server';
import { isAdmin } from '@/lib/admin/access';
import { setBrokerAccess } from '@/lib/admin/brokerAccess';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';

/** The admin approves or declines a member's brokerage linking. */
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
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: 'Cannot save right now.' }, { status: 503 });
  const { data, error } = await admin.auth.admin.getUserById(id);
  if (error || !data?.user) {
    return NextResponse.json({ error: 'Member not found.' }, { status: 404 });
  }
  try {
    const access = await setBrokerAccess(admin, id, body.approve ? 'approved' : 'declined');
    return NextResponse.json({ access });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
