import { NextResponse } from 'next/server';
import { noteSeen } from '@/lib/admin/lastSeen';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';

/** The app is open: saves when the member was last here, for the Admin page. */
export async function POST() {
  const ctx = await getAuthenticatedContext();
  if (!ctx?.user) return NextResponse.json({ ok: false }, { status: 401 });
  try {
    const saved = await noteSeen(createAdminClient(), ctx.user);
    return NextResponse.json({ ok: true, saved });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
