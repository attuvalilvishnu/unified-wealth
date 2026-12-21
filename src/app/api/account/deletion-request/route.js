import { NextResponse } from 'next/server';
import { setDeletionRequest } from '@/lib/account/deleteAccount';
import { noticeDeletionRequest } from '@/lib/account/deletionNotices';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';

async function update(requested) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json({ error: 'Cannot save your request right now.' }, { status: 503 });
  }
  try {
    const requestedAt = await setDeletionRequest(admin, ctx.user, requested);
    await noticeDeletionRequest({ admin, user: ctx.user, requested });
    return NextResponse.json({ requestedAt });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

/** The member asks for their account to be deleted. */
export function POST() {
  return update(true);
}

/** The member changes their mind before it is deleted. */
export function DELETE() {
  return update(false);
}
