import { NextResponse } from 'next/server';
import { deleteAccount, deletionRequestOf } from '@/lib/account/deleteAccount';
import { noticeAccountDeleted } from '@/lib/account/deletionNotices';
import { isAdmin } from '@/lib/admin/access';
import { createSnapTradeClient, getSnapTradeConfig } from '@/lib/snaptrade/client';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';

/** The admin deletes a member who asked for it. Nobody else, and nobody who did not ask. */
export async function DELETE(_request, { params }) {
  const ctx = await getAuthenticatedContext();
  if (!isAdmin(ctx.user)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const { id } = await params;
  if (!id || id === ctx.user.id) {
    return NextResponse.json({ error: 'This account cannot be deleted here.' }, { status: 400 });
  }

  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json({ error: 'Cannot delete accounts right now.' }, { status: 503 });
  }
  const { data, error } = await admin.auth.admin.getUserById(id);
  if (error || !data?.user) {
    return NextResponse.json({ error: 'Member not found.' }, { status: 404 });
  }
  if (!deletionRequestOf(data.user)) {
    return NextResponse.json(
      { error: 'This member has not asked for their account to be deleted.' },
      { status: 409 }
    );
  }

  try {
    await deleteAccount({
      admin,
      userId: id,
      beforeDelete: () => noticeAccountDeleted({ userId: id }),
      snaptrade: getSnapTradeConfig().configured ? createSnapTradeClient() : null,
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, name: data.user.user_metadata?.full_name || data.user.email });
}
