import { NextResponse } from 'next/server';
import { isAdmin } from '@/lib/admin/access';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { disconnectConnection } from '@/lib/snaptrade/disconnect';
import { sendPushToUser } from '@/lib/push/sendPush';

/** The admin disconnects one of a member's brokerage links. Not the admin's own: those are on Accounts. */
export async function DELETE(_request, { params }) {
  const ctx = await getAuthenticatedContext();
  if (!isAdmin(ctx.user)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const { id, connectionId } = await params;
  if (!id || !connectionId) return NextResponse.json({ error: 'Say which link.' }, { status: 400 });
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: 'Cannot do that right now.' }, { status: 503 });
  const { data, error } = await admin.auth.admin.getUserById(id);
  if (error || !data?.user) return NextResponse.json({ error: 'Member not found.' }, { status: 404 });
  if (isAdmin(data.user)) {
    return NextResponse.json({ error: 'Disconnect your own links from the Accounts page.' }, { status: 403 });
  }
  const result = await disconnectConnection({ db: admin, userId: id, connectionId });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  const name = result.connection.brokerage_name || 'A brokerage';
  try {
    await sendPushToUser({
      userId: id,
      url: '/accounts',
      title: 'Brokerage disconnected',
      body: `The admin disconnected ${name}.`,
    });
  } catch {
    // The link is gone either way.
  }
  return NextResponse.json({ ok: true });
}
